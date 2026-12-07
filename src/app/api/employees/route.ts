import { db } from "../../../lib/db";
import { User, SAFE } from "../../../lib/models";
import { handler, body, ok, HttpError } from "../../../lib/api";
import { empZ } from "../../../lib/validate";
import { requireUser } from "../../../lib/auth";

export const GET = handler(async () => {
  const u = await requireUser("hr");
  await db();
  return ok(
    await User.find({ cid: u.cid, role: "emp" })
      .select(SAFE + " -photo")
      .sort({ eid: 1 }),
  );
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const d = await body(req, empZ);
  await db();
  if (await User.exists({ cid: u.cid, role: "emp", eid: d.eid }))
    throw new HttpError(409, "Employee ID already exists");
  const e = await User.create({ ...d, cid: u.cid, role: "emp", active: false });
  return ok({ id: String(e._id) });
});
