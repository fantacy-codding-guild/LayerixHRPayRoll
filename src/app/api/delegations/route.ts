import { db } from "@/lib/db";
import { Delegation, User } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { hasCompanyWide } from "@/lib/permissions";
import { delegationZ } from "@/lib/validate";
import { saveDelegation } from "@/lib/approvalservice";
import { todayIST } from "@/lib/dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Hand-offs of approvals while someone is away. Everyone sees their own (given and received); role managers see all.
export const GET = handler(async () => {
  const u = await requireUser();
  const admin = hasCompanyWide(await loadActor(u), "role.manage");
  await db();
  const f: A = { cid: u.cid, toDate: { $gte: todayIST() } };
  if (!admin) f.$or = [{ fromUid: u._id }, { toUid: u._id }];
  const items = await Delegation.find(f).sort({ fromDate: 1 }).lean();
  const people = await User.find({ cid: u.cid, active: true, exited: { $ne: true }, role: { $ne: "md" } }).select("name eid").sort({ name: 1 }).limit(5000).lean();
  const name = new Map(people.map((p: A) => [String(p._id), p.name]));
  return ok({
    admin, me: String(u._id),
    items: items.map((x: A) => ({ ...x, fromName: name.get(String(x.fromUid)) ?? "Former employee", toName: name.get(String(x.toUid)) ?? "Former employee" })),
    people: people.filter((p: A) => String(p._id) !== String(u._id) || admin).map((p: A) => ({ id: String(p._id), name: p.name, eid: p.eid })),
  });
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const admin = hasCompanyWide(await loadActor(u), "role.manage");
  const d = await body(req, delegationZ);
  await db();
  const x = await saveDelegation(u, d, admin);
  return ok({ id: String(x._id) });
});
