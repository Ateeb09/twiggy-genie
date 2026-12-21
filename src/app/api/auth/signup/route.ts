import { z } from "zod";
import { createUser, profileSchema } from "@/services/users";
import { authCookie, publicProfile, signToken } from "@/lib/auth";
import { handle, json } from "@/lib/http";

const bodySchema = profileSchema.extend({
  email: z.string().email(),
  password: z.string().min(8).max(100),
});

export const POST = handle(async (req: Request) => {
  const { email, password, ...profile } = bodySchema.parse(await req.json());
  const user = await createUser(email, password, profileSchema.parse(profile));
  const token = await signToken(user.id);
  return json({ token, user: publicProfile(user) }, 201, { "Set-Cookie": authCookie(token) });
});
