import { handle, json } from "@/lib/http";
import { previewOrder } from "@/services/orders";
import { requireUser } from "../../_auth";

export const POST = handle(async (req: Request) => json(await previewOrder(await requireUser(req))));
