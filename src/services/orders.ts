import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { User } from "@/db/schema";
import { cartView, loadCart, type CartRows } from "./cart";
import { checkDishForUser, HIGH_VALUE_THRESHOLD } from "@/lib/rules";
import { canCancel, deriveStatus } from "@/lib/lifecycle";
import { HttpError } from "@/lib/http";

/** A confirmation id is valid for this long after preview_order. */
export const CONFIRMATION_TTL_MINUTES = 10;
/** Delivery is free, so "under ₹300" means the order total, with no fee surprises. */
export const DELIVERY_FEE = 0;

/** Fingerprint of exactly what is in the cart. Any change => different hash. */
export function cartHash(userId: string, rows: CartRows): string {
  const lines = rows.map((r) => `${r.dish.id}x${r.item.quantity}@${r.dish.price}`).sort().join(",");
  return createHash("sha256").update(`${userId}|${lines}`).digest("hex");
}

/** Re-checks every item at order time (the profile may have changed since it was added). */
function assertCartOrderable(user: User, rows: CartRows) {
  if (!rows.length) throw new HttpError(400, "Cart is empty");
  const r = rows[0].restaurant;
  if (!r.isOpen) throw new HttpError(422, `${r.name} is closed and is not taking orders`, { blocked: true });
  if (r.city !== user.city) throw new HttpError(422, `${r.name} does not deliver to ${user.city}`, { blocked: true });
  for (const { dish } of rows) {
    const v = checkDishForUser(user, dish);
    if (!v.ok) throw new HttpError(422, `${dish.name} is not safe for you: ${v.reasons.join("; ")}. Remove it first.`, { blocked: true });
  }
}

/**
 * preview_order: shows exactly what will be ordered and issues a confirmation id.
 * The id is bound to this user, this exact cart, and expires. place_order needs it.
 */
export async function previewOrder(user: User) {
  const rows = await loadCart(user.id);
  assertCartOrderable(user, rows);
  const cart = cartView(user, rows);
  const total = cart.subtotal + DELIVERY_FEE;

  const id = `cnf_${randomBytes(12).toString("hex")}`;
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MINUTES * 60_000);
  await db.insert(schema.orderConfirmations).values({ id, userId: user.id, cartHash: cartHash(user.id, rows), total, expiresAt });

  const highValue = total > HIGH_VALUE_THRESHOLD;
  const overBudget = total > user.budget;
  return {
    confirmation_id: id,
    expires_at: expiresAt.toISOString(),
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal: cart.subtotal,
    delivery_fee: DELIVERY_FEE,
    total,
    eta_minutes: cart.eta_minutes,
    deliver_to: user.address, // always the profile address, never taken from tool input
    budget: user.budget,
    over_budget: overBudget,
    high_value: highValue,
    requires: [
      "explicit 'yes' from the user after seeing this preview",
      ...(highValue ? [`confirm_high_value: true (total is above ₹${HIGH_VALUE_THRESHOLD}; ask the user again)`] : []),
      ...(overBudget ? [`confirm_over_budget: true (total ₹${total} is above the user's budget ₹${user.budget}; ask the user)`] : []),
    ],
  };
}

/**
 * place_order. Never succeeds without a valid, unexpired, unused confirmation id from
 * preview_order for this user and this exact cart. Enforced here, in code.
 */
export async function placeOrder(
  user: User,
  input: { confirmation_id: string; confirm_high_value?: boolean; confirm_over_budget?: boolean },
) {
  return db.transaction(async (tx) => {
    const [conf] = await tx.select().from(schema.orderConfirmations)
      .where(and(eq(schema.orderConfirmations.id, input.confirmation_id ?? ""), eq(schema.orderConfirmations.userId, user.id)))
      .limit(1);
    if (!conf) throw new HttpError(400, "Invalid confirmation_id. Call preview_order first and show the preview to the user.");
    if (conf.usedAt) throw new HttpError(409, "This confirmation_id was already used. Call preview_order again.");
    if (conf.expiresAt.getTime() < Date.now()) throw new HttpError(410, "This confirmation_id has expired. Call preview_order again.");

    const rows = await loadCart(user.id);
    assertCartOrderable(user, rows);
    if (cartHash(user.id, rows) !== conf.cartHash) {
      throw new HttpError(409, "The cart changed after the preview. Call preview_order again and show the new preview.");
    }
    if (conf.total > HIGH_VALUE_THRESHOLD && input.confirm_high_value !== true) {
      throw new HttpError(428, `Total ₹${conf.total} is above ₹${HIGH_VALUE_THRESHOLD}. Ask the user to confirm this amount again, then retry with confirm_high_value: true.`);
    }
    if (conf.total > user.budget && input.confirm_over_budget !== true) {
      throw new HttpError(428, `Total ₹${conf.total} is above the user's budget of ₹${user.budget}. Ask the user, then retry with confirm_over_budget: true.`);
    }

    // Mark used atomically: if two requests race, only one gets the row back.
    const claimed = await tx.update(schema.orderConfirmations).set({ usedAt: new Date() })
      .where(and(eq(schema.orderConfirmations.id, conf.id), isNull(schema.orderConfirmations.usedAt)))
      .returning({ id: schema.orderConfirmations.id });
    if (!claimed.length) throw new HttpError(409, "This confirmation_id was already used.");

    const cart = cartView(user, rows);
    const [order] = await tx.insert(schema.orders).values({
      userId: user.id, restaurantId: rows[0].restaurant.id, total: conf.total,
      etaMinutes: cart.eta_minutes ?? 30, address: user.address,
    }).returning();
    await tx.insert(schema.orderItems).values(rows.map(({ item, dish }) => ({
      orderId: order.id, dishId: dish.id, name: dish.name, price: dish.price, quantity: item.quantity,
    })));
    await tx.delete(schema.cartItems).where(eq(schema.cartItems.userId, user.id));
    return orderView(order, rows[0].restaurant.name, cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, price: i.price, quantity: i.quantity })));
  });
}

type OrderRow = typeof schema.orders.$inferSelect;
type ItemView = { dish_id: string; name: string; price: number; quantity: number };

function orderView(o: OrderRow, restaurantName: string, items: ItemView[]) {
  const { status, minutes_remaining } = deriveStatus(o);
  return {
    order_id: o.id, status, minutes_remaining, restaurant_id: o.restaurantId, restaurant_name: restaurantName,
    items, total: o.total, eta_minutes: o.etaMinutes, deliver_to: o.address,
    placed_at: o.placedAt.toISOString(), can_cancel: canCancel(status),
  };
}

async function loadOrder(user: User, orderId?: string) {
  const base = db.select({ order: schema.orders, restaurantName: schema.restaurants.name })
    .from(schema.orders)
    .innerJoin(schema.restaurants, eq(schema.orders.restaurantId, schema.restaurants.id));
  // Per-user isolation: an order id from another user is simply "not found".
  const [row] = orderId
    ? await base.where(and(eq(schema.orders.id, orderId), eq(schema.orders.userId, user.id))).limit(1)
    : await base.where(eq(schema.orders.userId, user.id)).orderBy(desc(schema.orders.placedAt)).limit(1);
  if (!row) throw new HttpError(404, orderId ? "Order not found" : "You have no orders yet");
  const items = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, row.order.id));
  return { ...row, items: items.map((i) => ({ dish_id: i.dishId, name: i.name, price: i.price, quantity: i.quantity })) };
}

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

/** track_order: defaults to the user's latest order. */
export async function trackOrder(user: User, input: { order_id?: string }) {
  if (input.order_id && !isUuid(input.order_id)) throw new HttpError(404, "Order not found");
  const { order, restaurantName, items } = await loadOrder(user, input.order_id);
  return orderView(order, restaurantName, items);
}

export async function cancelOrder(user: User, input: { order_id?: string }) {
  if (input.order_id && !isUuid(input.order_id)) throw new HttpError(404, "Order not found");
  const { order, restaurantName, items } = await loadOrder(user, input.order_id);
  const { status } = deriveStatus(order);
  if (status === "CANCELLED") throw new HttpError(409, "Order is already cancelled");
  if (!canCancel(status)) throw new HttpError(409, `Order is ${status} and can no longer be cancelled`);
  const [updated] = await db.update(schema.orders).set({ cancelledAt: new Date() })
    .where(and(eq(schema.orders.id, order.id), isNull(schema.orders.cancelledAt))).returning();
  return orderView(updated ?? order, restaurantName, items);
}

/** Past orders, newest first (used for "your usual from ..."). */
export async function listOrders(user: User, limit = 10) {
  const rows = await db.select({ order: schema.orders, restaurantName: schema.restaurants.name })
    .from(schema.orders).innerJoin(schema.restaurants, eq(schema.orders.restaurantId, schema.restaurants.id))
    .where(eq(schema.orders.userId, user.id)).orderBy(desc(schema.orders.placedAt)).limit(limit);
  const out = [];
  for (const r of rows) {
    const items = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, r.order.id));
    out.push(orderView(r.order, r.restaurantName, items.map((i) => ({ dish_id: i.dishId, name: i.name, price: i.price, quantity: i.quantity }))));
  }
  return out;
}

