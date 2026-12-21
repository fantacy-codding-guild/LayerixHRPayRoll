import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { mfaDisable } from "@/lib/mfa";

// Turn off two-step login on your own account: password + a current code
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const { password, code } = await body(req, z.object({ password: z.string().min(1).max(100), code: z.string().trim().min(6).max(20) }));
  await db();
  await mfaDisable(u, password, code);
  return ok();
});
