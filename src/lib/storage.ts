// Where each company's documents are stored, and the drivers for each kind of store.
//   layerix  Layerix storage (MongoDB GridFS today). No setup. Usage is measured per company for billing.
//   m365     The company's Microsoft 365: one SharePoint site, through their own app registration (lib/sharepoint.ts)
//   webdav   The company's NAS (Synology, QNAP) or Nextcloud, over WebDAV + HTTPS (lib/webdav.ts)
//   s3       Any S3-compatible bucket: AWS, Cloudflare R2, Wasabi, MinIO, Synology C2 (lib/s3.ts)
// Company-supplied addresses go through lib/netguard.ts (no private-network targets, https only).
import mongoose from "mongoose";
import { z } from "zod";
import { db } from "./db";
import { HttpError } from "./api";
import { StorageConfig, StoredFile } from "./models";
import { sharepointClient } from "./sharepoint";
import { webdavClient } from "./webdav";
import { s3Client } from "./s3";
import { allowPrivateStorage, urlProblem } from "./netguard";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { loadActor } from "./org";
import { hasCompanyWide } from "./permissions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

export const PROVIDERS = ["layerix", "m365", "webdav", "s3"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = { layerix: "Layerix storage", m365: "Microsoft 365 (SharePoint)", webdav: "NAS (Synology, QNAP) or Nextcloud", s3: "S3-compatible bucket" };

export type Driver = {
  put(key: string, bytes: Uint8Array, type: string, meta: { id: mongoose.Types.ObjectId; cid: unknown; uid: unknown; name: string }): Promise<string>;
  get(ref: string): Promise<Uint8Array | null>;
  remove(ref: string): Promise<void>;
};

// ---------------- Layerix storage (GridFS) ----------------
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: "receipts" });
const layerix: Driver = {
  async put(key, bytes, type, meta) {
    await new Promise<void>((res, rej) => {
      const up = bucket().openUploadStreamWithId(meta.id, key, { metadata: { cid: meta.cid, uid: meta.uid, type, name: meta.name } });
      up.on("error", rej).on("finish", () => res());
      up.end(Buffer.from(bytes));
    });
    return String(meta.id);
  },
  async get(ref) {
    if (!mongoose.Types.ObjectId.isValid(ref)) return null;
    const oid = new mongoose.Types.ObjectId(ref);
    if (!(await bucket().find({ _id: oid }).limit(1).toArray()).length) return null;
    const chunks: Buffer[] = [];
    for await (const c of bucket().openDownloadStream(oid)) chunks.push(c as Buffer);
    return new Uint8Array(Buffer.concat(chunks));
  },
  async remove(ref) {
    if (mongoose.Types.ObjectId.isValid(ref)) await bucket().delete(new mongoose.Types.ObjectId(ref)).catch(() => {});
  },
};

// ---------------- settings per provider ----------------
const txt = (n: number, msg: string) => z.string({ error: msg }).trim().min(1, msg).max(n);
const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const folderZ = z.string().trim().max(100).regex(/^[A-Za-z0-9 _.-]*$/, "Folder name: letters, numbers, spaces, - _ . only").default("Layerix");
const SETTINGS = {
  layerix: z.object({}),
  m365: z.object({
    tenant: txt(100, "Enter the tenant ID").refine((v) => guid.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v), "Tenant ID: a GUID, or your domain like yourcompany.onmicrosoft.com"),
    clientId: txt(36, "Enter the application (client) ID").regex(guid, "The application (client) ID looks like 1a2b3c4d-...: copy it from the app's Overview page"),
    siteUrl: txt(300, "Enter the SharePoint site address"),
    folder: folderZ,
  }),
  webdav: z.object({ url: txt(300, "Enter the folder address"), user: txt(100, "Enter the NAS user name") }),
  s3: z.object({
    endpoint: txt(300, "Enter the endpoint address"), region: z.string().trim().max(40).default("auto"),
    bucket: txt(63, "Enter the bucket name").regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, "Bucket names use lower-case letters, numbers, dots and dashes"),
    accessKey: txt(128, "Enter the access key ID"), pathStyle: z.boolean().default(true),
  }),
} as const;
const SECRET_KEY: Record<Provider, string | null> = { layerix: null, m365: "secret", webdav: "pass", s3: "secretKey" };
const SECRET_LABEL: Record<Provider, string> = { layerix: "", m365: "client secret", webdav: "password", s3: "secret access key" };

export const inputZ = z.object({ provider: z.enum(PROVIDERS), settings: z.record(z.string(), z.unknown()).default({}), secret: z.string().max(500).optional() });
export type StorageInput = z.infer<typeof inputZ>;

function parse(inp: StorageInput) {
  const r = SETTINGS[inp.provider].safeParse(inp.settings);
  if (!r.success) throw new HttpError(400, r.error.issues[0].message);
  const s: A = r.data;
  const addr = inp.provider === "webdav" ? s.url : inp.provider === "s3" ? s.endpoint : null;
  if (addr) { const bad = urlProblem(addr); if (bad) throw new HttpError(400, bad); }
  return s;
}

function build(provider: Provider, s: A, secret: string): Driver {
  const allowPrivate = allowPrivateStorage();
  if (provider === "m365") {
    const sp = sharepointClient({ tenant: s.tenant, clientId: s.clientId, secret, siteId: s.siteId, folder: s.folder || "Layerix" });
    return { put: (k, b, t) => sp.put(k, b, t), get: (r) => sp.get(r), remove: (r) => sp.remove(r) };
  }
  if (provider === "webdav") { const d = webdavClient({ url: s.url, user: s.user, pass: secret, allowPrivate }); return { put: (k, b, t) => d.put(k, b, t), get: d.get, remove: d.remove }; }
  if (provider === "s3") { const d = s3Client({ endpoint: s.endpoint, region: s.region || "auto", bucket: s.bucket, accessKey: s.accessKey, secretKey: secret, pathStyle: s.pathStyle !== false, allowPrivate }); return { put: (k, b, t) => d.put(k, b, t), get: d.get, remove: d.remove }; }
  return layerix;
}

// The fields that decide WHERE a secret is sent. A saved secret is only ever reused for exactly the same destination.
const DEST: Record<Provider, string[]> = { layerix: [], m365: ["tenant", "clientId", "siteUrl"], webdav: ["url", "user"], s3: ["endpoint", "bucket", "accessKey", "pathStyle", "region"] };
const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\/+$/, "").toLowerCase() : v);

/**
 * Fills in the saved secret when the form leaves it blank, and resolves the SharePoint site.
 * The saved secret is reused only if every destination field is unchanged (otherwise a changed address could collect the
 * saved password), and only in a two-step-login session.
 */
async function prepare(u: SessionUser, inp: StorageInput) {
  const s = parse(inp);
  let secret = inp.secret?.trim() ?? "";
  if (SECRET_KEY[inp.provider] && !secret) {
    const cur: A = await StorageConfig.findOne({ cid: u.cid, active: true, provider: inp.provider });
    if (!cur?.secret) throw new HttpError(400, `Enter the ${SECRET_LABEL[inp.provider]}`);
    if (DEST[inp.provider].some((k) => norm(cur.settings?.[k]) !== norm(s[k]))) throw new HttpError(400, `The address or account changed: enter the ${SECRET_LABEL[inp.provider]} again`);
    if (!u.mfaOk) throw new HttpError(403, `Using the saved ${SECRET_LABEL[inp.provider]} needs a sign-in with two-step login. Or type it in again.`);
    secret = cur.secret;
  }
  if (inp.provider === "m365") {
    const sp = sharepointClient({ tenant: s.tenant, clientId: s.clientId, secret, siteId: "", folder: s.folder });
    try { const site = await sp.resolveSite(s.siteUrl); s.siteId = site.id; s.siteName = site.name; } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  return { s, secret };
}

/** Writes, reads back and deletes a small file. Nothing is saved. */
export async function testStorage(u: SessionUser, inp: StorageInput) {
  const { s, secret } = await prepare(u, inp);
  return { ...(await roundTrip(u.cid, build(inp.provider, s, secret))), site: s.siteName };
}

async function roundTrip(cid: unknown, d: Driver) {
  const t0 = Date.now();
  const id = new mongoose.Types.ObjectId();
  const body = new TextEncoder().encode(`Layerix connection test ${new Date().toISOString()}`);
  try {
    const ref = await d.put(`_connection-test/${id}.txt`, body, "text/plain", { id, cid, uid: null, name: "test.txt" });
    const back = await d.get(ref);
    if (!back || Buffer.compare(Buffer.from(back), Buffer.from(body)) !== 0) throw new Error("The file came back different from what was saved");
    await d.remove(ref);
  } catch (e) {
    throw new HttpError(400, `Connection test failed: ${(e as Error).message}`);
  }
  return { ok: true, ms: Date.now() - t0 };
}

const where = (p: Provider, s: A) => `${PROVIDER_LABEL[p]}${p === "m365" ? ` (site ${s.siteName || s.siteUrl})` : p === "webdav" ? ` (${new URL(s.url).host})` : p === "s3" ? ` (bucket ${s.bucket})` : ""}`;
/** Only someone who may already see every document (company-wide document.edit) may decide where documents go. */
const mayDecide = async (u: SessionUser) => hasCompanyWide(await loadActor(u), "document.edit");

/**
 * Tests, then makes this the company's store for NEW files. The old store's row is kept (its files still open).
 * Someone who can't see every document (Finance) only PROPOSES it: pointing storage at a server you control would hand you
 * every confidential file uploaded afterwards, so an HR admin approves the switch first.
 */
export async function saveStorage(u: SessionUser, inp: StorageInput) {
  const test = await testStorage(u, inp);
  const { s, secret } = await prepare(u, inp);
  if (!(await mayDecide(u))) {
    await StorageConfig.deleteMany({ cid: u.cid, pending: true });
    await StorageConfig.create({ cid: u.cid, provider: inp.provider, settings: s, secret: secret || undefined, active: false, pending: true, ok: true, checkedAt: new Date(), by: u._id, bn: u.name });
    await audit(u, "storage-propose", "settings", u.cid, `Proposed document storage: ${where(inp.provider, s)}; waits for an HR admin`);
    return { ...test, pending: true };
  }
  await activate(u, { provider: inp.provider, settings: s, secret: secret || undefined, by: u._id, bn: u.name });
  return test;
}

async function activate(u: SessionUser, c: { provider: Provider; settings: A; secret?: string; by: unknown; bn: string }, pendingId?: unknown) {
  const before: A = await StorageConfig.findOne({ cid: u.cid, active: true }).select("provider").lean();
  if (pendingId) { // claim exactly the proposal that was approved; a replaced or already-decided one is refused
    const r = await StorageConfig.updateOne({ _id: pendingId, cid: u.cid, pending: true }, { $set: { pending: false, okBy: u._id, okBn: u.name, okAt: new Date(), checkedAt: new Date() } });
    if (!r.modifiedCount) throw new HttpError(409, "This proposal was changed or decided meanwhile. Reload and look at it again.");
  }
  await StorageConfig.updateMany({ cid: u.cid, active: true, ...(pendingId ? { _id: { $ne: pendingId } } : {}) }, { $set: { active: false } });
  if (pendingId) await StorageConfig.updateOne({ _id: pendingId }, { $set: { active: true } });
  else await StorageConfig.create({ cid: u.cid, ...c, active: true, ok: true, checkedAt: new Date() });
  await StorageConfig.deleteMany({ cid: u.cid, pending: true });
  drivers.clear();
  await audit(u, "storage", "settings", u.cid, `Document storage: ${PROVIDER_LABEL[(before?.provider ?? "layerix") as Provider]} -> ${where(c.provider, c.settings)}${pendingId ? ` (proposed by ${c.bn}, approved)` : ""}`);
}

/** HR admin approves (after a fresh connection test) or rejects a switch proposed by someone else. */
/** `id`: the proposal the approver looked at. A proposal replaced since then has a new id and is refused. */
export async function decidePending(u: SessionUser, approve: boolean, id: string) {
  if (!(await mayDecide(u))) throw new HttpError(403, "Only an HR admin who can see every document can approve a storage change");
  if (!u.mfaOk) throw new HttpError(403, "Approving a storage change needs a sign-in with two-step login");
  const p: A = await StorageConfig.findOne({ _id: mongoose.Types.ObjectId.isValid(id) ? id : null, cid: u.cid, pending: true });
  if (!p) throw new HttpError(409, "This proposal is no longer waiting (it was replaced or decided). Reload and look at it again.");
  if (String(p.by) === String(u._id)) throw new HttpError(403, "Someone else must approve your own proposal");
  if (!approve) {
    const r = await StorageConfig.deleteOne({ _id: p._id, pending: true });
    if (!r.deletedCount) throw new HttpError(409, "This proposal was decided meanwhile. Reload.");
    await audit(u, "storage-reject", "settings", u.cid, `Rejected document storage proposed by ${p.bn}: ${where(p.provider, p.settings)}`);
    return { ok: true };
  }
  await roundTrip(u.cid, build(p.provider, p.settings, p.secret ?? ""));
  await activate(u, { provider: p.provider, settings: p.settings, secret: p.secret, by: p.by, bn: p.bn }, p._id);
  return { ok: true };
}

// ---------------- drivers for saving and reading files ----------------
const drivers = new Map<string, Driver>();
async function driverOf(cfg: A): Promise<Driver> {
  if (!cfg || cfg.provider === "layerix") return layerix;
  const k = String(cfg._id);
  if (!drivers.has(k)) drivers.set(k, build(cfg.provider, cfg.settings, cfg.secret ?? ""));
  return drivers.get(k)!;
}

/** The store new files go to. */
export async function activeStore(cid: unknown) {
  await db();
  const cfg: A = await StorageConfig.findOne({ cid, active: true });
  return { provider: (cfg?.provider ?? "layerix") as Provider, cfgId: cfg?._id as mongoose.Types.ObjectId | undefined, driver: await driverOf(cfg) };
}

/** The store a saved file lives in (old stores still work after a switch). */
export async function storeOfFile(meta: A) {
  if (!meta?.cfg || meta.store === "gridfs" || meta.store === "layerix") return layerix;
  const cfg: A = await StorageConfig.findById(meta.cfg);
  if (!cfg) throw new HttpError(404, "The store this file was saved in no longer exists");
  return driverOf(cfg);
}

/** What the settings page shows. Secrets never leave the server. */
export async function storageOverview(cid: unknown) {
  await db();
  const [cfg, usage, pend]: [A, A[], A] = await Promise.all([
    StorageConfig.findOne({ cid, active: true }).lean(),
    StoredFile.aggregate([{ $match: { cid: new mongoose.Types.ObjectId(String(cid)) } }, { $group: { _id: { $cond: [{ $in: ["$store", ["gridfs", "layerix", null]] }, "layerix", "$store"] }, files: { $sum: 1 }, bytes: { $sum: "$size" } } }]),
    StorageConfig.findOne({ cid, pending: true }).select("provider settings by bn at").lean(),
  ]);
  const { tenant, clientId, siteUrl, siteName, folder, url, user, endpoint, region, bucket: b, accessKey, pathStyle } = cfg?.settings ?? {};
  return {
    provider: (cfg?.provider ?? "layerix") as Provider,
    settings: { tenant, clientId, siteUrl, siteName, folder, url, user, endpoint, region, bucket: b, accessKey, pathStyle },
    hasSecret: !!cfg?.secret, since: cfg?.at ?? null, by: cfg?.bn ?? null, checkedAt: cfg?.checkedAt ?? null,
    usage: Object.fromEntries(usage.map((x) => [x._id, { files: x.files, bytes: x.bytes }])),
    allowPrivate: allowPrivateStorage(),
    pending: pend ? { id: String(pend._id), provider: pend.provider, where: where(pend.provider, pend.settings ?? {}), by: String(pend.by), bn: pend.bn, at: pend.at } : null,
  };
}
