# AI usage log

Tools: Claude (planning, scaffolding, code review). Every line was read, run and tested by me.

## Day 1 — 21 Dec
- Used Claude to read the brief and dataset and plan the build. Found the 8 injected restaurant descriptions (R007, R023, R041, R058, R077, R096, R111, R118) and 9 closed restaurants.
- Claude scaffolded: Drizzle schema, seed script, JWT auth, `/api/eval/token`, search and menu services, diet/allergen/ETA rules, description sanitizer, unit tests.
- Decisions I made: guardrails live in the commerce layer (not the prompt) so they also protect Claude Desktop and the hidden tests; order status derived from elapsed time instead of a background job; delivery point = city centre (no geocoding).
- Bugs caught while testing: a partial profile update could reset allergens to `[]` (Zod defaults inside `.partial()`), fixed with a separate update schema; changing city kept the old address text, fixed.
