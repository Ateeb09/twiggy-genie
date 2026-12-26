# Twiggy Genie

Order food from any AI assistant, over MCP. One Next.js app with three pieces:

1. **Twiggy Commerce API** (`/api/*`): restaurants, menus, carts, orders, order-status simulator.
2. **Twiggy MCP server** (`/mcp`): remote Streamable HTTP, one bearer token per user.
3. **Genie** (`/`): Twiggy's own web agent. Streaming chat, visible tool calls, live cart panel. It connects to the same `/mcp` server as any other client.

**Live:** https://twiggy-genie-six.vercel.app · **MCP:** `https://twiggy-genie-six.vercel.app/mcp`

## Feature status

| Req | Status | Where |
|---|---|---|
| M1 Auth and profile | ✅ Signup/login (bcrypt + JWT), profile with diet, allergens, budget, city, address. Every cart and order belongs to one user. | `src/lib/auth.ts`, `src/services/users.ts` |
| M2 Commerce API | ✅ Search (cuisine, veg, price, rating, spice, ETA), menus, carts, orders, lifecycle PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Closed restaurants can't take orders. | `src/services/*`, `src/lib/lifecycle.ts` |
| M3 MCP server | ✅ Typed input and output schemas, per-user bearer auth. `place_order` never succeeds without a valid, unexpired, unused confirmation id for this exact cart. Tested with a real MCP client. | `src/mcp/tools.ts`, `src/app/mcp/route.ts` |
| M4 Genie agent | ✅ Natural-language ordering, multi-turn edits, one clarifying question when ambiguous, always previews and waits for "yes". | `src/agent/genie.ts`, `src/app/api/chat/route.ts` |
| M5 Guardrails in code | ✅ Allergen, diet, closed-restaurant and city checks at add and at order time; ₹2,000 and over-budget re-confirmation; delivery address only from profile; injected descriptions stripped and labelled untrusted; Genie blocks `place_order` in code until the user says yes. | `src/lib/rules.ts`, `src/lib/sanitize.ts`, `src/services/orders.ts`, `src/agent/genie.ts` |
| M6 Evals | ✅ Script runs intents end to end and reports task success, violations, avg tool calls, latency, cost. Latest run: 20/25 pass, 0 violations. | `scripts/eval.ts`, [`evals/RESULTS.md`](evals/RESULTS.md) |
| G1 Streaming + tool trace | ✅ Each tool call shows in the chat with its input and output. | `src/app/genie-app.tsx` |
| G2 Preference memory | ✅ Recent orders go into Genie's context so it can offer "your usual from …". | `systemPrompt()` |
| G3 Live tracking | ✅ Order status pushed over Server-Sent Events into the side panel. | `src/app/api/orders/[id]/stream` |
| Bonus: Hinglish | ✅ Genie replies in English, Hindi or Hinglish, matching the user. | `systemPrompt()` |

## Known gaps

- **Chicken biryani in Bengaluru:** not in the dataset for Bengaluru, so Genie offers alternatives instead of ordering. In the eval, 3 "chicken biryani for two" runs did not place an order after yes.
- **Budget on desserts:** "a dessert under 150" sometimes returns a total above the limit (1 eval failure).
- **Vague requests:** "something nice" is answered with a pick instead of a clarifying question (1 eval failure).

## Test logins

Create your own on the home page, or use a test token (below). Each `/api/eval/token` call creates a fresh user.

## Get a test token (MCP bearer)

```bash
curl -X POST https://twiggy-genie-six.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"..."}
```

On Windows PowerShell, use:

```powershell
Invoke-RestMethod -Method Post -Uri https://twiggy-genie-six.vercel.app/api/eval/token -ContentType "application/json" -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

`diet` is one of `veg`, `jain`, `eggetarian`, `nonveg`. Cities: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.

## Connect an MCP client

**Verify with curl** (works without any client):

```bash
curl -i -X POST https://twiggy-genie-six.vercel.app/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
```

Without a token the endpoint returns `401`. With a valid token, `initialize` returns `200` and server name `twiggy`. `tools/list` returns the 10 tools listed below.

**Claude Desktop and Cursor configs below are not yet tested.**

**Claude Desktop** (`claude_desktop_config.json`, via `mcp-remote`):

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-six.vercel.app/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <token>" }
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-six.vercel.app/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

## MCP tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants in the user's city with dishes safe for their diet and allergens. Filters: `query, cuisine, max_price, min_rating, max_eta_minutes, min_spice, max_spice` |
| `get_menu` | Full menu; each dish has `safe_for_you` and `unsafe_reasons` |
| `add_to_cart` | Refused in code for allergens, diet, closed or other-city restaurants. One restaurant per cart |
| `view_cart` | Items, subtotal, ETA, budget |
| `preview_order` | Prices the cart, returns `confirmation_id` (10 min, single use, bound to this cart) |
| `place_order` | Needs `confirmation_id`; plus `confirm_high_value` above ₹2,000 and `confirm_over_budget` above the profile budget |
| `track_order` | Status of an order (default: latest) |
| `cancel_order` | Allowed until the kitchen starts preparing |
| `update_cart_item`, `clear_cart` | Extra helpers for multi-turn edits ("make it two", "swap the paneer") |

## Setup

```bash
npm install
cp .env.example .env      # DATABASE_URL (Neon pooled), JWT_SECRET, LLM_PROVIDER, GROQ_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY
npm run db:push           # create tables
npm run db:seed           # 120 restaurants + 3,000 dishes from data/
npm run dev               # http://localhost:3000
```

**LLM provider:** set `LLM_PROVIDER=groq` (default) or `LLM_PROVIDER=google`. For Gemini, set `GOOGLE_GENERATIVE_AI_API_KEY` and `GOOGLE_MODEL=gemini-3.5-flash-lite`. The same variables must be set on Vercel.

## Tests

```bash
npm test                                   # unit: diet/allergen rules, injection sanitizer, ETA, lifecycle, yes-detection, gates
BASE_URL=http://localhost:3000 npm run test:mcp     # 36 end-to-end checks through a real MCP client
BASE_URL=http://localhost:3000 npm run test:genie   # Genie's gates with a scripted mock model (no LLM needed)
BASE_URL=https://twiggy-genie-six.vercel.app npm run eval   # M6 evals (25 intents; --all for 40), uses the provider in .env
```

## Eval results

See [`evals/RESULTS.md`](evals/RESULTS.md) (generated by `npm run eval`).

## Docs

- [ARCHITECTURE.md](./ARCHITECTURE.md): diagram, data model, trade-offs
- [AI_USAGE.md](./AI_USAGE.md): how AI tools were used