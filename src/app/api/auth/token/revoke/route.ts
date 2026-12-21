import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { dropSession, requireUser } from "@/lib/auth";
import { revokeDevice } from "@/lib/devices";

// Sign this phone out (its access and refresh tokens stop working).
export const POST = handler(async () => {
  const u = await requireUser();
  if (!u.did) throw new HttpError(400, "Only for the mobile app. Browsers sign out with /api/auth/logout.");
  await db();
  await revokeDevice(u._id, u.did, "signed out");
  dropSession(String(u._id));
  return ok();
});
