// Stored files (receipts and employee documents). Each company picks its store on the Document storage page:
// Layerix storage, or its own Microsoft 365 / NAS / S3 bucket (lib/storage.ts). Every file gets a StoredFile row saying
// where it is, so a company can switch stores and older files keep opening. Keys look like {cid}/{yyyy}/{mm}/{uuid}.{ext}.
// Files are served only through an authorised route (never a public or sharing link), and are never deleted once a
// claim is submitted.
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { db } from "./db";
import { HttpError } from "./api";
import { StoredFile } from "./models";
import { activeStore, storeOfFile } from "./storage";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

export const MAX_BYTES = 5 * 1024 * 1024;
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: "receipts" });

/** The real file type, from its first bytes (the browser's claimed type and the file name are not trusted). */
export function sniff(b: Uint8Array): { type: string; ext: string } | null {
  const at = (i: number, ...v: number[]) => v.every((x, j) => b[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return { type: "image/jpeg", ext: "jpg" };
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { type: "image/png", ext: "png" };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { type: "image/webp", ext: "webp" };
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { type: "application/pdf", ext: "pdf" };
  return null;
}

export async function saveReceipt(cid: unknown, uid: unknown, file: File, purpose = "receipt") {
  const now = new Date(Date.now() + 5.5 * 3600e3).toISOString();
  return saveFile(cid, uid, file, { purpose, folder: `${now.slice(0, 4)}/${now.slice(5, 7)}`, maxBytes: MAX_BYTES, what: "A receipt" });
}

export const DOC_MAX_BYTES = 10 * 1024 * 1024;
/** Folder-safe piece of a path: letters, digits, - and _ only (an Emp ID or a category). */
export const pathPart = (s: string) => s.replace(/[^\w-]+/g, "_").slice(0, 40) || "_";

/** Any stored file. `folder` sits under the company's own folder, e.g. "employees/E001/pan" or "2026/12". */
export async function saveFile(cid: unknown, uid: unknown, file: File, o: { purpose: string; folder: string; maxBytes: number; what: string }) {
  const mb = Math.round(o.maxBytes / 1024 / 1024);
  if (file.size > o.maxBytes) throw new HttpError(413, `${o.what} can be at most ${mb} MB`);
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length > o.maxBytes) throw new HttpError(413, `${o.what} can be at most ${mb} MB`);
  const kind = sniff(buf);
  if (!kind) throw new HttpError(415, "Upload a photo (JPEG, PNG, WebP) or a PDF");
  await db();
  const key = `${cid}/${o.folder}/${randomUUID()}.${kind.ext}`;
  const id = new mongoose.Types.ObjectId();
  const name = file.name.replace(/[\u0000-\u001f]/g, "").slice(0, 120) || `${o.purpose}.${kind.ext}`;
  const store = await activeStore(cid);
  let ref: string;
  try { ref = await store.driver.put(key, buf, kind.type, { id, cid, uid, name }); }
  catch (e) { console.error(e); throw new HttpError(502, "Couldn't save the file to your company's document storage. Try again, or ask HR to check Document storage settings."); }
  await StoredFile.create({ _id: id, cid, uid, purpose: o.purpose, key, name, type: kind.type, size: buf.length, store: store.provider, cfg: store.cfgId, ref });
  return { id, name, type: kind.type, size: buf.length };
}

/** Reads a file; the caller must have authorised access already. */
export async function readReceipt(cid: unknown, id: string) {
  await db();
  if (!mongoose.Types.ObjectId.isValid(id)) throw new HttpError(404, "Not found");
  const oid = new mongoose.Types.ObjectId(id);
  const meta: A = await StoredFile.findOne({ _id: oid, cid }).lean();
  if (meta) {
    const d = await storeOfFile(meta);
    const body = await d.get(meta.ref ?? String(meta._id)).catch((e) => { console.error(e); throw new HttpError(502, "Couldn't fetch the file from your company's document storage. Try again in a minute."); });
    if (!body) throw new HttpError(404, "Not found");
    return { body: Buffer.from(body), type: String(meta.type), name: String(meta.name) };
  }
  // receipts saved before StoredFile existed: Layerix storage (GridFS), found by their own metadata
  const f = (await bucket().find({ _id: oid, "metadata.cid": cid }).limit(1).toArray())[0];
  if (!f) throw new HttpError(404, "Not found");
  const chunks: Buffer[] = [];
  for await (const c of bucket().openDownloadStream(oid)) chunks.push(c as Buffer);
  return { body: Buffer.concat(chunks), type: String(f.metadata?.type ?? "application/octet-stream"), name: String(f.metadata?.name ?? "receipt") };
}

/** Only for receipts on a line that is still a draft (retention lock otherwise). */
export async function deleteReceipt(id: unknown) {
  await db();
  const oid = new mongoose.Types.ObjectId(String(id));
  const meta: A = await StoredFile.findOneAndDelete({ _id: oid }).lean();
  if (!meta) { await bucket().delete(oid).catch(() => {}); return; }
  const d = await storeOfFile(meta);
  await d.remove(meta.ref ?? String(meta._id)).catch((e) => console.error("Removing a draft receipt from storage failed", e));
}
