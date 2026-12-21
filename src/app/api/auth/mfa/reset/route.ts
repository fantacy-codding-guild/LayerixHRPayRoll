import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { mfaResetFor } from "@/lib/mfa";
import { oidZ } from "@/lib/validate";

// A company-wide HR admin turns off two-step login for someone who lost their phone and recovery codes
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { uid, reason } = await body(req, z.object({ uid: oidZ, reason: z.string().trim().min(3, "Give a reason").max(200) }));
  await db();
  await mfaResetFor(u, uid, reason);
  return ok();
});
