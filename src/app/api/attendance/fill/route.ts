import { z } from "zod";
import { db } from "@/lib/db";
import { Att, Company } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor, targetOf } from "@/lib/org";
import { holdsRole } from "@/lib/permissions";
import { assertUnlocked, ATT_STATUS } from "@/lib/workflow";
import { attMonth, attTarget } from "@/lib/attservice";
import { monthZ, oidZ, realDayZ } from "@/lib/validate";
import { audit } from "@/lib/audit";

const fillZ = z.object({
  uid: oidZ, m: monthZ, days: z.array(realDayZ()).min(1, "Choose at least one day").max(31),
  s: z.string().refine((s) => ATT_STATUS.includes(s), "Choose a status"),
  why: z.string().trim().min(3, "A reason is required when you mark attendance for someone else").max(200),
});

/**
 * HR marks several past working days an employee didn't mark, in one go. Only days that are still empty are filled: a
 * day the employee, a manager or a device already recorded is never changed here (HR corrects those one at a time).
 */
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const f = await body(req, fillZ);
  await db();
  const { t, self } = await attTarget(u, f.uid);
  if (self) throw new HttpError(403, "You can't fill your own missed days, because they change your pay. Ask someone else in HR.");
  if (!holdsRole(await loadActor(u), "hr_admin", targetOf(t))) throw new HttpError(403, "Only HR can mark several missed days");
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, f.m);
  const empty = new Set((await attMonth(co, t, f.m)).missed);
  const days = [...new Set(f.days)].filter((d) => empty.has(d)).sort();
  if (!days.length) throw new HttpError(409, "None of these days need marking: they are already marked, on leave, a holiday or a day off");
  // $setOnInsert: if the employee marks a day at this very moment, theirs stays
  const r = await Att.bulkWrite(days.map((d) => ({
    updateOne: { filter: { uid: t._id, d }, update: { $setOnInsert: { cid: u.cid, s: f.s, by: u._id, bn: u.name, why: f.why } }, upsert: true },
  })), { ordered: false });
  const marked = r.upsertedCount;
  await audit(u, "attendance", "attendance", t._id, `HR marked ${marked} missed day(s) for ${t.name} = ${f.s}: ${f.m} ${days.map((d) => d.slice(8)).join(", ")} (${f.why})`);
  return ok({ marked, skipped: f.days.length - marked });
});
