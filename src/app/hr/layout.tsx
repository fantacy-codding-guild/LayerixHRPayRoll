import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import Shell, { type NavEntry } from "@/components/Shell";
import { brandFor } from "@/lib/brand";

export default async function HrLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u || u.role === "emp") redirect("/login");
  if (u.mfaNeeded) redirect("/setup-mfa"); // the company requires two-step login for HR, Finance, the owner and holders of sensitive permissions
  const hr = u.role === "hr";
  const nav: NavEntry[] = hr
    ? [
        { href: "/hr", label: "Dashboard", icon: "dashboard" },
        { section: "People" },
        { href: "/hr/employees", label: "Employees", icon: "users" },
        { href: "/hr/documents", label: "Employee documents", icon: "file" },
        { href: "/hr/directory", label: "Directory and org chart", icon: "company" },
        { href: "/hr/users", label: "Admin accounts", icon: "shield" },
        { section: "Payroll" },
        { href: "/hr/payroll", label: "Payroll", icon: "payroll" },
        { href: "/hr/payroll-review", label: "Finance review", icon: "inbox" },
        { href: "/hr/reports", label: "Statutory reports", icon: "chart" },
        { href: "/hr/payments", label: "Payments", icon: "download" },
        { href: "/hr/payouts", label: "Payout calendar", icon: "calendar" },
        { href: "/hr/bank-formats", label: "Bank file formats", icon: "file" },
        { section: "Requests" },
        { href: "/hr/approvals", label: "Approvals and help desk", icon: "inbox", badge: true },
        { href: "/hr/expenses", label: "Expenses and team spend", icon: "payroll" },
        { href: "/hr/approval-rules", label: "Approval rules and hand-offs", icon: "sliders" },
        { section: "Time" },
        { href: "/hr/attendance", label: "Attendance", icon: "clock" },
        { href: "/hr/attendance-sources", label: "Check-in locations and devices", icon: "clock" },
        { href: "/hr/leave", label: "Leave and holidays", icon: "calendar" },
        { section: "Company" },
        { href: "/hr/announcements", label: "Announcements", icon: "megaphone" },
        { href: "/hr/org", label: "Organisation and roles", icon: "users" },
        { href: "/hr/settings", label: "Settings", icon: "sliders" },
        { href: "/hr/file-storage", label: "Document storage", icon: "file" },
        { href: "/hr/company", label: "Company details", icon: "company" },
        { href: "/hr/audit", label: "Audit log", icon: "file" },
      ]
    : [
        { href: "/hr", label: "Dashboard", icon: "dashboard" },
        { href: "/hr/reports", label: "Statutory reports", icon: "chart" },
        { href: "/hr/directory", label: "Directory and org chart", icon: "company" },
        ...(u.role === "md" ? [{ href: "/hr/locations", label: "Check-in locations", icon: "company" } as NavEntry] : []),
        // finance and management: the pages check payment rights themselves (view only for management)
        { section: "Payments" },
        { href: "/hr/payroll-review", label: "Payroll from HR", icon: "inbox" },
        { href: "/hr/payments", label: "Payments", icon: "download" },
        { href: "/hr/payouts", label: "Payout calendar", icon: "calendar" },
        { href: "/hr/bank-formats", label: "Bank file formats", icon: "file" },
        { section: "Documents" },
        { href: "/hr/documents", label: "Employee documents", icon: "file" },
        { href: "/hr/file-storage", label: "Document storage", icon: "file" },
      ];
  return <Shell brand={await brandFor(u.cid)} name={u.name} roleLabel={hr ? "HR Administrator" : "Management"} nav={nav} securityHref="/hr/security">{children}</Shell>;
}
