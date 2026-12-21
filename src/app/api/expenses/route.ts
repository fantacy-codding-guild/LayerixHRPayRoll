import { db } from "@/lib/db";
import { Req } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { categories, draftsWithFlags } from "@/lib/expenseservice";
import { FLAG_LABEL } from "@/lib/expenses";

// The employee's expense screen: categories, draft lines (with flags) and submitted claims.
export const GET = handler(async () => {
  const u = await requireUser("emp");
  await db();
  const [cats, drafts, claims] = await Promise.all([
    categories(u.cid), draftsWithFlags(u),
    Req.find({ uid: u._id, ty: "exp" }).sort({ createdAt: -1 }).limit(60).lean(),
  ]);
  return ok({ categories: cats, drafts, claims, flagLabels: FLAG_LABEL });
});
