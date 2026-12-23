import { z } from "zod";
import { db } from "@/lib/db";
import { Att, Company, Req, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor, targetOf } from "@/lib/org";
import { can, holdsRole, manages } from "@/lib/permissions";
import { ATT_STATUS, attendanceWindowOk, holidayDates, validTime, weeklyOffOf, isLocked } from "@/lib/workflow";
import { isDate, nowTimeIST, todayIST } from "@/lib/dates";
import { monthZ } from "@/lib/validate";
import { audit } from "@/lib/audit";

// GPS coordinates never leave the server in attendance views (Phase 8.3 notice: HR sees the office and the distance)
const NO_COORDS = "-gin.la -gin.lo -gin.acc -gout.la -gout.lo -gout.acc";

async function targetFor(u: { _id: unknown; cid: unknown; role: string }, uid?: string | null) {
  const self = !uid || String(uid) === String(u._id);
  const t = await User.findOne({ _id: self ? u._id : uid, cid: u.cid, role: "emp" });
  if (!t) throw new HttpError(404, "Employee not found");
  return { t, self };
}

export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const p = new URL(req.url).searchParams;
  const m = monthZ.parse(p.get("m") || todayIST().slice(0, 7));
  await db();
  const { t, self } = await targetFor(u, p.get("uid"));
  if (!self && !can(await loadActor(u), "attendance.view", targetOf(t))) throw new HttpError(403, "Not allowed");
  const co = await Company.findById(u.cid);
  const [att, leaves] = await Promise.all([
    Att.find({ uid: t._id, d: { $gte: `${m}-01`, $lte: `${m}-31` } }).select(NO_COORDS).sort({ d: 1 }).lean(), // office + distance only
    Req.find({ uid: t._id, ty: "leave", st: { $in: ["pending", "approved"] }, "d.from": { $lte: `${m}-31` }, "d.to": { $gte: `${m}-01` } }).select("d st").lean(),
  ]);
  return ok({
    att, leaves: leaves.map((l: { d: { c: string; from: string; to: string; half?: string }; st: string }) => ({ ...l.d, st: l.st })),
    holidays: (co?.holidays ?? []).filter((h: { br?: string }) => !h.br || h.br === t.branch).map((h: { d: string; n: string }) => ({ d: h.d, n: h.n })),
    weeklyOff: weeklyOffOf(co), today: todayIST(), now: nowTimeIST(), locked: isLocked(co, m),
    policy: { attDays: co?.policy?.attDays ?? 2, mgrDays: co?.policy?.mgrDays ?? 7 },
    target: { id: String(t._id), name: t.name, eid: t.eid }, self,
  });
});

const bodyZ = z.object({
  d: z.string(), s: z.string().optional(), tin: z.string().optional(), tout: z.string().optional(),
  uid: z.string().optional(), why: z.string().max(200).optional(),
});

/**
 * Rules:
 *  - Employee: marks today or up to `attDays` back; can't touch a day a manager filled.
 *  - Manager (direct report / department / branch): fills only days the employee left EMPTY, after the day is over,
 *    up to `mgrDays` back, with a reason. A day the employee already submitted can't be changed by the manager.
 *  - HR: can correct any unlocked day, with a reason.
 *  - No one can change a month once payroll for it is locked.
 */
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const b = await body(req, bodyZ);
  await db();
  const { t, self } = await targetFor(u, b.uid);
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  if (!isDate(b.d)) throw new HttpError(400, "Invalid date");
  const tin = b.tin === "now" ? nowTimeIST() : b.tin;
  const tout = b.tout === "now" ? nowTimeIST() : b.tout;
  if ((tin && !validTime(tin)) || (tout && !validTime(tout))) throw new HttpError(400, "Times must be HH:MM");
  if (tin && tout && tout <= tin) throw new HttpError(400, "Out time must be after in time");
  const existing = await Att.findOne({ uid: t._id, d: b.d });

  if (self) {
    await attendanceWindowOk(co, b.d, "self");
    if (existing?.by) throw new HttpError(403, "This day was filled by your manager and can't be changed");
    if (b.s && (!ATT_STATUS.includes(b.s) || b.s === "A")) throw new HttpError(400, "Invalid status");
    if (!existing && !b.s) throw new HttpError(400, "Choose a status");
    if (existing) { if (b.s) existing.s = b.s; if (tin) existing.tin = tin; if (tout) existing.tout = tout; await existing.save(); }
    else await Att.create({ cid: u.cid, uid: t._id, d: b.d, s: b.s, tin, tout });
    return ok();
  }

  const why = (b.why || "").trim();
  if (why.length < 3) throw new HttpError(400, "A reason is required when you mark attendance for someone else");
  if (!b.s || !ATT_STATUS.includes(b.s)) throw new HttpError(400, "Choose a status");
  const actor = await loadActor(u);
  if (holdsRole(actor, "hr_admin", targetOf(t))) { // HR for this person's branch or the whole company
    await attendanceWindowOk(co, b.d, "hr");
    if (existing) { existing.s = b.s; existing.tin = tin; existing.tout = tout; existing.by = u._id; existing.bn = u.name; existing.why = why; await existing.save(); }
    else await Att.create({ cid: u.cid, uid: t._id, d: b.d, s: b.s, tin, tout, by: u._id, bn: u.name, why });
    await audit(u, "attendance", "attendance", t._id, `HR set ${t.name} ${b.d} = ${b.s} (${why})`);
    return ok();
  }
  if (!manages(actor, "attendance.fill", targetOf(t))) throw new HttpError(403, "Not allowed");
  await attendanceWindowOk(co, b.d, "mgr");
  if (existing) throw new HttpError(403, "The employee already submitted this day, so it is complete and can't be changed");
  await Att.create({ cid: u.cid, uid: t._id, d: b.d, s: b.s, tin, tout, by: u._id, bn: u.name, why });
  await audit(u, "attendance", "attendance", t._id, `Manager filled ${t.name} ${b.d} = ${b.s} (${why})`);
  return ok();
});
