import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { mfaSetup } from "@/lib/mfa";

// Step 1 of turning on two-step login: a new key for the authenticator app
export const POST = handler(async (req: Request) => {
  const u = await requireUser(undefined, { enroll: true }); // works before two-step login is set up
  const { password } = await body(req, z.object({ password: z.string().min(1).max(100) }));
  await db();
  return ok(await mfaSetup(u, password));
});
