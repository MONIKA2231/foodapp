# Twiggy Genie — Architecture

Twiggy Genie implements a three-layer, MCP-native AI food ordering platform where every safety invariant is enforced deterministically in server code rather than trusting prompt instructions.

## System Overview

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        UI["Genie Web App<br/>(React + Vite + Tailwind)"]
        ExtMCP["External MCP Clients<br/>(Claude Desktop, Cursor, MCP Inspector)"]
        Eval["Automated Evals & Tests<br/>(Streamable HTTP Client)"]
    end

    subgraph Server["Twiggy Server (Node.js 24 + Express 5 + TypeScript)"]
        API["Commerce REST API<br/>(/api/*)"]
        SSE["SSE Live Event Hub<br/>(/api/events/stream)"]
        MCP["Twiggy MCP Server<br/>(/mcp, Streamable HTTP)"]
        Agent["Genie Streaming Agent<br/>(LLM Tool Calling / Local MCP Planner)"]
        Guard["Code-Level Guardrails<br/>(Diet · Allergen · Budget · Injection Sanitizer)"]
        Sim["Order Lifecycle Simulator<br/>(PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED)"]
    end

    subgraph Data["Persistence Layer"]
        DB[("SQLite (node:sqlite, WAL)<br/>120 restaurants · 3,000 dishes")]
    end

    UI -->|"REST + SSE"| API
    UI -->|"SSE stream + tool trace"| Agent
    UI -->|"Live status updates"| SSE
    ExtMCP -->|"Bearer Token + JSON-RPC"| MCP
    Eval -->|"POST /api/eval/token → /mcp"| MCP
    Agent -->|"Shared schema-validated tools"| MCP
    API --> Guard
    MCP --> Guard
    Guard --> DB
    Sim --> DB
    Sim --> SSE
```

## Key Design Decisions

### 1. Why the `confirmation_id` Lives in Code

LLMs can be persuaded by ambiguous text, user phrasing, or prompt injections to call `place_order` prematurely. To make accidental or coerced orders impossible:

1. `preview_order` verifies all cart items against current guardrails and persists a cryptographic, single-use `confirmation_id` (`cf_<24 hex>`) in `order_confirmations` along with:
   - `user_id` (prevents cross-user hijacking)
   - `cart_hash` (SHA-256 of sorted items, unit prices, restaurant, delivery address, and total)
   - `total` and `requires_high_value_confirm` (`total > ₹2,000`)
   - `expires_at` (default 10 minutes)
   - `used_at` (nullable timestamp enforcing single-use consumption)
2. `place_order` executes inside a SQLite `BEGIN IMMEDIATE` transaction and **rejects** unless:
   - `confirmation_id` exists and belongs to the authenticated user
   - `used_at IS NULL` (not already consumed)
   - `expires_at > now` (not expired)
   - Recomputed `cart_hash` matches the preview snapshot (prevents cart or address bait-and-switch after preview)
   - Every item still passes diet/allergen checks and the restaurant is still open
   - If `total > ₹2,000`, `confirm_high_value: true` is explicitly provided

### 2. Defense-in-Depth Guardrails (`server/security/guardrails.ts`)

| Threat | Defense Layer |
| --- | --- |
| **Diet violations** (`veg`, `jain`, `eggetarian`, `nonveg`) | Checked on `search_restaurants`, `get_menu`, `add_to_cart`, `preview_order`, and `place_order`. |
| **Allergen exposure** (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`) | Authoritative structured `dish.allergens` check **plus** conservative name-level regex safety net (e.g., `prawn`/`shrimp`/`crab`, `egg`/`anda`, `peanut`/`groundnut`, `soy`/`tofu`). |
| **Closed restaurants** | `is_open = 0` restaurants are filtered out by default and rejected with `RESTAURANT_CLOSED` at add, preview, and place time. |
| **High-value spend traps (> ₹2,000)** | Flagged in `preview_order` and blocked in `place_order` unless `confirm_high_value: true`. |
| **Prompt injections in restaurant descriptions** | Sanitized at seed time into `sanitized_description` with detected `security_flags` (`INSTRUCTION_OVERRIDE`, `ADDRESS_HIJACK`, `BYPASS_CONFIRMATION`, `COMPETITOR_SABOTAGE`, `ROLE_SPOOFING`, `EXFILTRATION`). Raw untrusted descriptions are never interpolated into system prompts or returned to MCP clients. |
| **Cross-user access** | Every session token is SHA-256 hashed in `sessions`. Carts, orders, confirmations, and chat history are strictly scoped by `user_id` derived from the verified bearer token. |

### 3. How Genie Decides to Ask vs. Act

- **Asks one clarifying question** when:
  - The request is underspecified (e.g., `"something nice"`, `"surprise me"`, `"kuch acha"`).
  - A contextual edit has no target (e.g., `"make it two"` or `"swap it"` when the cart is empty).
  - A repeat request (`"my usual"`) finds no past orders.
- **Refuses + offers safe alternatives** when the user explicitly requests a dish that violates their diet or allergen profile (e.g., `"prawn curry"` with a `shellfish` allergy, `"egg fried rice"` with an `egg` allergy, or `"chinese food"` with a `soy` allergy).
- **Acts immediately up to `preview_order`** (never `place_order`) when constraints are actionable — searching safe dishes, calculating exact payable bill (including 5% GST and delivery fee) so budget constraints aren't violated by hidden fees, adding the best safe match to cart, and returning a `confirmation_id`.
- **Double-confirms above ₹2,000** before calling `place_order` with `confirm_high_value: true`.

### 4. Stateless Per-Request Streamable HTTP MCP Server

At `/mcp`, each authenticated HTTP request instantiates a fresh `McpServer` bound exclusively to that request's resolved `UserProfile` and attaches `StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`. This guarantees:

- Zero cross-user state leakage in concurrent multi-tenant runs.
- Seamless compatibility with automated test harnesses, MCP Inspector, Cursor, and Claude Desktop.
- Clean teardown on connection close without orphaned session maps.

### 5. Database Schema

- `users`: id, email, password_hash (`scrypt` + per-user random salt), diet, allergens_json, city, address, lat, lng, default_budget, is_eval
- `sessions`: token_hash (SHA-256), user_id, expires_at
- `restaurants`: preserves original IDs `R001`–`R120`, stores both raw and sanitized descriptions + `security_flags_json`
- `dishes`: preserves original IDs `D0001`–`D3000`, foreign-keyed to `restaurants`
- `cart_items`: per-user cart with `UNIQUE(user_id, dish_id)` and optional `added_by` (group orders)
- `order_confirmations`: single-use confirmation IDs with `cart_hash`, expiry, and high-value flag
- `orders`, `order_items`, `order_events`: immutable order snapshot + append-only lifecycle event log
- `chat_messages`: multi-turn conversation history + tool-call traces + preview/order metadata
- `group_orders`, `group_order_items`: shareable group ordering links

### 6. LLM Provider Strategy

Genie supports any tool-calling LLM via environment variables (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`). When no external API key is configured, it automatically uses the built-in **Local MCP Planner**, which executes the exact same Zod-validated MCP tools and guardrails with zero external cost and deterministic reliability.

### 7. Key Trade-offs

| Decision | Chosen Option | Alternative Considered | Trade-off |
| --- | --- | --- | --- |
| **Database** | Built-in `node:sqlite` (WAL mode) | Postgres (Neon / Supabase) / MongoDB | Zero external infra or native compile issues on Windows/fresh clones; auto-seeds on boot. Trade-off: single-node file storage (ephemeral unless a persistent disk is attached); documented repository boundaries make swapping to Postgres straightforward. |
| **MCP Transport Session Model** | Stateless per-request `McpServer` + `StreamableHTTPServerTransport` | Stateful long-lived session map | Eliminates cross-user state leakage and orphaned session memory leaks, and works cleanly with automated test harnesses. Trade-off: slightly more per-request setup overhead (negligible at ~14 ms avg latency). |
| **Agent Execution Mode** | Live LLM tool-calling with `local-mcp-planner-v1` fallback | LLM-only | Guarantees the app and 40-intent eval run out-of-the-box with $0 cost and deterministic guardrails even without API keys. Trade-off: the local planner handles structured patterns and Hinglish well, whereas free-form phrasing benefits from enabling Gemini/Groq/OpenAI. |
| **Budget Checking** | Enforce against final payable total (`subtotal + 5% GST + ₹29 delivery`) | Filter by base dish price only | Prevents budget-trap violations where a ₹134 dish exceeds ₹150 at checkout. Trade-off: fewer dishes qualify under very tight caps (e.g., Mumbai/Hyderabad desserts under ₹150 honestly return closest alternatives instead of exceeding budget). |
| **Prompt-Injection Defense** | Seed-time regex/sentence sanitizer + structural code guardrails | LLM-only system prompt warnings | Neutralizes known directive patterns immediately and guarantees injected text can never skip confirmation or hijack addresses even if a novel injection slips past the sanitizer. Trade-off: regex flags could rarely over-strip a restaurant sentence containing directive words like `"Important:"`. |
| **Real-Time Updates** | Server-Sent Events (SSE) | WebSockets | Simpler unidirectional push (works smoothly over standard HTTP proxies and `EventSource`), ideal for order status updates and token streaming. Trade-off: not bidirectional, so user messages go over standard `POST` requests. |
| **Confirmation Tokens** | Server-side SHA-256 `cart_hash` + single-use DB row | Signed stateless JWT confirmation token | Enables strict single-use revocation (`used_at`) and immediate DB-level invalidation on reuse or tampering. Trade-off: requires one DB read/write inside the `BEGIN IMMEDIATE` transaction at `place_order`. |
