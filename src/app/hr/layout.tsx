import { redirect } from "next/navigation";
import { getUser } from "../../lib/auth";
import Shell, { type NavItem } from "../../components/Shell";

export default async function HrLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u || u.role === "emp") redirect("/login");
  const hr = u.role === "hr";
  const nav: NavItem[] = hr
    ? [
        { href: "/hr", label: "Dashboard", icon: "dashboard" },
        { href: "/hr/employees", label: "Employees", icon: "users" },
        { href: "/hr/payroll", label: "Payroll", icon: "payroll" },
        { href: "/hr/users", label: "Admin accounts", icon: "shield" },
        { href: "/hr/company", label: "Company", icon: "company" },
      ]
    : [{ href: "/hr", label: "Dashboard", icon: "dashboard" }];
  return <Shell name={u.name} roleLabel={hr ? "HR Administrator" : "Management"} nav={nav}>{children}</Shell>;
}
