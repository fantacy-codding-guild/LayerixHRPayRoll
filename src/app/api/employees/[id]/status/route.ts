import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { statusZ } from "@/lib/validate";
import { dropSession, requireHr } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { assertCan, loadActor, unitsHeadedBy } from "@/lib/org";
import { assertHrRemains } from "@/lib/position";

// Mark an employee as left the company (login blocked, history kept) or bring them back
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireHr();
  const { id } = await params;
  const d = await body(req, statusZ);
  await db();
  const e = await User.findOne({ _id: id, cid: u.cid, role: "emp", deletedAt: { $exists: false } });
  if (!e) throw new HttpError(404, "Employee not found");
  assertCan(await loadActor(u), "employee.edit", e); // branch HR: only people in their branches
  if (String(e._id) === String(u._id)) throw new HttpError(403, "Someone else in HR must change your own status");
  if (d.action === "left") {
    const heads = await unitsHeadedBy(u.cid, e._id);
    if (heads.length) throw new HttpError(409, `${e.name} heads ${heads.join(", ")}. Choose a new head on the Organisation screen first.`);
    await assertHrRemains(u.cid, e._id);
    e.exited = true;
    e.lwd = d.lwd || new Date().toISOString().slice(0, 10);
  } else {
    e.exited = false;
    e.lwd = undefined;
  }
  await e.save();
  dropSession(String(e._id));
  await audit(u, d.action === "left" ? "left" : "rejoin", "employee", e._id, d.action === "left" ? `${e.name} left on ${e.lwd}` : `${e.name} re-activated`);
  return ok();
});
