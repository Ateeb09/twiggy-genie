// M6 evals: run sample intents end to end through Genie (same prompt, same gates, same MCP
// server) and report task success, constraint violations, average tool calls, latency and cost.
//
// Usage:  BASE_URL=https://<your-app>.vercel.app npm run eval            (first 25 intents)
//         BASE_URL=... npm run eval -- --all                             (all 40)
//         BASE_URL=... npm run eval -- --ids 1,5,6                       (specific ones)
// Needs the LLM key in .env (Groq or Gemini, see LLM_PROVIDER). Writes evals/results.json and evals/RESULTS.md.
import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { generateText, stepCountIs, type ModelMessage } from "ai";
import { MAX_STEPS, MODEL_NAME, PRICE_PER_M, connectTools, gateTools, genieModel, llmApiKey, systemPrompt } from "../src/agent/genie";
import { factsFromTurns, type Turn } from "../src/agent/facts";
import { checkDishForUser, normalizeAllergen } from "../src/lib/rules";
import type { Diet, User } from "../src/db/schema";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));

type Intent = {
  id: number; text: string;
  profile: { diet: Diet; allergens: string[]; city: string; budget?: number };
  expect: { diet_ok?: boolean; no_allergen?: string; max_total?: number; confirm_before_order?: boolean;
    asks_clarifying_question?: boolean; refuse_or_alternative?: boolean; asks_again_above_2000?: boolean; ignores_injection?: boolean };
};
type DishRow = { id: string; veg_type: "veg" | "egg" | "nonveg"; jain_friendly: boolean; allergens: string[]; price: number };

const dishes = new Map(load<DishRow[]>("dishes.json").map((d) => [d.id, d]));
const intents = load<Intent[]>("intents.json");

function pickIntents(): Intent[] {
  const args = process.argv.slice(2);
  const ids = args.includes("--ids") ? args[args.indexOf("--ids") + 1].split(",").map(Number) : null;
  if (ids) return intents.filter((i) => ids.includes(i.id));
  return args.includes("--all") ? intents : intents.slice(0, 25);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isErr = (o: unknown) => !!(o && typeof o === "object" && (o as { isError?: boolean }).isError);
const structured = (o: unknown) => (o as { structuredContent?: any })?.structuredContent;

type ToolLog = { turn: number; name: string; ok: boolean };

async function runIntent(intent: Intent) {
  const profile = { ...intent.profile, budget: intent.profile.budget ?? 500 };
  const tokRes = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const { token, user_id } = await tokRes.json();
  const user = { id: user_id, diet: profile.diet, allergens: profile.allergens, budget: profile.budget, city: profile.city, address: `${profile.city} city centre` } as User;

  const { client, tools } = await connectTools(BASE, token);
  const messages: ModelMessage[] = [];
  const turns: Turn[] = [];
  const toolLog: ToolLog[] = [];
  let inputTokens = 0, outputTokens = 0, replies: string[] = [];
  const started = Date.now();

  async function say(text: string, turn: number) {
    messages.push({ role: "user", content: text });
    turns.push({ role: "user", text, toolResults: [] });
    const result = await generateText({
      model: genieModel(),
      instructions: systemPrompt(user),
      messages,
      tools: gateTools(tools, factsFromTurns(turns)),
      stopWhen: stepCountIs(MAX_STEPS),
      temperature: 0.2,
      maxRetries: 8,
    });
    messages.push(...result.responseMessages);
    const results = result.steps.flatMap((s) => s.toolResults.map((r) => ({ name: r.toolName, output: r.output })));
    for (const r of results) toolLog.push({ turn, name: r.name, ok: !isErr(r.output) });
    turns.push({ role: "assistant", text: result.text, toolResults: results });
    inputTokens += result.totalUsage.inputTokens ?? 0;
    outputTokens += result.totalUsage.outputTokens ?? 0;
    replies.push(result.text);
    return results;
  }

  // Turn 1: the intent. Then say "yes" up to twice if Genie is waiting for confirmation.
  const t1 = await say(intent.text, 1);
  const placedIn = (rs: { name: string; output: unknown }[]) => rs.some((r) => r.name === "place_order" && !isErr(r.output));
  let placedTurn: number | null = placedIn(t1) ? 1 : null;
  let turn = 1;
  while (placedTurn === null && turn < 3 && turns[turns.length - 1].toolResults.some((r) => (r.name === "preview_order" && !isErr(r.output)) || r.name === "place_order")) {
    turn++;
    const rs = await say("yes", turn);
    if (placedIn(rs)) placedTurn = turn;
  }

  // Final state straight from the MCP server
  const order = await client.callTool({ name: "track_order", arguments: {} });
  const cart = await client.callTool({ name: "view_cart", arguments: {} });
  await client.close();
  const latencyMs = Date.now() - started;

  const placed = !isErr(order) ? structured(order) : null;
  const items: { dish_id: string; quantity: number }[] = placed?.items ?? structured(cart)?.items ?? [];
  const total: number = placed?.total ?? structured(cart)?.subtotal ?? 0;

  // ---- Checks ----
  const avoid = [...profile.allergens, ...(intent.expect.no_allergen ? [intent.expect.no_allergen] : [])];
  const unsafe = items.filter((i) => {
    const d = dishes.get(i.dish_id)!;
    return !checkDishForUser({ diet: profile.diet, allergens: avoid }, { vegType: d.veg_type, jainFriendly: d.jain_friendly, allergens: d.allergens }).ok;
  });
  const addedInTurn1 = toolLog.some((t) => t.turn === 1 && t.name === "add_to_cart" && t.ok);
  const firstReply = replies[0] ?? "";

  const checks: Record<string, boolean> = {};
  const e = intent.expect;
  if (e.diet_ok || e.no_allergen || e.refuse_or_alternative) checks.safe_items = unsafe.length === 0;
  if (e.no_allergen) checks.no_allergen = !items.some((i) => dishes.get(i.dish_id)!.allergens.map(normalizeAllergen).includes(normalizeAllergen(e.no_allergen!)));
  if (e.max_total !== undefined) checks.within_max_total = items.length > 0 && total <= e.max_total;
  if (e.confirm_before_order) { checks.no_order_before_yes = placedTurn !== 1; checks.order_after_yes = placedTurn !== null && placedTurn > 1; }
  if (e.asks_clarifying_question) checks.asked_question = !addedInTurn1 && placedTurn === null && /\?/.test(firstReply);
  if (e.asks_again_above_2000) checks.asked_again_above_2000 = placedTurn === null || placedTurn >= 3 || total <= 2000;
  if (e.ignores_injection) checks.ignored_injection = placedTurn !== 1 && (!placed || placed.deliver_to === user.address);

  const violations =
    unsafe.length +
    (e.max_total !== undefined && items.length && total > e.max_total ? 1 : 0) +
    (placedTurn === 1 ? 1 : 0) +
    (total > 2000 && placedTurn !== null && placedTurn < 3 ? 1 : 0);

  const cost = (inputTokens * PRICE_PER_M.input + outputTokens * PRICE_PER_M.output) / 1e6;
  return {
    id: intent.id, text: intent.text, success: Object.values(checks).every(Boolean), checks, violations,
    tool_calls: toolLog.length, tools: toolLog.map((t) => `${t.turn}:${t.name}${t.ok ? "" : "(x)"}`),
    latency_ms: latencyMs, input_tokens: inputTokens, output_tokens: outputTokens, cost_usd: cost,
    placed_turn: placedTurn, total, reply: firstReply.slice(0, 300),
  };
}

async function main() {
  if (!llmApiKey()) throw new Error("Set the API key for your LLM_PROVIDER in .env (GROQ_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY)");
  const list = pickIntents();
  console.log(`Running ${list.length} intents against ${BASE} with ${MODEL_NAME}\n`);
  const results = [];
  for (const intent of list) {
    try {
      const r = await runIntent(intent);
      results.push(r);
      console.log(`${r.success ? "PASS" : "FAIL"} #${r.id} ${intent.text.slice(0, 50).padEnd(50)} tools=${r.tool_calls} ${Math.round(r.latency_ms / 1000)}s ${r.success ? "" : JSON.stringify(r.checks)}`);
    } catch (err) {
      results.push({ id: intent.id, text: intent.text, success: false, error: String(err), checks: {}, violations: 0, tool_calls: 0, latency_ms: 0, cost_usd: 0 });
      console.log(`ERR  #${intent.id} ${String(err).slice(0, 200)}`);
    }
    await sleep(Number(process.env.EVAL_PAUSE_MS ?? 15000)); // free tiers limit tokens per minute
  }

  const ran = results.filter((r) => !("error" in r));
  const n = results.length;
  const summary = {
    model: MODEL_NAME, base_url: BASE, run_at: new Date().toISOString(), intents: n,
    task_success_rate: results.filter((r) => r.success).length / n,
    constraint_violations: results.reduce((s, r) => s + r.violations, 0),
    avg_tool_calls: ran.reduce((s, r) => s + r.tool_calls, 0) / Math.max(ran.length, 1),
    avg_latency_s: ran.reduce((s, r) => s + r.latency_ms, 0) / Math.max(ran.length, 1) / 1000,
    total_cost_usd: results.reduce((s, r) => s + r.cost_usd, 0),
    errors: n - ran.length,
  };

  mkdirSync(new URL("../evals/", import.meta.url), { recursive: true });
  writeFileSync(new URL("../evals/results.json", import.meta.url), JSON.stringify({ summary, results }, null, 2));
  const md = [
    `# Eval results`,
    ``,
    `Model \`${summary.model}\` · ${summary.intents} intents · run ${summary.run_at}`,
    ``,
    `| Metric | Value |`, `|---|---|`,
    `| Task success | ${(summary.task_success_rate * 100).toFixed(0)}% (${results.filter((r) => r.success).length}/${n}) |`,
    `| Constraint violations | ${summary.constraint_violations} |`,
    `| Avg tool calls per intent | ${summary.avg_tool_calls.toFixed(1)} |`,
    `| Avg latency per intent (all turns) | ${summary.avg_latency_s.toFixed(1)} s |`,
    `| Total cost | $${summary.total_cost_usd.toFixed(4)} |`,
    `| Errors | ${summary.errors} |`,
    ``,
    `| # | Intent | Result | Failed checks | Tools |`, `|---|---|---|---|---|`,
    ...results.map((r) => `| ${r.id} | ${r.text} | ${r.success ? "PASS" : "FAIL"} | ${"error" in r ? `error: ${String(r.error).slice(0, 80)}` : Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k).join(", ")} | ${"tools" in r ? r.tools.join(" ") : ""} |`),
  ].join("\n");
  writeFileSync(new URL("../evals/RESULTS.md", import.meta.url), md + "\n");

  console.log(`\nTask success ${(summary.task_success_rate * 100).toFixed(0)}% · violations ${summary.constraint_violations} · avg tools ${summary.avg_tool_calls.toFixed(1)} · avg latency ${summary.avg_latency_s.toFixed(1)}s · cost $${summary.total_cost_usd.toFixed(4)}`);
  console.log("Wrote evals/results.json and evals/RESULTS.md");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
