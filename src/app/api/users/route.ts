import { db } from "@/lib/db";
import { User, SAFE } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { staffZ } from "@/lib/validate";
import { requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

// HR administrators and MD/owner accounts of this company
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const users = await User.find({ cid: u.cid, role: { $in: ["hr", "md"] }, deletedAt: { $exists: false } }).select(SAFE + " -photo").sort({ name: 1 });
  return ok({ users, me: String(u._id) });
});

// New accounts activate themselves via "First time login" (email OTP), same as employees
export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, staffZ);
  await db();
  if (await User.exists({ email: d.email })) throw new HttpError(409, "Email already registered");
  await User.create({ ...d, cid: u.cid, active: false });
  await audit(u, "create", "admin account", d.email, `Added ${d.role.toUpperCase()} account ${d.name}`);
  return ok();
});
