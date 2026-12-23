import { db } from "@/lib/db";
import { Company, Req, User } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requirePerm } from "@/lib/org";
import { teamFilter } from "@/lib/scope";
import { leaveTypesOf } from "@/lib/workflow";
import { todayIST } from "@/lib/dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// A manager's leave page: every leave of the people they look after in one year (?y=2026), and what each has left.
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("leave.approve");
  const p = new URL(req.url).searchParams.get("y") ?? "", y = /^20\d{2}$/.test(p) ? p : todayIST().slice(0, 4);
  await db();
  const people = await User.find(teamFilter(u.cid, actor, "leave.approve")).select("name eid dept").sort({ name: 1 }).limit(1000).lean<A[]>();
  const [co, reqs] = await Promise.all([
    Company.findById(u.cid).select("leaveTypes").lean(),
    Req.find({ cid: u.cid, uid: { $in: people.map((x) => x._id) }, ty: "leave", "d.from": { $gte: `${y}-01-01`, $lte: `${y}-12-31` } }).select("uid d st steps").sort({ "d.from": -1 }).limit(2000).lean<A[]>(),
  ]);
  const types: { c: string; n: string; q: number; p: string }[] = leaveTypesOf(co);
  const used = new Map<string, number>(); // approved and waiting, as the employee's own balance counts it
  for (const r of reqs) if (r.st === "pending" || r.st === "approved") used.set(`${r.uid} ${r.d.c}`, (used.get(`${r.uid} ${r.d.c}`) ?? 0) + (r.d.days || 0));
  const who = new Map(people.map((x) => [String(x._id), x]));
  return ok({
    y, types: types.map((t) => ({ c: t.c, n: t.n })),
    people: people.map((x) => ({
      id: String(x._id), name: x.name, eid: x.eid, dept: x.dept,
      bal: types.map((t) => { const n = used.get(`${x._id} ${t.c}`) ?? 0; return { c: t.c, used: n, left: t.p === "lop" ? null : Math.max(0, t.q - n) }; }),
    })),
    items: reqs.map((r) => {
      const last = [...(r.steps ?? [])].reverse().find((s: A) => s.st !== "pending");
      return { id: String(r._id), uid: String(r.uid), name: who.get(String(r.uid))?.name, c: r.d.c, from: r.d.from, to: r.d.to, half: r.d.half, days: r.d.days, why: r.d.why, st: r.st, by: last?.bn, note: last?.nt };
    }),
  });
});
