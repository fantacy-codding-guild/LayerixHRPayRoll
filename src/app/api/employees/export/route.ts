import { db } from "../../../../lib/db";
import { User, SAFE } from "../../../../lib/models";
import { handler } from "../../../../lib/api";
import { requireUser } from "../../../../lib/auth";
import { tableResponse } from "../../../../lib/table";

// Column names match the employee import template, so an export can be edited and re-imported
const HEAD = ["Name", "Email", "Employee ID", "Designation", "Department", "Location", "Date of Joining", "Date of Birth", "Mobile",
  "PAN", "Aadhaar", "UAN", "PF Number", "ESIC Number", "Bank Name", "Account Number", "IFSC", "Basic", "HRA", "Travel Allowance",
  "Special Allowance", "PF Applicable", "ESIC Applicable", "Status", "Last Working Day"];

export const GET = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const format = new URL(req.url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  await db();
  const list = await User.find({ cid: u.cid, role: "emp" }).select(SAFE + " -photo").sort({ eid: 1 });
  const yn = (b?: boolean) => (b === false ? "No" : "Yes");
  const rows = list.map((e) => [
    e.name, e.email, e.eid, e.desig, e.dept, e.loc, e.doj, e.dob, e.phone, e.pan, e.aadhaar4, e.uan, e.pfNo, e.esicNo, e.bank, e.acc, e.ifsc,
    e.basic, e.hra, e.ta, e.sp, yn(e.pf), e.esic ? "Yes" : "No", e.exited ? "Left" : e.active ? "Active" : "Invited", e.lwd,
  ]);
  return tableResponse("Employees", HEAD, rows, format);
});
