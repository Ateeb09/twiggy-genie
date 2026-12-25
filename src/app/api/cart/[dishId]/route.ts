import { z } from "zod";
import { handle, json } from "@/lib/http";
import { updateCartItem } from "@/services/cart";
import { requireUser } from "../../_auth";

// PATCH /api/cart/D0001 {"quantity": 2}   (0 removes)
export const PATCH = handle(async (req: Request, ctx: { params: Promise<{ dishId: string }> }) => {
  const { dishId } = await ctx.params;
  const { quantity } = z.object({ quantity: z.number().int().min(0).max(50) }).parse(await req.json());
  return json(await updateCartItem(await requireUser(req), { dish_id: dishId, quantity }));
});
