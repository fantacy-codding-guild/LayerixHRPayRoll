import { db } from "@/lib/db";
import { ExpenseLine } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { deleteReceipt, saveReceipt } from "@/lib/files";

// Attach a receipt to one of your draft lines (multipart: file, lineId). At most 5 per line.
export const POST = handler(async (req: Request) => {
  const u = await requireUser("emp");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file"), lineId = String(form?.get("lineId") ?? "");
  if (!(file instanceof File) || !/^[0-9a-f]{24}$/.test(lineId)) throw new HttpError(400, "Choose a file");
  await db();
  const line = await ExpenseLine.findOne({ _id: lineId, cid: u.cid, uid: u._id, st: "draft" });
  if (!line) throw new HttpError(404, "Draft line not found");
  if ((line.receipts ?? []).length >= 5) throw new HttpError(400, "At most 5 receipts per line");
  const saved = await saveReceipt(u.cid, u._id, file);
  const done = await ExpenseLine.updateOne({ _id: line._id, st: "draft" }, { $push: { receipts: saved } });
  if (!done.modifiedCount) { await deleteReceipt(saved.id); throw new HttpError(409, "The line was submitted meanwhile"); }
  return ok({ id: String(saved.id), name: saved.name });
});
