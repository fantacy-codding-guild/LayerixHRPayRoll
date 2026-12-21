import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { dropSession, requireUser } from "@/lib/auth";
import { revokeDevice } from "@/lib/devices";
import { audit } from "@/lib/audit";

// Sign one of your phones out, e.g. a lost one.
export const DELETE = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  await revokeDevice(u._id, id, "signed out from the device list");
  dropSession(String(u._id));
  await audit(u, "revoke", "device", id, "Signed a phone out");
  return ok();
});
