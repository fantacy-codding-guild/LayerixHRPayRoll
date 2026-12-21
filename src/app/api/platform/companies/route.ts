import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { listCompanies, platformAudit, requirePlatform } from "@/lib/platform";

// Platform console (Phase 7.8): every company's size and status. No employee data.
export const GET = handler(async (req: Request) => {
  const u = await requirePlatform();
  await db();
  const rows = await listCompanies();
  await platformAudit(u, req, "list", `${rows.length} companies`);
  return ok({ rows });
});
