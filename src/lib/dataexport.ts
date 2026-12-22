/**
 * Phase 7.9: everything a company has, as one gzipped JSON file it can take elsewhere.
 * PAN and bank account numbers come out readable (that is the point of a portability export, so the route needs the
 * full-backup permission and a two-step session). Never included: password hashes, two-step secrets and recovery codes,
 * storage passwords, data keys. File contents stay in the company's store; the export lists them (storedfiles).
 * Records are MongoDB Extended JSON (relaxed): ids and dates keep their types ({"$oid"}, {"$date"}), so the file can be
 * loaded back with mongoimport or any EJSON reader, or with the one-click restore (lib/datarestore.ts).
 * With `files`, the company's documents and receipts kept in Layerix storage (GridFS) are added under "files", each as
 * { _id, filename, metadata, data: base64 }. Files in the company's own SharePoint / NAS / bucket stay there.
 */
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";
import mongoose from "mongoose";
import { dec } from "./crypto";
import { HttpError } from "./api";
import { requireHrAdmin } from "./auth";
import { loadActor } from "./org";
import { can, hasCompanyWide } from "./permissions";

const EJSON = mongoose.mongo.BSON.EJSON;

/** Full backup and restore: a company-wide HR admin with the full-backup permission, signed in with a two-step code. */
export async function requireBackupAccess(what = "The full backup", restore = false) {
  const u = await requireHrAdmin();
  const actor = await loadActor(u);
  if (!can(actor, "data.export_full") || !hasCompanyWide(actor, "data.export_full")) throw new HttpError(403, `${what} needs the full-backup permission`);
  // a restore can set anyone's role, so only someone who may already change roles company-wide can run one
  if (restore && (!can(actor, "role.manage") || !hasCompanyWide(actor, "role.manage"))) throw new HttpError(403, `${what} needs the permission to manage roles for the whole company`);
  if (!u.mfaOk) throw new HttpError(403, `${what} needs two-step login. Turn it on under Security, then sign in again with your code.`);
  return u;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const SKIP = new Set(["ratelimits", "signups"]);
const DROP: Record<string, string[]> = {
  users: ["pw", "mfa", "otp", "otpExp", "otpTries", "otpAt", "fails", "lockTo", "tv"],
  storageconfigs: ["secret"],
  companies: ["dek", "dekOld", "dekAt"],
};
const OPEN: Record<string, string[]> = { users: ["pan", "acc"] };

function clean(col: string, d: A) {
  for (const k of DROP[col] ?? []) delete d[k];
  for (const k of OPEN[col] ?? []) if (typeof d[k] === "string") d[k] = dec(d[k]);
  return d;
}

export async function exportCompany(cid: unknown, meta: Record<string, unknown>, o: { files?: boolean } = {}) {
  const _id = new mongoose.Types.ObjectId(String(cid));
  const D = mongoose.connection.db!;
  const cols = (await D.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name)
    .filter((n) => !SKIP.has(n) && !n.startsWith("system.") && !n.startsWith("receipts.")).sort();
  async function* gen() {
    yield `{"format":"layerix-export/2","exportedAt":${JSON.stringify(new Date())},"meta":${JSON.stringify(meta)},"collections":{`;
    let firstCol = true;
    for (const col of cols) {
      const cur = D.collection(col).find(col === "companies" ? { _id } : { cid: _id });
      let first = true;
      for await (const d of cur) {
        if (first) { yield `${firstCol ? "" : ","}${JSON.stringify(col)}:[`; firstCol = false; first = false; } else yield ",";
        yield EJSON.stringify(clean(col, d), { relaxed: true });
      }
      if (!first) yield "]";
    }
    yield "}";
    if (o.files) {
      const bucket = new mongoose.mongo.GridFSBucket(D, { bucketName: "receipts" });
      yield `,"files":[`;
      let firstFile = true;
      for await (const f of bucket.find({ "metadata.cid": _id })) {
        const chunks: Buffer[] = [];
        for await (const c of bucket.openDownloadStream(f._id)) chunks.push(c as Buffer);
        const { cid: _c, ...metadata } = (f.metadata ?? {}) as A;
        void _c;
        yield `${firstFile ? "" : ","}${JSON.stringify({ _id: String(f._id), filename: f.filename, metadata, data: Buffer.concat(chunks).toString("base64") })}`;
        firstFile = false;
      }
      yield "]";
    }
    yield "}";
  }
  return Readable.toWeb(Readable.from(gen()).pipe(createGzip())) as unknown as ReadableStream<Uint8Array>;
}
