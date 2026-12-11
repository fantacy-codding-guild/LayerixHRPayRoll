import { db } from "../../../../../lib/db";
import { User } from "../../../../../lib/models";
import { handler, body, ok, HttpError } from "../../../../../lib/api";
import { statusZ } from "../../../../../lib/validate";
import { requireUser } from "../../../../../lib/auth";

// Mark an employee as left the company (login blocked, history kept) or bring them back
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser("hr");
  const { id } = await params;
  const d = await body(req, statusZ);
  await db();
  const e = await User.findOne({ _id: id, cid: u.cid, role: "emp" });
  if (!e) throw new HttpError(404, "Employee not found");
  if (d.action === "left") {
    e.exited = true;
    e.lwd = d.lwd || new Date().toISOString().slice(0, 10);
  } else {
    e.exited = false;
    e.lwd = undefined;
  }
  await e.save();
  return ok();
});
