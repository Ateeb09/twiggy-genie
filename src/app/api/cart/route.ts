import { z } from "zod";
import { handle, json } from "@/lib/http";
import { addToCart, clearCart, viewCart } from "@/services/cart";
import { requireUser } from "../_auth";

const addSchema = z.object({
  dish_id: z.string(), quantity: z.number().int().min(1).max(50).default(1),
  replace_cart: z.boolean().default(false), extra_allergens: z.array(z.string()).default([]),
});

export const GET = handle(async (req: Request) => json(await viewCart(await requireUser(req))));
export const POST = handle(async (req: Request) => json(await addToCart(await requireUser(req), addSchema.parse(await req.json()))));
export const DELETE = handle(async (req: Request) => json(await clearCart(await requireUser(req))));
