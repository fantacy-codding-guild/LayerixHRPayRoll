import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { staffNav } from "@/lib/nav";
import Shell from "@/components/Shell";
import { brandFor } from "@/lib/brand";

// HR, Finance and the owner: one set of pages, with a menu that follows the roles the person holds. Someone who is also
// an employee has a link to their own pages.
export default async function HrLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u) redirect("/login");
  if (!u.acc.staff) redirect(u.acc.emp ? "/me" : "/login");
  if (u.mfaNeeded) redirect("/setup-mfa"); // the company requires two-step login for HR, Finance, the owner and holders of sensitive permissions
  const { hr, hrAll, md, fin, emp } = u.acc;
  const label = [hrAll ? "Company HR" : hr ? "Branch HR" : "", md ? "MD / Director" : "", fin ? "Finance" : ""].filter(Boolean).join(", ");
  return (
    <Shell brand={await brandFor(u.cid)} name={u.name} roleLabel={label} nav={staffNav(u.acc, await loadActor(u))} securityHref="/hr/security"
      other={emp ? { href: "/me", label: "My own payslips and leave" } : undefined}>{children}</Shell>
  );
}
