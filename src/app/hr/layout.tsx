import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "../../lib/auth";
import { Logout } from "../../components/ui";

export default async function HrLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const u = await getUser();
  if (!u || u.role !== "hr") redirect("/login");
  return (
    <div>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-6 p-3 text-sm">
          <span className="font-bold">HR Payroll</span>
          <Link href="/hr" className="hover:text-indigo-600">
            Employees
          </Link>
          <Link href="/hr/payroll" className="hover:text-indigo-600">
            Payroll
          </Link>
          <Link href="/hr/company" className="hover:text-indigo-600">
            Company
          </Link>
          <span className="ml-auto text-gray-500">{u.name}</span>
          <Logout />
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-4">{children}</main>
    </div>
  );
}
