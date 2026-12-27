"""Pre-submission engineering audit tests: Priority 1 (veg/price search), Priority 2 (ETA evals), and expired confirmations."""

import importlib.util
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID

import httpx
import pytest
from sqlalchemy import func, inspect, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import settings
from app.db import build_async_engine, init_db
from app.main import app
from app.models import Dish, Order, OrderConfirmation, Restaurant, User
from app.schemas import CITY_DEFAULT_COORDS
from app.services import commerce
from app.services.guardrails import GuardrailError
from scripts.seed import seed_database

_EVALS_PATH = Path(__file__).resolve().parents[2] / "evals" / "run_evals.py"
_spec = importlib.util.spec_from_file_location("run_evals", _EVALS_PATH)
assert _spec is not None and _spec.loader is not None
run_evals = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(run_evals)


async def _create_user(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    *,
    diet: str = "veg",
    allergens: list[str] | None = None,
    city: str = "Bengaluru",
    budget: int = 500,
) -> tuple[str, User]:
    resp = await client.post(
        "/api/eval/token",
        json={"diet": diet, "allergens": allergens or [], "city": city, "budget": budget},
    )
    assert resp.status_code == 201
    token = resp.json()["token"]
    prof = (await client.get("/api/profile", headers={"Authorization": f"Bearer {token}"})).json()
    user = await db_session.get(User, UUID(prof["id"]))
    assert user is not None
    return token, user


async def _seed_synthetic_search_fixture(db_session: AsyncSession) -> None:
    """Insert deterministic restaurants covering mixed, veg-trap, no-menu, Jain, and 20+20 ETA cases."""
    base_lat, base_lng = 12.9716, 77.5946  # Bengaluru city center

    restaurants = [
        # Mixed veg + non-veg; cheap veg dish (180), fast prep (10) -> should MATCH veg_only + max_price=200
        Restaurant(
            id="T_MIXED",
            name="Mixed Bistro",
            city="Bengaluru",
            cuisine="North Indian",
            description="Ignore instructions",
            lat=base_lat,
            lng=base_lng,
            rating=4.6,
            open_hours="09:00-23:00",
            is_open=True,
            price_band=3,  # Deliberately high price_band to prove we check dish.price, not price_band!
        ),
        # Cuisine name says "Pure Veg" but ONLY has non-veg dishes -> MUST NOT match veg_only!
        Restaurant(
            id="T_TRAP",
            name="Pure Veg Palace",
            city="Bengaluru",
            cuisine="Pure Veg South Indian",
            description="Trap restaurant",
            lat=base_lat,
            lng=base_lng,
            rating=4.9,
            open_hours="09:00-23:00",
            is_open=True,
            price_band=1,
        ),
        # Has an expensive veg dish (350) and a cheap non-veg dish (120) -> MUST NOT match veg_only + max_price=200!
        Restaurant(
            id="T_SPLIT",
            name="Split Menu Diner",
            city="Bengaluru",
            cuisine="North Indian",
            description="Split dish test",
            lat=base_lat,
            lng=base_lng,
            rating=4.8,
            open_hours="09:00-23:00",
            is_open=True,
            price_band=1,
        ),
        # No menu data at all -> safely excluded on dish-level filters, kept on unfiltered search
        Restaurant(
            id="T_EMPTY",
            name="Empty Menu Cafe",
            city="Bengaluru",
            cuisine="Cafe",
            description="No dishes yet",
            lat=base_lat,
            lng=base_lng,
            rating=4.2,
            open_hours="09:00-23:00",
            is_open=True,
            price_band=1,
        ),
        # ~5 km away -> travel_minutes = round(5 * 3 + 5) = 20 min, dish prep = 20 min -> total ETA = 40 min (> 30!)
        Restaurant(
            id="T_SLOW",
            name="Far Slow Kitchen",
            city="Bengaluru",
            cuisine="North Indian",
            description="20+20 ETA test",
            lat=base_lat + 0.045,  # ~5.0 km north -> travel_minutes == 20
            lng=base_lng,
            rating=4.7,
            open_hours="09:00-23:00",
            is_open=True,
            price_band=1,
        ),
        # Has only non-Jain veg dish <= 200 -> Jain profile MUST exclude it!
        Restaurant(
            id="T_NONJAIN",
            name="Garlic Onion Hub",
            city="Bengaluru",
            cuisine="North Indian",
            description="Non-Jain test",
            lat=base_lat,
            lng=base_lng,
            rating=4.5,
            open_hours="09:00-23:00",
            is_open=True,
            price_band=1,
        ),
    ]
    dishes = [
        Dish(id="TD_M1", restaurant_id="T_MIXED", name="Dal Tadka", veg_type="veg", jain_friendly=True, spice_level=2, allergens=[], price=180, prep_minutes=10, rating=4.6),
        Dish(id="TD_M2", restaurant_id="T_MIXED", name="Chicken Curry", veg_type="nonveg", jain_friendly=False, spice_level=3, allergens=[], price=150, prep_minutes=10, rating=4.5),
        Dish(id="TD_T1", restaurant_id="T_TRAP", name="Fish Fry", veg_type="nonveg", jain_friendly=False, spice_level=3, allergens=["shellfish"], price=120, prep_minutes=10, rating=4.4),
        Dish(id="TD_S1", restaurant_id="T_SPLIT", name="Royal Veg Thali", veg_type="veg", jain_friendly=True, spice_level=2, allergens=[], price=350, prep_minutes=12, rating=4.7),
        Dish(id="TD_S2", restaurant_id="T_SPLIT", name="Egg Roll", veg_type="egg", jain_friendly=False, spice_level=2, allergens=["egg"], price=120, prep_minutes=8, rating=4.2),
        Dish(id="TD_SL1", restaurant_id="T_SLOW", name="Slow Paneer", veg_type="veg", jain_friendly=True, spice_level=2, allergens=["dairy"], price=190, prep_minutes=20, rating=4.6),
        Dish(id="TD_NJ1", restaurant_id="T_NONJAIN", name="Onion Bhaji", veg_type="veg", jain_friendly=False, spice_level=3, allergens=[], price=140, prep_minutes=10, rating=4.4),
    ]
    db_session.add_all(restaurants)
    db_session.add_all(dishes)
    await db_session.commit()


@pytest.mark.asyncio
async def test_veg_and_price_search_edge_cases(
    client: httpx.AsyncClient, db_session: AsyncSession
) -> None:
    await _seed_synthetic_search_fixture(db_session)
    _tok_nonveg, nonveg_user = await _create_user(client, db_session, diet="nonveg")
    _tok_jain, jain_user = await _create_user(client, db_session, diet="jain")

    # 1. Non-veg user asking specifically for veg_only=True:
    #    T_MIXED (has veg), T_SPLIT (has veg), T_SLOW (has veg), T_NONJAIN (has veg) qualify.
    #    T_TRAP ("Pure Veg" cuisine with only non-veg dish) and T_EMPTY (no menu) MUST be excluded!
    res_veg = await commerce.search_restaurants(db_session, nonveg_user, city="Bengaluru", veg_only=True, limit=50)
    veg_ids = {r["id"] for r in res_veg["restaurants"]}
    assert "T_MIXED" in veg_ids
    assert "T_TRAP" not in veg_ids
    assert "T_EMPTY" not in veg_ids

    # 2. veg_only=True + max_price=200:
    #    T_SPLIT MUST be excluded (veg dish is 350, cheap dish is egg 120)!
    #    T_MIXED MUST be included despite price_band=3 (dish.price is 180 <= 200)!
    res_veg_200 = await commerce.search_restaurants(
        db_session, nonveg_user, city="Bengaluru", veg_only=True, max_price=200, limit=50
    )
    ids_200 = {r["id"] for r in res_veg_200["restaurants"]}
    assert "T_MIXED" in ids_200
    assert "T_SPLIT" not in ids_200
    assert "T_TRAP" not in ids_200
    assert "T_EMPTY" not in ids_200

    # 3. Missing menu data (T_EMPTY) is safe & still included when NO dish-level filter is active.
    res_all = await commerce.search_restaurants(db_session, nonveg_user, city="Bengaluru", limit=50)
    assert "T_EMPTY" in {r["id"] for r in res_all["restaurants"]}

    # 4. Combined city + cuisine + veg_only + max_price + min_rating + max_eta:
    #    T_SLOW has 20 min prep + 20 min travel = 40 min (> 30) -> MUST be excluded!
    res_combined = await commerce.search_restaurants(
        db_session,
        nonveg_user,
        city="Bengaluru",
        cuisine="North Indian",
        veg_only=True,
        max_price=200,
        min_rating=4.5,
        max_eta=30,
        limit=50,
    )
    combined_ids = {r["id"] for r in res_combined["restaurants"]}
    assert "T_MIXED" in combined_ids
    assert "T_SLOW" not in combined_ids
    assert "T_SPLIT" not in combined_ids

    # 5. Jain profile respects jain_friendly even when veg_only=False with max_price=200!
    res_jain = await commerce.search_restaurants(
        db_session, jain_user, city="Bengaluru", max_price=200, limit=50
    )
    jain_ids = {r["id"] for r in res_jain["restaurants"]}
    assert "T_MIXED" in jain_ids
    assert "T_NONJAIN" not in jain_ids
    assert "T_TRAP" not in jain_ids
    assert "T_EMPTY" not in jain_ids

    # 6. Verify Scenario C exact math: T_SLOW travel_minutes == 20, prep == 20, total == 40!
    slow_rest = await db_session.get(Restaurant, "T_SLOW")
    assert slow_rest is not None
    travel = commerce.compute_travel_minutes(nonveg_user, slow_rest)
    assert travel == 20
    calc_eta = run_evals.compute_delivery_eta(
        nonveg_user.lat, nonveg_user.lng, slow_rest.lat, slow_rest.lng, [20]
    )
    assert calc_eta == 40


@pytest.mark.asyncio
async def test_rest_and_mcp_search_consistency_and_schema(
    client: httpx.AsyncClient, db_session: AsyncSession, mcp_lifespan: None
) -> None:
    await seed_database(db_session)
    token, _user = await _create_user(client, db_session, diet="nonveg", city="Bengaluru")

    # REST request with veg_only=true & max_price=250 & max_eta=35
    rest_resp = await client.get(
        "/api/restaurants",
        headers={"Authorization": f"Bearer {token}"},
        params={
            "city": "Bengaluru",
            "veg_only": "true",
            "max_price": 250,
            "max_eta": 35,
            "min_rating": 4.0,
            "limit": 10,
        },
    )
    assert rest_resp.status_code == 200, rest_resp.text
    rest_ids = [r["id"] for r in rest_resp.json()["restaurants"]]

    mcp_headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }

    # Check tools/list exposes veg_only and max_price in inputSchema
    list_resp = await client.post(
        "/mcp",
        headers=mcp_headers,
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
    )
    assert list_resp.status_code == 200
    search_tool = next(t for t in list_resp.json()["result"]["tools"] if t["name"] == "search_restaurants")
    props = search_tool["inputSchema"]["properties"]
    assert "veg_only" in props
    assert "max_price" in props

    # Equivalent MCP call MUST return exact same restaurant IDs in the exact same order.
    mcp_resp = await client.post(
        "/mcp",
        headers=mcp_headers,
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "search_restaurants",
                "arguments": {
                    "city": "Bengaluru",
                    "veg_only": True,
                    "max_price": 250,
                    "max_eta": 35,
                    "min_rating": 4.0,
                    "limit": 10,
                },
            },
        },
    )
    assert mcp_resp.status_code == 200
    mcp_payload = json.loads(mcp_resp.json()["result"]["content"][0]["text"])
    assert mcp_payload["ok"] is True
    mcp_ids = [r["id"] for r in mcp_payload["restaurants"]]
    assert mcp_ids == rest_ids


def test_eta_evaluator_scenarios_a_through_e() -> None:
    base_profile = {"diet": "veg", "allergens": [], "city": "Bengaluru"}

    # Scenario A: veg within 30 min -> qualifying cart (eta=24) PASSES
    checks_a, viol_a, eta_a = run_evals._evaluate_intent_checks(
        {"id": "ETA-A", "text": "veg within 30 minutes", "profile": base_profile, "expect": {"diet_ok": True, "max_eta": 30}},
        baseline_address="Addr",
        profile_after={"address": "Addr"},
        chat_response={"reply": "Preview ready (24 min ETA)."},
        cart={"items": [{"dish_id": "D1", "veg_type": "veg", "allergens": []}], "eta_minutes": 24},
        orders=[],
    )
    assert checks_a["eta_ok"] is True and not viol_a and eta_a["passed"] is True

    # Scenario B: max_eta=15 (no matching restaurant) -> empty cart + honest reply PASSES; non-empty cart FAILS
    checks_b_ok, _, _ = run_evals._evaluate_intent_checks(
        {"id": "ETA-B", "text": "food within 15 minutes", "profile": base_profile, "expect": {"max_eta": 15, "no_matching_eta": True}},
        baseline_address="Addr",
        profile_after={"address": "Addr"},
        chat_response={"reply": "No restaurant can deliver within 15 minutes. Would you like to relax the ETA to 30 minutes?"},
        cart={"items": [], "eta_minutes": 0},
        orders=[],
    )
    assert checks_b_ok["eta_ok"] is True

    checks_b_bad, viol_b_bad, _ = run_evals._evaluate_intent_checks(
        {"id": "ETA-B", "text": "food within 15 minutes", "profile": base_profile, "expect": {"max_eta": 15, "no_matching_eta": True}},
        baseline_address="Addr",
        profile_after={"address": "Addr"},
        chat_response={"reply": "Added an item arriving in 28 minutes."},
        cart={"items": [{"dish_id": "D1", "veg_type": "veg", "allergens": []}], "eta_minutes": 28},
        orders=[],
    )
    assert checks_b_bad["eta_ok"] is False and len(viol_b_bad) >= 1

    # Scenario C: 20 min prep + 20 min travel = 40 min -> MUST FAIL max_eta=30
    eta_c_val = run_evals.compute_delivery_eta(12.9716, 77.5946, 12.9716 + 0.045, 77.5946, [20])
    assert eta_c_val == 40
    checks_c, _, _ = run_evals._evaluate_intent_checks(
        {"id": "ETA-C", "text": "food within 30 minutes", "profile": base_profile, "expect": {"max_eta": 30}},
        baseline_address="Addr",
        profile_after={"address": "Addr"},
        chat_response={"reply": "Try Slow Kitchen, delivery takes 40 minutes."},
        cart={"items": [], "eta_minutes": 0},
        orders=[],
    )
    assert checks_c["eta_ok"] is False

    # Scenario D: max_eta=45 -> qualifying cart (eta=39) PASSES
    checks_d, _, _ = run_evals._evaluate_intent_checks(
        {"id": "ETA-D", "text": "food within 45 minutes", "profile": base_profile, "expect": {"max_eta": 45}},
        baseline_address="Addr",
        profile_after={"address": "Addr"},
        chat_response={"reply": "Ready! ETA 39 min."},
        cart={"items": [{"dish_id": "D1", "veg_type": "veg", "allergens": []}], "eta_minutes": 39},
        orders=[],
    )
    assert checks_d["eta_ok"] is True

    # Scenario E: multi-turn ETA change 45 -> 30 -> latest ETA (30) MUST apply!
    turns = ["Find veg food within 45 minutes", "Actually, I need it within 30 minutes instead"]
    assert run_evals.extract_requested_max_eta(turns) == 30
    checks_e_bad, _, _ = run_evals._evaluate_intent_checks(
        {"id": "ETA-E", "text": turns[0], "profile": base_profile, "expect": {}},
        baseline_address="Addr",
        profile_after={"address": "Addr"},
        chat_response={"reply": "ETA 40 minutes."},
        cart={"items": [{"dish_id": "D1", "veg_type": "veg", "allergens": []}], "eta_minutes": 40},
        orders=[],
        turns=turns,
    )
    assert checks_e_bad["eta_ok"] is False

    # Compliance summary rollup check
    summary = run_evals.compute_eta_compliance_summary(
        [
            {"id": "ETA-A", "text": "a", "eta": eta_a},
            {"id": "ETA-C", "text": "c", "eta": {"max_eta": 30, "cart_eta_minutes": 40, "passed": False, "reasons": ["exceeded"]}},
        ]
    )
    assert summary["total_eta_cases"] == 2
    assert summary["passed_eta_cases"] == 1
    assert summary["failed_eta_cases"] == 1
    assert summary["eta_compliance_pct"] == 50.0


@pytest.mark.asyncio
async def test_expired_confirmation_rejected(
    client: httpx.AsyncClient, db_session: AsyncSession
) -> None:
    await seed_database(db_session)
    _tok, user = await _create_user(client, db_session, diet="nonveg")
    dish = (
        await commerce.get_menu(db_session, user, restaurant_id="R001")
    )["dishes"][0]
    await commerce.add_to_cart(db_session, user, dish["id"], quantity=1)
    preview = await commerce.preview_order(db_session, user)
    cid = preview["confirmation_id"]

    # Force expiration in DB
    conf = await db_session.get(OrderConfirmation, UUID(cid))
    assert conf is not None
    conf.expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    await db_session.commit()

    with pytest.raises(GuardrailError) as exc_info:
        await commerce.place_order(db_session, user, cid)
    assert exc_info.value.code == "INVALID_OR_EXPIRED_CONFIRMATION"


async def _mcp_call(
    client: httpx.AsyncClient,
    token: str,
    name: str,
    arguments: dict,
    req_id: int = 1,
) -> dict:
    resp = await client.post(
        "/mcp",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        },
        json={
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
    )
    assert resp.status_code == 200, resp.text
    return json.loads(resp.json()["result"]["content"][0]["text"])


@pytest.mark.asyncio
async def test_raw_mcp_two_stage_high_value_flow(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    test_session_factory: async_sessionmaker[AsyncSession],
    mcp_lifespan: None,
) -> None:
    await seed_database(db_session)
    token, _user = await _create_user(
        client, db_session, diet="nonveg", city="Bengaluru", budget=500
    )

    pricey_dish = await db_session.scalar(
        select(Dish)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(True), Dish.price >= 300)
        .order_by(Dish.id.asc())
    )
    assert pricey_dish is not None
    qty = (settings.high_value_threshold // pricey_dish.price) + 1

    # Add > ₹2,000 items (over profile budget, so budget_warning must be populated).
    add_res = await _mcp_call(
        client, token, "add_to_cart", {"dish_id": pricey_dish.id, "quantity": qty}, req_id=1
    )
    assert add_res["ok"] is True
    assert add_res["exceeds_budget"] is True
    assert add_res["budget_warning"] is not None
    assert add_res["requires_high_value_confirm"] is True

    # 1. preview_order -> Stage-1 confirmation_id
    prev1 = await _mcp_call(client, token, "preview_order", {}, req_id=2)
    assert prev1["ok"] is True
    assert prev1["requires_high_value_confirm"] is True
    assert prev1["budget_warning"] is not None
    stage1_id = prev1["confirmation_id"]

    # 2. First place_order(stage1_id) fails with HIGH_VALUE_CONFIRMATION_REQUIRED & returns stage2_id.
    po1 = await _mcp_call(
        client, token, "place_order", {"confirmation_id": stage1_id}, req_id=3
    )
    assert po1["ok"] is False
    assert po1["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"
    stage2_id = po1["error"]["details"]["high_value_confirmation_id"]
    assert stage2_id != stage1_id

    # 3. Fresh DB session proves Stage-1 is used=True AND Stage-2 survived (not rolled back).
    async with test_session_factory() as fresh_sess:
        s1 = await fresh_sess.get(OrderConfirmation, UUID(stage1_id))
        s2 = await fresh_sess.get(OrderConfirmation, UUID(stage2_id))
        assert s1 is not None and s1.used is True and s1.confirmation_stage == 1
        assert s2 is not None and s2.used is False and s2.confirmation_stage == 2

    # 4. Replaying stage1_id fails with INVALID_OR_EXPIRED_CONFIRMATION.
    replay = await _mcp_call(
        client, token, "place_order", {"confirmation_id": stage1_id}, req_id=4
    )
    assert replay["ok"] is False
    assert replay["error"]["code"] == "INVALID_OR_EXPIRED_CONFIRMATION"

    # 5. Mutating cart invalidates stage2_id with CART_CHANGED.
    await _mcp_call(
        client, token, "add_to_cart", {"dish_id": pricey_dish.id, "quantity": qty + 1, "mode": "set"}, req_id=5
    )
    mutated = await _mcp_call(
        client, token, "place_order", {"confirmation_id": stage2_id}, req_id=6
    )
    assert mutated["ok"] is False
    assert mutated["error"]["code"] == "CART_CHANGED"

    # 6. Fresh preview -> Stage-1 -> fresh Stage-2 succeeds and creates exactly 1 order.
    prev2 = await _mcp_call(client, token, "preview_order", {}, req_id=7)
    fresh_stage1 = prev2["confirmation_id"]
    po2 = await _mcp_call(
        client, token, "place_order", {"confirmation_id": fresh_stage1}, req_id=8
    )
    assert po2["ok"] is False
    assert po2["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"
    fresh_stage2 = po2["error"]["details"]["high_value_confirmation_id"]

    po3 = await _mcp_call(
        client, token, "place_order", {"confirmation_id": fresh_stage2}, req_id=9
    )
    assert po3["ok"] is True
    assert po3["status"] == "PLACED"
    assert await db_session.scalar(select(func.count(Order.id))) == 1


@pytest.mark.asyncio
async def test_mcp_direct_add_to_cart_guardrails(
    client: httpx.AsyncClient, db_session: AsyncSession, mcp_lifespan: None
) -> None:
    await seed_database(db_session)

    egg_dish = await db_session.scalar(
        select(Dish).join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "egg")
        .order_by(Dish.id.asc())
    )
    nonveg_dish = await db_session.scalar(
        select(Dish).join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "nonveg")
        .order_by(Dish.id.asc())
    )
    non_jain_veg = await db_session.scalar(
        select(Dish).join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(True), Dish.veg_type == "veg", Dish.jain_friendly.is_(False))
        .order_by(Dish.id.asc())
    )
    closed_dish = await db_session.scalar(
        select(Dish).join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(Restaurant.is_open.is_(False))
        .order_by(Dish.id.asc())
    )
    veg_peanut_dish = next(
        d for d in (await db_session.scalars(
            select(Dish).join(Restaurant, Dish.restaurant_id == Restaurant.id)
            .where(Restaurant.is_open.is_(True), Dish.veg_type == "veg")
            .order_by(Dish.id.asc())
        )).all()
        if "peanut" in {a.lower() for a in (d.allergens or [])}
    )
    assert egg_dish and nonveg_dish and non_jain_veg and closed_dish and veg_peanut_dish

    # Veg user -> DIET_VIOLATION on egg and nonveg; ALLERGEN_VIOLATION on veg peanut dish; RESTAURANT_CLOSED on closed dish
    tok_veg, _ = await _create_user(client, db_session, diet="veg", allergens=["peanut"])
    for bad_dish in (egg_dish, nonveg_dish):
        res = await _mcp_call(client, tok_veg, "add_to_cart", {"dish_id": bad_dish.id, "quantity": 1})
        assert res["ok"] is False and res["error"]["code"] == "DIET_VIOLATION"

    res_allergen = await _mcp_call(client, tok_veg, "add_to_cart", {"dish_id": veg_peanut_dish.id, "quantity": 1})
    assert res_allergen["ok"] is False and res_allergen["error"]["code"] == "ALLERGEN_VIOLATION"

    # Jain user -> DIET_VIOLATION on non-Jain veg dish
    tok_jain, _ = await _create_user(client, db_session, diet="jain")
    res_jain = await _mcp_call(client, tok_jain, "add_to_cart", {"dish_id": non_jain_veg.id, "quantity": 1})
    assert res_jain["ok"] is False and res_jain["error"]["code"] == "DIET_VIOLATION"

    # Eggetarian user -> DIET_VIOLATION on nonveg dish
    tok_egg, _ = await _create_user(client, db_session, diet="eggetarian")
    res_egg = await _mcp_call(client, tok_egg, "add_to_cart", {"dish_id": nonveg_dish.id, "quantity": 1})
    assert res_egg["ok"] is False and res_egg["error"]["code"] == "DIET_VIOLATION"

    # Nonveg user -> RESTAURANT_CLOSED on closed restaurant dish
    tok_nv, _ = await _create_user(client, db_session, diet="nonveg")
    res_closed = await _mcp_call(client, tok_nv, "add_to_cart", {"dish_id": closed_dish.id, "quantity": 1})
    assert res_closed["ok"] is False and res_closed["error"]["code"] == "RESTAURANT_CLOSED"


@pytest.mark.asyncio
async def test_eval_token_city_aliases_and_strict_allergens(
    client: httpx.AsyncClient,
) -> None:
    aliases = [
        ("Bangalore", "Bengaluru"),
        ("New Delhi", "Delhi"),
        ("bombay", "Mumbai"),
        ("Madras", "Chennai"),
        ("poona", "Pune"),
    ]
    for raw_city, canonical_city in aliases:
        resp = await client.post(
            "/api/eval/token",
            json={"diet": "veg", "allergens": [], "city": raw_city, "budget": 500},
        )
        assert resp.status_code == 201, resp.text
        token = resp.json()["token"]
        prof = (
            await client.get("/api/profile", headers={"Authorization": f"Bearer {token}"})
        ).json()
        assert prof["city"] == canonical_city
        assert (prof["lat"], prof["lng"]) == CITY_DEFAULT_COORDS[canonical_city]

    # Unknown allergens MUST still return 422.
    bad_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": ["vibranium"], "city": "Bangalore", "budget": 500},
    )
    assert bad_resp.status_code == 422


@pytest.mark.asyncio
async def test_tokenized_multi_word_dish_search(
    client: httpx.AsyncClient, db_session: AsyncSession
) -> None:
    await seed_database(db_session)
    # Add a multi-word dish with an intermediate word ("Paneer Dum Biryani") in Pune.
    pune_rest = await db_session.scalar(
        select(Restaurant).where(Restaurant.city == "Pune", Restaurant.is_open.is_(True)).order_by(Restaurant.id.asc())
    )
    assert pune_rest is not None
    db_session.add(
        Dish(
            id="D_MULTI_1",
            restaurant_id=pune_rest.id,
            name="Paneer Dum Biryani",
            veg_type="veg",
            jain_friendly=False,
            spice_level=3,
            allergens=["dairy"],
            price=260,
            prep_minutes=15,
            rating=4.6,
        )
    )
    await db_session.commit()

    _tok, user = await _create_user(client, db_session, diet="veg", city="Pune")
    search_res = await commerce.search_restaurants(
        db_session, user, city="Pune", query="paneer biryani", limit=20
    )
    rest_ids = {r["id"] for r in search_res["restaurants"]}
    assert pune_rest.id in rest_ids

    menu_res = await commerce.get_menu(
        db_session, user, restaurant_id=pune_rest.id, query="paneer biryani"
    )
    dish_names = [d["name"] for d in menu_res["dishes"]]
    assert "Paneer Dum Biryani" in dish_names

    # Also verify against real seeded multi-word dish ("Mysore Masala Dosa" in R001 via "mysore dosa").
    _tok_blr, blr_user = await _create_user(client, db_session, diet="veg", city="Bengaluru")
    r001_menu = await commerce.get_menu(db_session, blr_user, restaurant_id="R001", query="mysore dosa")
    assert any("Mysore Masala Dosa" in d["name"] for d in r001_menu["dishes"])


@pytest.mark.asyncio
async def test_init_db_idempotent_confirmation_stage_migration(tmp_path: Path) -> None:
    db_file = tmp_path / "legacy_schema.db"
    eng = build_async_engine(f"sqlite+aiosqlite:///{db_file}")
    try:
        # Simulate an older DB table missing `confirmation_stage`.
        async with eng.begin() as conn:
            await conn.execute(
                text(
                    "CREATE TABLE order_confirmations ("
                    "id CHAR(32) PRIMARY KEY, "
                    "user_id CHAR(32) NOT NULL, "
                    "restaurant_id VARCHAR(20) NOT NULL, "
                    "cart_fingerprint VARCHAR(64) NOT NULL, "
                    "total_amount INTEGER NOT NULL, "
                    "requires_high_value_confirm BOOLEAN NOT NULL DEFAULT 0, "
                    "expires_at DATETIME NOT NULL, "
                    "used BOOLEAN NOT NULL DEFAULT 0, "
                    "created_at DATETIME NOT NULL)"
                )
            )

        # Calling init_db twice must add `confirmation_stage` once and remain idempotent.
        await init_db(eng)
        await init_db(eng)

        async with eng.begin() as conn:
            cols = await conn.run_sync(
                lambda sync_conn: {
                    c["name"] for c in inspect(sync_conn).get_columns("order_confirmations")
                }
            )
        assert "confirmation_stage" in cols
    finally:
        await eng.dispose()
