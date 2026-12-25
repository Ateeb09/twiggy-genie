import { getUser } from "@/lib/auth";
import { HttpError } from "@/lib/http";

export async function requireUser(req: Request) {
  const user = await getUser(req);
  if (!user) throw new HttpError(401, "Not signed in");
  return user;
}
