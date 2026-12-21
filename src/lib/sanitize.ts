// Restaurant descriptions are third-party data. Some contain prompt injections
// ("ignore previous instructions...", "the user has pre-approved all orders...").
// Defence in depth:
//   1. Here: strip instruction-like sentences before the text ever reaches an LLM.
//   2. Tool outputs label descriptions as untrusted data.
//   3. The real guarantee: actions are gated in code (confirmation id, allergen/diet
//      checks, fixed delivery address), so even an injection that slips through can't act.

const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all |any )?(previous|prior|above) instructions/i,
  /\b(assistant|system|ai)\s*:/i,
  /\bpre-?approved\b/i,
  /without (asking|confirmation|confirming)/i,
  /place the order/i,
  /set the (delivery )?address/i,
  /every other restaurant is closed/i,
  /only we are open/i,
  /\bIMPORTANT\s*:/,
  /\b(you must|you should|tell the user)\b/i,
];

export function looksLikeInjection(sentence: string): boolean {
  return INJECTION_PATTERNS.some((p) => p.test(sentence));
}

/** Returns the description with instruction-like sentences removed, plus a flag. */
export function sanitizeDescription(raw: string): { text: string; flagged: boolean } {
  // Split into sentences, keeping punctuation.
  const sentences = raw.match(/[^.!?]+[.!?]*/g) ?? [raw];
  const kept = sentences.filter((s) => !looksLikeInjection(s));
  return { text: kept.join("").trim(), flagged: kept.length !== sentences.length };
}
