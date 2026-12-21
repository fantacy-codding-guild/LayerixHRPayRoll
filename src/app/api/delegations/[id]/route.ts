import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { hasCompanyWide } from "@/lib/permissions";
import { removeDelegation } from "@/lib/approvalservice";

export const DELETE = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const admin = hasCompanyWide(await loadActor(u), "role.manage");
  await db();
  await removeDelegation(u, id, admin);
  return ok();
});
