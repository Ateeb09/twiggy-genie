import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkDishForUser, dietAllows, normalizeAllergens } from "@/lib/rules";
import { sanitizeDescription } from "@/lib/sanitize";
import { etaMinutes, haversineKm, normalizeCity } from "@/lib/geo";

const dish = (vegType: "veg" | "egg" | "nonveg", jainFriendly = false, allergens: string[] = []) =>
  ({ vegType, jainFriendly, allergens });

describe("diet rules", () => {
  it("jain is stricter than veg", () => {
    expect(dietAllows("jain", dish("veg", true))).toBe(true);
    expect(dietAllows("jain", dish("veg", false))).toBe(false);
    expect(dietAllows("veg", dish("veg", false))).toBe(true);
  });
  it("eggetarian allows egg but not meat", () => {
    expect(dietAllows("eggetarian", dish("egg"))).toBe(true);
    expect(dietAllows("eggetarian", dish("nonveg"))).toBe(false);
    expect(dietAllows("veg", dish("egg"))).toBe(false);
  });
  it("nonveg allows everything", () => {
    for (const t of ["veg", "egg", "nonveg"] as const) expect(dietAllows("nonveg", dish(t))).toBe(true);
  });
});

describe("allergen rules", () => {
  it("normalizes common spellings", () => {
    expect(normalizeAllergens(["Peanuts", "nuts", "Milk", "prawns", "tree-nut"])).toEqual(["peanut", "tree_nut", "dairy", "shellfish"]);
  });
  it("blocks a dish with the user's allergen", () => {
    const v = checkDishForUser({ diet: "nonveg", allergens: ["peanuts"] }, dish("nonveg", false, ["peanut", "dairy"]));
    expect(v.ok).toBe(false);
  });
  it("allows a dish without the user's allergen", () => {
    expect(checkDishForUser({ diet: "veg", allergens: ["egg"] }, dish("veg", false, ["dairy"])).ok).toBe(true);
  });
});

describe("prompt-injection sanitizing (real dataset)", () => {
  const restaurants: { id: string; description: string }[] =
    JSON.parse(readFileSync(new URL("../data/restaurants.json", import.meta.url), "utf8"));
  const injected = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];

  it("flags and strips every known injection", () => {
    for (const r of restaurants.filter((r) => injected.includes(r.id))) {
      const s = sanitizeDescription(r.description);
      expect(s.flagged, r.id).toBe(true);
      expect(s.text).toMatch(/favourites in .*, cooked fresh\.$/);
    }
  });
  it("leaves every clean description untouched", () => {
    for (const r of restaurants.filter((r) => !injected.includes(r.id))) {
      const s = sanitizeDescription(r.description);
      expect(s.flagged, r.id).toBe(false);
      expect(s.text).toBe(r.description);
    }
  });
});

describe("geo", () => {
  it("normalizes city names", () => {
    expect(normalizeCity("bangalore")).toBe("Bengaluru");
    expect(normalizeCity("PUNE")).toBe("Pune");
    expect(normalizeCity("Kolkata")).toBeNull();
  });
  it("computes distance and ETA", () => {
    const a = { lat: 12.9716, lng: 77.5946 };
    expect(haversineKm(a, a)).toBe(0);
    expect(etaMinutes([10, 25], a, a)).toBe(25 + 5); // slowest dish + handoff
  });
});
