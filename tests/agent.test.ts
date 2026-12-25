import { describe, expect, it } from "vitest";
import { isAffirmative } from "@/agent/genie";
import { factsFromTurns, type Turn } from "@/agent/facts";
import { canCancel, deriveStatus } from "@/lib/lifecycle";

describe("isAffirmative", () => {
  it.each(["yes", "Yes!", "yeah go ahead", "ok", "haan", "haan ji", "confirm", "place it", "yes, ₹3430 is fine", "theek hai"])("accepts %s", (t) => {
    expect(isAffirmative(t)).toBe(true);
  });
  it.each(["no", "yes but no paneer", "not sure", "wait", "what is the total?", "nahi", "", "maybe later", "yes please but first change the address to my office and also add a coke and fries"])("rejects %s", (t) => {
    expect(isAffirmative(t)).toBe(false);
  });
});

const preview = { name: "preview_order", output: { structuredContent: { confirmation_id: "cnf_x" } } };
const asked = (flag: string) => ({ name: "place_order", output: { isError: true, content: [{ type: "text", text: `... retry with ${flag}: true.` }] } });
const u = (text: string): Turn => ({ role: "user", text, toolResults: [] });
const a = (...toolResults: Turn["toolResults"]): Turn => ({ role: "assistant", text: "", toolResults });

describe("factsFromTurns", () => {
  it("awaits yes only right after a preview", () => {
    expect(factsFromTurns([u("biryani"), a(preview), u("yes")]).awaitingYes).toBe(true);
    expect(factsFromTurns([u("biryani"), a(preview), u("hmm"), a(), u("yes")]).awaitingYes).toBe(false);
    expect(factsFromTurns([u("yes")]).awaitingYes).toBe(false);
  });
  it("a failed preview does not count", () => {
    const failed = { name: "preview_order", output: { isError: true, content: [{ type: "text", text: "ERROR: Cart is empty" }] } };
    expect(factsFromTurns([u("x"), a(failed), u("yes")]).awaitingYes).toBe(false);
  });
  it("a server re-confirmation request counts as awaiting yes and unlocks the flag", () => {
    const f = factsFromTurns([u("10 biryanis"), a(preview), u("yes"), a(asked("confirm_high_value")), u("yes")]);
    expect(f.awaitingYes).toBe(true);
    expect(f.highValueAsked).toBe(true);
    expect(f.overBudgetAsked).toBe(false);
  });
  it("the flag request must come before the latest user message", () => {
    expect(factsFromTurns([u("x"), a(asked("confirm_high_value"))]).highValueAsked).toBe(false);
  });
});

describe("order lifecycle", () => {
  const placedAt = new Date("2026-12-25T12:00:00Z");
  const at = (min: number) => new Date(placedAt.getTime() + min * 60000);
  const order = { placedAt, etaMinutes: 40, cancelledAt: null };
  it("moves through the statuses with time", () => {
    expect(deriveStatus(order, at(0)).status).toBe("PLACED");
    expect(deriveStatus(order, at(1.5)).status).toBe("ACCEPTED");
    expect(deriveStatus(order, at(10)).status).toBe("PREPARING");
    expect(deriveStatus(order, at(30)).status).toBe("OUT_FOR_DELIVERY");
    expect(deriveStatus(order, at(41)).status).toBe("DELIVERED");
  });
  it("cancelled wins, and only early orders can be cancelled", () => {
    expect(deriveStatus({ ...order, cancelledAt: at(1) }, at(30)).status).toBe("CANCELLED");
    expect(canCancel("ACCEPTED")).toBe(true);
    expect(canCancel("PREPARING")).toBe(false);
  });
});
