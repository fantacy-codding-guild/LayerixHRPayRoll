import { db } from "@/lib/db";
import { handler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getSub } from "@/lib/finflow";
import { tableResponse } from "@/lib/table";
import { audit } from "@/lib/audit";

// The submission's register as a file, behind sign-in (Finance's email only links here). ?format=csv|xlsx
export const GET = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await db();
  const u = await requireUser();
  const r = await getSub(u, (await params).id);
  const format = new URL(req.url).searchParams.get("format") === "csv" ? "csv" : "xlsx";
  await audit(u, "export", "payroll", r.sub._id, `Register of ${r.sub.m} ${r.sub.unit} (${format})`);
  return tableResponse(`Payroll_${r.sub.m}_${String(r.sub.unit).replace(/[^\w-]+/g, "_")}`, ["Emp ID", "Name", "Period", "Gross", "Deductions", "Net pay", "Paid"],
    r.rows.map((x) => [x.eid ?? "", x.name ?? "", x.period, x.gross, x.ded, x.net, x.paid ? "Yes" : "No"]), format);
});
