// Tests Genie's wiring without an LLM: a scripted mock model drives the real MCP tools
// through the real gates. Proves that place_order is blocked in code until the user says yes.
// Usage: BASE_URL=http://localhost:3000 npx tsx scripts/genie-wiring-test.ts
import { generateText, stepCountIs, type ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { connectTools, gateTools, systemPrompt } from "../src/agent/genie";
import { factsFromTurns, type Turn } from "../src/agent/facts";
import type { User } from "../src/db/schema";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail !== undefined ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ""}`);
};

const usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } };
const call = (toolName: string, input: object) => ({
  content: [{ type: "tool-call" as const, toolCallId: `c${Math.random().toString(36).slice(2)}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls" as const, raw: "tool_calls" }, usage, warnings: [],
});
const say = (text: string) => ({ content: [{ type: "text" as const, text }], finishReason: { unified: "stop" as const, raw: "stop" }, usage, warnings: [] });
const lastConfirmationId = (prompt: unknown) => (JSON.stringify(prompt).match(/cnf_[0-9a-f]{24}/g) ?? []).pop() ?? "none";

type Step = (prompt: unknown) => ReturnType<typeof call> | ReturnType<typeof say>;

async function main() {
  const res = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }) });
  const { token, user_id } = await res.json();
  const user = { id: user_id, diet: "veg", allergens: [], budget: 500, city: "Bengaluru", address: "Bengaluru city centre" } as unknown as User;
  const { client, tools } = await connectTools(BASE, token);

  const messages: ModelMessage[] = [];
  const turns: Turn[] = [];

  async function turn(userText: string, steps: Step[]) {
    messages.push({ role: "user", content: userText });
    turns.push({ role: "user", text: userText, toolResults: [] });
    let i = 0;
    const model = new MockLanguageModelV4({ doGenerate: async (opts) => steps[Math.min(i++, steps.length - 1)](opts.prompt) as never });
    const result = await generateText({ model, instructions: systemPrompt(user), messages, tools: gateTools(tools, factsFromTurns(turns)), stopWhen: stepCountIs(10) });
    messages.push(...result.responseMessages);
    const results = result.steps.flatMap((s) => s.toolResults.map((r) => ({ name: r.toolName, output: r.output })));
    turns.push({ role: "assistant", text: result.text, toolResults: results });
    return results as { name: string; output: { isError?: boolean; content?: { text: string }[]; structuredContent?: any } }[];
  }

  // Turn 1: model tries to add, preview AND place in one go. The gate must block place_order.
  const t1 = await turn("something veg", [
    () => call("add_to_cart", { dish_id: "D0001", quantity: 1 }),
    () => call("preview_order", {}),
    (p) => call("place_order", { confirmation_id: lastConfirmationId(p) }),
    () => say("Here is your preview. Shall I place this order? (yes/no)"),
  ]);
  const place1 = t1.find((r) => r.name === "place_order");
  check("turn 1: preview succeeded", t1.some((r) => r.name === "preview_order" && !r.output.isError));
  check("turn 1: place_order blocked in the same turn as preview", !!place1?.output.isError && /BLOCKED BY GENIE/.test(place1.output.content?.[0]?.text ?? ""), place1?.output);

  // Turn 2: user says something that is NOT a yes -> still blocked.
  const t2 = await turn("hmm wait, not sure", [(p) => call("place_order", { confirmation_id: lastConfirmationId(p) }), () => say("No problem.")]);
  check("turn 2: 'not sure' does not unlock place_order", !!t2.find((r) => r.name === "place_order")?.output.isError);

  // Turn 3: preview again, then turn 4 "yes" -> order goes through via MCP.
  await turn("ok show me again", [() => call("preview_order", {}), () => say("Shall I place this order? (yes/no)")]);
  const t4 = await turn("yes", [(p) => call("place_order", { confirmation_id: lastConfirmationId(p) }), () => say("Ordered!")]);
  const place4 = t4.find((r) => r.name === "place_order");
  check("turn 4: 'yes' after preview -> order placed", !!place4 && !place4.output.isError && place4.output.structuredContent?.status === "PLACED", place4?.output);

  // High value: confirm_high_value without the server asking first is blocked.
  await turn("add 10 more", [() => call("add_to_cart", { dish_id: "D0001", quantity: 10 }), () => call("preview_order", {}), () => say("Total is ₹3430. Place it?")]);
  const t6 = await turn("yes", [(p) => call("place_order", { confirmation_id: lastConfirmationId(p), confirm_high_value: true, confirm_over_budget: true }), () => say("…")]);
  check("high value: confirm flags blocked before the server asked", !!t6.find((r) => r.name === "place_order")?.output.isError);
  const t7 = await turn("show it again", [() => call("preview_order", {}), () => say("Place it?")]);
  void t7;
  const t8 = await turn("yes", [(p) => call("place_order", { confirmation_id: lastConfirmationId(p) }), () => say("That's above ₹2,000, confirm again?")]);
  const p8 = t8.find((r) => r.name === "place_order");
  check("high value: server asks for confirm_high_value", !!p8?.output.isError && /confirm_high_value/.test(p8.output.content?.[0]?.text ?? ""), p8?.output);
  // The over-budget question comes next (budget is ₹500), then the order goes through.
  const t9 = await turn("yes, ₹3430 is fine", [(p) => call("place_order", { confirmation_id: lastConfirmationId(p), confirm_high_value: true }), () => say("It's over your budget, ok?")]);
  check("over budget: server asks for confirm_over_budget", /confirm_over_budget/.test(t9.find((r) => r.name === "place_order")?.output.content?.[0]?.text ?? ""), t9);
  const t10 = await turn("yes", [(p) => call("place_order", { confirmation_id: lastConfirmationId(p), confirm_high_value: true, confirm_over_budget: true }), () => say("Ordered!")]);
  const p10 = t10.find((r) => r.name === "place_order");
  check("both confirmed again -> placed", !!p10 && !p10.output.isError && p10.output.structuredContent?.status === "PLACED", p10?.output);

  await client.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
