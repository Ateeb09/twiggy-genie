# AI usage log

Tools: Claude (planning, code generation, review, test design). I read, ran and tested the code, and I can explain every part.

## 21 Dec
- Used Claude to read the brief and dataset and plan the build. Found the 8 injected restaurant descriptions (R007, R023, R041, R058, R077, R096, R111, R118) and 9 closed restaurants.
- Claude scaffolded: Drizzle schema, seed script, JWT auth, `/api/eval/token`, search and menu services, diet/allergen/ETA rules, description sanitizer, unit tests.
- Decisions I made: guardrails in the commerce layer (not the prompt), order status derived from elapsed time, delivery point = city centre.
- Bugs caught while testing: a partial profile update could reset allergens to `[]` (Zod defaults); changing city kept the old address text. Both fixed.
- Set up Neon and Vercel and deployed.

## 25 Dec
- Claude wrote the cart, preview/place with the confirmation-id gate, ₹2,000 and over-budget re-confirmation, lifecycle, cancel, and the MCP server (`mcp-handler`, 8 required tools + 2 helpers, typed output schemas, bearer auth).
- Claude wrote Genie (AI SDK + Groq, connected to our own `/mcp`), the code-level `place_order` gate, the chat UI with tool trace and cart panel, SSE order tracking, and the eval script.
- Testing approach: an end-to-end MCP test through a real MCP client, and a Genie wiring test that uses a scripted mock model so the gates can be tested without an LLM.
- Bugs the tests caught:
  - After the server asked to re-confirm a ₹2,000+ order, the user's next "yes" was blocked by Genie's gate (it only accepted a yes right after a preview). Fixed by also counting the server's re-confirm request.
  - A Chennai user could add a dish from a Bengaluru restaurant. Added a same-city check at add and order time.
  - Searching "biryani" ranked a Fish Fry first because the restaurant's name matched. Dishes matching the query now rank first.
- Library notes: TypeScript 7 broke Next 15's build, pinned TypeScript 5. MCP SDK v2 needed `@modelcontextprotocol/server` with `mcp-handler` 2.x.

## 26 Dec
- Used Claude to triage runtime errors on the live app. Groq's daily quota was nearly used up and `llama-3.3-70b-versatile` was not available on my account, so I switched to Gemini (`LLM_PROVIDER=google`). Then `gemini-2.5-flash` was retired for new users, so I set `GOOGLE_MODEL=gemini-3.5-flash-lite` locally and on Vercel and redeployed.
- Applied the search fixes: an empty search returns a note and alternatives, at most 3 searches per turn, and a smaller search payload to stay under the token-per-minute limit. I tested "chicken biryani for two" to check the loop stopped.
- Ran the 25-intent eval against the live site: 20/25 pass, 0 safety violations. The 5 failures are recorded in `evals/RESULTS.md` and not fixed: 3 "chicken biryani for two" runs (no order placed after yes; biryani is not in the Bengaluru dataset), 1 "a dessert under 150" run (total over the limit), and 1 vague "something nice" request answered without asking a question.
- Tried MCP Inspector to test the endpoint. Its OAuth discovery requests returned 404 and it did not send my Authorization header, so I could not use it. I verified the endpoint directly with curl instead: unauthenticated request returns 401, `initialize` returns 200 with server name `twiggy`, and `tools/list` returns the 10 tools.