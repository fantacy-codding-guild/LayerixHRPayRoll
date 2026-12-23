// "Who is this person?": the one choice HR makes when adding someone. Shared by the form, the Excel import and the server
// (lib/position.ts turns a choice into heads and role assignments). Pure data: no database.

export const POSITION_KINDS = ["employee", "team_lead", "dept_manager", "branch_manager", "branch_hr", "hr", "finance", "md"] as const;
export type PositionKind = (typeof POSITION_KINDS)[number];
export type Position = { kind: PositionKind; branchIds: string[]; deptId: string | null; teamId: string | null };

export type PositionInfo = {
  key: PositionKind; label: string;
  does: string;                          // shown under the choice
  unit: "team" | "dept" | "branches" | null; // what else the form must ask
  office: boolean;                       // HR, Finance and the owner: sees salaries or money, so never set from a file
  loginOnly: boolean;                    // may exist without an employee record (not on the payroll)
};
export const POSITIONS: PositionInfo[] = [
  { key: "employee", label: "Employee", does: "Own attendance, leave, payslips and claims.", unit: null, office: false, loginOnly: false },
  { key: "team_lead", label: "Team lead", does: "Looks after one team: attendance, leave and expense approvals. No salaries.", unit: "team", office: false, loginOnly: false },
  { key: "dept_manager", label: "Department manager", does: "Heads one department: its people, attendance and approvals. No salaries.", unit: "dept", office: false, loginOnly: false },
  { key: "branch_manager", label: "Branch manager", does: "Heads one or more branches: their people, attendance and approvals. No salaries.", unit: "branches", office: false, loginOnly: false },
  { key: "branch_hr", label: "Branch HR", does: "HR and payroll for the chosen branches only.", unit: "branches", office: true, loginOnly: false },
  { key: "hr", label: "Company HR", does: "Everything, for every branch: people, payroll, settings and roles.", unit: null, office: true, loginOnly: true },
  { key: "finance", label: "Finance", does: "Payments, payout calendar and statutory reports. Doesn't edit people or payroll.", unit: null, office: true, loginOnly: true },
  { key: "md", label: "MD / Director", does: "Sees everything in the company, changes nothing.", unit: null, office: true, loginOnly: true },
];
export const positionInfo = (k: PositionKind) => POSITIONS.find((p) => p.key === k)!;

/** The account type stored for a login-only HR / Finance / owner account. */
export const ACCOUNT_ROLE = { hr: "hr", finance: "fin", md: "md" } as const;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const NAMES: Record<string, PositionKind> = {
  employee: "employee", staff: "employee", technician: "employee",
  teamlead: "team_lead", teamleader: "team_lead", lead: "team_lead",
  departmentmanager: "dept_manager", deptmanager: "dept_manager", departmenthead: "dept_manager", depthead: "dept_manager",
  branchmanager: "branch_manager", branchhead: "branch_manager",
  branchhr: "branch_hr", hr: "hr", companyhr: "hr", hradmin: "hr", hradministrator: "hr", finance: "finance", accounts: "finance", accountant: "finance",
  md: "md", director: "md", mddirector: "md", owner: "md", mdowner: "md",
};
/** The Role column of an import file. undefined = empty cell, null = not a role we know. */
export function positionFromText(s: string): PositionKind | null | undefined {
  if (!s.trim()) return undefined;
  return NAMES[norm(s)] ?? null;
}

/** Do two positions mean the same thing? (The order of the branches does not matter.) */
export const same = (a: Position, b: Position) =>
  a.kind === b.kind && (a.teamId ?? "") === (b.teamId ?? "") && (a.deptId ?? "") === (b.deptId ?? "") && [...a.branchIds].sort().join() === [...b.branchIds].sort().join();
