import { db } from "@/lib/db";
import { Att, Audit, Company, Payslip, Req, User, SAFE } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { requireHrAdmin, requireMfa } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { can, hasCompanyWide } from "@/lib/permissions";
import { workbookResponse } from "@/lib/table";
import { audit } from "@/lib/audit";
import { addMonths, todayIST } from "@/lib/dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Keeps the last 4 characters: enough to recognise an account, useless to misuse. */
const mask = (v?: string | null) => (v ? `${"X".repeat(Math.max(0, v.length - 4))}${v.slice(-4)}` : "");

// Full data export as one Excel workbook. The free MongoDB plan has no backups: download this monthly and keep it safe.
// PAN and bank account numbers are masked by default. ?full=1 gives them in full: that needs the "full backup" permission
// company-wide AND a session opened with a two-step code, and is audited separately.
export const GET = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const full = new URL(req.url).searchParams.get("full") === "1";
  await db();
  if (full) {
    const actor = await loadActor(u);
    if (!can(actor, "data.export_full") || !hasCompanyWide(actor, "data.export_full")) throw new HttpError(403, "Downloading unmasked PAN and bank numbers needs the full-backup permission");
    requireMfa(u);
  }
  const show = full ? (v?: string | null) => v ?? "" : mask;
  const since = `${addMonths(todayIST().slice(0, 7), -12)}-01`;
  const [emps, slips, reqs, att, aud, co] = await Promise.all([
    User.find({ cid: u.cid }).select(SAFE + " -photo"),
    Payslip.find({ cid: u.cid }).lean(),
    Req.find({ cid: u.cid }).lean(),
    Att.find({ cid: u.cid, d: { $gte: since } }).select("-gin.la -gin.lo -gin.acc -gout.la -gout.lo -gout.acc").lean(),
    Audit.find({ cid: u.cid }).sort({ at: -1 }).limit(5000).lean(),
    Company.findById(u.cid),
  ]);
  const name = new Map(emps.map((e: A) => [String(e._id), `${e.eid ?? ""} ${e.name}`.trim()]));
  const j = (v: unknown) => JSON.stringify(v ?? "");
  await Company.updateOne({ _id: u.cid }, { $set: { lastBackup: new Date() } });
  await audit(u, "backup", "backup", u.cid, full ? "Downloaded full data backup WITH unmasked PAN and bank account numbers" : "Downloaded data backup (PAN and bank numbers masked)");
  return workbookResponse(`Backup_${todayIST()}${full ? "_FULL" : ""}`, [
    { name: "Employees", headers: ["Emp ID", "Name", "Email", "Role", "Status", "Designation", "Department", "Branch", "DOJ", "Last working day", "PAN", "UAN", "PF no", "ESIC no", "Bank", "Account", "IFSC", "Basic", "HRA", "Travel", "Special"],
      rows: emps.map((e: A) => [e.eid, e.name, e.email, e.role, e.exited ? "Left" : e.active ? "Active" : "Invited", e.desig, e.dept, e.branch, e.doj, e.lwd, show(e.pan), e.uan, e.pfNo, e.esicNo, e.bank, show(e.acc), e.ifsc, e.basic, e.hra, e.ta, e.sp]) },
    { name: "Payslips", headers: ["Employee", "Month", "Working days", "LOP", "CL", "ML", "Basic", "HRA", "Travel", "Special", "Other earnings", "Gross", "PF", "ESIC", "PT", "TDS", "EMI", "Advance", "Other deductions", "Net", "Employer PF", "Admin", "CTC", "Salary date", "Credited", "PF date", "PF deposited", "Published"],
      rows: slips.map((s: A) => [name.get(String(s.uid)), s.m, s.wd, s.lop, s.cl, s.ml, s.basic, s.hra, s.ta, s.sp, s.exE, s.gross, s.pfE, s.esiE, s.ptax, s.tds, s.emi, s.adv, s.exD, s.net, s.pfR, s.adm, s.ctc, s.payDate, s.paid ? "Yes" : "No", s.pfDate, s.pfDone ? "Yes" : "No", s.pub ? "Yes" : "No"]) },
    { name: "Requests", headers: ["Employee", "Type", "Status", "Details", "Steps", "Payment ref", "Created"],
      rows: reqs.map((r: A) => [name.get(String(r.uid)), r.ty, r.st, j(r.d), r.steps.map((s: A) => `${s.r}:${s.st}${s.bn ? ` by ${s.bn}` : ""}`).join(" > "), r.pay?.ref, r.createdAt ? new Date(r.createdAt).toISOString() : ""]) },
    { name: "Attendance", headers: ["Employee", "Date", "Status", "In", "Out", "Filled by", "Reason"], rows: att.map((a: A) => [name.get(String(a.uid)), a.d, a.s, a.tin, a.tout, a.bn, a.why]) },
    { name: "Audit log", headers: ["When", "Who", "Action", "Entity", "Summary"], rows: aud.map((a: A) => [new Date(a.at).toISOString(), a.bn, a.a, a.e, a.sm]) },
    { name: "Company", headers: ["Field", "Value"], rows: Object.entries(co?.toJSON() ?? {}).filter(([k]) => !["_id"].includes(k)).map(([k, v]) => [k, typeof v === "object" ? j(v) : String(v)]) },
  ]);
});
