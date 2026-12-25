// G3: live order tracking over Server-Sent Events. Sends the status whenever it changes.
// Serverless functions are time-limited, so the stream closes after ~50s and the browser's
// EventSource reconnects automatically.
import { handle } from "@/lib/http";
import { trackOrder } from "@/services/orders";
import { requireUser } from "../../../_auth";

export const maxDuration = 60;

export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await requireUser(req);
  const { id } = await ctx.params;
  const orderId = id === "latest" ? undefined : id;
  await trackOrder(user, { order_id: orderId }); // 404 early if it doesn't exist

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let last = "";
      const started = Date.now();
      while (Date.now() - started < 50_000 && !req.signal.aborted) {
        const o = await trackOrder(user, { order_id: orderId });
        const payload = JSON.stringify(o);
        if (payload !== last) {
          controller.enqueue(enc.encode(`event: status\ndata: ${payload}\n\n`));
          last = payload;
        }
        if (o.status === "DELIVERED" || o.status === "CANCELLED") break;
        await new Promise((r) => setTimeout(r, 4000));
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
});
