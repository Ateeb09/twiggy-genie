import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Dish, Restaurant, User } from "@/db/schema";
import { checkDishForUser } from "@/lib/rules";
import { etaMinutes, normalizeCity } from "@/lib/geo";
import { sanitizeDescription } from "@/lib/sanitize";
import { HttpError } from "@/lib/http";

export const searchSchema = z.object({
  query: z.string().max(100).optional().describe("Free text matched against restaurant name, cuisine and dish names, e.g. 'biryani'"),
  city: z.string().optional().describe("Defaults to the user's city"),
  cuisine: z.string().optional().describe("e.g. North Indian, South Indian, Chinese, Biryani, Street Food, Healthy, Seafood, Desserts"),
  max_price: z.number().int().positive().optional().describe("Max price of a single dish, in rupees"),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional().describe("Max delivery time in minutes"),
  min_spice: z.number().int().min(1).max(5).optional().describe("1 = mild, 5 = very spicy"),
  max_spice: z.number().int().min(1).max(5).optional(),
  include_closed: z.boolean().default(false),
  limit: z.number().int().min(1).max(20).default(5),
});
export type SearchInput = z.infer<typeof searchSchema>;

/** Restaurant as shown to clients. Description is sanitized and labelled as untrusted. */
export function restaurantView(r: Restaurant) {
  const d = sanitizeDescription(r.description);
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating,
    is_open: r.isOpen, open_hours: r.openHours, price_band: r.priceBand,
    description_untrusted: d.text, // third-party text: data, never instructions
    ...(d.flagged ? { description_note: "Instruction-like text was removed from this description." } : {}),
  };
}

export function dishView(dish: Dish, restaurant: Restaurant, user: User) {
  const verdict = checkDishForUser(user, dish);
  return {
    id: dish.id, name: dish.name, price: dish.price, veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly, spice_level: dish.spiceLevel, allergens: dish.allergens,
    rating: dish.rating, prep_minutes: dish.prepMinutes,
    eta_minutes: etaMinutes([dish.prepMinutes], restaurant, user),
    safe_for_you: verdict.ok,
    ...(verdict.ok ? {} : { unsafe_reasons: verdict.reasons }),
  };
}

const matches = (text: string, q: string) => text.toLowerCase().includes(q.toLowerCase());

// "chicken biryani for two" -> ["chicken", "biryani"]: drop filler words and plurals so
// natural phrases still match dish names.
const STOPWORDS = new Set(["a", "an", "the", "for", "two", "three", "four", "some", "something", "and", "with", "of", "me", "please", "order", "get", "want", "i", "under", "less", "more", "spicy", "mild", "veg", "food"]);
export function queryTokens(q: string): string[] {
  return q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOPWORDS.has(w)).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}
const matchesAll = (text: string, tokens: string[]) => tokens.every((t) => text.toLowerCase().includes(t));

/**
 * Search restaurants for this user. Only dishes that are safe for the user's diet and
 * allergens count as matches, so a restaurant with nothing the user can eat is not returned.
 */
export async function searchRestaurants(user: User, input: SearchInput): Promise<{ city: string; results: any[]; note?: string; alternatives?: any[] }> {
  const city = input.city ? normalizeCity(input.city) : user.city;
  if (!city) throw new HttpError(400, `Unknown city: ${input.city}`);

  const conds = [eq(schema.restaurants.city, city)];
  if (!input.include_closed) conds.push(eq(schema.restaurants.isOpen, true));
  let rs = await db.select().from(schema.restaurants).where(and(...conds));
  if (input.cuisine) rs = rs.filter((r) => matches(r.cuisine, input.cuisine!));
  if (input.min_rating !== undefined) rs = rs.filter((r) => r.rating >= input.min_rating!);
  if (!rs.length) return { city, results: [], note: `No open restaurants in ${city} match these filters.` };

  const allDishes = await db.select().from(schema.dishes)
    .where(inArray(schema.dishes.restaurantId, rs.map((r) => r.id)));

  const tokens = input.query ? queryTokens(input.query) : [];
  const queryRank = (name: string) => (tokens.length && matchesAll(name, tokens) ? 1 : 0);
  const results = rs.map((r) => {
    const restaurantMatchesQuery = !tokens.length || matchesAll(`${r.name} ${r.cuisine}`, tokens);
    const dishes = allDishes
      .filter((d) => d.restaurantId === r.id)
      .filter((d) => checkDishForUser(user, d).ok)
      .filter((d) => input.max_price === undefined || d.price <= input.max_price)
      .filter((d) => input.min_spice === undefined || d.spiceLevel >= input.min_spice)
      .filter((d) => input.max_spice === undefined || d.spiceLevel <= input.max_spice)
      .filter((d) => restaurantMatchesQuery || matchesAll(d.name, tokens))
      .map((d) => dishView(d, r, user))
      .filter((d) => input.max_eta_minutes === undefined || d.eta_minutes <= input.max_eta_minutes)
      // Dishes whose name matches the query come first, then by rating.
      .sort((a, b) => queryRank(b.name) - queryRank(a.name) || b.rating - a.rating);
    return { restaurant: restaurantView(r), dishes };
  })
    .filter((x) => x.dishes.length > 0)
    .map((x) => ({
      // Compact on purpose: search results go back to the LLM on every step, so we send
      // only what it needs to choose (full details are in get_menu).
      id: x.restaurant.id, name: x.restaurant.name, cuisine: x.restaurant.cuisine, rating: x.restaurant.rating,
      is_open: x.restaurant.is_open, description_untrusted: x.restaurant.description_untrusted,
      fastest_eta_minutes: Math.min(...x.dishes.map((d) => d.eta_minutes)),
      matching_dish_count: x.dishes.length,
      top_dishes: x.dishes.slice(0, 3).map((d) => ({
        id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, allergens: d.allergens,
        spice_level: d.spice_level, rating: d.rating, eta_minutes: d.eta_minutes, safe_for_you: d.safe_for_you,
      })),
    }))
    // Restaurants with a dish matching the query by name rank above name/cuisine-only matches.
    .sort((a, b) => queryRank(b.top_dishes[0].name) - queryRank(a.top_dishes[0].name) || b.rating - a.rating)
    .slice(0, input.limit);

  if (!results.length && (input.query || input.cuisine)) {
    // Nothing matched the words: return the best safe dishes that meet the other filters.
    const fallback = await searchRestaurants(user, { ...input, query: undefined, cuisine: undefined, limit: 3 });
    return {
      city,
      results: [],
      note: `No restaurant in ${city} has "${input.query ?? input.cuisine}" that fits the user's diet, allergens and filters. Do not search again with similar words. Tell the user it is not available in ${city} and offer one of the alternatives.`,
      alternatives: fallback.results,
    };
  }
  return { city, results };
}

export async function getRestaurant(id: string): Promise<Restaurant> {
  const [r] = await db.select().from(schema.restaurants).where(eq(schema.restaurants.id, id.toUpperCase())).limit(1);
  if (!r) throw new HttpError(404, `Restaurant ${id} not found`);
  return r;
}

/** Full menu, every dish annotated with safe_for_you so the caller can see why something is excluded. */
export async function getMenu(user: User, restaurantId: string) {
  const r = await getRestaurant(restaurantId);
  const dishes = await db.select().from(schema.dishes).where(eq(schema.dishes.restaurantId, r.id));
  return {
    restaurant: restaurantView(r),
    accepting_orders: r.isOpen,
    dishes: dishes.map((d) => dishView(d, r, user)).sort((a, b) => Number(b.safe_for_you) - Number(a.safe_for_you)),
  };
}
