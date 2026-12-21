import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { submitClaim } from "@/lib/expenseservice";

export const POST = handler(async (req: Request) => {
  const u = await requireUser("emp");
  const d = await body(req, z.object({ ids: z.array(z.string().regex(/^[0-9a-f]{24}$/)).min(1).max(200), title: z.string().max(80).default("") }));
  await db();
  const r = await submitClaim(u, d.ids, d.title);
  return ok({ id: String(r._id) });
});
