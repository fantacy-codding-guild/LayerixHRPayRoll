// The two menus. What appears follows the roles a person holds; every page and route still checks access itself.
import { can, hasCompanyWide, widest, type Access, type Actor, type Perm } from "./permissions.ts";
import type { NavEntry } from "@/components/Shell";

type Item = NavEntry | false | undefined;
/** Drops hidden entries, and headings left with nothing under them. */
const tidy = (list: Item[]): NavEntry[] => {
  const l = list.filter((x): x is NavEntry => !!x);
  return l.filter((x, i) => !("section" in x) || (l[i + 1] && !("section" in l[i + 1])));
};
/** Holds `perm` for someone besides themselves. */
const over = (a: Actor, perm: Perm) => (widest(a, perm) ?? "self") !== "self";

/** HR (whole company or some branches), Finance and the owner. */
export function staffNav(acc: Access, a: Actor): NavEntry[] {
  const { hr, hrAll } = acc;
  return tidy([
    { href: "/hr", label: "Dashboard", icon: "dashboard" },
    { section: "People" },
    (hr || acc.md) && { href: "/hr/employees", label: "Employees", icon: "users" },
    over(a, "document.view") && { href: "/hr/documents", label: "Employee documents", icon: "file" },
    { href: "/hr/directory", label: "Directory and org chart", icon: "company" },
    hrAll && { href: "/hr/org", label: "Organisation and roles", icon: "users" },
    hrAll && { href: "/hr/users", label: "Admin accounts", icon: "shield" },
    { section: "Payroll" },
    over(a, "payroll.run") && { href: "/hr/payroll", label: "Payroll", icon: "payroll" },
    { href: "/hr/payroll-review", label: hr ? "Finance review" : "Payroll from HR", icon: "inbox" },
    over(a, "report.statutory") && { href: "/hr/reports", label: "Statutory reports", icon: "chart" },
    over(a, "payable.view") && { href: "/hr/payments", label: "Payments", icon: "download" },
    over(a, "payable.view") && { href: "/hr/payouts", label: "Payout calendar", icon: "calendar" },
    over(a, "payable.view") && { href: "/hr/bank-formats", label: "Bank file formats", icon: "file" },
    { section: "Requests" },
    { href: "/hr/approvals", label: hr ? "Approvals and help desk" : "Approvals", icon: "inbox", badge: true },
    over(a, "expense.view_team") && { href: "/hr/expenses", label: "Expenses and team spend", icon: "payroll" },
    hrAll && { href: "/hr/approval-rules", label: "Approval rules and hand-offs", icon: "sliders" },
    { section: "Time" },
    hr && { href: "/hr/attendance", label: "Attendance", icon: "clock" },
    hrAll ? { href: "/hr/attendance-sources", label: "Check-in locations and devices", icon: "clock" } : over(a, "attendance.sites") && { href: "/hr/locations", label: "Check-in locations", icon: "company" },
    hrAll && { href: "/hr/leave", label: "Leave and holidays", icon: "calendar" },
    { section: "Company" },
    hrAll && { href: "/hr/announcements", label: "Announcements", icon: "megaphone" },
    hrAll && { href: "/hr/settings", label: "Settings", icon: "sliders" },
    hasCompanyWide(a, "storage.manage") && { href: "/hr/file-storage", label: "Document storage", icon: "file" },
    hrAll && { href: "/hr/company", label: "Company details", icon: "company" },
    hrAll && { href: "/hr/audit", label: "Audit log", icon: "file" },
  ]);
}

/**
 * The manager account: the people someone looks after. Empty when there is nobody, so an ordinary employee has no second
 * account to switch to. HR has all of this on the HR menu. `approves`: they decide requests (as a manager, or standing in).
 */
export function managerNav(acc: Access, a: Actor, approves: boolean): NavEntry[] {
  // Finance and the owner see everyone from their own menu; they get this one only for people they head themselves
  if (acc.hr || (acc.staff && !over(a, "attendance.fill"))) return [];
  const pays = !acc.staff && over(a, "payable.view"), docs = !acc.staff && over(a, "document.view");
  return tidy([
    (over(a, "attendance.view") || over(a, "employee.view")) && { href: "/me/manage", label: "Team overview", icon: "dashboard" },
    { section: "My team" },
    over(a, "attendance.view") && { href: "/me/team", label: "Team attendance", icon: "clock" },
    over(a, "leave.approve") && { href: "/me/team-leave", label: "Team leave", icon: "calendar" },
    approves && { href: "/me/approvals", label: "Approvals", icon: "inbox", badge: true },
    over(a, "employee.view") && { href: "/me/people", label: "People", icon: "users" },
    over(a, "expense.view_team") && { href: "/me/spend", label: "Team spend", icon: "chart" },
    over(a, "attendance.sites") && { href: "/me/locations", label: "Check-in locations", icon: "company" },
    docs && { href: "/me/employee-documents", label: "Employee documents", icon: "file" },
    approves && { href: "/me/delegation", label: "Away? Hand off approvals", icon: "users" },
    { section: "Payments" },
    pays && (can(a, "payment.release") || can(a, "payment.prepare")) && { href: "/me/payroll-review", label: "Payroll from HR", icon: "inbox" },
    pays && { href: "/me/payments", label: "Payments", icon: "download" },
    pays && { href: "/me/payouts", label: "Payout calendar", icon: "calendar" },
    pays && { href: "/me/bank-formats", label: "Bank file formats", icon: "file" },
  ]);
}

/** Everyone with an employee record: their own time, money and details. */
export function employeeNav(acc: Access, a: Actor, approves: boolean): NavEntry[] {
  return tidy([
    { href: "/me", label: "Overview", icon: "dashboard" },
    { section: "My time" },
    { href: "/me/attendance", label: "Attendance", icon: "clock" },
    { href: "/me/leave", label: "Leave", icon: "calendar" },
    { href: "/me/holidays", label: "Holidays", icon: "calendar" },
    { section: "My money" },
    { href: "/me/payslips", label: "Payslips", icon: "file" },
    { href: "/me/expenses", label: "Expense claims", icon: "payroll" },
    { href: "/me/reimbursements", label: "Reimbursements", icon: "payroll" },
    { href: "/me/loans", label: "Loans and advances", icon: "payroll" },
    { href: "/me/tax", label: "Tax declaration", icon: "file" },
    { href: "/me/documents", label: "My documents", icon: "file" },
    { section: "Company" },
    { href: "/me/helpdesk", label: "Help desk", icon: "chat" },
    { href: "/me/directory", label: "Directory", icon: "users" },
    { href: "/me/profile", label: "My profile", icon: "user" },
    approves && !managerNav(acc, a, approves).length && { href: "/me/delegation", label: "Away? Hand off approvals", icon: "users" },
  ]);
}

export type Workspace = { key: "hr" | "mgr" | "me"; label: string; href: string; nav: NavEntry[] };
/** The accounts one login can switch between: office work, the people they manage, and their own employee pages. */
export function workspaces(acc: Access, a: Actor, approves: boolean): Workspace[] {
  const mgr = managerNav(acc, a, approves), first = mgr.find((x) => "href" in x);
  return [
    ...(acc.staff ? [{ key: "hr" as const, label: acc.hr ? "HR account" : acc.md ? "Director account" : "Finance account", href: "/hr", nav: staffNav(acc, a) }] : []),
    ...(acc.emp && first && "href" in first ? [{ key: "mgr" as const, label: "Manager account", href: first.href, nav: mgr }] : []),
    ...(acc.emp ? [{ key: "me" as const, label: "My account", href: "/me", nav: employeeNav(acc, a, approves) }] : []),
  ];
}
