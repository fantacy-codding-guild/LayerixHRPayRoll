import { redirect } from "next/navigation";
import { getUser } from "../../lib/auth";
import { Logout } from "../../components/ui";

export default async function EmpLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const u = await getUser();
  if (!u || u.role !== "emp") redirect("/login");
  return (
    <div>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-4xl items-center gap-4 p-3 text-sm">
          <span className="font-bold">My Payroll</span>
          <span className="ml-auto text-gray-500">{u.name}</span>
          <Logout />
        </div>
      </header>
      <main className="mx-auto max-w-4xl p-4">{children}</main>
    </div>
  );
}
