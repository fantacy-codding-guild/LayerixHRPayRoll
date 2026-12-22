import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Delegation, User } from "@/lib/models";
import { loadActor } from "@/lib/org";
import { can, widest } from "@/lib/permissions";
import { todayIST } from "@/lib/dates";
import Shell, { type NavEntry } from "@/components/Shell";
import { brandFor } from "@/lib/brand";

export default async function EmpLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u || u.role !== "emp") redirect("/login");
  if (u.mfaNeeded) redirect("/setup-mfa"); // employees with finance access or a sensitive permission, where the company requires two-step login
  await db();
  const actor = await loadActor(u);
  const today = todayIST();
  // approvers: old-style managers, anyone holding an approval permission (unit heads, assigned roles), or an active delegate
  const seesSpend = widest(actor, "expense.view_team") !== null; // employees' own grant doesn't include it
  const setsSites = (widest(actor, "attendance.sites") ?? "self") !== "self"; // managers and team leads (Phase 8.3)
  const isMgr = !!u.mscope || can(actor, "leave.approve") || can(actor, "expense.approve") ||
    !!(await User.exists({ cid: u.cid, mgr: u._id, exited: { $ne: true } })) ||
    !!(await Delegation.exists({ cid: u.cid, toUid: u._id, fromDate: { $lte: today }, toDate: { $gte: today } }));
  const nav: NavEntry[] = [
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
    ...(isMgr ? ([{ section: "My team" }, { href: "/me/approvals", label: "Approvals", icon: "inbox", badge: true }, { href: "/me/delegation", label: "Away? Hand off approvals", icon: "users" }, ...(seesSpend ? [{ href: "/me/spend", label: "Team spend", icon: "chart" }] : []), { href: "/me/team", label: "Team attendance", icon: "users" }] as NavEntry[]) : []),
    ...(setsSites ? ([...(isMgr ? [] : [{ section: "My team" }]), { href: "/me/locations", label: "Check-in locations", icon: "company" }] as NavEntry[]) : []),
    ...(u.fin ? ([{ section: "Finance" }, { href: "/me/payroll-review", label: "Payroll from HR", icon: "inbox" }, { href: "/me/payments", label: "Payments", icon: "download" }, { href: "/me/payouts", label: "Payout calendar", icon: "calendar" }, { href: "/me/bank-formats", label: "Bank file formats", icon: "file" }, { href: "/me/employee-documents", label: "Employee documents", icon: "file" }, { href: "/me/file-storage", label: "Document storage", icon: "file" }] as NavEntry[]) : []),
    { section: "Company" },
    { href: "/me/helpdesk", label: "Help desk", icon: "chat" },
    { href: "/me/directory", label: "Directory", icon: "users" },
    { href: "/me/profile", label: "My profile", icon: "user" },
  ];
  return <Shell brand={await brandFor(u.cid)} name={u.name} roleLabel="Employee" nav={nav} securityHref="/me/security">{children}</Shell>;
}
