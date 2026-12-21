/**
 * Phase 7.9: everything a company has, as one gzipped JSON file it can take elsewhere.
 * PAN and bank account numbers come out readable (that is the point of a portability export, so the route needs the
 * full-backup permission and a two-step session). Never included: password hashes, two-step secrets and recovery codes,
 * storage passwords, data keys. File contents stay in the company's store; the export lists them (storedfiles).
 * Records are MongoDB Extended JSON (relaxed): ids and dates keep their types ({"$oid"}, {"$date"}), so the file can be
 * loaded back with mongoimport or any EJSON reader.
 */
import { Readable } from "node:stream";
import { createGzip } from "node:zlib";
import mongoose from "mongoose";
import { dec } from "./crypto";

const EJSON = mongoose.mongo.BSON.EJSON;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;
const SKIP = new Set(["platformaudits", "ratelimits", "signups"]);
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

export async function exportCompany(cid: unknown, meta: Record<string, unknown>) {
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
    yield "}}";
  }
  return Readable.toWeb(Readable.from(gen()).pipe(createGzip())) as unknown as ReadableStream<Uint8Array>;
}
