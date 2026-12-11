import { db } from "../../../../lib/db";
import { Payslip, User } from "../../../../lib/models";
import { handler, HttpError } from "../../../../lib/api";
import { requireUser } from "../../../../lib/auth";
import { monthZ } from "../../../../lib/validate";
import { daysInMonth, payrollFilter } from "../../../../lib/payroll";
import { tableResponse } from "../../../../lib/table";

// Monthly salary sheet. Employees without a payslip yet are listed too (with default working days),
// so the file doubles as an attendance template: fill "Absent Days (LOP)", then import it back.
const HEAD = ["Employee ID", "Name", "Email", "Working Days", "Absent Days (LOP)", "Casual Leave", "Medical Leave", "Payable Days",
  "Basic", "HRA", "Travel Allowance", "Special Allowance", "Gross", "PF (Employee)", "ESIC (Employee)", "Professional Tax", "Advance",
  "Net Pay", "PF (Employer)", "ESIC (Employer)", "Admin Charges", "CTC", "Salary Date", "Salary Credited", "PF Date", "PF Deposited", "Published"];

export const GET = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const url = new URL(req.url);
  const m = monthZ.safeParse(url.searchParams.get("m"));
  if (!m.success) throw new HttpError(400, "Invalid month");
  const format = url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  await db();

  const slips = await Payslip.find({ cid: u.cid, m: m.data }).populate("uid", "name eid email").lean();
  const have = new Set(slips.map((s) => String(s.uid?._id)));
  const yn = (b?: boolean) => (b ? "Yes" : "No");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[][] = slips.map((s: any) => [
    s.uid?.eid, s.uid?.name, s.uid?.email, s.wd, s.lop || 0, s.cl || 0, s.ml || 0, s.pd, s.basic, s.hra, s.ta, s.sp, s.gross,
    s.pfE, s.esiE || 0, s.ptax || 0, s.adv || 0, s.net, s.pfR, s.esiR || 0, s.adm, s.ctc, s.payDate, yn(s.paid), s.pfDate, yn(s.pfDone), yn(s.pub),
  ]);
  const others = await User.find(payrollFilter(u.cid, m.data)).select("name eid email");
  for (const e of others) {
    if (have.has(String(e._id))) continue;
    rows.push([e.eid, e.name, e.email, daysInMonth(m.data), 0, 0, 0, "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "No", "", "No", "No"]);
  }
  rows.sort((a, b) => String(a[0] ?? "").localeCompare(String(b[0] ?? ""), undefined, { numeric: true }));
  return tableResponse(`Payroll_${m.data}`, HEAD, rows, format);
});
