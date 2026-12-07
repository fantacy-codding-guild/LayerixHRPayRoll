import { db } from "../../../../lib/db";
import { Payslip } from "../../../../lib/models";
import { handler, body, ok } from "../../../../lib/api";
import { bulkZ } from "../../../../lib/validate";
import { requireUser } from "../../../../lib/auth";

// Apply publish / credited / PF-deposited / dates to ALL payslips of a month
export const POST = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const { m, ...set } = await body(req, bulkZ);
  await db();
  const r = await Payslip.updateMany({ cid: u.cid, m }, { $set: set });
  return ok({ updated: r.modifiedCount });
});
