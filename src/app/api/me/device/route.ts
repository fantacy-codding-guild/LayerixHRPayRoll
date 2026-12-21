import { z } from "zod";
import { db } from "@/lib/db";
import { Device } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";

// Phase 8.2: the push token of the phone making this call. null turns push off for it.
// A push token belongs to one phone: if another account had it (shared phone, new sign-in), it moves here.
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  if (!u.did) throw new HttpError(400, "Only for the mobile app");
  const { fcm } = await body(req, z.object({ fcm: z.string().trim().min(20).max(4096).regex(/^[\w:.-]+$/, "Not a push token").nullable() }));
  await db();
  if (fcm) {
    await Device.updateMany({ fcm, _id: { $ne: u.did } }, { $unset: { fcm: 1, fcmAt: 1 } });
    await Device.updateOne({ _id: u.did, uid: u._id }, { $set: { fcm, fcmAt: new Date() } });
  } else await Device.updateOne({ _id: u.did, uid: u._id }, { $unset: { fcm: 1, fcmAt: 1 } });
  return ok();
});
