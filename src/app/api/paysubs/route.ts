import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { requirePerm } from "@/lib/org";
import { submitOverview, submitPayroll } from "@/lib/finflow";

// HR side (Phase 6): ?m= this month's branches and submissions within the person's payroll reach
export const GET = handler(async (req: Request) => {
  await db();
  const { u } = await requirePerm("payroll.run");
  const m = monthZ.safeParse(new URL(req.url).searchParams.get("m"));
  if (!m.success) throw new HttpError(400, "Invalid month");
  return ok(await submitOverview(u, m.data));
});

// Submit one branch's month to Finance: { m, unit: <branch id> | "none" | "all", note? }
export const POST = handler(async (req: Request) => {
  await db();
  const { u } = await requirePerm("payroll.run");
  const d = await body(req, z.object({ m: monthZ, unit: z.string().regex(/^([0-9a-f]{24}|none|all)$/, "Choose a branch"), note: z.string().trim().max(300).optional() }));
  return ok(await submitPayroll(u, d));
});
