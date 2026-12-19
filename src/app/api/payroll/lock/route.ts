import { z } from "zod";
import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

// A locked month can't be generated, synced, edited, imported or unpublished. Leave and attendance for it are frozen too.
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { m, lock } = await body(req, z.object({ m: monthZ, lock: z.boolean() }));
  await db();
  await Company.updateOne({ _id: u.cid }, lock ? { $addToSet: { lockedMonths: m } } : { $pull: { lockedMonths: m } });
  await audit(u, lock ? "lock" : "unlock", "payroll", m, `${lock ? "Locked" : "Unlocked"} ${m}`);
  return ok();
});
