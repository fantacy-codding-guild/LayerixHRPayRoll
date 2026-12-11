import { redirect } from "next/navigation";
import { getUser } from "../../lib/auth";
import Shell, { type NavItem } from "../../components/Shell";

const nav: NavItem[] = [
  { href: "/me", label: "Overview", icon: "dashboard" },
  { href: "/me/payslips", label: "Payslips", icon: "file" },
  { href: "/me/profile", label: "My profile", icon: "user" },
];

export default async function EmpLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u || u.role !== "emp") redirect("/login");
  return <Shell name={u.name} roleLabel="Employee" nav={nav}>{children}</Shell>;
}
