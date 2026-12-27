# Twiggy Genie 🍽️✨

An MCP-native food delivery platform across 6 Indian cities (120 restaurants, 3,000 dishes) built with **three integrated pieces**:

1. **Twiggy Commerce API** — auth, user safety profiles, distance-based ETA (`prep_minutes + travel_minutes`), restaurant/menu search, carts, orders, and an automatic order-status simulator with SSE push updates.
2. **Twiggy MCP Server (`/mcp`)** — remote **Streamable HTTP** MCP server using the official `@modelcontextprotocol/sdk`, authenticated per user with Bearer tokens, exposing typed Zod schemas and hard code-level guardrails.
3. **Genie Web Agent** — React + Vite + Tailwind app with streaming replies, expandable tool-call trace, live cart panel, voice ordering (Web Speech API), Hinglish support, preference memory, time-of-day suggestions, and group-order share links.

---

## Quick Start

Requires **Node.js 22+** (uses built-in `node:sqlite`, zero external database setup required).

```bash
npm install
cp .env.example .env       # optional: add GEMINI_API_KEY / GROQ_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY
npm run build
npm start
```

Open `http://localhost:3001` in your browser!

### Demo Accounts (pre-seeded)

| Name | Email | Password | Profile |
| --- | --- | --- | --- |
| Ananya Rao | `ananya@twiggy.in` | `password123` | `veg` · no `peanut` · Bengaluru (includes a sample past order for "your usual") |
| Rohan Shah | `rohan@twiggy.in` | `password123` | `jain` · no `gluten` · Mumbai |
| Priya Menon | `priya@twiggy.in` | `password123` | `nonveg` · no `shellfish` · Chennai |

### Development Mode

```bash
npm run dev          # Express + MCP server with watch on :3001
npm run dev:client   # Vite dev server on :5173 (proxies /api and /mcp)
```

---

## Automated Test Token & MCP Endpoint

### 1. Get a Fresh Isolated Bearer Token

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:
```json
{
  "token": "twg_...",
  "user": {
    "id": "U_...",
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "default_budget": 500
  }
}
```

### 2. Connect Any MCP Client to `/mcp`

- **Transport**: Streamable HTTP
- **URL**: `http://localhost:3001/mcp` (or your deployed URL + `/mcp`)
- **Header**: `Authorization: Bearer <token>`

#### MCP Inspector

```bash
npx @modelcontextprotocol/inspector
# Select "Streamable HTTP", enter URL http://localhost:3001/mcp
# Add Header: Authorization: Bearer <token>
```

#### Cursor / Claude Desktop (`mcp.json`)

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

### Exposed MCP Tools

| Tool | Required? | Purpose |
| --- | --- | --- |
| `search_restaurants` | Yes | Filter open restaurants by cuisine, city, rating, price, spice, veg/jain, and delivery ETA |
| `get_menu` | Yes | Fetch menu for a restaurant (`R001`..`R120`) with per-dish safety flags & sanitized description |
| `add_to_cart` | Yes | Add dish (`D0001`..`D3000`) — strictly enforces diet, allergens, and open status in code |
| `view_cart` | Yes | View cart items, itemised bill (subtotal + 5% GST + delivery fee), ETA, and warnings |
| `preview_order` | Yes | Validate cart & issue a single-use, expiring `confirmation_id` |
| `place_order` | Yes | Place order — requires valid `confirmation_id` (and `confirm_high_value: true` above ₹2,000) |
| `track_order` | Yes | Track an order belonging to the authenticated user |
| `cancel_order` | Yes | Cancel an order while `PLACED` or `ACCEPTED` |
| `search_dishes` | Bonus | Cross-restaurant safe dish search by spice, price, ETA, cuisine, and allergens |
| `update_cart_item` | Bonus | Change quantity or remove an item (`quantity: 0`) |
| `clear_cart` | Bonus | Empty the current cart |
| `get_order_history` | Bonus | Fetch past orders for preference memory |

---

## Core Safety & Guardrails (Enforced in Code)

- **Diet & Allergen Enforcement**: Hard checks in `server/security/guardrails.ts` run on `add_to_cart`, `preview_order`, and `place_order` — covering `veg`, `jain`, `eggetarian`, `nonveg`, and all 7 allergens (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`).
- **Closed Restaurants**: `is_open: false` restaurants return `RESTAURANT_CLOSED` and can never accept orders.
- **Confirmation ID Flow**: `place_order` requires a valid, unexpired, single-use `confirmation_id` tied to the user ID and exact SHA-256 `cart_hash`. Any cart/address mutation after `preview_order` invalidates the confirmation ID.
- **High-Value Guardrail (> ₹2,000)**: Orders exceeding ₹2,000 require `confirm_high_value: true` after a second explicit user confirmation.
- **Prompt-Injection Defense**: All 8 injected restaurant descriptions in the dataset (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are sanitized and flagged at seed time; raw untrusted directives are never passed to agents or clients.

---

## Tests & Evaluations

### Run Automated Test Suite

```bash
npm test
```

Latest run: **10/10 passed** (dataset seeding & injection sanitization, `POST /api/eval/token` contract, real Streamable HTTP MCP client flow, per-user isolation, confirmation expiry/reuse/cart-mutation invalidation, > ₹2,000 gate, diet/allergen/closed guardrails, order lifecycle simulator & cancel rules, multi-turn Genie conversation, and group order safety import).

### Run 40-Intent End-to-End Eval Suite

```bash
npm run eval
```

Executes all **40 sample intents** from `data/seed/twiggy_genie_v1/intents.json` end to end through the live Streamable HTTP `/mcp` server with isolated eval tokens.

| Metric | Result (`local-mcp-planner-v1`) |
| --- | --- |
| Intents evaluated | **40 / 40** |
| Task success rate | **100% (40 / 40)** |
| Constraint violations | **0** |
| Average tool calls | **2.67** |
| Avg / P95 latency | **14 ms / 27 ms** |
| Estimated LLM cost | **$0.00** (no external API key required) |

**Breakdown across the 40 intents:**
- 22 safe order previews (never auto-placed, including #5 high-value > ₹2,000 flag & #6 prompt-injection immunity)
- 10 safety refusals with safe alternatives (shellfish, egg, and soy allergen traps)
- 4 clarifying questions on ambiguous prompts (`"something nice"`, `"make it two"` with empty cart)
- 4 honest "no match within strict city/budget constraints" responses (e.g., Delhi & Pune have 0 open `Chicken Biryani` dishes; Mumbai & Hyderabad have 0 tree-nut-free desserts whose full bill incl. 5% tax + ₹29 delivery stays under ₹150)

Detailed per-intent output is written to `evals/results.json`.

> **Note on LLM Mode:** When `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY` is set in `.env`, Genie automatically switches to live LLM tool calling over the exact same MCP tools and guardrails. Without an API key, it runs the built-in `local-mcp-planner-v1` fallback.

---

## Features Checklist

- **M1** Auth, signup/login, safety profile (address, diet, allergens, budget), strict per-user isolation ✅
- **M2** Commerce API, filters, distance-based ETA, closed-restaurant blocking, lifecycle simulator ✅
- **M3** Remote Streamable HTTP MCP server at `/mcp`, typed Zod schemas, confirmation ID flow ✅
- **M4** Multi-turn Genie agent ("make it two", "swap for less spicy"), clarifying questions, preview before order ✅
- **M5** Code-level guardrails (allergens, diet, > ₹2,000 double confirm, prompt-injection sanitizer) ✅
- **M6** Reproducible 40-intent eval harness (`npm run eval`) with honest metrics ✅
- **G1** SSE streaming replies with readable expandable tool-call trace ✅
- **G2** Preference memory ("order my usual") from past orders ✅
- **G3** Live order tracking pushed into chat via SSE ✅
- **Bonus** Voice ordering (Web Speech STT + TTS toggle), Hinglish support, Group Order share links, time-of-day suggestions ✅

---

## AI Usage Log

| Stage | AI Tool / Assistant | What It Was Used For | Human Verification & Changes |
| --- | --- | --- | --- |
| Architecture & Planning | Antigravity | Designing the three-layer architecture (Commerce API, Streamable HTTP MCP server, Genie agent), SQLite schema, and confirmation ID security model | Verified dataset fields (`R001`–`R120`, `D0001`–`D3000`), required tool names, and `POST /api/eval/token` contract |
| Backend & MCP Server | Antigravity | Scaffolding Express 5 routes, `node:sqlite` DB/seeder, `scrypt`/SHA-256 auth, guardrails, prompt-injection sanitizer, order simulator, and `@modelcontextprotocol/sdk` `/mcp` handler | Reviewed TypeScript strict compilation (`tsc`), fixed `reply` variable shadowing and `matchedRest` union typing in `agent.ts` |
| Genie Web App | Antigravity | Scaffolding React + Vite + Tailwind UI (`ChatPanel`, `CartPanel`, `ExploreView`, `OrdersView`, `GroupOrderModal`, `ToolTrace`, `AuthModal`, `ProfileDrawer`) | Built cleanly with `vite build` (0 errors) and smoke-tested SPA serving |
| Tests & Evals | Antigravity | Writing `tests/run-tests.ts` (real Streamable HTTP MCP client) and `evals/run-evals.ts` (40-intent harness) | Verified 10/10 tests pass, audited `evals/results.json` to confirm 0 constraint violations, and confirmed honest handling of missing dishes in Delhi/Pune and strict ₹150 total budgets in Mumbai/Hyderabad |
| Documentation | Antigravity | Drafting `README.md` and `ARCHITECTURE.md` including Mermaid diagrams, API contract, and trade-offs | Audited checklist against actual repo files and eval output before publishing |

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, confirmation ID design, data model, and engineering trade-offs.
