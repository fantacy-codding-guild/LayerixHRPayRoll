// The employee import columns, shared by the import page (column matching), the Excel template and the export,
// so a file can be downloaded, filled or edited, and imported again. No server-only imports: the page uses it too.

export type EmpField = { key: string; label: string; required?: boolean; aliases?: string[]; text?: boolean; hint?: string };

export const EMP_FIELDS: EmpField[] = [
  { key: "name", label: "Name", required: true, aliases: ["employee name", "full name"], hint: "Required" },
  { key: "email", label: "Email", required: true, aliases: ["email id", "mail", "official email"], hint: "Required. It is the login; one per person" },
  { key: "eid", label: "Employee ID", aliases: ["emp id", "empid", "employee code", "emp code", "id"], text: true },
  { key: "desig", label: "Designation", aliases: ["title", "job title"] },
  { key: "posn", label: "Role", aliases: ["access role", "who"], hint: "Employee, Team lead, Department manager or Branch manager. Empty = Employee. HR, Finance and MD/Director are added on the website" },
  { key: "dept", label: "Department", aliases: ["dept"], hint: "Created automatically if it doesn't exist yet" },
  { key: "branch", label: "Branch", aliases: ["office branch", "branch name"], hint: "Created automatically if it doesn't exist yet. Used for holidays, managers and reports" },
  { key: "team", label: "Team", aliases: ["team name"], hint: "Needs a department. Created automatically if it doesn't exist yet" },
  { key: "mgr", label: "Reports To", aliases: ["manager", "reporting manager", "reports to email", "manager email"], hint: "Email or Employee ID of their manager. Empty = the head of their team, department or branch" },
  { key: "loc", label: "Location", aliases: ["work location", "office"], hint: "Work location shown on the payslip" },
  { key: "doj", label: "Date of Joining", aliases: ["doj", "joining date", "date of join"], text: true, hint: "DD/MM/YYYY" },
  { key: "dob", label: "Date of Birth", aliases: ["dob", "birth date"], text: true, hint: "DD/MM/YYYY" },
  { key: "gender", label: "Gender", aliases: ["sex"], hint: "Female, Male or Other (professional tax differs in some states)" },
  { key: "phone", label: "Mobile", aliases: ["phone", "mobile number", "contact", "contact number"], text: true, hint: "10 digits" },
  { key: "pan", label: "PAN", aliases: ["pan number", "pan no"], text: true },
  { key: "aadhaar4", label: "Aadhaar", aliases: ["aadhar", "aadhaar number", "aadhar number"], text: true, hint: "Only the last 4 digits are kept" },
  { key: "uan", label: "UAN", aliases: ["uan number"], text: true, hint: "12 digits" },
  { key: "pfNo", label: "PF Number", aliases: ["pf account number", "pf no", "pf account"], text: true },
  { key: "esicNo", label: "ESIC Number", aliases: ["esic no", "esi number", "esi no"], text: true },
  { key: "bank", label: "Bank Name", aliases: ["bank"] },
  { key: "acc", label: "Account Number", aliases: ["bank account", "account no", "bank account number", "a/c no"], text: true, hint: "9 to 18 digits" },
  { key: "ifsc", label: "IFSC", aliases: ["ifsc code"], text: true },
  { key: "gross", label: "Monthly Gross", aliases: ["gross", "gross salary", "salary scale", "monthly salary", "monthly gross salary"], hint: "In rupees, before deductions (not the take-home). Fill only this and leave the next four empty: they are worked out with the company's percentages" },
  { key: "basic", label: "Basic", aliases: ["basic salary", "basic pay"], hint: "Only if this person's split is different: monthly, in rupees" },
  { key: "hra", label: "HRA", aliases: ["house rent allowance"], hint: "Only if this person's split is different" },
  { key: "ta", label: "Travel Allowance", aliases: ["ta", "travel", "conveyance", "conveyance allowance"], hint: "Only if this person's split is different" },
  { key: "sp", label: "Special Allowance", aliases: ["sp", "special"], hint: "Only if this person's split is different" },
  { key: "pf", label: "PF Applicable", aliases: ["pf"], hint: "Yes or No" },
  { key: "esic", label: "ESIC Applicable", aliases: ["esic", "esi"], hint: "Yes or No. Empty for a new person = Yes when their pay is within the ESIC limit" },
];

export const EMP_SAMPLE: Record<string, string> = {
  name: "Asha Rao", email: "asha@layerixnetworks.com", eid: "LX001", desig: "Network Engineer", posn: "Employee", dept: "Engineering", branch: "Bengaluru HQ", team: "Field team A", mgr: "LX002",
  loc: "Bengaluru", doj: "01/06/2024", dob: "15/08/1995", gender: "Female", phone: "9876543210", pan: "ABCDE1234F", aadhaar4: "1234", uan: "100123456789",
  pfNo: "", esicNo: "", bank: "HDFC Bank", acc: "50100123456789", ifsc: "HDFC0001234", gross: "40000", basic: "", hra: "", ta: "", sp: "",
  pf: "Yes", esic: "No",
};
