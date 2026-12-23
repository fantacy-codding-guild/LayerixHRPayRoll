import { db } from "@/lib/db";
import { SalaryRev, User, SAFE } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { empEditZ } from "@/lib/validate";
import { dropSession, requireHrAdmin } from "@/lib/auth";
import { deleteReason, softDelete } from "@/lib/people";
import { assertCan, assertMgrInReach, placeIn, requirePerm, targetOf } from "@/lib/org";
import { ensureOrgV2 } from "@/lib/orgauto";
import { positionOf, setPosition } from "@/lib/position";
import { can, hasCompanyWide } from "@/lib/permissions";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

async function find(id: string, cid: unknown) {
  await db();
  const e = await User.findOne({ _id: id, cid, role: "emp", deletedAt: { $exists: false } });
  if (!e) throw new HttpError(404, "Employee not found");
  return e;
}

const PAY = ["basic", "hra", "ta", "sp", "payFreq", "extras", "acc", "pan", "bank", "ifsc", "tax", "fnf", "uan", "pfNo", "esicNo", "aadhaar4"];

export const GET = handler(async (_: Request, { params }: Ctx) => {
  const { u, actor } = await requirePerm("employee.view");
  const { id } = await params;
  const e = await find(id, u.cid);
  assertCan(actor, "employee.view", e);
  const out = (await User.findById(id).select(SAFE))?.toJSON() as Record<string, unknown>;
  if (!can(actor, "salary.view", targetOf(e))) for (const k of PAY) delete out[k]; // pay and bank details need salary.view
  const edit = can(actor, "employee.edit", targetOf(e));
  return ok({ ...out, position: await positionOf(u.cid, e), can: { edit, pay: can(actor, "salary.view", targetOf(e)), roles: hasCompanyWide(actor, "role.manage"), self: String(e._id) === String(u._id), remove: u.acc.hrAll } });
});

const TRACK = ["name", "email", "eid", "desig", "dept", "branch", "basic", "hra", "ta", "sp", "pf", "esic", "payFreq", "mgr", "seeSal", "bank", "acc", "ifsc", "pan", "uan"] as const;

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const { u, actor } = await requirePerm("employee.edit");
  const { id } = await params;
  const e = await find(id, u.cid);
  assertCan(actor, "employee.edit", e);
  if (String(e._id) === String(u._id) && !hasCompanyWide(actor, "employee.edit")) throw new HttpError(403, "You can't edit your own employee record");
  const { position, teamId, ...d } = await body(req, empEditZ);
  await ensureOrgV2(u);
  // a team left out of the request stays, unless the person moves to another department
  const sameDept = (d.dept ?? "") === (e.dept ?? "");
  const place = await placeIn(u.cid, { branch: d.branch, dept: d.dept, teamId: teamId ?? (sameDept && e.teamId ? String(e.teamId) : null) }).catch((x) => {
    if (teamId === undefined && e.teamId) return placeIn(u.cid, { branch: d.branch, dept: d.dept }); // their old team is gone
    throw x;
  });
  // can't move someone out of your own scope; checked on the unit alone, not via the manager field
  assertCan(actor, "employee.edit", { ...targetOf(e), _id: e._id, ...place, mgr: null });
  if (d.mgr !== (e.mgr ? String(e.mgr) : "")) await assertMgrInReach(actor, u.cid, d.mgr);
  if (d.email !== e.email && e.active) throw new HttpError(400, "Email can't be changed after the employee has activated the account");
  if (d.eid !== e.eid && (await User.exists({ cid: u.cid, role: "emp", eid: d.eid })))
    throw new HttpError(409, "Employee ID already exists");
  if (d.mgr && (d.mgr === String(e._id) || !(await User.exists({ _id: d.mgr, cid: u.cid, exited: { $ne: true }, deletedAt: { $exists: false } })))) throw new HttpError(400, "Pick a different manager");

  const before = e.toJSON() as Record<string, unknown>;
  const norm = (v: unknown) => (v === undefined || v === null || v === "" ? "" : String(v));
  // without salary.view the form never received pay or bank fields, so keep what is stored
  if (!can(actor, "salary.view", targetOf(e))) for (const k of PAY) if (k in d) (d as Record<string, unknown>)[k] = before[k];
  // HR people can be employees too: nobody changes their own pay or bank details
  if (String(e._id) === String(u._id)) {
    const own = ["basic", "hra", "ta", "sp", "payFreq", "bank", "acc", "ifsc"].filter((k) => norm(before[k] || "") !== norm((d as Record<string, unknown>)[k] || ""));
    if (own.length || JSON.stringify((before.extras as { k: string; a: number }[] ?? []).map((x) => [x.k, x.a])) !== JSON.stringify(d.extras.map((x) => [x.k, x.a])))
      throw new HttpError(403, "Someone else in HR must change your own pay or bank details");
  }
  // seeing team pay is role management: only company-wide role.manage may change it
  if (!hasCompanyWide(actor, "role.manage")) delete d.seeSal;
  // plain-text log of what actually changed (salary changes are the important ones)
  const changes = TRACK.filter((k) => k in d && norm(before[k]) !== norm((d as Record<string, unknown>)[k])).map((k) =>
    ["basic", "hra", "ta", "sp"].includes(k) ? `${k} ${norm(before[k]) || 0} -> ${norm((d as Record<string, unknown>)[k]) || 0}` : k === "acc" || k === "pan" ? `${k} changed` : `${k}`);
  const { mgr, ...rest } = d;
  // encrypted fields that didn't change are left as stored: re-sealing them would rewrite ciphertext for nothing
  // (and hide which values `migrate:keys` still has to move to the company key)
  for (const k of ["acc", "pan"] as const) if (norm(before[k]) === norm(rest[k])) delete rest[k];
  Object.assign(e, rest);
  e.mgr = mgr || undefined;
  Object.assign(e, { branch: place.branch, dept: place.dept, branchId: place.branchId || undefined, deptId: place.deptId || undefined, teamId: place.teamId || undefined });
  await e.save();
  // a pay change made here is kept in the salary history too (no arrears: use Salary revisions for a backdated change)
  if (["basic", "hra", "ta", "sp"].some((k) => norm(before[k]) !== norm((e as unknown as Record<string, unknown>)[k])))
    await SalaryRev.create({ cid: u.cid, uid: e._id, eff: new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7), old: { basic: before.basic, hra: before.hra, ta: before.ta, sp: before.sp }, now: { basic: e.basic, hra: e.hra, ta: e.ta, sp: e.sp }, why: "Changed on the employee page", by: u._id, bn: u.name });
  dropSession(String(e._id));
  await audit(u, "update", "employee", e._id, `${e.name}: ${changes.join("; ") || "no field changes"}`);
  if (position) await setPosition(u, actor, e, position); // last: it may take away or give access
  return ok();
});

// Soft delete only: payslips, requests and attendance are statutory records and are never removed.
export const DELETE = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireHrAdmin();
  const { id } = await params;
  const reason = await deleteReason(req);
  const e = await find(id, u.cid);
  if (String(e._id) === String(u._id)) throw new HttpError(400, "You can't remove yourself");
  await softDelete(u, e, reason, "employee");
  return ok();
});
