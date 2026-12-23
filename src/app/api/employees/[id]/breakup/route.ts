import { db } from "@/lib/db";
import { Branch, Company, User } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor, targetOf } from "@/lib/org";
import { can } from "@/lib/permissions";
import { logoBytes } from "@/lib/brand";
import { breakupPdf } from "@/lib/pdf4";
import { breakup, breakupRows, exLines, payRules } from "@/lib/salary";
import { monthOf, todayIST } from "@/lib/dates";
import { oidZ } from "@/lib/validate";

// The salary breakup (monthly and annual, to CTC) as a PDF: your own, or someone whose salary you may see.
export const GET = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  if (!oidZ.safeParse(id).success) throw new HttpError(404, "Not found");
  await db();
  const e = await User.findOne({ _id: id, cid: u.cid, role: "emp", deletedAt: { $exists: false } });
  if (!e || (String(e._id) !== String(u._id) && !can(await loadActor(u), "salary.view", targetOf(e)))) throw new HttpError(404, "Not found");
  if (!(e.basic > 0)) throw new HttpError(400, "No salary has been entered for this person yet");
  const co = await Company.findById(u.cid);
  const br = e.branchId ? await Branch.findOne({ _id: e.branchId, cid: u.cid }).select("state").lean() : null;
  const r = payRules(co), date = todayIST();
  const b = breakup(e, r, { m: monthOf(date), state: br?.state, gender: e.gender, ex: exLines(e.extras, co?.components) });
  const later = [r.ctcGrat && "gratuity", r.ctcBonus && "annual bonus", r.ctcIns && "insurance"].filter(Boolean).join(", ");
  const note = ["Amounts are for a full month's work, before income tax (TDS). Each month's payslip is the record of what was paid.",
    r.ptAuto ? "Professional tax is the usual month's amount; the annual figure includes any February or half-yearly difference." : "", later && `Not paid with the monthly salary: ${later}.`].filter(Boolean).join("\n");
  const pdf = await breakupPdf(co?.toJSON(), e.toJSON(), breakupRows(b, r), b.net, note, date, await logoBytes(u.cid));
  return new Response(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Salary_breakup_${String(e.eid || "emp").replace(/[^A-Za-z0-9_-]/g, "")}.pdf"`, "Cache-Control": "private, no-store" },
  });
});
