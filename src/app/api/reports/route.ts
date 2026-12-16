import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { monthZ } from "@/lib/validate";
import { REPORT_TYPES, buildReport } from "@/lib/reports";
import { tableResponse } from "@/lib/table";
import { audit } from "@/lib/audit";

// ?type=register|pf|ecr|esic|pt|tds|loans &m=YYYY-MM &format=json|csv|xlsx|txt
export const GET = handler(async (req: Request) => {
  const u = await requireStaff();
  const p = new URL(req.url).searchParams;
  const type = p.get("type") || "register";
  if (!REPORT_TYPES[type]) throw new HttpError(400, "Unknown report");
  const m = monthZ.parse(p.get("m"));
  const format = p.get("format") || "json";
  await db();
  const r = await buildReport(type, m, u.cid);
  if (format === "json") return ok({ headers: r.headers, rows: r.rows.slice(0, 500), count: r.rows.length, warnings: r.warnings, title: REPORT_TYPES[type] });
  await audit(u, "export", "report", type, `${REPORT_TYPES[type]} ${m} as ${format}`);
  if (format === "txt") {
    if (type !== "ecr") throw new HttpError(400, "Only the ECR report has a text file");
    if (!r.text) throw new HttpError(400, "No PF members with a UAN for this month. Add UANs on the employee profiles first.");
    return new Response(r.text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${r.name}.txt"`, "Cache-Control": "private, no-store" } });
  }
  return tableResponse(r.name, r.headers, r.rows, format === "xlsx" ? "xlsx" : "csv");
});
