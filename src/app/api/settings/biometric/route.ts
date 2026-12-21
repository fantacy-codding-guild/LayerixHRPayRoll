import { z } from "zod";
import mongoose from "mongoose";
import { db } from "@/lib/db";
import { BioEvent, BioKey } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { newBioKey } from "@/lib/biometric";
import { audit } from "@/lib/audit";

// Phase 8.4: device keys (company-wide HR). A new key is shown once; only its hash is kept.
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const [keys, recent] = await Promise.all([
    BioKey.find({ cid: u.cid, revokedAt: { $exists: false } }).select("name pre bn at last n").sort({ at: -1 }).lean(),
    BioEvent.aggregate([{ $match: { cid: u.cid, at: { $gte: new Date(Date.now() - 7 * 86400_000) } } }, { $group: { _id: "$st", n: { $sum: 1 } } }]),
  ]);
  const unknown = await BioEvent.find({ cid: u.cid, st: "unknown", at: { $gte: new Date(Date.now() - 7 * 86400_000) } }).distinct("code");
  return ok({ keys, week: Object.fromEntries(recent.map((r: { _id: string; n: number }) => [r._id, r.n])), unknownCodes: unknown.slice(0, 50) });
});

export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const { name } = await body(req, z.object({ name: z.string().trim().min(2, "Name the device, e.g. Bengaluru gate").max(60) }));
  await db();
  if ((await BioKey.countDocuments({ cid: u.cid, revokedAt: { $exists: false } })) >= 50) throw new HttpError(400, "At most 50 device keys");
  const k = newBioKey();
  const row = await BioKey.create({ cid: u.cid, name, kh: k.kh, pre: k.pre, by: u._id, bn: u.name });
  await audit(u, "create", "biometric-key", row._id, `Device key for ${name}`);
  return ok({ id: String(row._id), key: k.key });
});

export const DELETE = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, "Key not found");
  await db();
  const r = await BioKey.updateOne({ _id: id, cid: u.cid, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  if (!r.modifiedCount) throw new HttpError(404, "Key not found");
  await audit(u, "revoke", "biometric-key", id, "Device key revoked");
  return ok();
});
