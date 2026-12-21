import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { mfaSignIn, mfaStatus } from "@/lib/mfa";
import { ipOf, limited } from "@/lib/ratelimit";

// Your two-step login status
export const GET = handler(async () => {
  const u = await requireUser(undefined, { enroll: true }); // works before two-step login is set up
  await db();
  return ok(await mfaStatus(u));
});

// Sign-in, second step: the ticket from POST /api/auth/login + a 6-digit app code (or a recovery code)
export const POST = handler(async (req: Request) => {
  const { ticket, code } = await body(req, z.object({ ticket: z.string().min(10).max(2000), code: z.string().trim().min(6).max(20) }));
  if (await limited(`mfa:${ipOf(req)}`, 20, 60_000)) throw new HttpError(429, "Too many attempts from this network. Wait a minute and try again.");
  await db();
  return ok(await mfaSignIn(ticket, code));
});
