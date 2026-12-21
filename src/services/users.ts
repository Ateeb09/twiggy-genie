import { z } from "zod";
import { db, schema } from "@/db";
import { hashPassword } from "@/lib/auth";
import { CITY_CENTERS, normalizeCity } from "@/lib/geo";
import { DIETS, normalizeAllergens } from "@/lib/rules";
import { HttpError } from "@/lib/http";
import type { Diet } from "@/db/schema";

const cityField = z.string().transform((c, ctx) => {
  const n = normalizeCity(c);
  if (!n) {
    ctx.addIssue({ code: "custom", message: `city must be one of ${Object.keys(CITY_CENTERS).join(", ")}` });
    return z.NEVER;
  }
  return n;
});

// Accept "non-veg"/"nonveg"/"Non Veg" etc.
const dietField = z.string().transform((d, ctx) => {
  const k = d.toLowerCase().replace(/[\s_-]/g, "");
  const map: Record<string, Diet> = { veg: "veg", vegetarian: "veg", jain: "jain", eggetarian: "eggetarian", nonveg: "nonveg", nonvegetarian: "nonveg" };
  if (!map[k]) {
    ctx.addIssue({ code: "custom", message: `diet must be one of ${DIETS.join(", ")}` });
    return z.NEVER;
  }
  return map[k];
});

const allergensField = z.array(z.string()).transform(normalizeAllergens);
const budgetField = z.number().int().positive().max(100000);

export const profileSchema = z.object({
  name: z.string().max(100).optional(),
  diet: dietField,
  allergens: allergensField.default([]),
  budget: budgetField.default(500),
  city: cityField,
  address: z.string().max(300).optional(),
});

// No defaults here: a PATCH that omits allergens must NOT reset them to [].
export const profileUpdateSchema = z.object({
  name: z.string().max(100).optional(),
  diet: dietField.optional(),
  allergens: allergensField.optional(),
  budget: budgetField.optional(),
  city: cityField.optional(),
  address: z.string().max(300).optional(),
});

export type ProfileInput = z.infer<typeof profileSchema>;

export async function createUser(email: string, password: string, p: ProfileInput) {
  const center = CITY_CENTERS[p.city];
  const [user] = await db.insert(schema.users).values({
    email: email.toLowerCase(),
    passwordHash: await hashPassword(password),
    name: p.name ?? "",
    diet: p.diet,
    allergens: p.allergens,
    budget: p.budget,
    city: p.city,
    // Real geocoding is out of scope: we deliver to the city centre and keep the text address.
    address: p.address ?? `${p.city} city centre`,
    lat: center.lat,
    lng: center.lng,
  }).onConflictDoNothing({ target: schema.users.email }).returning();
  if (!user) throw new HttpError(409, "An account with this email already exists");
  return user;
}
