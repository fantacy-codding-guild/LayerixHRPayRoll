import { db } from "@/lib/db";
import { User, LIST_SAFE } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { empZ } from "@/lib/validate";
import { assertCan, assertMgrInReach, reachFilter, requirePerm, resolveUnitIds } from "@/lib/org";
import { hasCompanyWide } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { layout, mailOn, sendMail } from "@/lib/mail";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Paged list: ?page=1&limit=50&q=search&status=active|invited|left|all
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("employee.view");
  const p = new URL(req.url).searchParams;
  const page = Math.max(1, Number(p.get("page")) || 1);
  const limit = Math.min(200, Math.max(1, Number(p.get("limit")) || 50));
  const status = p.get("status") || "all";
  const base = { cid: u.cid, role: "emp", deletedAt: { $exists: false }, ...reachFilter(actor, "employee.view") }; // scope is enforced here, not in the UI
  const f: Record<string, unknown> = { ...base };
  if (status === "active") Object.assign(f, { active: true, exited: { $ne: true } });
  else if (status === "invited") Object.assign(f, { active: { $ne: true }, exited: { $ne: true } });
  else if (status === "left") f.exited = true;
  const q = (p.get("q") || "").trim().slice(0, 60);
  if (q) f.$and = [{ $or: ["name", "email", "eid", "dept", "desig", "branch"].map((k) => ({ [k]: { $regex: esc(q), $options: "i" } })) }];
  await db();
  const [items, total, all, active, left] = await Promise.all([
    User.find(f).select(LIST_SAFE).sort({ eid: 1 }).skip((page - 1) * limit).limit(limit),
    User.countDocuments(f),
    User.countDocuments(base),
    User.countDocuments({ ...base, active: true, exited: { $ne: true } }),
    User.countDocuments({ ...base, exited: true }),
  ]);
  return ok({ items, total, page, limit, counts: { all, active, left, invited: all - active - left } });
});

export const POST = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("employee.edit");
  const d = await body(req, empZ);
  await db();
  const ids = await resolveUnitIds(u.cid, d.branch, d.dept);
  // Scope is checked on the unit alone: naming yourself as manager must not make an out-of-scope record "yours".
  assertCan(actor, "employee.edit", { ...d, ...ids, mgr: null });
  await assertMgrInReach(actor, u.cid, d.mgr);
  if (!hasCompanyWide(actor, "role.manage")) Object.assign(d, { mscope: "", fin: false, seeSal: false }); // access flags are role management
  if (await User.exists({ cid: u.cid, role: "emp", eid: d.eid })) throw new HttpError(409, "Employee ID already exists");
  if (d.mgr && !(await User.exists({ _id: d.mgr, cid: u.cid, role: "emp" }))) throw new HttpError(400, "The selected manager was not found");
  const data: Record<string, unknown> = { ...d, ...ids, cid: u.cid, role: "emp", active: false };
  if (!ids.branchId) delete data.branchId;
  if (!ids.deptId) delete data.deptId;
  if (!d.mgr) delete data.mgr;
  const e = await User.create(data);
  await audit(u, "create", "employee", e._id, `Added ${d.name} (${d.eid})`);
  let emailed = false;
  if (await mailOn(u.cid, "invite")) {
    emailed = await sendMail(d.email, "You have been added to the payroll portal",
      layout("Welcome aboard", `Hello ${d.name}, HR has created your payroll account. To start, open the portal, choose <b>First time login</b>, enter this email address and set your password with the code we send you.`, [["Your email", d.email]], { label: "Open the portal", path: "/activate" }), { cid: u.cid });
  }
  return ok({ id: String(e._id), emailed });
});
