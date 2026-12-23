import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { loadActor } from "@/lib/org";
import { positionOf } from "@/lib/position";
import { positionInfo } from "@/lib/positionkinds";
import { workspaces } from "@/lib/nav";
import { approvesFor } from "@/lib/inbox";
import Shell from "@/components/Shell";
import { brandFor } from "@/lib/brand";

// Everyone with an employee record. Someone who manages people switches between the manager account and their own; HR,
// Finance and the owner switch back to their office pages.
export default async function EmpLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u) redirect("/login");
  if (!u.acc.emp) redirect(u.acc.staff ? "/hr" : "/login");
  if (u.mfaNeeded) redirect("/setup-mfa"); // employees with finance access or a sensitive permission, where the company requires two-step login
  await db();
  const actor = await loadActor(u);
  const label = positionInfo((await positionOf(u.cid, u)).kind).label;
  return (
    <Shell brand={await brandFor(u.cid)} name={u.name} roleLabel={label} accounts={workspaces(u.acc, actor, await approvesFor(u, actor))} securityHref="/me/security">{children}</Shell>
  );
}
