import { getUser } from "@/lib/auth";
import { HttpError, handle, json } from "@/lib/http";
import { getMenu } from "@/services/catalog";

export const GET = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getUser(req);
  if (!user) throw new HttpError(401, "Not signed in");
  const { id } = await ctx.params;
  return json(await getMenu(user, id));
});
