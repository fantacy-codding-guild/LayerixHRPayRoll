import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { staffPatchZ } from "@/lib/validate";
import { dropSession, requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { deleteReason, softDelete } from "@/lib/people";
import { assertHrRemains, syncAccountRole } from "@/lib/position";

type Ctx = { params: Promise<{ id: string }> };

async function target(id: string, cid: unknown) {
  await db();
  const t = await User.findOne({ _id: id, cid, role: { $in: ["hr", "md", "fin"] }, deletedAt: { $exists: false } });
  if (!t) throw new HttpError(404, "Account not found");
  return t;
}

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const me = await requireHrAdmin();
  const { id } = await params;
  const t = await target(id, me.cid);
  const d = await body(req, staffPatchZ);
  if (String(t._id) === String(me._id) && d.role && d.role !== "hr") throw new HttpError(400, "You can't remove your own HR access");
  const moved = !!d.role && d.role !== t.role;
  if (moved && d.role !== "hr") await assertHrRemains(me.cid, t._id);
  Object.assign(t, d);
  if (moved) t.bscope = []; // the new type covers the whole company; an old branch limit belongs to the old one
  await t.save();
  if (moved) await syncAccountRole(me, t);
  dropSession(String(t._id));
  await audit(me, "update", "admin account", t._id, `${t.name}: ${JSON.stringify(d)}`);
  return ok();
});

// Soft delete: the account can't sign in and leaves the list, but its record (named in audits and approvals) stays.
export const DELETE = handler(async (req: Request, { params }: Ctx) => {
  const me = await requireHrAdmin();
  const { id } = await params;
  const reason = await deleteReason(req);
  const t = await target(id, me.cid);
  if (String(t._id) === String(me._id)) throw new HttpError(400, "You can't delete your own account");
  await softDelete(me, t, reason, "admin account");
  return ok();
});
