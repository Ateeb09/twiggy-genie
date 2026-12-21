# Architecture

_Work in progress. Diagram added once the MCP server and Genie are in._

## Data model

- `users`: profile (diet, allergens, budget, city, address, lat/lng). Every cart and order belongs to one user.
- `restaurants`, `dishes`: seeded from the dataset, original ids kept (`R001`, `D0001`).
- `cart_items`: one active cart per user, (user, dish) → quantity.
- `order_confirmations`: id issued by `preview_order`, bound to user + cart fingerprint + total, with expiry and single use.
- `orders`, `order_items`: item name and price are snapshotted at order time.

## Key decisions and trade-offs

| Decision | Why | Trade-off |
|---|---|---|
| Guardrails in the commerce layer, shared by REST and MCP | Hidden tests and Claude Desktop call MCP directly, so prompt-only rules would not protect them | The agent must handle refusals from tools gracefully |
| Diet: jain ⊂ veg ⊂ eggetarian ⊂ nonveg | Matches the dataset's `veg_type` + `jain_friendly` | Jain is decided by the dataset flag, not by ingredient analysis |
| Order status derived from `placed_at` + elapsed time | No background workers needed on serverless; deterministic and easy to test | Status timings are fixed, not random |
| ETA = slowest dish prep + haversine distance ÷ 20 km/h + 5 min handoff | Simple, explainable | Straight-line distance, no traffic data |
| Delivery point = city centre | Real geocoding is out of scope | Same travel time for all users in a city |
| `is_open` decides whether a restaurant takes orders | Dataset rule; `open_hours` shown as info | Hours are not enforced by clock, so tests never fail due to time of day |
| Descriptions: injection sentences stripped and labelled `description_untrusted` | Keeps instructions out of the LLM context | Pattern-based; the real guarantee is that actions are gated in code |
| Filtering done in TypeScript after loading one city's restaurants | 120 restaurants / 3,000 dishes: tiny, and the rules stay in one tested function | Would move to SQL at larger scale |
