import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listRevisions, reviseSalary } from "@/lib/revision";

type Ctx = { params: Promise<{ id: string }> };
const amt = z.coerce.number().int().min(0).max(10000000);

export const GET = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  return ok(await listRevisions(u, id));
});

// a revision from a month: drafts recalculated, paid months get arrears on the next payslip
export const POST = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.object({ eff: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose the month it starts"), basic: amt.refine((v) => v > 0, "Basic is required"), hra: amt, ta: amt, sp: amt, why: z.string().trim().max(200).optional() }));
  await db();
  return ok(await reviseSalary(u, id, d));
});
