import { db } from "@/lib/db";
import { Payslip, Req, Att, User, SAFE } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { empZ } from "@/lib/validate";
import { dropSession, requireHr, requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

async function find(id: string, cid: unknown) {
  await db();
  const e = await User.findOne({ _id: id, cid, role: "emp" });
  if (!e) throw new HttpError(404, "Employee not found");
  return e;
}

export const GET = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireHr();
  const { id } = await params;
  await find(id, u.cid);
  return ok(await User.findById(id).select(SAFE));
});

const TRACK = ["name", "email", "eid", "desig", "dept", "branch", "basic", "hra", "ta", "sp", "pf", "esic", "mgr", "mscope", "fin", "seeSal", "bank", "acc", "ifsc", "pan", "uan"] as const;

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireHr();
  const { id } = await params;
  const e = await find(id, u.cid);
  const d = await body(req, empZ);
  if (d.email !== e.email && e.active) throw new HttpError(400, "Email can't be changed after the employee has activated the account");
  if (d.eid !== e.eid && (await User.exists({ cid: u.cid, role: "emp", eid: d.eid })))
    throw new HttpError(409, "Employee ID already exists");
  if (d.mgr && (d.mgr === String(e._id) || !(await User.exists({ _id: d.mgr, cid: u.cid, role: "emp" })))) throw new HttpError(400, "Pick a different manager");

  // plain-text log of what actually changed (salary changes are the important ones)
  const before = e.toJSON() as Record<string, unknown>;
  const norm = (v: unknown) => (v === undefined || v === null || v === "" ? "" : String(v));
  const changes = TRACK.filter((k) => norm(before[k]) !== norm((d as Record<string, unknown>)[k])).map((k) =>
    ["basic", "hra", "ta", "sp"].includes(k) ? `${k} ${norm(before[k]) || 0} -> ${norm((d as Record<string, unknown>)[k]) || 0}` : k === "acc" || k === "pan" ? `${k} changed` : `${k}`);

  const { mgr, ...rest } = d;
  Object.assign(e, rest);
  e.mgr = mgr || undefined;
  await e.save();
  dropSession(String(e._id));
  await audit(u, "update", "employee", e._id, `${e.name}: ${changes.join("; ") || "no field changes"}`);
  return ok();
});

// Permanent delete: removes the employee AND all their payslips, requests and attendance. Use "left company" to keep history.
export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireHrAdmin();
  const { id } = await params;
  const e = await find(id, u.cid);
  await Promise.all([Payslip.deleteMany({ uid: e._id }), Req.deleteMany({ uid: e._id }), Att.deleteMany({ uid: e._id }), User.updateMany({ mgr: e._id }, { $unset: { mgr: 1 } })]);
  await e.deleteOne();
  dropSession(String(e._id));
  await audit(u, "delete", "employee", e._id, `Permanently deleted ${e.name} (${e.eid})`);
  return ok();
});
