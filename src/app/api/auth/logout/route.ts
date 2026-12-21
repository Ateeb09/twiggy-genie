import { COOKIE_NAME } from "@/lib/auth";
import { json } from "@/lib/http";

export async function POST() {
  return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0` });
}
