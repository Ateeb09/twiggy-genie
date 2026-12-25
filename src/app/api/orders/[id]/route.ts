import { handle, json } from "@/lib/http";
import { trackOrder } from "@/services/orders";
import { requireUser } from "../../_auth";

// GET /api/orders/latest or /api/orders/<uuid>
export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return json(await trackOrder(await requireUser(req), { order_id: id === "latest" ? undefined : id }));
});
