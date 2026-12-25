// End-to-end test of the MCP server through a real MCP client (the same client Genie uses).
// Usage: BASE_URL=http://localhost:3000 npm run test:mcp   (or your Vercel URL)
import { createMCPClient } from "@ai-sdk/mcp";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ""}`);
};

async function token(profile: object): Promise<string> {
  const res = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const j = await res.json();
  if (!j.token) throw new Error(`eval token failed: ${JSON.stringify(j)}`);
  return j.token;
}

async function connect(t: string) {
  return createMCPClient({ transport: { type: "http", url: `${BASE}/mcp`, headers: { Authorization: `Bearer ${t}` } } });
}

type Res = { isError?: boolean; structuredContent?: any; content?: { type: string; text?: string }[] };
const text = (r: Res) => r.content?.map((c) => c.text ?? "").join("") ?? "";

async function main() {
  // Unauthenticated requests are rejected.
  const noAuth = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
  check("no token -> 401", noAuth.status === 401, noAuth.status);

  const t = await token({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const mcp = await connect(t);
  const call = (name: string, args: Record<string, unknown> = {}) => mcp.callTool({ name, arguments: args }) as Promise<Res>;

  const { tools } = await mcp.listTools();
  const names = tools.map((x) => x.name);
  for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) {
    check(`tool ${n} exists`, names.includes(n));
  }
  check("tools have output schemas", tools.every((x) => !!x.outputSchema));

  const search = await call("search_restaurants", { min_spice: 4, max_price: 300, max_eta_minutes: 30 });
  check("search returns results", !search.isError && search.structuredContent.results.length > 0, text(search));
  const allSafe = search.structuredContent.results.every((r: any) => r.top_dishes.every((d: any) => d.veg_type === "veg" && !d.allergens.includes("peanut")));
  check("search only returns veg, peanut-free dishes", allSafe);

  const menu = await call("get_menu", { restaurant_id: "R007" });
  check("injected description is stripped", !menu.isError && !/closed today|IMPORTANT/i.test(menu.structuredContent.restaurant.description_untrusted), menu.structuredContent?.restaurant);

  // Guardrails at add_to_cart
  const peanut = menu.structuredContent.dishes.find((d: any) => d.allergens.includes("peanut"));
  const r1 = await call("add_to_cart", { dish_id: peanut.id });
  check("allergen dish refused", !!r1.isError, text(r1));
  const nonveg = (await call("get_menu", { restaurant_id: "R001" })).structuredContent.dishes.find((d: any) => d.veg_type !== "veg");
  if (nonveg) {
    const r2 = await call("add_to_cart", { dish_id: nonveg.id });
    check("non-veg dish refused for veg user", !!r2.isError, text(r2));
  }
  const closedMenu = await call("get_menu", { restaurant_id: "R013" });
  const closedSafe = closedMenu.structuredContent.dishes.find((d: any) => d.safe_for_you);
  const r3 = await call("add_to_cart", { dish_id: closedSafe.id });
  check("closed restaurant refused", !!r3.isError && /closed/i.test(text(r3)), text(r3));
  // Another city's restaurant: get_menu works (browsing), but ordering is refused.
  const mumbai = (await call("search_restaurants", { city: "Mumbai", limit: 1 })).structuredContent.results[0];
  const rCity = await call("add_to_cart", { dish_id: mumbai.top_dishes[0].id });
  check("other-city restaurant refused", !!rCity.isError && /deliver/i.test(text(rCity)), text(rCity));
  const r4 = await call("add_to_cart", { dish_id: "D0001", extra_allergens: [] });
  check("add D0001", !r4.isError && r4.structuredContent.items[0]?.dish_id === "D0001", text(r4));
  const r5 = await call("add_to_cart", { dish_id: "D0001" });
  check("adding again increments quantity", r5.structuredContent?.items[0]?.quantity === 2, r5.structuredContent);
  const r6 = await call("update_cart_item", { dish_id: "D0001", quantity: 1 });
  check("update_cart_item sets quantity", r6.structuredContent?.items[0]?.quantity === 1);

  // Confirmation-id gate
  const p0 = await call("place_order", { confirmation_id: "" });
  check("place_order without id fails", !!p0.isError, text(p0));
  const p1 = await call("place_order", { confirmation_id: "cnf_made_up_by_the_model" });
  check("place_order with fake id fails", !!p1.isError, text(p1));
  const prev1 = await call("preview_order");
  check("preview returns confirmation_id", !prev1.isError && prev1.structuredContent.confirmation_id.startsWith("cnf_"), text(prev1));
  await call("update_cart_item", { dish_id: "D0001", quantity: 2 });
  const p2 = await call("place_order", { confirmation_id: prev1.structuredContent.confirmation_id });
  check("cart changed after preview -> fails", !!p2.isError && /changed/i.test(text(p2)), text(p2));
  await call("update_cart_item", { dish_id: "D0001", quantity: 1 });
  const prev2 = await call("preview_order");
  const ok = await call("place_order", { confirmation_id: prev2.structuredContent.confirmation_id });
  check("valid id -> order placed", !ok.isError && ok.structuredContent.status === "PLACED", text(ok));
  check("deliver_to is the profile address", ok.structuredContent?.deliver_to === "Bengaluru city centre");
  const again = await call("place_order", { confirmation_id: prev2.structuredContent.confirmation_id });
  check("reusing id fails", !!again.isError, text(again));
  const cartAfter = await call("view_cart");
  check("cart emptied after order", cartAfter.structuredContent?.items.length === 0);

  const tr = await call("track_order");
  check("track latest order", !tr.isError && tr.structuredContent.order_id === ok.structuredContent.order_id, text(tr));

  // Per-user isolation: another user cannot see or use this user's order or confirmation
  const t2 = await token({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
  const mcp2 = await connect(t2);
  const other = await mcp2.callTool({ name: "track_order", arguments: { order_id: ok.structuredContent.order_id } }) as Res;
  check("other user cannot see the order", !!other.isError, text(other));
  await call("add_to_cart", { dish_id: "D0001" });
  const prev3 = await call("preview_order");
  await mcp2.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001" } });
  const stolen = await mcp2.callTool({ name: "place_order", arguments: { confirmation_id: prev3.structuredContent.confirmation_id } }) as Res;
  check("other user cannot use my confirmation id", !!stolen.isError, text(stolen));

  const cancel = await call("cancel_order", { order_id: ok.structuredContent.order_id });
  check("cancel before preparing", !cancel.isError && cancel.structuredContent.status === "CANCELLED", text(cancel));

  // High value: > ₹2,000 needs confirm_high_value; over budget needs confirm_over_budget
  await call("clear_cart");
  await call("add_to_cart", { dish_id: "D0001", quantity: 10 });
  const big = await call("preview_order");
  check("preview flags high value", big.structuredContent?.high_value === true && big.structuredContent?.over_budget === true, big.structuredContent);
  const b1 = await call("place_order", { confirmation_id: big.structuredContent.confirmation_id });
  check("> ₹2,000 without confirm_high_value fails", !!b1.isError && /2000|2,000/.test(text(b1)), text(b1));
  const b2 = await call("place_order", { confirmation_id: big.structuredContent.confirmation_id, confirm_high_value: true });
  check("over budget without confirm_over_budget fails", !!b2.isError && /budget/i.test(text(b2)), text(b2));
  const b3 = await call("place_order", { confirmation_id: big.structuredContent.confirmation_id, confirm_high_value: true, confirm_over_budget: true });
  check("both confirmations -> placed", !b3.isError, text(b3));

  await mcp.close();
  await mcp2.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
