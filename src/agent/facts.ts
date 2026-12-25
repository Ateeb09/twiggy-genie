// Derive ConversationFacts from the chat history. Kept separate and pure so it is unit-tested.
import type { UIMessage } from "ai";
import type { ConversationFacts } from "./genie";

/** A provider-neutral view of one message: its text and the tool results it contains. */
export type Turn = {
  role: "user" | "assistant" | "system";
  text: string;
  toolResults: { name: string; output: unknown }[];
};

const isErrorOutput = (o: unknown) => {
  if (!o || typeof o !== "object") return false;
  if ((o as { isError?: boolean }).isError) return true;
  return /^(ERROR|BLOCKED)/.test(JSON.stringify(o).replace(/^.*?"text":"/, ""));
};

export function factsFromTurns(turns: Turn[]): ConversationFacts {
  const lastUserIdx = turns.map((t) => t.role).lastIndexOf("user");
  const lastUserText = lastUserIdx >= 0 ? turns[lastUserIdx].text : "";
  const before = turns.slice(0, Math.max(lastUserIdx, 0));
  const prevAssistant = [...before].reverse().find((t) => t.role === "assistant");

  // Genie's previous reply asked for a yes: it showed a preview, or the server asked to
  // re-confirm a high-value / over-budget order.
  const awaitingYes = !!prevAssistant?.toolResults.some((r) =>
    (r.name === "preview_order" && !isErrorOutput(r.output)) ||
    (r.name === "place_order" && /retry with confirm_(high_value|over_budget)/.test(JSON.stringify(r.output))));
  const askedFor = (flag: string) => before.some((t) => t.role === "assistant" &&
    t.toolResults.some((r) => r.name === "place_order" && JSON.stringify(r.output).includes(`retry with ${flag}`)));

  return {
    lastUserText,
    awaitingYes,
    highValueAsked: askedFor("confirm_high_value"),
    overBudgetAsked: askedFor("confirm_over_budget"),
  };
}

/** Adapter for AI SDK UI messages (what the browser sends). */
export function turnsFromUIMessages(messages: UIMessage[]): Turn[] {
  return messages.map((m) => ({
    role: m.role,
    text: m.parts.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join(" "),
    toolResults: m.parts.flatMap((p) => {
      const part = p as { type: string; toolName?: string; state?: string; output?: unknown };
      if (part.state !== "output-available") return [];
      const name = part.type === "dynamic-tool" ? part.toolName : part.type.startsWith("tool-") ? part.type.slice(5) : undefined;
      return name ? [{ name, output: part.output }] : [];
    }),
  }));
}
