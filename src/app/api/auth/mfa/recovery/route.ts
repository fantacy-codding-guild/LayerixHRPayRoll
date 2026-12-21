import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { mfaNewRecovery } from "@/lib/mfa";

// New recovery codes (the old ones stop working)
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const { code } = await body(req, z.object({ code: z.string().trim().min(6).max(20) }));
  await db();
  return ok(await mfaNewRecovery(u, code));
});
