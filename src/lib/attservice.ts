import { Att, Req, User } from "./models";
import { HttpError } from "./api";
import type { SessionUser } from "./auth";
import { missedDays } from "./attendance";
import { auditMany } from "./audit";
import { ATT_LABEL } from "./consts";
import { reachFilter, targetOf } from "./org";
import { holdsRole, manages, type Actor } from "./permissions";
import { teamFilter } from "./scope";
import { assertUnlocked, holidayDates, isLocked, validTime, weeklyOffOf } from "./workflow";
import { dayOfWeek, todayIST } from "./dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// GPS coordinates never leave the server in attendance views (Phase 8.3 notice: HR sees the office and the distance)
const NO_COORDS = "-gin.la -gin.lo -gin.acc -gout.la -gout.lo -gout.acc";
/** How far back an employee may ask for missed days to be marked. */
export const ASK_DAYS = 90;

const daysBack = (d: string) => Math.round((Date.parse(todayIST()) - Date.parse(d)) / 86400e3);
export const mgrDaysOf = (co: A): number => co?.policy?.mgrDays ?? 7;

/**
 * The employee whose attendance is asked for (yourself when no uid is given), in the caller's company only. `self` comes
 * from the record found, never from the id as sent: the database also accepts the same id written in capitals.
 */
export async function attTarget(u: { _id: unknown; cid: unknown }, uid?: string | null) {
  const t = await User.findOne({ _id: uid || u._id, cid: u.cid, role: "emp" });
  if (!t) throw new HttpError(404, "Employee not found");
  return { t, self: String(t._id) === String(u._id) };
}

/** How `actor` may mark this person's attendance: as HR, as their manager, or not at all. Never for yourself: it changes pay. */
export function attRights(actor: Actor, t: A): "hr" | "mgr" | null {
  if (String(t._id) === String(actor.id)) return null;
  const x = targetOf(t);
  return holdsRole(actor, "hr_admin", x) ? "hr" : manages(actor, "attendance.fill", x) ? "mgr" : null;
}

/** Managers mark today and the last `mgrDays` days; HR any day. Nobody a day to come or a month locked for payroll. */
const dayOpen = (rights: "hr" | "mgr" | null, co: A, d: string) =>
  !!rights && d <= todayIST() && !isLocked(co, d.slice(0, 7)) && (rights === "hr" || daysBack(d) <= mgrDaysOf(co));

/** One person's month: what is marked, their leave, the past working days not marked, and the days they asked about. */
export async function attMonth(co: A, t: A, m: string) {
  const [att, reqs, asks] = await Promise.all([
    Att.find({ uid: t._id, d: { $gte: `${m}-01`, $lte: `${m}-31` } }).select(NO_COORDS).sort({ d: 1 }).lean<A[]>(),
    Req.find({ uid: t._id, ty: "leave", st: { $in: ["pending", "approved"] }, "d.from": { $lte: `${m}-31` }, "d.to": { $gte: `${m}-01` } }).select("d st").lean<A[]>(),
    Req.find({ uid: t._id, ty: "att", st: "pending", "d.m": m }).select("d.days").lean<A[]>(),
  ]);
  const leaves: { c: string; from: string; to: string; half?: string; st: string }[] = reqs.map((l) => ({ ...l.d, st: l.st }));
  const missed = missedDays(m, { weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, t.branch), att, leaves, today: todayIST(), doj: t.doj, lwd: t.exited ? t.lwd : undefined });
  const asked: string[] = [...new Set<string>(asks.flatMap((r) => r.d.days ?? []))];
  return { att, leaves, missed, asked };
}

/** Of the missed days, the ones this person may mark. */
export const fillable = (rights: "hr" | "mgr" | null, co: A, missed: string[]) => missed.filter((d) => dayOpen(rights, co, d));
/** Of the missed days, the ones the employee can only get marked by asking: too old to mark themselves, not asked yet. */
export const askable = (co: A, missed: string[], asked: string[]) =>
  missed.filter((d) => daysBack(d) > (co?.policy?.attDays ?? 2) && daysBack(d) <= ASK_DAYS && !asked.includes(d) && !isLocked(co, d.slice(0, 7)));

// ---------------- the day sheet: a manager's (or HR's) people on one day ----------------

/** Everyone this person may see on day `d`, with what is recorded and whether they may mark it. */
export async function daySheet(u: SessionUser, actor: Actor, co: A, d: string) {
  const f = u.acc.staff ? { cid: u.cid, role: "emp", exited: { $ne: true }, ...reachFilter(actor, "attendance.view") } : teamFilter(u.cid, actor, "attendance.view");
  const people = (await User.find(f).select("name eid desig dept branch branchId deptId teamId mgr doj").sort({ name: 1 }).limit(1000).lean<A[]>()).filter((p) => !p.doj || p.doj <= d);
  const ids = people.map((p) => p._id);
  const [recs, leaves] = await Promise.all([
    Att.find({ uid: { $in: ids }, d }).select("uid s tin tout by bn src").lean<A[]>(),
    Req.find({ cid: u.cid, uid: { $in: ids }, ty: "leave", st: { $in: ["pending", "approved"] }, "d.from": { $lte: d }, "d.to": { $gte: d } }).select("uid d st").lean<A[]>(),
  ]);
  const recOf = new Map(recs.map((r) => [String(r.uid), r])), leaveOf = new Map(leaves.map((l) => [String(l.uid), l]));
  const off = weeklyOffOf(co).includes(dayOfWeek(d));
  const holidays: A[] = (co?.holidays ?? []).filter((h: A) => h.d === d);
  return people.map((p) => {
    const r = recOf.get(String(p._id)), l = leaveOf.get(String(p._id));
    const h = holidays.find((x) => !x.br || x.br === p.branch);
    return {
      id: String(p._id), name: p.name, eid: p.eid, dept: p.dept, s: r?.s ?? "", tin: r?.tin, tout: r?.tout, bn: r?.by ? r.bn : undefined,
      own: !!r && !r.by, leave: l ? { c: l.d.c, half: !!l.d.half, st: l.st } : null, off: h ? h.n || "Holiday" : off ? "Week off" : "",
      can: dayOpen(attRights(actor, p), co, d) && !(l?.st === "approved" && !l.d.half) && (!r || String(r.by) === String(u._id)),
    };
  });
}

/**
 * Marks people on the day sheet ("" takes the mark back). It fills empty days and changes marks this same person made;
 * what the employee, another manager or a device recorded stays, and HR corrects that in the person's month.
 */
export async function saveDay(u: SessionUser, actor: Actor, co: A, d: string, marks: { uid: string; s: string }[], why: string) {
  if (d > todayIST()) throw new HttpError(400, "You can't mark a future date");
  assertUnlocked(co, d.slice(0, 7));
  const want = new Map(marks.map((x) => [x.uid, x.s]));
  const people = await User.find({ _id: { $in: [...want.keys()] }, cid: u.cid, role: "emp", exited: { $ne: true } }).select("name branch branchId deptId teamId mgr doj").lean<A[]>();
  const mine = people.filter((p) => attRights(actor, p));
  if (!mine.length) throw new HttpError(403, "You can only mark attendance for the people you manage, not for yourself");
  const open = mine.filter((p) => dayOpen(attRights(actor, p), co, d) && (!p.doj || p.doj <= d));
  if (!open.length) throw new HttpError(400, `Managers can mark up to ${mgrDaysOf(co)} days back. For older days, ask the employee to send an attendance request, or ask HR.`);
  const ids = open.map((p) => p._id);
  const [recs, away] = await Promise.all([
    Att.find({ uid: { $in: ids }, d }).select("uid s by").lean<A[]>(),
    Req.find({ uid: { $in: ids }, ty: "leave", st: "approved", "d.half": { $in: [null, ""] }, "d.from": { $lte: d }, "d.to": { $gte: d } }).distinct("uid"),
  ]);
  const recOf = new Map(recs.map((r) => [String(r.uid), r])), onLeave = new Set(away.map(String));
  const ops: A[] = [], log: { ref: unknown; summary: string }[] = [];
  for (const p of open) {
    const id = String(p._id), s = want.get(id) as string, r = recOf.get(id);
    if (onLeave.has(id) || (r && String(r.by) !== String(u._id)) || (r?.s ?? "") === s) continue;
    const ours = { uid: p._id, d, by: u._id };
    if (!s) ops.push({ deleteOne: { filter: ours } });
    else if (r) ops.push({ updateOne: { filter: ours, update: { $set: { s, why }, ...(s === "A" ? { $unset: { tin: 1, tout: 1 } } : {}) } } });
    else ops.push({ updateOne: { filter: { uid: p._id, d }, update: { $setOnInsert: { cid: u.cid, s, by: u._id, bn: u.name, why } }, upsert: true } }); // if they mark it this very moment, theirs stays
    log.push({ ref: p._id, summary: s ? `Marked ${p.name} ${d} = ${s}${r ? ` (was ${r.s})` : ""} (${why})` : `Took back the mark of ${p.name} on ${d} (was ${r?.s})` });
  }
  if (ops.length) {
    await Att.bulkWrite(ops, { ordered: false });
    await auditMany(u, "attendance", "attendance", log);
  }
  return { marked: ops.length, skipped: want.size - ops.length };
}

// ---------------- attendance requests: the employee asks, the reporting person approves ----------------

/** Checks a request to have missed days marked. Only past working days nobody marked, in a month still open. */
export async function attRequestData(emp: A, co: A, raw: A) {
  const m = String(raw.m ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new HttpError(400, "Choose a month");
  assertUnlocked(co, m);
  const s = String(raw.s ?? "");
  if (!ATT_LABEL[s] || s === "A") throw new HttpError(400, "Choose how you worked on these days");
  const tin = raw.tin ? String(raw.tin) : "", tout = raw.tout ? String(raw.tout) : "";
  if ((tin && !validTime(tin)) || (tout && !validTime(tout))) throw new HttpError(400, "Times must be HH:MM");
  if (tin && tout && tout <= tin) throw new HttpError(400, "Out time must be after in time");
  const why = String(raw.why ?? "").trim().slice(0, 200);
  if (why.length < 3) throw new HttpError(400, "Say why the days were not marked");
  const days: string[] = [...new Set<string>((Array.isArray(raw.days) ? raw.days : []).map(String))].sort();
  if (!days.length || days.length > 31) throw new HttpError(400, "Choose at least one day");
  const { missed, asked } = await attMonth(co, emp, m);
  const twice = days.find((d) => asked.includes(d));
  if (twice) throw new HttpError(409, `You have already asked about ${twice}. Wait for the answer, or cancel that request first.`);
  const bad = days.find((d) => !missed.includes(d));
  if (bad) throw new HttpError(400, `${bad.slice(0, 10)} can't be asked for: it is already marked, on leave, a holiday or a day off, or not over yet`);
  if (daysBack(days[0]) > ASK_DAYS) throw new HttpError(400, `You can ask for days up to ${ASK_DAYS} days back. For older days, ask HR.`);
  return { m, days, n: days.length, from: days[0], to: days[days.length - 1], s, why, ...(tin ? { tin } : {}), ...(tout ? { tout } : {}) };
}

/** An approved request marks its days, except those somebody marked in the meantime. */
export async function applyAttRequest(r: A, by: { _id: unknown; name?: string }) {
  const { s, tin, tout, why } = r.d;
  const rec = { cid: r.cid, s, ...(tin ? { tin } : {}), ...(tout ? { tout } : {}), by: by._id, bn: by.name, why: `Asked by the employee: ${why}`.slice(0, 200) };
  await Att.bulkWrite((r.d.days as string[]).map((d) => ({ updateOne: { filter: { uid: r.uid, d }, update: { $setOnInsert: rec }, upsert: true } })), { ordered: false });
}
