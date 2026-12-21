import { db } from "@/lib/db";
import { Att, Company, Device } from "@/lib/models";
import { handler, ok } from "@/lib/api";
import { authoriseCron } from "@/lib/cronauth";
import { DEFAULT_KEEP_DAYS } from "@/lib/geo";
import { REFRESH_DAYS } from "@/lib/devices";
import { todayIST } from "@/lib/dates";

/**
 * Daily housekeeping (Phase 8). Call with Authorization: Bearer <CRON_SECRET>.
 *  - GPS coordinates older than each company's retention period are erased (office name and times stay);
 *  - phones not used for 60 days are signed out and their push tokens dropped.
 */
async function run(req: Request) {
  authoriseCron(req);
  await db();
  const today = todayIST();
  const cutoff = (days: number) => new Date(Date.parse(`${today}T00:00:00+05:30`) - days * 86400_000).toISOString().slice(0, 10);
  const cos = await Company.find({}).select("geo").lean<{ _id: unknown; geo?: { keepDays?: number } }[]>();
  let erased = 0;
  for (const c of cos) {
    const r = await Att.updateMany(
      { cid: c._id, d: { $lt: cutoff(c.geo?.keepDays ?? DEFAULT_KEEP_DAYS) }, $or: [{ "gin.la": { $exists: true } }, { "gout.la": { $exists: true } }] },
      { $unset: { "gin.la": 1, "gin.lo": 1, "gin.acc": 1, "gout.la": 1, "gout.lo": 1, "gout.acc": 1 } },
    );
    erased += r.modifiedCount;
  }
  const stale = await Device.updateMany(
    { revokedAt: { $exists: false }, last: { $lt: new Date(Date.now() - REFRESH_DAYS * 86400_000) } },
    { $set: { revokedAt: new Date(), revokeWhy: `not used for ${REFRESH_DAYS} days` }, $unset: { fcm: 1, fcmAt: 1 } },
  );
  return ok({ locationsErased: erased, devicesSignedOut: stale.modifiedCount });
}
export const GET = handler(run);
export const POST = handler(run);
