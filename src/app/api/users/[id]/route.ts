import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { staffPatchZ } from "@/lib/validate";
import { dropSession, requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

async function target(id: string, cid: unknown) {
  await db();
  const t = await User.findOne({ _id: id, cid, role: { $in: ["hr", "md"] } });
  if (!t) throw new HttpError(404, "Account not found");
  return t;
}

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const me = await requireHrAdmin();
  const { id } = await params;
  const t = await target(id, me.cid);
  const d = await body(req, staffPatchZ);
  if (String(t._id) === String(me._id) && d.role && d.role !== "hr") throw new HttpError(400, "You can't remove your own HR access");
  Object.assign(t, d);
  await t.save();
  dropSession(String(t._id));
  await audit(me, "update", "admin account", t._id, `${t.name}: ${JSON.stringify(d)}`);
  return ok();
});

export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const me = await requireHrAdmin();
  const { id } = await params;
  const t = await target(id, me.cid);
  if (String(t._id) === String(me._id)) throw new HttpError(400, "You can't delete your own account");
  await t.deleteOne();
  dropSession(String(t._id));
  await audit(me, "delete", "admin account", t._id, `Removed ${t.name} (${t.email})`);
  return ok();
});
