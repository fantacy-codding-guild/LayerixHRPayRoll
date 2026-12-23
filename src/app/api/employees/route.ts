import { db } from "@/lib/db";
import { Branch, User, LIST_SAFE } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { empNewZ } from "@/lib/validate";
import { assertMgrInReach, placeIn, reachFilter, requirePerm, targetOf } from "@/lib/org";
import { can, hasCompanyWide } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { sendInvite } from "@/lib/invite";
import { ensureOrgV2 } from "@/lib/orgauto";
import { assertHrRemains, assertMaySetPosition, checkPosition, positionOf, setPosition } from "@/lib/position";
import type { Position } from "@/lib/positionkinds";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PAY = ["basic", "hra", "ta", "sp", "payFreq", "bank", "ifsc", "fnf", "uan", "pfNo", "esicNo", "aadhaar4"];

// Paged list: ?page=1&limit=50&q=search&status=current|active|invited|left|all (current = everyone who hasn't left)&branch=<id>
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("employee.view");
  const p = new URL(req.url).searchParams;
  const page = Math.max(1, Number(p.get("page")) || 1);
  const limit = Math.min(200, Math.max(1, Number(p.get("limit")) || 50));
  const status = p.get("status") || "all";
  const branch = p.get("branch") || "";
  const reachable = { cid: u.cid, role: "emp", deletedAt: { $exists: false }, ...reachFilter(actor, "employee.view") }; // scope is enforced here, not in the UI
  const base = { ...reachable, ...(/^[0-9a-f]{24}$/.test(branch) ? { branchId: branch } : {}) };
  const f: Record<string, unknown> = { ...base };
  if (status === "active") Object.assign(f, { active: true, exited: { $ne: true } });
  else if (status === "invited") Object.assign(f, { active: { $ne: true }, exited: { $ne: true } });
  else if (status === "current") f.exited = { $ne: true };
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
  const branches = await Branch.find({ cid: u.cid, _id: { $in: (await User.distinct("branchId", reachable)).filter(Boolean) } }).select("name").sort({ name: 1 }).lean();
  return ok({
    branches: branches.map((b) => ({ id: String(b._id), name: b.name })),
    // pay and bank details only for people whose salary this person may see
    items: items.map((e) => { const o = e.toJSON() as A; if (!can(actor, "salary.view", targetOf(e))) for (const k of PAY) delete o[k]; return o; }),
    total, page, limit, counts: { all, current: all - left, active, left, invited: all - active - left },
    can: { edit: can(actor, "employee.edit"), pay: can(actor, "salary.view"), export: u.acc.hr, import: u.acc.hrAll },
  });
});

// Add someone. `position` says who they are (employee, team lead, branch manager, HR...). `from` turns an existing
// login-only HR / Finance / owner account into an employee: same login, now with their own payslips and leave.
export const POST = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("employee.edit");
  const { position, from, teamId, ...d } = await body(req, empNewZ);
  const pos: Position = position ?? { kind: "employee", branchIds: [], deptId: null, teamId: null };
  await db();
  await ensureOrgV2(u);
  if (pos.kind !== "employee" || from) assertMaySetPosition(actor);
  const place = await placeIn(u.cid, { branch: d.branch, dept: d.dept, teamId });
  // Scope is checked on the unit alone: naming yourself as manager must not make an out-of-scope record "yours".
  if (!can(actor, "employee.edit", targetOf(place))) throw new HttpError(404, "You can only add people in the branches or departments you look after. Choose one of those.");
  await assertMgrInReach(actor, u.cid, d.mgr);
  await checkPosition(u.cid, pos);
  if (!hasCompanyWide(actor, "role.manage")) delete d.seeSal; // seeing team pay is role management
  if (await User.exists({ cid: u.cid, role: "emp", eid: d.eid })) throw new HttpError(409, "Employee ID already exists");
  if (d.mgr && !(await User.exists({ _id: d.mgr, cid: u.cid, exited: { $ne: true }, deletedAt: { $exists: false } }))) throw new HttpError(400, "The selected manager was not found");

  const data: Record<string, unknown> = { ...d, ...place, cid: u.cid, role: "emp" };
  if (!can(actor, "salary.view", targetOf(place))) for (const k of [...PAY, "acc", "pan", "extras", "tax"]) delete data[k]; // who can't see pay can't set it
  for (const k of ["branchId", "deptId", "teamId", "mgr"]) if (!data[k]) delete data[k];

  let e: A;
  if (from) {
    if (from === String(u._id)) throw new HttpError(403, "Someone else in HR must do this for your own account");
    e = await User.findOne({ _id: from, cid: u.cid, role: { $in: ["hr", "md", "fin"] }, exited: { $ne: true }, deletedAt: { $exists: false } });
    if (!e) throw new HttpError(404, "Account not found");
    if (d.email !== e.email && e.active) throw new HttpError(400, "Email can't be changed after the account has been activated");
    if (d.mgr === from) throw new HttpError(400, "Pick a different manager");
    const was = await positionOf(u.cid, e);
    if (was.kind === "hr" && pos.kind !== "hr") await assertHrRemains(u.cid, e._id);
    e.set({ ...data, bscope: [] });
    await e.save();
    await setPosition(u, actor, e, pos, was);
    await audit(u, "convert", "employee", e._id, `${e.name}: login-only account became an employee (${d.eid})`);
    return ok({ id: String(e._id), emailed: true }); // they already have a login
  }
  if (await User.exists({ email: d.email })) throw new HttpError(409, "This email already has an account. For an HR, Finance or owner account, open Admin accounts and choose Add employee details.");
  e = await User.create({ ...data, active: false });
  await audit(u, "create", "employee", e._id, `Added ${d.name} (${d.eid})`);
  if (pos.kind !== "employee") await setPosition(u, actor, e, pos);
  return ok({ id: String(e._id), emailed: await sendInvite(u.cid, d.name, d.email) });
});
