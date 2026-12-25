import { z } from "zod";
import { handle, json } from "@/lib/http";
import { listOrders, placeOrder } from "@/services/orders";
import { requireUser } from "../_auth";

const placeSchema = z.object({
  confirmation_id: z.string(),
  confirm_high_value: z.boolean().default(false),
  confirm_over_budget: z.boolean().default(false),
});

export const GET = handle(async (req: Request) => json({ orders: await listOrders(await requireUser(req)) }));
export const POST = handle(async (req: Request) => json(await placeOrder(await requireUser(req), placeSchema.parse(await req.json())), 201));
