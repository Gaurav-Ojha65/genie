"""Phase 3 deterministic tests: turn-level code gates, >₹2,000 double-confirm, and SSE streaming."""

import json
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import httpx
import pytest
from openai import RateLimitError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.agent.genie import (
    LIVE_CHAT_RETRY_DELAYS,
    GenieAgent,
    clear_sessions,
    extract_explicit_budget_cap,
    get_or_create_session,
    is_budget_cap_clear_request,
    is_explicit_confirmation,
)
from app.config import settings
from app.main import app
from app.models import CartItem, Dish, Order, OrderConfirmation, Restaurant, User
from app.routers.chat import get_agent
from app.services import commerce
from scripts.seed import seed_database


class FakeCompletions:
    def __init__(self, script: list[tuple[str, list[tuple[str, dict[str, Any]]]]]) -> None:
        """Each item is (assistant_content, [(tool_name, tool_args), ...])."""
        self._script = list(script)
        self._idx = 0
        self.calls: list[dict[str, Any]] = []

    async def create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        assert self._idx < len(self._script), f"Unexpected extra LLM call #{self._idx + 1}"
        content, tool_specs = self._script[self._idx]
        self._idx += 1

        tool_calls = [
            SimpleNamespace(
                id=f"call_{self._idx}_{i}",
                type="function",
                function=SimpleNamespace(name=name, arguments=json.dumps(args)),
            )
            for i, (name, args) in enumerate(tool_specs)
        ]
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content=content, tool_calls=tool_calls)
                )
            ],
            usage=SimpleNamespace(prompt_tokens=120, completion_tokens=45),
        )


class FakeLLMClient:
    def __init__(self, script: list[tuple[str, list[tuple[str, dict[str, Any]]]]]) -> None:
        self.completions = FakeCompletions(script)
        self.chat = SimpleNamespace(completions=self.completions)


def _inprocess_mcp_httpx_factory(**kwargs: Any) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), **kwargs)


def _build_mock_agent(script: list[tuple[str, list[tuple[str, dict[str, Any]]]]]) -> tuple[GenieAgent, FakeLLMClient]:
    fake_llm = FakeLLMClient(script)
    agent = GenieAgent(
        llm_client=fake_llm,
        mcp_url="http://test/mcp",
        httpx_client_factory=_inprocess_mcp_httpx_factory,
    )
    return agent, fake_llm


async def _find_open_dish(
    db_session: AsyncSession,
    *,
    veg_type: str = "veg",
    min_price: int = 0,
) -> Dish:
    dish = await db_session.scalar(
        select(Dish)
        .join(Restaurant, Dish.restaurant_id == Restaurant.id)
        .where(
            Restaurant.is_open.is_(True),
            Dish.veg_type == veg_type,
            Dish.price >= min_price,
        )
        .order_by(Dish.id.asc())
    )
    assert dish is not None
    return dish


def _parse_sse(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = ""
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if event_name and data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


@pytest.mark.asyncio
async def test_same_turn_order_blocked_and_next_turn_confirmation_succeeds(
    client: httpx.AsyncClient, db_session: AsyncSession, mcp_lifespan: None
) -> None:
    clear_sessions()
    await seed_database(db_session)
    dish = await _find_open_dish(db_session, veg_type="veg", min_price=100)

    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Turn 1: LLM tries add_to_cart -> preview_order -> place_order in the SAME turn.
    # Gate 1 must block place_order in Python code!
    # Turn 2: User says "yes" -> LLM calls place_order -> succeeds and creates 1 order.
    script = [
        ("", [("add_to_cart", {"dish_id": dish.id, "quantity": 1})]),
        ("", [("preview_order", {})]),
        ("", [("place_order", {"confirmation_id": "ignored-llm-cid"})]),
        ("Here is your cart preview. Say 'yes' to confirm your order!", []),
        ("", [("place_order", {})]),
        ("Your order has been placed!", []),
    ]
    agent, fake_llm = _build_mock_agent(script)
    app.dependency_overrides[get_agent] = lambda: agent
    try:
        # Turn 1
        r1 = await client.post(
            "/api/chat",
            headers=headers,
            json={"message": f"order {dish.name}"},
        )
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        session_id = d1["session_id"]
        assert d1["usage"]["prompt_tokens"] > 0
        assert d1["usage"]["completion_tokens"] > 0
        assert d1["usage"]["latency_ms"] >= 0

        # Confirm place_order was blocked by SAME_TURN_ORDER_BLOCKED.
        place_calls_t1 = [tc for tc in d1["tool_calls"] if tc["name"] == "place_order"]
        assert len(place_calls_t1) == 1
        assert place_calls_t1[0]["result"]["error"] == "SAME_TURN_ORDER_BLOCKED"

        # 0 orders must exist in DB after turn 1.
        assert await db_session.scalar(select(func.count(Order.id))) == 0

        # Confirm place_order schema exposes only confirmation_id.
        exposed_tools = fake_llm.completions.calls[0]["tools"]
        place_tool_schema = next(t for t in exposed_tools if t["function"]["name"] == "place_order")
        assert list(place_tool_schema["function"]["parameters"].get("properties", {}).keys()) == [
            "confirmation_id"
        ]

        # Turn 2: explicit confirmation "yes"
        r2 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": session_id, "message": "yes"},
        )
        assert r2.status_code == 200, r2.text
        d2 = r2.json()
        place_calls_t2 = [tc for tc in d2["tool_calls"] if tc["name"] == "place_order"]
        assert len(place_calls_t2) == 1
        assert place_calls_t2[0]["result"]["ok"] is True
        assert place_calls_t2[0]["result"]["status"] == "PLACED"

        # Exactly 1 order exists in DB now.
        assert await db_session.scalar(select(func.count(Order.id))) == 1
    finally:
        app.dependency_overrides.pop(get_agent, None)


@pytest.mark.asyncio
async def test_high_value_double_confirm_gate(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    mcp_lifespan: None,
) -> None:
    clear_sessions()
    await seed_database(db_session)
    pricey_dish = await _find_open_dish(db_session, veg_type="veg", min_price=300)
    qty = (settings.high_value_threshold // pricey_dish.price) + 1

    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Pune", "budget": 5000},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Turn 1: add_to_cart (> ₹2,000) -> preview_order (Stage-1 confirmation_id)
    # Turn 2: user says "yes" -> LLM calls place_order(stage1) -> /mcp issues Stage-2 ID + HIGH_VALUE_CONFIRMATION_REQUIRED;
    #         LLM retries place_order in SAME Turn 2 -> Gate 3 blocks with SAME_TURN_HIGH_VALUE_ORDER_BLOCKED!
    # Turn 3: user says "yes, confirm" -> Genie sends Stage-2 ID -> order placed!
    script = [
        ("", [("add_to_cart", {"dish_id": pricey_dish.id, "quantity": qty})]),
        ("", [("preview_order", {})]),
        ("This order is over ₹2,000. Please confirm to proceed.", []),
        ("", [("place_order", {})]),
        ("", [("place_order", {})]),
        ("Warning: this exceeds ₹2,000. Please confirm a second time.", []),
        ("", [("place_order", {})]),
        ("Order placed after double confirmation!", []),
    ]
    agent, _fake_llm = _build_mock_agent(script)
    app.dependency_overrides[get_agent] = lambda: agent
    try:
        # Turn 1
        r1 = await client.post(
            "/api/chat",
            headers=headers,
            json={"message": f"order {qty} of {pricey_dish.name}"},
        )
        assert r1.status_code == 200
        d1 = r1.json()
        session_id = d1["session_id"]
        preview_tc = next(tc for tc in d1["tool_calls"] if tc["name"] == "preview_order")
        assert preview_tc["result"]["requires_high_value_confirm"] is True
        stage1_id = preview_tc["result"]["confirmation_id"]
        assert await db_session.scalar(select(func.count(Order.id))) == 0

        # Turn 2: first "yes" triggers /mcp Stage-1 -> Stage-2 issuance, second attempt is blocked in Turn 2.
        r2 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": session_id, "message": "yes"},
        )
        assert r2.status_code == 200
        d2 = r2.json()
        place_calls_t2 = [tc for tc in d2["tool_calls"] if tc["name"] == "place_order"]
        assert len(place_calls_t2) == 2
        assert place_calls_t2[0]["arguments"]["confirmation_id"] == stage1_id
        assert place_calls_t2[0]["result"]["ok"] is False
        assert place_calls_t2[0]["result"]["error"]["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"
        stage2_id = place_calls_t2[0]["result"]["error"]["details"]["high_value_confirmation_id"]
        assert stage2_id != stage1_id
        assert place_calls_t2[1]["result"]["error"] == "SAME_TURN_HIGH_VALUE_ORDER_BLOCKED"
        assert await db_session.scalar(select(func.count(Order.id))) == 0

        # Turn 3: second explicit confirmation uses server-issued Stage-2 ID and succeeds.
        r3 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": session_id, "message": "yes, confirm"},
        )
        assert r3.status_code == 200
        d3 = r3.json()
        place_tc_t3 = next(tc for tc in d3["tool_calls"] if tc["name"] == "place_order")
        assert place_tc_t3["arguments"]["confirmation_id"] == stage2_id
        assert place_tc_t3["result"]["ok"] is True
        assert place_tc_t3["result"]["status"] == "PLACED"
        assert await db_session.scalar(select(func.count(Order.id))) == 1
    finally:
        app.dependency_overrides.pop(get_agent, None)


@pytest.mark.asyncio
async def test_non_confirmation_turn_blocks_place_order(
    client: httpx.AsyncClient, db_session: AsyncSession, mcp_lifespan: None
) -> None:
    clear_sessions()
    await seed_database(db_session)
    dish = await _find_open_dish(db_session, veg_type="veg")

    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 1000},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    script = [
        ("", [("add_to_cart", {"dish_id": dish.id, "quantity": 1})]),
        ("", [("preview_order", {})]),
        ("Say yes to confirm.", []),
        ("", [("place_order", {})]),
        ("I didn't place it yet — please confirm first.", []),
    ]
    agent, _fake_llm = _build_mock_agent(script)
    app.dependency_overrides[get_agent] = lambda: agent
    try:
        r1 = await client.post("/api/chat", headers=headers, json={"message": "order a veg dish"})
        session_id = r1.json()["session_id"]

        r2 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": session_id, "message": "wait how spicy is it?"},
        )
        assert r2.status_code == 200
        place_tc = next(tc for tc in r2.json()["tool_calls"] if tc["name"] == "place_order")
        assert place_tc["result"]["error"] == "USER_CONFIRMATION_REQUIRED"
        assert await db_session.scalar(select(func.count(Order.id))) == 0
    finally:
        app.dependency_overrides.pop(get_agent, None)


@pytest.mark.asyncio
async def test_chat_sse_stream_events(
    client: httpx.AsyncClient, db_session: AsyncSession, mcp_lifespan: None
) -> None:
    clear_sessions()
    await seed_database(db_session)

    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    script = [
        ("", [("search_restaurants", {"city": "Bengaluru", "limit": 2})]),
        ("Found 2 great open restaurants in Bengaluru!", []),
    ]
    agent, _fake_llm = _build_mock_agent(script)
    app.dependency_overrides[get_agent] = lambda: agent
    try:
        resp = await client.post(
            "/api/chat/stream",
            headers=headers,
            json={"message": "find restaurants in Bengaluru"},
        )
        assert resp.status_code == 200
        assert "text/event-stream" in resp.headers.get("content-type", "")

        events = _parse_sse(resp.text)
        event_names = [name for name, _data in events]
        assert "tool_call" in event_names
        assert "tool_result" in event_names
        assert "token" in event_names
        assert "cart_updated" in event_names
        assert event_names[-1] == "done"

        tc_data = next(data for name, data in events if name == "tool_call")
        assert tc_data["name"] == "search_restaurants"

        tr_data = next(data for name, data in events if name == "tool_result")
        assert tr_data["name"] == "search_restaurants"
        assert tr_data["result"]["ok"] is True

        token_text = "".join(data["content"] for name, data in events if name == "token")
        assert "Bengaluru" in token_text

        done_data = next(data for name, data in events if name == "done")
        assert "session_id" in done_data
        assert "usage" in done_data
    finally:
        app.dependency_overrides.pop(get_agent, None)


def test_explicit_confirmation_detector() -> None:
    for msg in [
        "yes",
        "Yeah!",
        "yep.",
        "confirm",
        "confirm order",
        "place order",
        "place it",
        "go ahead",
        "order it",
        "haan",
        "ha",
        "kar do",
        "order kar do",
        "yes, confirm",
    ]:
        assert is_explicit_confirmation(msg) is True, f"Should confirm: {msg}"

    for msg in [
        "no",
        "cancel",
        "wait",
        "not yet",
        "something nice",
        "make it two",
        "yes?",
        "yes, make it two",
        "confirm the address first",
        "haan ek aur add karo",
    ]:
        assert is_explicit_confirmation(msg) is False, f"Should NOT confirm: {msg}"


def test_extract_explicit_budget_cap_edge_cases() -> None:
    # Ignored phrases: per-person/item, counts, ETAs, distance, ratings, spice, bare < 50
    ignored_cases = [
        "₹200 per person",
        "200 each",
        "₹150 per dish",
        "200 per head",
        "200 pp",
        "200/person",
        "200 per item",
        "under ₹200 per person",
        "max 2 dishes",
        "up to 3 items",
        "max 2",
        "under 30",
        "under 30 minutes",
        "under 30 mins",
        "within 20 min",
        "max 5 km",
        "rating 4",
        "spice under 3",
        "order 10 paneer biryanis for the office",
    ]
    for text in ignored_cases:
        assert extract_explicit_budget_cap(text) is None, f"Should ignore: {text!r}"

    # Valid explicit budget caps (English, comma-formatted, Hinglish)
    expected_cases = [
        ("under ₹300", 300),
        ("under 300", 300),
        ("under rs. 250", 250),
        ("below 200", 200),
        ("within 350", 350),
        ("less than 300", 300),
        ("up to 400", 400),
        ("upto 400", 400),
        ("max 300", 300),
        ("budget of 300", 300),
        ("budget is 300", 300),
        ("budget 300", 300),
        ("not more than 300", 300),
        ("at most 300", 300),
        ("<= 300", 300),
        ("< 300", 300),
        ("under 2,000", 2000),
        ("under ₹2,000", 2000),
        ("within ₹1,500", 1500),
        ("300 ke andar", 300),
        ("300 se kam", 300),
        ("300 tak", 300),
        ("₹300 ke andar", 300),
        ("300 rupaye ke andar", 300),
        ("300 rs tak", 300),
        ("order something spicy under 300 in 30 minutes", 300),
        ("₹200 per person, total budget under ₹1,000", 1000),
    ]
    for text, expected in expected_cases:
        assert extract_explicit_budget_cap(text) == expected, f"Failed for: {text!r}"

    assert is_budget_cap_clear_request("no budget limit") is True
    assert is_budget_cap_clear_request("ignore budget") is True
    assert is_budget_cap_clear_request("forget the budget") is True
    assert is_budget_cap_clear_request("under 300") is False


@pytest.mark.asyncio
async def test_code_enforced_explicit_budget_cap_and_auto_clear(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    mcp_lifespan: None,
) -> None:
    clear_sessions()
    await seed_database(db_session)

    rest = await db_session.scalar(
        select(Restaurant).where(Restaurant.city == "Bengaluru", Restaurant.is_open.is_(True)).order_by(Restaurant.id.asc())
    )
    assert rest is not None
    # Seed 3 deterministic veg dishes on an open Bengaluru restaurant:
    # - D_CAP_CHEAP: 110 (+ 30 fee = 140 <= 150)
    # - D_CAP_OVER:  140 (+ 30 fee = 170 > 150)
    # - D_CAP_BULK:  300 (8x = 2400 > profile budget 400 and > 2000)
    db_session.add_all(
        [
            Dish(
                id="D_CAP_CHEAP",
                restaurant_id=rest.id,
                name="Budget Fruit Custard",
                veg_type="veg",
                jain_friendly=True,
                spice_level=0,
                allergens=[],
                price=110,
                prep_minutes=10,
                rating=4.5,
            ),
            Dish(
                id="D_CAP_OVER",
                restaurant_id=rest.id,
                name="Pricey Gulab Jamun",
                veg_type="veg",
                jain_friendly=True,
                spice_level=0,
                allergens=[],
                price=140,
                prep_minutes=10,
                rating=4.5,
            ),
            Dish(
                id="D_CAP_BULK",
                restaurant_id=rest.id,
                name="Royal Veg Thali",
                veg_type="veg",
                jain_friendly=True,
                spice_level=2,
                allergens=[],
                price=300,
                prep_minutes=15,
                rating=4.7,
            ),
        ]
    )
    await db_session.commit()

    # Profile budget is 400 (must remain warning-only for large explicit orders).
    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 400},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Scenario 0: EXPLICIT_BUDGET_EXCEEDED leaves DB cart unmutated (0 CartItem rows).
    script0 = [
        ("", [("add_to_cart", {"dish_id": "D_CAP_OVER", "quantity": 1})]),
        ("That dish is ₹170 with delivery, which exceeds your ₹150 budget.", []),
    ]
    agent0, _fake0 = _build_mock_agent(script0)
    app.dependency_overrides[get_agent] = lambda: agent0
    try:
        r0 = await client.post(
            "/api/chat",
            headers=headers,
            json={"message": "dessert under 150"},
        )
        assert r0.status_code == 200
        assert r0.json()["tool_calls"][0]["result"]["error"]["code"] == "EXPLICIT_BUDGET_EXCEEDED"
        assert await db_session.scalar(select(func.count(CartItem.id))) == 0
    finally:
        app.dependency_overrides.pop(get_agent, None)

    # Scenario 1:
    # Turn 1 ("a dessert under 150"): D_CAP_OVER (140+30=170) blocked BEFORE /mcp; D_CAP_CHEAP (110+30=140) allowed -> preview
    # Turn 2 ("yes"): place_order succeeds & auto-clears sticky explicit_budget_cap
    # Turn 3 ("order 8 royal veg thalis"): explicit large order (₹2,400) exceeds old 150 cap AND profile.budget=400, must NOT be blocked!
    script = [
        ("", [("add_to_cart", {"dish_id": "D_CAP_OVER", "quantity": 1})]),
        ("", [("add_to_cart", {"dish_id": "D_CAP_CHEAP", "quantity": 1})]),
        ("", [("preview_order", {})]),
        ("Preview ready: ₹140 total. Say yes to confirm.", []),
        ("", [("place_order", {})]),
        ("Order placed!", []),
        ("", [("add_to_cart", {"dish_id": "D_CAP_BULK", "quantity": 8})]),
        ("", [("preview_order", {})]),
        ("Preview ready for ₹2,400 (exceeds ₹400 profile budget and > ₹2,000).", []),
    ]
    agent, _fake = _build_mock_agent(script)
    app.dependency_overrides[get_agent] = lambda: agent
    try:
        r1 = await client.post(
            "/api/chat",
            headers=headers,
            json={"message": "a dessert under 150"},
        )
        assert r1.status_code == 200
        d1 = r1.json()
        sid = d1["session_id"]
        add_calls = [tc for tc in d1["tool_calls"] if tc["name"] == "add_to_cart"]
        assert len(add_calls) == 2
        blocked_res = add_calls[0]["result"]
        assert blocked_res["ok"] is False
        assert blocked_res["error"]["code"] == "EXPLICIT_BUDGET_EXCEEDED"
        assert blocked_res["projected_subtotal"] == 140
        assert blocked_res["projected_delivery_fee"] == 30
        assert blocked_res["projected_total"] == 170
        assert blocked_res["explicit_budget_cap"] == 150
        assert add_calls[1]["result"]["ok"] is True
        assert d1["cart"]["total_amount"] == 140

        r2 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": sid, "message": "yes"},
        )
        assert r2.status_code == 200
        assert r2.json()["tool_calls"][0]["result"]["status"] == "PLACED"

        # Turn 3: sticky cap cleared by place_order AND profile.budget=400 does NOT block explicit 8x order.
        r3 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": sid, "message": "order 8 royal veg thalis"},
        )
        assert r3.status_code == 200
        d3 = r3.json()
        assert d3["tool_calls"][0]["result"]["ok"] is True
        assert d3["cart"]["total_amount"] == 2400
        assert d3["cart"]["exceeds_budget"] is True
    finally:
        app.dependency_overrides.pop(get_agent, None)

    # Scenario 2: cart cleared externally via REST DELETE /api/cart auto-clears sticky explicit_budget_cap
    # AND removing last item via add_to_cart(mode="set", quantity=0) clears sticky explicit_budget_cap.
    script2 = [
        ("", [("add_to_cart", {"dish_id": "D_CAP_CHEAP", "quantity": 1})]),
        ("Added cheap dessert under 150.", []),
        ("", [("add_to_cart", {"dish_id": "D_CAP_OVER", "quantity": 1})]),
        ("Added pricey dessert after external cart clear.", []),
        ("", [("add_to_cart", {"dish_id": "D_CAP_CHEAP", "quantity": 1, "replace_cart": True})]),
        ("Swapped to cheap dessert under 150.", []),
        ("", [("add_to_cart", {"dish_id": "D_CAP_CHEAP", "quantity": 0, "mode": "set"})]),
        ("Removed item, cart is now empty.", []),
        ("", [("add_to_cart", {"dish_id": "D_CAP_OVER", "quantity": 1})]),
        ("Added pricey dessert after removal cleared cart.", []),
    ]
    agent2, _fake2 = _build_mock_agent(script2)
    app.dependency_overrides[get_agent] = lambda: agent2
    try:
        s2_r1 = await client.post(
            "/api/chat",
            headers=headers,
            json={"message": "dessert under 150"},
        )
        assert s2_r1.status_code == 200
        sid2 = s2_r1.json()["session_id"]

        # Clear cart externally via REST DELETE /api/cart
        del_resp = await client.delete("/api/cart", headers=headers)
        assert del_resp.status_code == 200

        # Next turn without budget phrase should NOT still enforce the old 150 cap.
        s2_r2 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": sid2, "message": "get pricey gulab jamun"},
        )
        assert s2_r2.status_code == 200
        assert s2_r2.json()["tool_calls"][0]["result"]["ok"] is True

        # Set a fresh 150 cap, then remove the last item via add_to_cart(mode="set", quantity=0) -> auto-clears cap.
        s2_r3 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": sid2, "message": "swap to dessert under 150"},
        )
        assert s2_r3.status_code == 200

        s2_r4 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": sid2, "message": "remove it"},
        )
        assert s2_r4.status_code == 200
        assert s2_r4.json()["cart"]["items"] == []

        s2_r5 = await client.post(
            "/api/chat",
            headers=headers,
            json={"session_id": sid2, "message": "order pricey gulab jamun"},
        )
        assert s2_r5.status_code == 200
        assert s2_r5.json()["tool_calls"][0]["result"]["ok"] is True
        assert s2_r5.json()["cart"]["total_amount"] == 170
    finally:
        app.dependency_overrides.pop(get_agent, None)


@pytest.mark.asyncio
async def test_rate_limit_fast_retries_429_and_sse_error(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    mcp_lifespan: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clear_sessions()
    await seed_database(db_session)

    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}

    import asyncio as _asyncio

    real_sleep = _asyncio.sleep
    req = httpx.Request("POST", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions")
    resp_429 = httpx.Response(429, request=req)

    # 1. Always-failing RateLimitError -> verifies <= 10s retry delays, HTTP 429 on /api/chat, SSE error on /api/chat/stream.
    sleep_calls: list[float] = []

    async def _fake_sleep(seconds: float) -> None:
        sleep_calls.append(seconds)

    monkeypatch.setattr("app.agent.genie.asyncio.sleep", _fake_sleep)

    class AlwaysRateLimitedCompletions:
        async def create(self, **_kwargs: Any) -> Any:
            raise RateLimitError("rate limited", response=resp_429, body=None)

    always_429_client = SimpleNamespace(
        chat=SimpleNamespace(completions=AlwaysRateLimitedCompletions())
    )
    agent_429 = GenieAgent(
        llm_client=always_429_client,
        mcp_url="http://test/mcp",
        httpx_client_factory=_inprocess_mcp_httpx_factory,
    )
    app.dependency_overrides[get_agent] = lambda: agent_429
    try:
        assert sum(LIVE_CHAT_RETRY_DELAYS) <= 10

        r_chat = await client.post("/api/chat", headers=headers, json={"message": "hello"})
        assert r_chat.status_code == 429
        assert r_chat.headers.get("Retry-After") == "15"
        assert r_chat.json()["error"]["code"] == "LLM_RATE_LIMITED"
        assert sleep_calls == list(LIVE_CHAT_RETRY_DELAYS[1:])

        sleep_calls.clear()
        r_stream = await client.post("/api/chat/stream", headers=headers, json={"message": "hello"})
        assert r_stream.status_code == 200
        events = _parse_sse(r_stream.text)
        assert [name for name, _ in events] == ["error"]
        assert events[0][1]["code"] == "LLM_RATE_LIMITED"
        assert sleep_calls == list(LIVE_CHAT_RETRY_DELAYS[1:])
    finally:
        app.dependency_overrides.pop(get_agent, None)

    # 2. Recover after 1 RateLimitError -> usage reports latency_ms, retry_wait_ms, and net_latency_ms.
    class FailOnceCompletions:
        def __init__(self) -> None:
            self.attempts = 0

        async def create(self, **_kwargs: Any) -> Any:
            self.attempts += 1
            if self.attempts in (1, 3):
                raise RateLimitError("transient 429", response=resp_429, body=None)
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content="Here are some veg options!", tool_calls=[])
                    )
                ],
                usage=SimpleNamespace(prompt_tokens=100, completion_tokens=20),
            )

    # Use tiny real sleep so retry_wait_ms > 0 is measured deterministically.
    async def _fast_measurable_sleep(_seconds: float) -> None:
        await real_sleep(0.025)

    monkeypatch.setattr("app.agent.genie.asyncio.sleep", _fast_measurable_sleep)

    recover_agent = GenieAgent(
        llm_client=SimpleNamespace(chat=SimpleNamespace(completions=FailOnceCompletions())),
        mcp_url="http://test/mcp",
        httpx_client_factory=_inprocess_mcp_httpx_factory,
    )
    app.dependency_overrides[get_agent] = lambda: recover_agent
    try:
        r_ok = await client.post("/api/chat", headers=headers, json={"message": "hello"})
        assert r_ok.status_code == 200
        u = r_ok.json()["usage"]
        assert u["retry_wait_ms"] >= 10
        assert u["latency_ms"] >= u["retry_wait_ms"]
        assert u["net_latency_ms"] == max(0, u["latency_ms"] - u["retry_wait_ms"])

        r_ok_stream = await client.post("/api/chat/stream", headers=headers, json={"message": "hello again"})
        assert r_ok_stream.status_code == 200
        done_ev = next(data for name, data in _parse_sse(r_ok_stream.text) if name == "done")
        su = done_ev["usage"]
        assert su["retry_wait_ms"] >= 10
        assert su["latency_ms"] >= su["retry_wait_ms"]
        assert su["net_latency_ms"] == max(0, su["latency_ms"] - su["retry_wait_ms"])
    finally:
        app.dependency_overrides.pop(get_agent, None)


@pytest.mark.asyncio
async def test_repeat_preview_preserves_stage2_until_cart_mutation(
    client: httpx.AsyncClient,
    db_session: AsyncSession,
    mcp_lifespan: None,
) -> None:
    clear_sessions()
    await seed_database(db_session)
    pricey_dish = await _find_open_dish(db_session, veg_type="veg", min_price=300)
    qty = (settings.high_value_threshold // pricey_dish.price) + 1

    tok_resp = await client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Pune", "budget": 5000},
    )
    token = tok_resp.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    prof = (await client.get("/api/profile", headers=headers)).json()
    user = await db_session.get(User, UUID(prof["id"]))
    assert user is not None

    # Service-level check:
    await commerce.add_to_cart(db_session, user, pricey_dish.id, quantity=qty)
    p1 = await commerce.preview_order(db_session, user)
    assert p1["confirmation_stage"] == 1
    s1_id = p1["confirmation_id"]

    # Stage 1 -> Stage 2 issued
    with pytest.raises(commerce.GuardrailError) as exc_info:
        await commerce.place_order(db_session, user, s1_id)
    assert exc_info.value.code == "HIGH_VALUE_CONFIRMATION_REQUIRED"
    s2_id = exc_info.value.details["high_value_confirmation_id"]

    # Repeat preview_order on unchanged cart MUST reuse Stage-2 (not create Stage-1!)
    p2 = await commerce.preview_order(db_session, user)
    assert p2["confirmation_id"] == s2_id
    assert p2["confirmation_stage"] == 2

    # Mutating cart invalidates Stage-2 reuse and resets preview_order to Stage-1.
    await commerce.add_to_cart(db_session, user, pricey_dish.id, quantity=qty + 1, mode="set")
    p3 = await commerce.preview_order(db_session, user)
    assert p3["confirmation_stage"] == 1
    assert p3["confirmation_id"] != s2_id

    # Clear cart and verify full GenieAgent flow across repeat preview_order:
    await commerce.clear_cart(db_session, user)
    script = [
        ("", [("add_to_cart", {"dish_id": pricey_dish.id, "quantity": qty})]),
        ("", [("preview_order", {})]),
        ("Preview ready (>₹2,000). Confirm?", []),
        ("", [("place_order", {})]),
        ("Exceeds ₹2,000 — please confirm a second time.", []),
        ("", [("preview_order", {})]),
        ("Here is the preview again (>₹2,000). Say yes to place.", []),
        ("", [("place_order", {})]),
        ("Order placed!", []),
    ]
    agent, _fake = _build_mock_agent(script)
    app.dependency_overrides[get_agent] = lambda: agent
    try:
        r1 = await client.post("/api/chat", headers=headers, json={"message": f"order {qty} dishes"})
        sid = r1.json()["session_id"]

        r2 = await client.post("/api/chat", headers=headers, json={"session_id": sid, "message": "yes"})
        stage2_from_agent = r2.json()["tool_calls"][0]["result"]["error"]["details"]["high_value_confirmation_id"]

        # Turn 3 triggers repeat preview_order -> must keep Stage-2!
        r3 = await client.post("/api/chat", headers=headers, json={"session_id": sid, "message": "show preview again"})
        prev_again = r3.json()["tool_calls"][0]["result"]
        assert prev_again["confirmation_id"] == stage2_from_agent
        assert prev_again["confirmation_stage"] == 2
        session_state = get_or_create_session(user.id, sid)
        assert session_state.pending_confirmation_stage == 2
        assert session_state.pending_confirmation_id == stage2_from_agent

        # Turn 4 confirms -> place_order succeeds directly with Stage-2 ID!
        r4 = await client.post("/api/chat", headers=headers, json={"session_id": sid, "message": "yes, confirm"})
        assert r4.status_code == 200
        place_res = r4.json()["tool_calls"][0]["result"]
        assert place_res["ok"] is True
        assert place_res["status"] == "PLACED"
    finally:
        app.dependency_overrides.pop(get_agent, None)
