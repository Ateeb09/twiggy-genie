import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Dish, Restaurant, User } from "@/db/schema";
import { checkDishForUser } from "@/lib/rules";
import { etaMinutes } from "@/lib/geo";
import { HttpError } from "@/lib/http";

export const MAX_QTY_PER_ITEM = 50;

/** Raw cart rows joined with dish and restaurant. */
export async function loadCart(userId: string) {
  return db.select({ item: schema.cartItems, dish: schema.dishes, restaurant: schema.restaurants })
    .from(schema.cartItems)
    .innerJoin(schema.dishes, eq(schema.cartItems.dishId, schema.dishes.id))
    .innerJoin(schema.restaurants, eq(schema.dishes.restaurantId, schema.restaurants.id))
    .where(eq(schema.cartItems.userId, userId));
}

export type CartRows = Awaited<ReturnType<typeof loadCart>>;

export function cartView(user: User, rows: CartRows) {
  const items = rows.map(({ item, dish }) => ({
    dish_id: dish.id, name: dish.name, price: dish.price, quantity: item.quantity,
    line_total: dish.price * item.quantity, veg_type: dish.vegType, allergens: dish.allergens,
  })).sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const r = rows[0]?.restaurant;
  return {
    restaurant: r ? { id: r.id, name: r.name, is_open: r.isOpen } : null,
    items,
    item_count: items.reduce((n, i) => n + i.quantity, 0),
    subtotal: items.reduce((n, i) => n + i.line_total, 0),
    eta_minutes: r ? etaMinutes(rows.map((x) => x.dish.prepMinutes), r, user) : null,
    budget: user.budget,
  };
}

export async function viewCart(user: User) {
  return cartView(user, await loadCart(user.id));
}

async function getDish(dishId: string): Promise<{ dish: Dish; restaurant: Restaurant }> {
  const [row] = await db.select({ dish: schema.dishes, restaurant: schema.restaurants })
    .from(schema.dishes)
    .innerJoin(schema.restaurants, eq(schema.dishes.restaurantId, schema.restaurants.id))
    .where(eq(schema.dishes.id, dishId.toUpperCase())).limit(1);
  if (!row) throw new HttpError(404, `Dish ${dishId} not found`);
  return row;
}

/**
 * GUARDRAIL: every add goes through here, for Genie, MCP clients and the REST API alike.
 * Refuses dishes that break the user's diet or contain their allergens, and closed restaurants.
 */
export async function addToCart(
  user: User,
  input: { dish_id: string; quantity?: number; replace_cart?: boolean; extra_allergens?: string[] },
) {
  const qty = input.quantity ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ITEM) throw new HttpError(400, `quantity must be 1 to ${MAX_QTY_PER_ITEM}`);
  const { dish, restaurant } = await getDish(input.dish_id);

  // Per-request allergens ("no peanuts" said in chat) are added on top of the profile.
  const profile = { diet: user.diet, allergens: [...user.allergens, ...(input.extra_allergens ?? [])] };
  const verdict = checkDishForUser(profile, dish);
  if (!verdict.ok) throw new HttpError(422, `Cannot add ${dish.name}: ${verdict.reasons.join("; ")}`, { blocked: true, reasons: verdict.reasons });
  if (!restaurant.isOpen) throw new HttpError(422, `${restaurant.name} is closed and is not taking orders`, { blocked: true });
  if (restaurant.city !== user.city) throw new HttpError(422, `${restaurant.name} is in ${restaurant.city}; it does not deliver to ${user.city}`, { blocked: true });

  // One cart = one restaurant.
  const current = await loadCart(user.id);
  const otherRestaurant = current.find((r) => r.restaurant.id !== restaurant.id);
  if (otherRestaurant) {
    if (!input.replace_cart) {
      throw new HttpError(409, `Your cart has items from ${otherRestaurant.restaurant.name}. Ask the user, then call again with replace_cart: true to start a new cart from ${restaurant.name}.`);
    }
    await db.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id));
  }

  const existing = current.find((r) => r.dish.id === dish.id && !otherRestaurant);
  const newQty = (existing?.item.quantity ?? 0) + qty;
  if (newQty > MAX_QTY_PER_ITEM) throw new HttpError(400, `At most ${MAX_QTY_PER_ITEM} of one dish`);
  await db.insert(schema.cartItems).values({ userId: user.id, dishId: dish.id, quantity: newQty })
    .onConflictDoUpdate({ target: [schema.cartItems.userId, schema.cartItems.dishId], set: { quantity: newQty } });
  return viewCart(user);
}

/** Set an item's quantity; 0 removes it. Used for "make it two" and "remove the paneer". */
export async function updateCartItem(user: User, input: { dish_id: string; quantity: number }) {
  const id = input.dish_id.toUpperCase();
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > MAX_QTY_PER_ITEM) {
    throw new HttpError(400, `quantity must be 0 to ${MAX_QTY_PER_ITEM}`);
  }
  const where = and(eq(schema.cartItems.userId, user.id), eq(schema.cartItems.dishId, id));
  const [row] = await db.select().from(schema.cartItems).where(where).limit(1);
  if (!row) throw new HttpError(404, `${id} is not in the cart`);
  if (input.quantity === 0) await db.delete(schema.cartItems).where(where);
  else await db.update(schema.cartItems).set({ quantity: input.quantity }).where(where);
  return viewCart(user);
}

export async function clearCart(user: User) {
  await db.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id));
  return viewCart(user);
}
