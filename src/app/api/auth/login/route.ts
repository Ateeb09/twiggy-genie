import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { authCookie, publicProfile, signToken, verifyPassword } from "@/lib/auth";
import { HttpError, handle, json } from "@/lib/http";

const bodySchema = z.object({ email: z.string().email(), password: z.string() });

export const POST = handle(async (req: Request) => {
  const { email, password } = bodySchema.parse(await req.json());
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email.toLowerCase())).limit(1);
  // Same message for unknown email and wrong password, so we don't leak which emails exist.
  if (!user || !(await verifyPassword(password, user.passwordHash))) throw new HttpError(401, "Invalid email or password");
  const token = await signToken(user.id);
  return json({ token, user: publicProfile(user) }, 200, { "Set-Cookie": authCookie(token) });
});
