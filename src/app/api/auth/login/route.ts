import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { emailZ } from "@/lib/validate";
import { mfaTicket, setSession } from "@/lib/auth";
import { passwordCheck } from "@/lib/login";
import { ipOf, limited } from "@/lib/ratelimit";

// Browser sign-in (cookie). The mobile app uses POST /api/auth/token instead.
export const POST = handler(async (req: Request) => {
  const { email, password } = await body(req, z.object({ email: emailZ, password: z.string().min(1).max(100) }));
  if (await limited(`login:${ipOf(req)}`, 30, 60_000)) throw new HttpError(429, "Too many attempts from this network. Wait a minute and try again.");
  await db();
  const u = await passwordCheck(email, password);
  // two-step login: the password alone opens nothing; the code is checked by POST /api/auth/mfa
  if (u.mfa?.on) return ok({ mfa: true, ticket: await mfaTicket(String(u._id), u.tv ?? 0) });
  await setSession(String(u._id), u.tv ?? 0);
  return ok({ role: u.role });
});
