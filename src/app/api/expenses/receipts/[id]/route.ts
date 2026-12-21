import { db } from "@/lib/db";
import { ExpenseLine } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { assertReceiptAccess } from "@/lib/expenseservice";
import { deleteReceipt, readReceipt } from "@/lib/files";

type Ctx = { params: Promise<{ id: string }> };

// Served only through this authorised route. Sandboxed so a PDF can't run script in the app's origin.
export const GET = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  await assertReceiptAccess(u, id);
  const f = await readReceipt(u.cid, id);
  return new Response(new Uint8Array(f.body), { headers: {
    "content-type": f.type, "content-disposition": `inline; filename="${f.name.replace(/[^\w.\- ]/g, "_")}"`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  } });
});

// Only from a line that is still a draft: once claimed, receipts are kept (retention).
export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser("emp");
  const { id } = await params;
  if (!/^[0-9a-f]{24}$/.test(id)) throw new HttpError(404, "Not found");
  await db();
  const line = await ExpenseLine.findOne({ cid: u.cid, uid: u._id, st: "draft", "receipts.id": id });
  if (!line) throw new HttpError(404, "Receipt not found on a draft line");
  await ExpenseLine.updateOne({ _id: line._id, st: "draft" }, { $pull: { receipts: { id: line.receipts.find((r: { id: unknown }) => String(r.id) === id).id } } });
  await deleteReceipt(id);
  return ok();
});
