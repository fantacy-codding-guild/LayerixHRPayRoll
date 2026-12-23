import { db } from "@/lib/db";
import { Att, Company, Req, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requirePerm } from "@/lib/org";
import { teamFilter } from "@/lib/scope";
import { inboxFor } from "@/lib/inbox";
import { holidayDates, weeklyOffOf } from "@/lib/workflow";
import { todayIST } from "@/lib/dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400e3).toISOString().slice(0, 10);

// A manager's home page: the people they look after, who is in today, who is away and what waits for them. No salaries.
export const GET = handler(async () => {
  const { u, actor } = await requirePerm("attendance.view");
  await db();
  const today = todayIST(), week = addDays(today, 7);
  const people: A[] = await User.find(teamFilter(u.cid, actor, "attendance.view")).select("name eid desig dept branch active").sort({ name: 1 }).limit(2000).lean();
  const ids = people.map((p) => p._id);
  const [co, att, leaves, inbox]: A[] = await Promise.all([
    Company.findById(u.cid).select("weeklyOff holidays").lean(),
    Att.find({ uid: { $in: ids }, d: today }).select("uid s").lean(),
    Req.find({ cid: u.cid, uid: { $in: ids }, ty: "leave", st: "approved", "d.from": { $lte: week }, "d.to": { $gte: today } }).select("uid d").sort({ "d.from": 1 }).lean(),
    inboxFor(u),
  ]);
  const off = weeklyOffOf(co).includes(new Date(today + "T00:00:00Z").getUTCDay());
  const st = new Map(att.map((a: A) => [String(a.uid), a.s as string]));
  const away = new Set(leaves.filter((l: A) => l.d.from <= today && !l.d.half).map((l: A) => String(l.uid)));
  const who = new Map(people.map((p) => [String(p._id), p]));
  const card = (p: A) => ({ id: String(p._id), name: p.name, eid: p.eid, desig: p.desig });
  const working = people.filter((p) => !off && !holidayDates(co, p.branch).includes(today) && !away.has(String(p._id)));
  const units = new Map<string, { people: number; present: number }>();
  for (const p of people) {
    const k = [p.branch, p.dept].filter(Boolean).join(" / ") || "No branch or department";
    const x = units.get(k) ?? { people: 0, present: 0 };
    x.people++;
    if (st.has(String(p._id)) && st.get(String(p._id)) !== "A") x.present++;
    units.set(k, x);
  }
  return ok({
    today, off, people: people.length, invited: people.filter((p) => !p.active).length,
    present: people.filter((p) => st.has(String(p._id)) && st.get(String(p._id)) !== "A").length,
    away: away.size,
    unmarked: working.filter((p) => p.active && !st.has(String(p._id))).slice(0, 50).map(card),
    leave: leaves.slice(0, 20).map((l: A) => ({ ...card(who.get(String(l.uid))), from: l.d.from, to: l.d.to, half: l.d.half })),
    waiting: inbox.filter((x: A) => x.act).length,
    units: [...units.entries()].map(([name, x]) => ({ name, ...x })).sort((a, b) => b.people - a.people),
  });
});
