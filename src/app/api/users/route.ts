import { db } from "@/lib/db";
import { Role, User, UserRole, SAFE } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { staffZ } from "@/lib/validate";
import { requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { sendInvite } from "@/lib/invite";
import { loadActor } from "@/lib/org";
import { assertEmailFree } from "@/lib/people";
import { ensureOrgV2 } from "@/lib/orgauto";
import { positionReader, syncAccountRole } from "@/lib/position";
import { positionInfo } from "@/lib/positionkinds";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

// Login-only accounts (HR, Finance, owner) and, for reference, the employees who hold one of those roles
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const users = await User.find({ cid: u.cid, role: { $in: ["hr", "md", "fin"] }, deletedAt: { $exists: false } }).select(SAFE + " -photo").sort({ name: 1 });
  const office = await Role.find({ cid: u.cid, key: { $in: ["hr_admin", "finance", "md"] } }).distinct("_id");
  const uids = await UserRole.distinct("uid", { cid: u.cid, roleId: { $in: office }, scope: { $ne: "self" } });
  const emps: A[] = await User.find({ cid: u.cid, _id: { $in: uids }, role: "emp", exited: { $ne: true }, deletedAt: { $exists: false } }).select("name email role active mfa.on bscope").sort({ name: 1 }).lean();
  const position = await positionReader(u.cid);
  const staff = [];
  for (const e of emps) {
    const p = position(e);
    staff.push({ id: String(e._id), name: e.name, email: e.email, active: !!e.active, mfa: !!e.mfa?.on, roles: [positionInfo(p.kind).label, ...p.also] });
  }
  return ok({ users, staff, me: String(u._id) });
});

// New accounts activate themselves via "First time login" (email OTP), same as employees
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, staffZ);
  await db();
  await ensureOrgV2(u);
  await assertEmailFree(u, await loadActor(u), d.email, "login");
  const x = await User.create({ ...d, cid: u.cid, active: false });
  if (d.role === "fin") await syncAccountRole(u, x);
  await audit(u, "create", "admin account", d.email, `Added ${d.role.toUpperCase()} account ${d.name}`);
  return ok({ id: String(x._id), emailed: await sendInvite(u.cid, d.name, d.email) });
});
