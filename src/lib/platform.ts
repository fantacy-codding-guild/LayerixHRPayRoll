/**
 * Phase 7.8: platform operators (the people running this install), and 7.9: company deletion.
 *
 * Operators are listed by email in PLATFORM_ADMINS and must use a two-step-login session. They see each company's
 * size and status, never its people's records: there is no "sign in as" and no access to payslips or employee data.
 * Everything they look at or do is written to platformaudits, and actions on a company also go into that company's
 * own audit log, so its HR can see them.
 */
import mongoose from "mongoose";
import { HttpError } from "./api";
import { requireUser, type SessionUser } from "./auth";
import { audit } from "./audit";
import { Company, PlatformAudit, StoredFile, User } from "./models";
import { snapshot } from "./billing";
import { todayIST } from "./dates";
import { ipOf } from "./ratelimit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

export const DELETE_GRACE_DAYS = 30;

const admins = () => (process.env.PLATFORM_ADMINS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
export const isPlatformAdmin = (u?: { email?: string } | null) => !!u?.email && admins().includes(u.email.toLowerCase());

export async function requirePlatform() {
  const u = await requireUser();
  if (!isPlatformAdmin(u)) throw new HttpError(404, "Not found"); // don't advertise the console
  if (!u.mfaOk) throw new HttpError(403, "The platform console needs two-step login. Turn it on under Security, then sign in again with your code.");
  return u;
}

export async function platformAudit(u: SessionUser, req: Request | null, act: string, note = "", co?: { _id: unknown; name?: string }, companyLog = true) {
  await PlatformAudit.create({ by: u._id, email: u.email, act, note, cid: co?._id, cname: co?.name, ip: req ? ipOf(req) : "" });
  if (co && companyLog) await audit({ _id: u._id, cid: co._id, name: `Platform support (${u.email})` }, act, "company", co._id, note || act);
}

/** One row per company: size and status only. */
export async function listCompanies() {
  const [cos, people, files] = await Promise.all([
    Company.find().select("name createdAt suspended deletion legalHold").sort({ _id: -1 }).lean(),
    User.aggregate([{ $match: { deletedAt: { $exists: false } } }, { $group: { _id: { cid: "$cid", emp: { $eq: ["$role", "emp"] } }, n: { $sum: { $cond: [{ $or: ["$exited", { $eq: ["$active", false] }] }, 0, 1] } }, all: { $sum: 1 } } }]),
    StoredFile.aggregate([{ $group: { _id: "$cid", bytes: { $sum: "$size" }, n: { $sum: 1 } } }]),
  ]);
  const owners = await User.find({ role: "hr", bscope: { $in: [null, []] }, deletedAt: { $exists: false } }).select("cid email").sort({ _id: 1 }).lean();
  const first = new Map<string, string>();
  for (const o of owners as A[]) if (!first.has(String(o.cid))) first.set(String(o.cid), o.email);
  const pc = new Map<string, { emps: number; staff: number }>();
  for (const r of people as A[]) {
    const k = String(r._id.cid), cur = pc.get(k) ?? { emps: 0, staff: 0 };
    if (r._id.emp) cur.emps += r.n; else cur.staff += r.n;
    pc.set(k, cur);
  }
  const fc = new Map((files as A[]).map((f) => [String(f._id), f]));
  // seats this month, measured now (and recorded, so the month's figure never drops)
  const m = todayIST().slice(0, 7);
  const seats = new Map(await Promise.all((cos as A[]).map(async (c) => [String(c._id), (await snapshot(c._id, m)).seats] as const)));
  return (cos as A[]).map((c) => {
    const id = String(c._id);
    return {
      id, name: c.name, created: c.createdAt ?? new mongoose.Types.ObjectId(id).getTimestamp(), contact: first.get(id) ?? "",
      employees: pc.get(id)?.emps ?? 0, seats: seats.get(id) ?? 0, staff: pc.get(id)?.staff ?? 0, files: fc.get(id)?.n ?? 0, bytes: fc.get(id)?.bytes ?? 0,
      suspended: c.suspended?.at ? { at: c.suspended.at, reason: c.suspended.reason } : null,
      deletion: c.deletion?.due ? { at: c.deletion.at, due: c.deletion.due } : null,
      hold: c.legalHold?.at ? { at: c.legalHold.at, reason: c.legalHold.reason } : null,
    };
  });
}

export async function setSuspended(u: SessionUser, req: Request, id: string, on: boolean, reason: string) {
  const co: A = await Company.findById(id).select("name suspended").lean();
  if (!co) throw new HttpError(404, "Company not found");
  if (on && String(co._id) === String(u.cid)) throw new HttpError(400, "You can't suspend your own company");
  if (on) await Company.updateOne({ _id: co._id }, { $set: { suspended: { at: new Date(), by: u.email, reason } } });
  else await Company.updateOne({ _id: co._id }, { $unset: { suspended: 1 } });
  await platformAudit(u, req, on ? "suspend" : "resume", reason, co);
}

/** Legal hold: while set, the company can't schedule deletion and nothing is purged. */
export async function setHold(u: SessionUser, req: Request, id: string, on: boolean, reason: string) {
  const co: A = await Company.findById(id).select("name").lean();
  if (!co) throw new HttpError(404, "Company not found");
  if (on) await Company.updateOne({ _id: co._id }, { $set: { legalHold: { at: new Date(), by: u.email, reason } } });
  else await Company.updateOne({ _id: co._id }, { $unset: { legalHold: 1 } });
  await platformAudit(u, req, on ? "hold" : "release", reason, co);
}

// ---------------- 7.9 deletion ----------------
const KEEP = new Set(["companies", "platformaudits", "ratelimits", "signups"]);

/**
 * Deletes everything a company has: every collection's rows with its cid, its files in Layerix storage, then the company
 * itself, which takes its data key with it (anything left in backups can't be decrypted). Files the company kept in its
 * own SharePoint / NAS / bucket stay there: they are the company's. Returns counts per collection.
 */
export async function purgeCompany(cid: unknown) {
  const _id = new mongoose.Types.ObjectId(String(cid));
  if (await Company.exists({ _id, "legalHold.at": { $exists: true } })) throw new HttpError(409, "This company is on legal hold: nothing can be deleted");
  const D = mongoose.connection.db!;
  const out: Record<string, number> = {};
  // Layerix storage (GridFS): files carry their company in metadata
  const bucket = new mongoose.mongo.GridFSBucket(D, { bucketName: "receipts" });
  let files = 0;
  for await (const f of bucket.find({ "metadata.cid": _id }, { projection: { _id: 1 } })) { await bucket.delete(f._id).catch(() => {}); files++; }
  if (files) out["layerix files"] = files;
  for (const c of await D.listCollections({}, { nameOnly: true }).toArray()) {
    if (KEEP.has(c.name) || c.name.startsWith("system.") || c.name.startsWith("receipts.")) continue;
    const r = await D.collection(c.name).deleteMany({ cid: _id });
    if (r.deletedCount) out[c.name] = r.deletedCount;
  }
  const r = await D.collection("companies").deleteOne({ _id });
  out.companies = r.deletedCount;
  return out;
}

/** Companies whose grace period is over. Called by /api/cron/purge. */
export async function runPurges() {
  const due = await Company.find({ "deletion.due": { $lte: new Date() }, "legalHold.at": { $exists: false } }).select("name deletion").lean();
  const done: { id: string; name: string; counts: Record<string, number> }[] = [];
  for (const c of due as A[]) {
    const counts = await purgeCompany(c._id);
    await PlatformAudit.create({ act: "purge", email: "scheduler", cid: c._id, cname: c.name, note: `Deleted on request of ${c.deletion?.bn ?? "HR"}: ${JSON.stringify(counts)}` });
    done.push({ id: String(c._id), name: c.name, counts });
  }
  return { purged: done.length, done };
}
