import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { Delegation } from "@/lib/models";
import { loadActor } from "@/lib/org";
import { positionOf } from "@/lib/position";
import { positionInfo } from "@/lib/positionkinds";
import { widest } from "@/lib/permissions";
import { employeeNav } from "@/lib/nav";
import { todayIST } from "@/lib/dates";
import Shell from "@/components/Shell";
import { brandFor } from "@/lib/brand";

// Everyone with an employee record. Managers get "My team" on the same menu; HR, Finance and the owner get a link back
// to their own workspace.
export default async function EmpLayout({ children }: { children: React.ReactNode }) {
  const u = await getUser();
  if (!u) redirect("/login");
  if (!u.acc.emp) redirect(u.acc.staff ? "/hr" : "/login");
  if (u.mfaNeeded) redirect("/setup-mfa"); // employees with finance access or a sensitive permission, where the company requires two-step login
  await db();
  const actor = await loadActor(u);
  const over = (p: Parameters<typeof widest>[1]) => (widest(actor, p) ?? "self") !== "self";
  const today = todayIST();
  // approvers: line managers, unit heads, holders of an approval role, or someone standing in for one of them
  const approves = over("leave.approve") || over("expense.approve") || !!(await Delegation.exists({ cid: u.cid, toUid: u._id, fromDate: { $lte: today }, toDate: { $gte: today } }));
  const label = positionInfo((await positionOf(u.cid, u)).kind).label;
  return (
    <Shell brand={await brandFor(u.cid)} name={u.name} roleLabel={label} nav={employeeNav(u.acc, actor, approves)} securityHref="/me/security"
      other={u.acc.staff ? { href: "/hr", label: "Back to HR, payments and reports" } : undefined}>{children}</Shell>
  );
}
