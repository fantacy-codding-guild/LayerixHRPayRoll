import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { listDevices } from "@/lib/devices";

// Phones signed in to your account (Phase 8.1)
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const rows = await listDevices(u._id, u.tv ?? 0);
  return ok({ rows: rows.map((d: Record<string, unknown>) => ({ ...d, current: String(d._id) === u.did, push: !!d.fcmAt })) });
});
