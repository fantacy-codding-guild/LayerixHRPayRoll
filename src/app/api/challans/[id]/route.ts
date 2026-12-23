import { db } from "@/lib/db";
import { Challan } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";

export const DELETE = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireHrAdmin();
  const { id } = await params;
  if (!/^[0-9a-f]{24}$/.test(id)) throw new HttpError(404, "Not found");
  await db();
  const c = await Challan.findOneAndDelete({ _id: id, cid: u.cid });
  if (!c) throw new HttpError(404, "Not found");
  await audit(u, "challan-remove", "tds", c._id, `Removed TDS challan for ${c.m}: Rs ${c.amt}, no ${c.no}`);
  return ok();
});
