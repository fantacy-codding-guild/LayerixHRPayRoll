import { db } from "@/lib/db";
import { ExpenseCategory } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requirePolicyEditor } from "@/lib/approvalservice";
import { expCatZ } from "@/lib/validate";
import { audit } from "@/lib/audit";

// Rate changes apply to new lines only: each line keeps the rate it was saved with. Categories are switched off, not deleted.
export const PUT = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requirePolicyEditor();
  const { id } = await params;
  const d = await body(req, expCatZ);
  await db();
  const c = await ExpenseCategory.findOne({ _id: id, cid: u.cid });
  if (!c) throw new HttpError(404, "Category not found");
  if (c.key && d.kind !== c.kind) throw new HttpError(400, "The calculation type of a built-in category can't be changed");
  const before = `${c.rate ?? ""}/${c.rateFoodProvided ?? ""}/${c.rateFoodNotProvided ?? ""}`;
  Object.assign(c, d);
  await c.save();
  await audit(u, "update", "expense category", c._id, `${c.name}: rates ${before} -> ${c.rate ?? ""}/${c.rateFoodProvided ?? ""}/${c.rateFoodNotProvided ?? ""}${c.active ? "" : " (switched off)"}`);
  return ok();
});
