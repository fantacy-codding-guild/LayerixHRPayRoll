import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { mfaEnable } from "@/lib/mfa";

// Step 2: the first code from the app. Returns one-time recovery codes (shown only now).
export const POST = handler(async (req: Request) => {
  const u = await requireUser(undefined, { enroll: true }); // works before two-step login is set up
  const { code } = await body(req, z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the app") }));
  await db();
  return ok(await mfaEnable(u, code));
});
