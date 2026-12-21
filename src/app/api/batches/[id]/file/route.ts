import { db } from "@/lib/db";
import { handler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { workbookResponse } from "@/lib/table";
import { batchFileRows } from "@/lib/payables";

// The bank file for a batch. Full account numbers, so: a signed-in session with prepare or release rights,
// two-step login, no caching, and an audit row. Never emailed.
export const GET = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  const f = await batchFileRows(u, id);
  return workbookResponse(`payment-batch-${f.no}`, [{ name: `Batch ${f.no}`, headers: f.header, rows: f.rows }]);
});
