import { db } from "../../../../lib/db";
import { Payslip, User, SAFE } from "../../../../lib/models";
import { handler, body, ok, HttpError } from "../../../../lib/api";
import { empZ } from "../../../../lib/validate";
import { requireUser } from "../../../../lib/auth";

type Ctx = { params: Promise<{ id: string }> };

async function find(id: string, cid: unknown) {
  await db();
  const e = await User.findOne({ _id: id, cid, role: "emp" });
  if (!e) throw new HttpError(404, "Employee not found");
  return e;
}

export const GET = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser("hr");
  const { id } = await params;
  await find(id, u.cid);
  return ok(await User.findById(id).select(SAFE));
});

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser("hr");
  const { id } = await params;
  const e = await find(id, u.cid);
  const d = await body(req, empZ);
  if (d.email !== e.email && e.active) throw new HttpError(400, "Email can't be changed after the employee has activated the account");
  if (d.eid !== e.eid && (await User.exists({ cid: u.cid, role: "emp", eid: d.eid })))
    throw new HttpError(409, "Employee ID already exists");
  Object.assign(e, d);
  await e.save();
  return ok();
});

// Permanent delete: removes the employee AND all their payslips. Use "left company" to keep history.
export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser("hr");
  const { id } = await params;
  const e = await find(id, u.cid);
  await Payslip.deleteMany({ uid: e._id });
  await e.deleteOne();
  return ok();
});
