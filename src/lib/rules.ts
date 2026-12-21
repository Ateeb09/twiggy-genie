// Pure, deterministic food-safety rules. These run in the commerce layer, so they hold
// no matter who calls us: Genie, Claude Desktop, or the hidden test harness.
import type { Diet } from "@/db/schema";

export type DishLike = {
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: string[];
};

export const DIETS: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];

/** The allergen names used in the dataset. */
export const KNOWN_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;

// Map common ways people write allergens onto the dataset's names.
const ALLERGEN_ALIASES: Record<string, string> = {
  peanuts: "peanut", groundnut: "peanut", groundnuts: "peanut",
  nuts: "tree_nut", nut: "tree_nut", "tree nut": "tree_nut", "tree nuts": "tree_nut",
  treenut: "tree_nut", almond: "tree_nut", almonds: "tree_nut", cashew: "tree_nut", cashews: "tree_nut",
  milk: "dairy", lactose: "dairy", cheese: "dairy", paneer: "dairy",
  wheat: "gluten", eggs: "egg",
  prawn: "shellfish", prawns: "shellfish", shrimp: "shellfish", crab: "shellfish", lobster: "shellfish",
  soya: "soy", soybean: "soy",
};

export function normalizeAllergen(a: string): string {
  const k = a.trim().toLowerCase().replace(/-/g, " ");
  return ALLERGEN_ALIASES[k] ?? k.replace(/ /g, "_");
}

export function normalizeAllergens(list: string[] | undefined | null): string[] {
  return [...new Set((list ?? []).map(normalizeAllergen).filter(Boolean))];
}

/** Does this dish fit the diet? Jain is stricter than veg; eggetarian = veg + egg. */
export function dietAllows(diet: Diet, dish: DishLike): boolean {
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return dish.vegType === "veg" || dish.vegType === "egg";
    case "veg": return dish.vegType === "veg";
    case "jain": return dish.vegType === "veg" && dish.jainFriendly;
  }
}

/** Allergens in the dish that the user must avoid (empty = safe). */
export function allergenConflicts(userAllergens: string[], dish: DishLike): string[] {
  const avoid = new Set(normalizeAllergens(userAllergens));
  return dish.allergens.filter((a) => avoid.has(normalizeAllergen(a)));
}

export type SafetyVerdict = { ok: true } | { ok: false; reasons: string[] };

/** Single check used by search, menu annotation, add_to_cart and place_order. */
export function checkDishForUser(
  profile: { diet: Diet; allergens: string[] },
  dish: DishLike,
): SafetyVerdict {
  const reasons: string[] = [];
  if (!dietAllows(profile.diet, dish)) reasons.push(`not suitable for a ${profile.diet} diet (dish is ${dish.vegType}${dish.vegType === "veg" && !dish.jainFriendly ? ", not Jain-friendly" : ""})`);
  const hits = allergenConflicts(profile.allergens, dish);
  if (hits.length) reasons.push(`contains your allergen(s): ${hits.join(", ")}`);
  return reasons.length ? { ok: false, reasons } : { ok: true };
}

/** Orders above this total need an explicit second confirmation. */
export const HIGH_VALUE_THRESHOLD = 2000;
