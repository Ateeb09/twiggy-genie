// Order lifecycle: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
// Status is derived from elapsed time since placement, so no background worker is needed
// (works on serverless, deterministic, easy to test). CANCELLED is stored explicitly.

export const STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof STATUSES)[number] | "CANCELLED";

/**
 * Demo speed-up. 1 = real time. With SIM_SPEED=10 a 40-minute order is delivered in 4 minutes.
 * Read at call time so tests can change it.
 */
const speed = () => Math.max(1, Number(process.env.SIM_SPEED ?? 1));

/** Minutes after placement at which each status starts, for an order with this ETA. */
export function statusSchedule(etaMinutes: number) {
  const eta = Math.max(etaMinutes, 5);
  return {
    PLACED: 0,
    ACCEPTED: 1,
    PREPARING: 2,
    OUT_FOR_DELIVERY: Math.max(3, Math.round(eta * 0.6)),
    DELIVERED: eta,
  } satisfies Record<(typeof STATUSES)[number], number>;
}

export function deriveStatus(
  order: { placedAt: Date; etaMinutes: number; cancelledAt: Date | null },
  now: Date = new Date(),
): { status: OrderStatus; minutes_remaining: number } {
  if (order.cancelledAt) return { status: "CANCELLED", minutes_remaining: 0 };
  const elapsed = ((now.getTime() - order.placedAt.getTime()) / 60000) * speed();
  const schedule = statusSchedule(order.etaMinutes);
  let status: OrderStatus = "PLACED";
  for (const s of STATUSES) if (elapsed >= schedule[s]) status = s;
  const remaining = Math.max(0, Math.ceil((schedule.DELIVERED - elapsed) / speed()));
  return { status, minutes_remaining: status === "DELIVERED" ? 0 : remaining };
}

/** A customer can cancel until the kitchen starts cooking. */
export const canCancel = (s: OrderStatus) => s === "PLACED" || s === "ACCEPTED";
