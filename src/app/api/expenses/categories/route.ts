import { db } from "@/lib/db";
import { ExpenseCategory } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requirePolicyEditor } from "@/lib/approvalservice";
import { categories } from "@/lib/expenseservice";
import { expCatZ } from "@/lib/validate";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  const u = await requirePolicyEditor();
  await db();
  return ok({ items: await categories(u.cid, true) });
});

export const POST = handler(async (req: Request) => {
  const u = await requirePolicyEditor();
  const d = await body(req, expCatZ);
  await db();
  const c = await ExpenseCategory.create({ ...d, cid: u.cid });
  await audit(u, "create", "expense category", c._id, `${d.name} (${d.kind}, ${d.taxTreatment})`);
  return ok({ id: String(c._id) });
});
