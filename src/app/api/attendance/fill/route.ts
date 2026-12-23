import { z } from "zod";
import { db } from "@/lib/db";
import { Att, Company } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { assertUnlocked, ATT_STATUS } from "@/lib/workflow";
import { attMonth, attRights, attTarget, fillable, mgrDaysOf } from "@/lib/attservice";
import { monthZ, oidZ, realDayZ } from "@/lib/validate";
import { audit } from "@/lib/audit";

const fillZ = z.object({
  uid: oidZ, m: monthZ, days: z.array(realDayZ()).min(1, "Choose at least one day").max(31),
  s: z.string().refine((s) => ATT_STATUS.includes(s), "Choose a status"),
  why: z.string().trim().min(3, "A reason is required when you mark attendance for someone else").max(200),
});

/**
 * HR, or the person's manager for recent days, marks several past working days the employee didn't mark, in one go. Only
 * days that are still empty are filled: a day already recorded is never changed here (HR corrects those one at a time).
 */
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const f = await body(req, fillZ);
  await db();
  const { t, self } = await attTarget(u, f.uid);
  if (self) throw new HttpError(403, "You can't fill your own missed days, because they change your pay. Ask your manager or someone else in HR.");
  const rights = attRights(await loadActor(u), t);
  if (!rights) throw new HttpError(403, "Only HR or their manager can mark someone's missed days");
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, f.m);
  const { missed } = await attMonth(co, t, f.m), empty = new Set(fillable(rights, co, missed));
  const days = [...new Set(f.days)].filter((d) => empty.has(d)).sort();
  if (!days.length && f.days.some((d) => missed.includes(d))) throw new HttpError(403, `Managers can mark up to ${mgrDaysOf(co)} days back. For older days, ask the employee to send an attendance request, or ask HR.`);
  if (!days.length) throw new HttpError(409, "None of these days need marking: they are already marked, on leave, a holiday or a day off");
  // $setOnInsert: if the employee marks a day at this very moment, theirs stays
  const r = await Att.bulkWrite(days.map((d) => ({
    updateOne: { filter: { uid: t._id, d }, update: { $setOnInsert: { cid: u.cid, s: f.s, by: u._id, bn: u.name, why: f.why } }, upsert: true },
  })), { ordered: false });
  const marked = r.upsertedCount;
  await audit(u, "attendance", "attendance", t._id, `${rights === "hr" ? "HR" : "Manager"} marked ${marked} missed day(s) for ${t.name} = ${f.s}: ${f.m} ${days.map((d) => d.slice(8)).join(", ")} (${f.why})`);
  return ok({ marked, skipped: f.days.length - marked });
});
