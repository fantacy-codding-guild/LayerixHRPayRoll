import { notFound, redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { isPlatformAdmin } from "@/lib/platform";
import Shell from "@/components/Shell";

// Platform console (Phase 7.8): only emails in PLATFORM_ADMINS; others get a plain 404.
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u) redirect("/login");
  if (u.mfaNeeded) redirect("/setup-mfa");
  if (!isPlatformAdmin(u)) notFound();
  const home = u.role === "emp" ? "/me" : "/hr";
  return (
    <Shell name={u.name} roleLabel="Platform operator" securityHref={`${home}/security`}
      nav={[{ section: "Platform" }, { href: "/platform", label: "Companies", icon: "company" }, { href: "/platform/audit", label: "Operator log", icon: "file" }, { section: "Back" }, { href: home, label: "My company", icon: "dashboard" }]}>
      {children}
    </Shell>
  );
}
