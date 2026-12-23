import { Att, Req, User } from "./models";
import { HttpError } from "./api";
import { missedDays } from "./attendance";
import { holidayDates, weeklyOffOf } from "./workflow";
import { todayIST } from "./dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// GPS coordinates never leave the server in attendance views (Phase 8.3 notice: HR sees the office and the distance)
const NO_COORDS = "-gin.la -gin.lo -gin.acc -gout.la -gout.lo -gout.acc";

/**
 * The employee whose attendance is asked for (yourself when no uid is given), in the caller's company only. `self` comes
 * from the record found, never from the id as sent: the database also accepts the same id written in capitals.
 */
export async function attTarget(u: { _id: unknown; cid: unknown }, uid?: string | null) {
  const t = await User.findOne({ _id: uid || u._id, cid: u.cid, role: "emp" });
  if (!t) throw new HttpError(404, "Employee not found");
  return { t, self: String(t._id) === String(u._id) };
}

/** One person's month: what is marked, their leave, and the past working days still not marked. */
export async function attMonth(co: A, t: A, m: string) {
  const [att, reqs] = await Promise.all([
    Att.find({ uid: t._id, d: { $gte: `${m}-01`, $lte: `${m}-31` } }).select(NO_COORDS).sort({ d: 1 }).lean<A[]>(),
    Req.find({ uid: t._id, ty: "leave", st: { $in: ["pending", "approved"] }, "d.from": { $lte: `${m}-31` }, "d.to": { $gte: `${m}-01` } }).select("d st").lean<A[]>(),
  ]);
  const leaves: { c: string; from: string; to: string; half?: string; st: string }[] = reqs.map((l) => ({ ...l.d, st: l.st }));
  const missed = missedDays(m, { weeklyOff: weeklyOffOf(co), holidays: holidayDates(co, t.branch), att, leaves, today: todayIST(), doj: t.doj, lwd: t.exited ? t.lwd : undefined });
  return { att, leaves, missed };
}
