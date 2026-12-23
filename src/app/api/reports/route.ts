import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { reachFilter, requirePerm } from "@/lib/org";
import { reach } from "@/lib/permissions";
import { User } from "@/lib/models";
import { monthZ } from "@/lib/validate";
import { REPORT_TYPES, buildReport } from "@/lib/reports";
import { tableResponse } from "@/lib/table";
import { audit } from "@/lib/audit";

// ?type=register|pf|ecr|esic|pt|tds|loans &m=YYYY-MM &format=json|csv|xlsx|txt
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("report.statutory");
  const p = new URL(req.url).searchParams;
  const type = p.get("type") || "register";
  if (!REPORT_TYPES[type]) throw new HttpError(400, "Unknown report");
  const m = monthZ.parse(p.get("m"));
  const format = p.get("format") || "json";
  await db();
  // limited to the people this person's role covers (a branch HR gets their branches, not the whole company)
  const uids = reach(actor, "report.statutory") === "all" ? null : await User.distinct("_id", { cid: u.cid, role: "emp", ...reachFilter(actor, "report.statutory") });
  const r = await buildReport(type, m, u.cid, uids);
  if (format === "json") return ok({ headers: r.headers, rows: r.rows.slice(0, 500), count: r.rows.length, warnings: r.warnings, title: REPORT_TYPES[type] });
  await audit(u, "export", "report", type, `${REPORT_TYPES[type]} ${m} as ${format}`);
  if (format === "txt") {
    if (type !== "ecr") throw new HttpError(400, "Only the ECR report has a text file");
    if (!r.text) throw new HttpError(400, "No PF members with a UAN for this month. Add UANs on the employee profiles first.");
    return new Response(r.text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${r.name}.txt"`, "Cache-Control": "private, no-store" } });
  }
  return tableResponse(r.name, r.headers, r.rows, format === "xlsx" ? "xlsx" : "csv");
});
