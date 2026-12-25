import { handle, json } from "@/lib/http";
import { cancelOrder } from "@/services/orders";
import { requireUser } from "../../../_auth";

export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return json(await cancelOrder(await requireUser(req), { order_id: id }));
});
