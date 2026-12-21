import { getUser } from "@/lib/auth";
import { HttpError, handle, json } from "@/lib/http";
import { searchRestaurants, searchSchema } from "@/services/catalog";

const NUMERIC = ["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit"];

// GET /api/restaurants?query=biryani&max_price=300&max_eta_minutes=30
export const GET = handle(async (req: Request) => {
  const user = await getUser(req);
  if (!user) throw new HttpError(401, "Not signed in");
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const raw: Record<string, unknown> = { ...params };
  for (const k of NUMERIC) if (params[k] !== undefined) raw[k] = Number(params[k]);
  if (params.include_closed !== undefined) raw.include_closed = params.include_closed === "true";
  return json(await searchRestaurants(user, searchSchema.parse(raw)));
});
