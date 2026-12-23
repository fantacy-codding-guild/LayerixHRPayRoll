/**
 * One-click restore of a full backup (the file lib/dataexport.ts writes), in two modes:
 *   replace  the company's records become exactly the backup's (a missing collection in the file means "empty")
 *   merge    records in the backup that aren't here yet (by id) are added; nothing existing is changed
 *
 * The browser unpacks the file and sends it in pieces (Vercel accepts about 4.5 MB per request): start -> docs / file
 * parts -> finish. Pieces wait in a staging collection, and only `finish` touches the company, records inside one
 * transaction, so an upload that stops halfway changes nothing.
 *
 * Rules that always hold:
 *   - only collections of company data are written (never phone sessions, rate limits, signups), and every record is
 *     forced onto THIS company (cid, and the company record's _id), whatever the file says;
 *   - logins are not in backups: passwords, two-step keys and sign-in counters are never taken from the file. People
 *     who exist now keep their current sign-in; the others use "First time login" to set a password;
 *   - the person restoring always keeps their own account;
 *   - only someone who may manage roles company-wide can restore (lib/dataexport.ts requireBackupAccess);
 *   - every record is checked against its schema, and fields the schema doesn't know are dropped;
 *   - the restorer's own role, status, role assignments, pay and bank details are never taken from the file, and their
 *     own payslips, requests, attendance, payments and so on (lib/ownpay.ts OWN_ROWS) stay as they are now. The file's
 *     are not used, so a restore can't approve or raise your own pay; someone else in HR can add them from the same file;
 *   - audit rows are never deleted: the backup's are added marked imp (imported), and the restore itself is audited;
 *   - PAN and bank numbers must be readable in the file (as the export writes them) or sealed with this company's own
 *     key; anything else that looks encrypted is dropped, so the restore can't be used to decrypt foreign values.
 *     They are encrypted again with this company's key. Storage passwords are never taken from a file;
 *   - approvals that decide where money or files go (bank file layouts, storage settings) are not taken from the file:
 *     an existing record keeps its current approval only if nothing that matters changed, otherwise it waits for a
 *     new approval;
 *   - payments in flight can't skip a second person: a payment or batch from the file that isn't exactly as it is here
 *     now is put on hold (payments) or cancelled (open batches), so it is checked, batched and released again. Paid
 *     and cancelled history is restored as it was. An approved claim or published payslip that ends up without a
 *     payment record gets one that is on hold;
 *   - this company's data key is never replaced.
 */
import { OWN_PAY, OWN_ROWS } from "./ownpay";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import "./models"; // registers every model, so the list of company collections below is complete
import { HttpError } from "./api";
import { dec, enc, keyOf } from "./crypto";
import { audit } from "./audit";
import { dropCompanySessions, type SessionUser } from "./auth";
import { dropGrants } from "./org";
import { heldRows, syncCompany } from "./payables";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const { ObjectId } = mongoose.Types;
const EJSON = mongoose.mongo.BSON.EJSON;
const STAGE = "restorestage";
const NEVER = new Set(["devices", "ratelimits", "signups", STAGE]);
const LOGIN = ["pw", "mfa", "otp", "otpExp", "otpTries", "otpAt", "fails", "lockTo", "tv"];
const SECRET = ["pan", "acc"]; // users: readable in the backup, encrypted at rest
const OWN = ["role", "fin", "active", "exited", ...OWN_PAY]; // the restorer's own access, pay and bank details: always the current values
const APPROVAL = ["ok", "okBy", "okBn", "okAt", "pending"];
// what a bank layout or storage setting approval covers: change any of these and it needs approving again
const APPROVED: Record<string, string[]> = {
  banktemplates: ["format", "delimiter", "header", "columns", "resp", "isDefault"],
  storageconfigs: ["provider", "settings", "active"],
};
export type RestoreMode = "replace" | "merge";

const D = () => mongoose.connection.db!;
const stage = () => D().collection(STAGE);

/** The collections a backup may write: every model's collection except sessions, limits and staging. */
export function restorableCollections(): string[] {
  const names = new Set(Object.values(mongoose.models).map((m) => m.collection.collectionName));
  return [...names].filter((n) => !NEVER.has(n)).sort();
}

async function meta(u: SessionUser, rid: string) {
  const m: A = await stage().findOne({ rid, kind: "meta", cid: new ObjectId(String(u.cid)) });
  if (!m) throw new HttpError(404, "This restore was not started here, or it expired. Start again.");
  return m;
}

let indexed = false;
export async function startRestore(u: SessionUser, mode: RestoreMode, files: boolean, source: { company?: string; exportedAt?: string }) {
  if (!indexed) {
    indexed = true;
    await stage().createIndex({ at: 1 }, { expireAfterSeconds: 24 * 3600 }).catch(() => { indexed = false; }); // abandoned uploads clean themselves up
    await stage().createIndex({ rid: 1, kind: 1, col: 1 }).catch(() => { indexed = false; });
  }
  const rid = randomBytes(12).toString("hex");
  await stage().insertOne({ rid, kind: "meta", cid: new ObjectId(String(u.cid)), by: u._id, mode, files, source, at: new Date() });
  return rid;
}

export async function stageDocs(u: SessionUser, rid: string, col: string, docs: Record<string, unknown>[]) {
  await meta(u, rid);
  if (!restorableCollections().includes(col)) throw new HttpError(400, `"${col}" is not part of a company backup`);
  if (!docs.length) return 0;
  const at = new Date();
  // kept as JSON text: backup records use {"$oid": ...} keys, which MongoDB won't store as field names
  await stage().insertMany(docs.map((d) => ({ rid, kind: "doc", col, j: JSON.stringify(d), at })));
  return docs.length;
}

export async function stageFilePart(u: SessionUser, rid: string, f: { id: string; n: number; parts: number; filename?: string; metadata?: Record<string, unknown>; data: string }) {
  const m = await meta(u, rid);
  if (!m.files) throw new HttpError(400, "This restore was started without files");
  if (!ObjectId.isValid(f.id)) throw new HttpError(400, "Bad file id");
  await stage().insertOne({ rid, kind: "file", fid: f.id, n: f.n, parts: f.parts, filename: f.filename, metadata: f.metadata, data: Buffer.from(f.data, "base64"), at: new Date() });
}

/** users: forget sign-in fields, keep PAN / bank encrypted with this company's key. */
function cleanUser(d: A, cid: unknown) {
  for (const k of LOGIN) delete d[k];
  if (typeof d.email === "string") d.email = d.email.trim().toLowerCase(); // as the app stores it, so people are matched by email
  for (const k of SECRET) {
    const v = d[k];
    if (typeof v !== "string" || !v) continue;
    if (v.startsWith("v2:")) {
      // only this company's own sealed values are opened; another company's (or a broken one) is dropped
      const plain = keyOf(v) === String(cid) ? dec(v) : v;
      if (plain === v) delete d[k]; else d[k] = enc(plain, cid);
    } else if (dec(v) !== v) delete d[k]; // older DATA_KEY ciphertext: never opened from a file
    else d[k] = enc(v, cid); // readable, as the export writes it
  }
  return d;
}

const modelByCol = () => new Map(Object.values(mongoose.models).map((m) => [m.collection.collectionName, m]));

/** Drop fields the schema doesn't know (top level) and check types, enums and required fields. */
function checkDoc(M: mongoose.Model<A>, col: string, d: A) {
  for (const k of Object.keys(d)) {
    if (k === "_id") continue;
    const t = M.schema.pathType(k);
    if (t !== "real" && t !== "nested") delete d[k];
  }
  // secrets are checked as text only (the schema's setter would encrypt them)
  const probe = { ...d };
  for (const k of [...SECRET, "secret"]) if (typeof probe[k] === "string") probe[k] = "x";
  const err = new M(probe).validateSync();
  if (err) {
    const first = Object.values(err.errors ?? {})[0] as A;
    throw new HttpError(400, `The backup has a record in "${col}" that doesn't fit (${String(d._id ?? "no id")}: ${first?.path ?? ""} ${first?.kind ?? err.message}). Nothing was changed.`);
  }
}

// payments: what must match the current record for its in-flight state to stand
const PAY_KEYS = ["uid", "source", "sourceId", "amount", "status", "batchId", "releasedBy", "mode", "lineRef", "payGroupId"];
const BATCH_KEYS = ["no", "items", "total", "st", "ledger", "mode", "by", "rby", "pby"];
const PAY_OPEN = ["approved", "batched", "released"], BATCH_OPEN = ["sent", "prepared", "released"];
const RESTORED = "Restored from a backup: check it before paying";

/** Take a payment out of its batch and put it on hold until someone checks it. */
function hold(d: A, u: SessionUser) {
  for (const k of ["batchId", "lineRef", "mode", "releasedBy"]) delete d[k];
  d.status = "held"; d.holdReason = RESTORED;
  d.hist = [...(Array.isArray(d.hist) ? d.hist : []), { st: "held", by: new ObjectId(String(u._id)), bn: u.name, at: new Date(), note: RESTORED }];
}

const same = (a: A, b: A, keys: string[]) => keys.every((k) => JSON.stringify(a?.[k] ?? null) === JSON.stringify(b?.[k] ?? null));

export async function finishRestore(u: SessionUser, rid: string) {
  const m = await meta(u, rid);
  const mode: RestoreMode = m.mode;
  const cid = new ObjectId(String(u.cid));
  const allowed = restorableCollections();

  // the backup, collection by collection, forced onto this company
  const byCol = new Map<string, A[]>();
  const models = modelByCol();
  for await (const s of stage().find({ rid, kind: "doc" }).project({ col: 1, j: 1 })) {
    const d: A = EJSON.parse(s.j as string);
    if (s.col === "companies") d._id = cid; else d.cid = cid;
    const M = models.get(s.col as string);
    if (!M) continue;
    checkDoc(M, s.col as string, d);
    if (s.col === "users") cleanUser(d, cid);
    if (s.col === "storageconfigs") delete d.secret; // passwords are never taken from a file
    if (s.col === "audits") d.imp = true;
    const list = byCol.get(s.col as string) ?? [];
    list.push(d);
    byCol.set(s.col as string, list);
  }
  if (!byCol.get("companies")?.length && !byCol.get("users")?.length) throw new HttpError(400, "The backup has no company or people in it. Nothing was changed.");

  await syncCompany(cid, true); // what is really approved here has its payment record before the file is applied
  const counts: Record<string, { added: number; removed?: number; skipped?: number }> = {};
  let own = 0; // records about the restorer in the file that were not used
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const k of Object.keys(counts)) delete counts[k]; // a retried transaction starts its counts again
      own = 0;
      // the restorer: their record here, and the id they will have afterwards (in "replace", the file's record for their email wins)
      const me: A = await D().collection("users").findOne({ _id: new ObjectId(String(u._id)), cid }, { session });
      const inFile = (byCol.get("users") ?? []).filter((d) => String(d._id) === String(u._id) || (!!me && d.email === me.email));
      const mine = new Set([String(u._id), ...inFile.map((d) => String(d._id))]);
      const myId = mode === "replace" && inFile.length && !inFile.some((d) => String(d._id) === String(u._id)) ? inFile[0]._id : new ObjectId(String(u._id));
      for (const col of allowed) {
        const c = D().collection(col);
        const docs = byCol.get(col) ?? [];
        if (col === "companies") {
          if (mode === "merge" || !docs[0]) { counts[col] = { added: 0, skipped: docs.length }; continue; }
          const cur: A = await c.findOne({ _id: cid }, { session });
          const next = { ...docs[0], _id: cid };
          for (const k of ["dek", "dekOld", "dekAt"]) { delete next[k]; if (cur?.[k] !== undefined) next[k] = cur[k]; } // keep this company's key
          await c.replaceOne({ _id: cid }, next, { session, upsert: true });
          counts[col] = { added: 1 };
          continue;
        }
        if (APPROVED[col] && docs.length) {
          // approvals stand only where the approved settings are unchanged; storage keeps its current password
          const cur = new Map((await c.find({ cid }, { session }).toArray()).map((x: A) => [String(x._id), x]));
          for (const d of docs) {
            const was: A = cur.get(String(d._id));
            for (const k of APPROVAL) delete d[k];
            if (was && same(was, d, APPROVED[col])) { for (const k of APPROVAL) if (was[k] !== undefined) d[k] = was[k]; }
            else d.ok = false; // waits for a new approval (bank layout) or a new check (storage)
            if (col === "storageconfigs" && was?.secret !== undefined) d.secret = was.secret;
          }
        }
        if ((col === "payables" || col === "batches") && docs.length) {
          const cur = new Map((await c.find({ cid }, { session }).toArray()).map((x: A) => [String(x._id), x]));
          for (const d of docs) {
            const was = cur.get(String(d._id));
            if (col === "payables" && PAY_OPEN.includes(d.status) && !(was && same(was, d, PAY_KEYS))) hold(d, u);
            if (col === "batches" && BATCH_OPEN.includes(d.st) && !(was && same(was, d, BATCH_KEYS))) {
              d.st = "cancelled"; d.why = "Restored from a backup: prepare the payments again";
            }
          }
        }
        if (col === "users") {
          // the restorer's own role, status, pay and bank details always stay as they are now
          if (me) for (const d of inFile) for (const k of OWN) { if (me[k] === undefined) delete d[k]; else d[k] = me[k]; }
        }
        if (OWN_ROWS.includes(col)) {
          // and so do their own records: the current ones are kept, the file's are not used
          const here: A[] = await c.find({ cid, uid: new ObjectId(String(u._id)) }, { session }).toArray();
          const ids = new Set(here.map((d) => String(d._id)));
          const file = [...docs];
          const about = (d: A) => mine.has(String(d.uid)) || ids.has(String(d._id));
          own += file.filter((d) => about(d) && !ids.has(String(d._id))).length;
          docs.length = 0;
          for (const d of file) if (!about(d)) docs.push(d);
          if (mode === "replace") for (const d of here) {
            // a payment of theirs that is in a batch stays there only if the backup has it just the same
            if (col === "payables" && d.batchId && PAY_OPEN.includes(d.status) && !file.some((f) => String(f._id) === String(d._id) && same(f, d, PAY_KEYS))) hold(d, u);
            docs.push({ ...d, uid: myId });
          }
        }
        if (col === "audits" || mode === "merge") {
          // add what isn't there yet (by id); audit rows are never removed
          const have = new Set((await c.find({ _id: { $in: docs.map((d) => d._id) } }, { session, projection: { _id: 1 } }).toArray()).map((x) => String(x._id)));
          let fresh = docs.filter((d) => !have.has(String(d._id)));
          if (col === "users" && fresh.length) {
            const taken = new Set((await c.find({ email: { $in: fresh.map((d) => d.email) } }, { session, projection: { email: 1 } }).toArray()).map((x: A) => x.email));
            fresh = fresh.filter((d) => !taken.has(d.email) && (taken.add(d.email), true)); // same email, different record: keep the current one (and the first in the file)
          }
          if (fresh.length) await c.insertMany(fresh, { session });
          counts[col] = { added: fresh.length, skipped: docs.length - fresh.length };
          continue;
        }
        // replace
        if (col === "users") {
          const cur: A[] = await c.find({ cid }, { session }).toArray();
          const byId = new Map(cur.map((x) => [String(x._id), x])), byMail = new Map(cur.map((x) => [x.email, x]));
          for (const d of docs) {
            const was = byId.get(String(d._id)) ?? byMail.get(d.email);
            if (was) for (const k of LOGIN) if (was[k] !== undefined) d[k] = was[k]; // people who exist now keep their sign-in
          }
          const me = cur.find((x) => String(x._id) === String(u._id));
          if (me && !docs.some((d) => String(d._id) === String(me._id) || d.email === me.email)) docs.push(me); // never lock out the restorer
          // (if the backup has the restorer's email under another id, that record and its links win; their password
          // carries over by email, so at worst they sign in again)
        }
        const del = await c.deleteMany({ cid }, { session });
        if (docs.length) await c.insertMany(docs, { session });
        counts[col] = { added: docs.length, removed: del.deletedCount };
      }
      // approved or published in the file, but with no payment record: on hold, like every payment that came from a file
      const held = await heldRows(cid, RESTORED, u, session);
      if (held.length) await D().collection("payables").insertMany(held, { session });
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    const msg = (e as Error)?.message ?? "";
    if (/E11000/.test(msg)) throw new HttpError(409, "The backup clashes with records outside this company (a duplicate email or key). Nothing was changed.");
    throw e;
  } finally {
    await session.endSession();
  }

  // files (outside the transaction: GridFS writes are large); only ones not already here
  let filesAdded = 0, filesSkipped = 0;
  if (m.files) {
    const bucket = new mongoose.mongo.GridFSBucket(D(), { bucketName: "receipts" });
    const fids: string[] = await stage().distinct("fid", { rid, kind: "file" });
    for (const fid of fids) {
      const oid = new ObjectId(fid);
      if ((await bucket.find({ _id: oid }).limit(1).toArray()).length) { filesSkipped++; continue; }
      const parts: A[] = await stage().find({ rid, kind: "file", fid }).sort({ n: 1 }).toArray();
      if (!parts.length || parts.length !== parts[0].parts) { filesSkipped++; continue; } // incomplete upload
      const body = Buffer.concat(parts.map((p) => Buffer.from(p.data.buffer ?? p.data)));
      await new Promise<void>((res, rej) => {
        const up = bucket.openUploadStreamWithId(oid, String(parts[0].filename ?? fid), { metadata: { ...(parts[0].metadata ?? {}), cid } });
        Readable.from([body]).pipe(up).on("finish", () => res()).on("error", rej);
      });
      filesAdded++;
    }
  }

  await stage().deleteMany({ rid });
  dropGrants();
  dropCompanySessions(cid);
  const people = counts.users?.added ?? 0;
  await audit(u, "restore", "company", cid,
    `Backup restored (${mode === "replace" ? "replace everything" : "add missing only"})${m.source?.exportedAt ? ` from ${String(m.source.exportedAt).slice(0, 10)}` : ""}: ${people} people${m.files ? `, ${filesAdded} files` : ""}${own ? `. ${own} record(s) about ${u.name} in the file were not used` : ""}`);
  return { mode, counts, files: m.files ? { added: filesAdded, skipped: filesSkipped } : null, own };
}
