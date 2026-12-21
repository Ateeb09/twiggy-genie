# Twiggy Genie

Order food from any AI assistant, over MCP. Three pieces in one Next.js app:

1. **Twiggy Commerce API** (`/api/*`): restaurants, menus, carts, orders, order-status simulator.
2. **Twiggy MCP server** (`/mcp`): Streamable HTTP, bearer token per user. *(Day 2)*
3. **Genie** (`/`): Twiggy's own web agent on the same MCP tools. *(Day 3)*

**Live:** https://twiggy-genie-six.vercel.app/

## Feature status

| Req | Status |
|---|---|
| M1 Auth and profile | ✅ signup, login, profile (diet, allergens, budget, city/address) |
| M2 Commerce API | 🟡 search with filters + ETA, menus done; carts, orders, lifecycle next |
| M3 MCP server | ⏳ |
| M4 Genie agent | ⏳ |
| M5 Guardrails in code | 🟡 diet/allergen rules + description sanitizing done; enforced at cart/order next |
| M6 Evals | ⏳ |

## Setup

```bash
npm install
cp .env.example .env      # fill DATABASE_URL (Neon pooled URL) and JWT_SECRET
npm run db:push           # create tables
npm run db:seed           # load 120 restaurants + 3,000 dishes from data/
npm run dev               # http://localhost:3000
npm test                  # unit tests for diet/allergen/ETA/injection rules
```

## Get a test token

```bash
curl -X POST https://<your-app>/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"..."}  use as:  Authorization: Bearer <token>
```

Diet is one of `veg`, `jain`, `eggetarian`, `nonveg`. Each call creates a fresh user.

## API (so far)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/signup` | email, password, diet, allergens, budget, city, address |
| POST | `/api/auth/login` | returns token + sets cookie |
| POST | `/api/auth/logout` | |
| GET / PATCH | `/api/me` | profile |
| POST | `/api/eval/token` | test contract |
| GET | `/api/restaurants` | `query, city, cuisine, max_price, min_rating, max_eta_minutes, min_spice, max_spice, include_closed, limit` |
| GET | `/api/restaurants/:id/menu` | every dish marked `safe_for_you` with reasons |

## AI usage log

See [AI_USAGE.md](./AI_USAGE.md).
