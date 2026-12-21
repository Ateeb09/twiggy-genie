// Required contract: POST /api/eval/token with {"diet","allergens","city","budget"}
// creates a FRESH user with that profile and returns {"token"}, usable as the MCP bearer token.
import { randomUUID, randomBytes } from "node:crypto";
import { signToken } from "@/lib/auth";
import { handle, json } from "@/lib/http";
import { createUser, profileSchema } from "@/services/users";

export const POST = handle(async (req: Request) => {
  const profile = profileSchema.parse(await req.json().catch(() => ({})));
  const user = await createUser(
    `eval+${randomUUID()}@twiggy.test`,
    randomBytes(24).toString("hex"), // throwaway user, nobody logs in with this password
    { ...profile, name: profile.name ?? "Eval User" },
  );
  return json({ token: await signToken(user.id), user_id: user.id });
});
