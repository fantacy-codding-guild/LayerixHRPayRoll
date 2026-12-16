import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import Shell, { type NavEntry } from "@/components/Shell";

export default async function EmpLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u || u.role !== "emp") redirect("/login");
  await db();
  const isMgr = !!u.mscope || !!(await User.exists({ cid: u.cid, mgr: u._id, exited: { $ne: true } }));
  const nav: NavEntry[] = [
    { href: "/me", label: "Overview", icon: "dashboard" },
    { section: "My time" },
    { href: "/me/attendance", label: "Attendance", icon: "clock" },
    { href: "/me/leave", label: "Leave", icon: "calendar" },
    { href: "/me/holidays", label: "Holidays", icon: "calendar" },
    { section: "My money" },
    { href: "/me/payslips", label: "Payslips", icon: "file" },
    { href: "/me/reimbursements", label: "Reimbursements", icon: "payroll" },
    { href: "/me/loans", label: "Loans and advances", icon: "payroll" },
    { href: "/me/tax", label: "Tax declaration", icon: "file" },
    ...(isMgr ? ([{ section: "My team" }, { href: "/me/approvals", label: "Approvals", icon: "inbox", badge: true }, { href: "/me/team", label: "Team attendance", icon: "users" }] as NavEntry[]) : []),
    ...(u.fin ? ([{ section: "Finance" }, { href: "/me/payments", label: "Payments", icon: "download" }] as NavEntry[]) : []),
    { section: "Company" },
    { href: "/me/helpdesk", label: "Help desk", icon: "chat" },
    { href: "/me/directory", label: "Directory", icon: "users" },
    { href: "/me/profile", label: "My profile", icon: "user" },
  ];
  return <Shell name={u.name} roleLabel="Employee" nav={nav} securityHref="/me/security">{children}</Shell>;
}
