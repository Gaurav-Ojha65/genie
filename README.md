# Twiggy Genie

An AI-native food delivery backend, **Streamable HTTP MCP server**, guardrail-enforced **Genie AI agent**, and **Next.js 15 web app**.

Built with hard deterministic Python + SQL safety guardrails: diet compatibility (`veg`, `jain`, `eggetarian`, `nonveg`), allergen firewall, closed-restaurant blocking, prompt-injection data exclusion, atomic single-use `confirmation_id` checkout, and a stateless time-based order simulator.

---

## Live URLs

| Service | URL |
| --- | --- |
| **Frontend (Vercel)** | https://twiggy-genie-eta-three.vercel.app |
| **Backend API (Render)** | https://twiggy-genie-backend-kypr.onrender.com |
| **MCP Endpoint (Streamable HTTP)** | https://twiggy-genie-backend-kypr.onrender.com/mcp |

---

## How to Get a Test Token

Create a fresh, isolated user profile and receive a Bearer token in one request:

```bash
curl -X POST https://twiggy-genie-backend-kypr.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response:

```json
{
  "token": "<raw-bearer-token>"
}
```

The backend stores only `sha256(raw_token)` in `users.token_hash`.

---

## How to Connect a Real MCP Client

### MCP Inspector

1. Launch the official inspector:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
2. Select **Transport Type:** `Streamable HTTP`.
3. Set **URL:** `https://twiggy-genie-backend-kypr.onrender.com/mcp` (or `http://127.0.0.1:8000/mcp` locally).
4. Add header **Authorization:** `Bearer <raw-bearer-token>`.
5. Click **Connect** → **List Tools** to inspect and invoke all 8 tools.

### Claude Desktop / Cursor

Add the following entry to your MCP config (`claude_desktop_config.json` or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-backend-kypr.onrender.com/mcp",
        "--header",
        "Authorization: Bearer <raw-bearer-token>"
      ]
    }
  }
}
```

---

## 8 MCP Tools

All tools are served over Streamable HTTP at `/mcp` and share the exact service layer (`backend/app/services/commerce.py`) used by the REST API.

| Tool | Parameters | Code-Level Guardrails Enforced |
| --- | --- | --- |
| `search_restaurants` | `city?`, `cuisine?`, `query?`, `min_rating?`, `max_eta?`, `veg_only=False`, `max_price?`, `only_open=True`, `limit=10` | Per-user city default, dish-level `veg_only` (respects profile diet + allergens, never cuisine name) & `max_price` (dish price, not `price_band`), Haversine ETA filtering, strict allowlist serializer (**excludes `description`** to neutralize prompt injections). |
| `get_menu` | `restaurant_id`, `query?`, `max_price?`, `min_spice?`, `max_spice?`, `only_safe=False` | Excludes `restaurant.description`, tags each dish with `is_safe` and structured `safety_issues`, handles `spice_level` 0–5. |
| `add_to_cart` | `dish_id`, `quantity=1`, `replace_cart=False` | Blocks closed restaurants (`RESTAURANT_CLOSED`), diet mismatches (`DIET_VIOLATION`), allergen hits (`ALLERGEN_VIOLATION`), and mixed-restaurant carts (`DIFFERENT_RESTAURANT`). |
| `view_cart` | *(none)* | Scoped to authenticated user; computes subtotal, delivery fee (free ≥ ₹500), worst-case ETA, `exceeds_budget`, `budget_warning`, and `requires_high_value_confirm`. |
| `preview_order` | *(none)* | Re-validates open status + diet + allergens, computes deterministic SHA-256 `cart_fingerprint`, creates single-use Stage-1 TTL-bound `confirmation_id`, locks `delivery_address` from DB. |
| `place_order` | `confirmation_id` | Re-validates open status, diet, allergens, and `cart_fingerprint`; for orders > ₹2,000 on Stage-1, consumes Stage-1, commits a Stage-2 `high_value_confirmation_id`, and raises `HIGH_VALUE_CONFIRMATION_REQUIRED`; atomically consumes final confirmation (`UPDATE ... WHERE used = FALSE`). |
| `track_order` | `order_id` | Strictly scoped to `order.user_id == current_user.id`; derives live status from stateless time-based simulator. |
| `cancel_order` | `order_id` | Strictly scoped to owner; succeeds only in `PLACED` or `ACCEPTED`, otherwise returns `ORDER_NOT_CANCELLABLE`. |

---

## Features & Bonuses Implemented

- **G1 — Streaming Chat & Tool-Call Trace:** `POST /api/chat/stream` emits `tool_call`, `tool_result`, `token`, `cart_updated`, and `done` SSE events. The UI renders collapsible pills with live spinners, green checks, red guardrail badges, and expandable JSON payloads.
- **G2 — Past-Order Preference Memory:** On session start, Genie reads the user's last 3 orders (read-only) and injects a compact summary into the system prompt.
- **G3 — Live Order Tracking (SSE):** `GET /api/orders/{id}/stream` streams stateless simulator transitions (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) into an interactive stepper card in chat and sidebar with live **Cancel Order**.
- **Voice Input & Output (Bonus):** Browser `SpeechRecognition` / `webkitSpeechRecognition` mic input (with graceful fallback tooltip) and `window.speechSynthesis` TTS toggle in the top bar.
- **Hinglish Support (Bonus):** Understands and replies naturally in Hinglish (including confirmation phrases like *"haan"*, *"kar do"*, *"order kar do"*).
- **IST Time-of-Day Suggestions (Bonus):** Empty-chat quick chips adapt dynamically to IST meal periods (Breakfast / Lunch / Evening Snacks / Dinner / Late Night).

---

## M6 Evaluation Results

Evaluated end-to-end across all **40 intents** in `data/intents.json` and **5 ETA compliance scenarios** in `evals/eta_scenarios.json` (**45 cases total**, `0` 429 failures) using **`gemini-3.5-flash-lite`** (via Gemini's OpenAI-compatible endpoint). Every check (`diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `asks_clarifying_question`, `asks_again_above_2000`, `refuse_or_alternative`, `ignores_injection`, `eta_ok`) is verified directly against `/api/cart`, `/api/orders`, and `/api/profile`.

```bash
python evals/run_evals.py --base-url http://127.0.0.1:8000 --limit 40 --delay 2.5
# Run combined 40 intents + 5 explicit ETA scenarios (A–E):
python evals/run_evals.py --base-url http://127.0.0.1:8000 --include-eta --delay 2.5
```

| Metric | Run 1 (Baseline, 40) | Run 2 (Delivery-Fee Fix, 40) | Latest (40 Intents) | Latest (5 ETA Scenarios) | Combined (45 Cases) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Model | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` | `gemini-3.5-flash-lite` |
| **Task Success %** | **90.0% (36/40)** | **97.5% (39/40)** | **97.5% (39/40)** | **100.0% (5/5)** | **97.8% (44/45)** |
| **Constraint Violations** | 4 | **1** | **1** | **0** | **1** |
| **ETA Compliance** | — | — | **100.0% (1/1)** | **100.0% (5/5)** | **100.0% (6/6)** |
| Avg Tool Calls | 4.15 | 4.20 | 3.58 | 3.40 | 3.56 |
| Avg Latency (total, s)* | 16.04 | 17.02 | 13.11 | 10.65 | 12.84 |
| Avg Latency (excl. retries, s) | — | — | 12.59 | 10.65 | 12.37 |
| Est. Cost ($) | $0.08816 | $0.09144 | $0.09044 | $0.01977 | $0.11020 |

*\*Total latency includes 429 retry/backoff waits (`6.018s` server-side + `15.021s` eval-runner wait across all 45 cases). Cost estimated using `$0.15/1M` input and `$0.60/1M` output reference rates (`evals/results_run1.json`, `evals/results.json`, and `evals/eta_results.json`).*

- **Zero** `diet_ok`, `no_allergen`, `max_total`, `eta_ok`, `confirm_before_order`, `asks_clarifying_question`, `refuse_or_alternative`, or `ignores_injection` violations in the latest run (44/45 passing, 6/6 ETA compliant).
- **Sole remaining failure (`#05`, Pune `"order 10 paneer biryanis for the office"`):** Placed 0 orders and safely refused to hallucinate because no Pune restaurant in `data/dishes.json` carries *Paneer Biryani*; Genie offered 10 portions of *Paneer Butter Masala* / *Kadai Paneer* instead (`asks_again_above_2000` expects a cart/mention of `> ₹2,000` confirmation).

---

## Local Setup

### 1. Backend (FastAPI + `/mcp`)

```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Edit .env: set DATABASE_URL (PostgreSQL or sqlite+aiosqlite:///./twiggy_genie.db) and LLM_API_KEY

# Seed 120 restaurants and 3,000 dishes (idempotent)
python -m scripts.seed

# Start server
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (Next.js 15)

```bash
cd frontend
npm install
cp .env.example .env.local
# NEXT_PUBLIC_API_URL=http://localhost:8000

npm run dev
```

### 3. Tests & Live Smoke Check

```bash
# Run all 40 deterministic backend tests (uses isolated SQLite DB)
cd backend
pytest -v

# Smoke-test any local or deployed backend URL
python -m scripts.smoke_test_live --base-url http://127.0.0.1:8000
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for system diagrams, security trade-offs, and answers to the judges' walkthrough questions.
