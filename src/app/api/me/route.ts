import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getUser, publicProfile } from "@/lib/auth";
import { CITY_CENTERS } from "@/lib/geo";
import { HttpError, handle, json } from "@/lib/http";
import { profileUpdateSchema } from "@/services/users";

export const GET = handle(async (req: Request) => {
  const user = await getUser(req);
  if (!user) throw new HttpError(401, "Not signed in");
  return json({ user: publicProfile(user) });
});

export const PATCH = handle(async (req: Request) => {
  const user = await getUser(req);
  if (!user) throw new HttpError(401, "Not signed in");
  const p = profileUpdateSchema.parse(await req.json());
  if (Object.values(p).every((v) => v === undefined)) return json({ user: publicProfile(user) });
  const [updated] = await db.update(schema.users).set({
    ...p,
    // Moving city moves the delivery point; reset the address text unless a new one was given.
    ...(p.city && p.city !== user.city
      ? { ...CITY_CENTERS[p.city], address: p.address ?? `${p.city} city centre` }
      : {}),
  }).where(eq(schema.users.id, user.id)).returning();
  return json({ user: publicProfile(updated) });
});
