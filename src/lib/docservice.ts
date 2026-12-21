/**
 * Employee documents. Who sees what:
 * - the employee: their own documents that are shared with them, and what they submitted themselves
 * - document.view over the employee (Finance, by default company-wide): every document except confidential categories
 * - document.edit over the employee (HR Admin): everything; uploads, verifies, rejects and removes
 * Every open of someone else's document is in the audit log. Nothing is hard-deleted.
 */
import { Types } from "mongoose";
import { EmpDoc, User } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { loadActor, reachFilter, targetOf } from "./org";
import { can, hasCompanyWide, type Actor } from "./permissions";
import { DOC_CATS, NEEDED, catOf, docFolder } from "./docs";
import { DOC_MAX_BYTES, readReceipt, saveFile } from "./files";
import { storageOverview } from "./storage";
import { todayIST } from "./dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

const EMP_FIELDS = "name eid desig dept branch branchId deptId teamId mgr exited";
const isSelf = (u: SessionUser, uid: unknown) => String(u._id) === String(uid);

type Rights = { self: boolean; view: boolean; edit: boolean };
function rightsOver(u: SessionUser, actor: Actor, emp: A): Rights {
  const t = targetOf(emp);
  const edit = can(actor, "document.edit", t);
  return { self: isSelf(u, emp._id), edit, view: edit || can(actor, "document.view", t) };
}
/** Can these rights see a document of this category / this document? */
function sees(r: Rights, d: { cat: string; empSees?: boolean; byEmp?: boolean }) {
  if (r.edit) return true;
  if (r.view && !catOf(d.cat)?.confidential) return true;
  return r.self && (d.empSees !== false || !!d.byEmp);
}

async function empFor(u: SessionUser, uid: string) {
  if (!Types.ObjectId.isValid(uid)) throw new HttpError(404, "Not found");
  const e: A = await User.findOne({ _id: uid, cid: u.cid, del: { $ne: true } }).select(EMP_FIELDS).lean();
  if (!e) throw new HttpError(404, "Not found");
  return e;
}

const pub = (d: A) => ({
  _id: d._id, cat: d.cat, title: d.title, note: d.note, expires: d.expires, file: d.file, st: d.st, empSees: d.empSees !== false, byEmp: !!d.byEmp,
  bn: d.bn, at: d.createdAt, vbn: d.vbn, vat: d.vat, why: d.why,
});

/** One employee's documents with the checklist of what is still missing. uid omitted = the signed-in person. */
export async function listDocs(u: SessionUser, uid?: string) {
  const actor = await loadActor(u);
  const emp = await empFor(u, uid ?? String(u._id));
  const r = rightsOver(u, actor, emp);
  if (!r.self && !r.view) throw new HttpError(404, "Not found");
  const rows: A[] = await EmpDoc.find({ cid: u.cid, uid: emp._id, del: { $ne: true } }).sort({ createdAt: -1 }).lean();
  const items = rows.filter((d) => sees(r, d)).map(pub);
  const today = todayIST();
  const checklist = NEEDED.map((k) => {
    const have = items.filter((d) => d.cat === k && d.st !== "rejected");
    return { k, n: catOf(k)!.n, st: have.some((d) => d.st === "verified") ? "verified" : have.length ? "submitted" : "missing" };
  });
  const cats = DOC_CATS.filter((c) => (r.edit || (r.view && !c.confidential) ? true : r.self && c.emp)).map((c) => ({ ...c, canUpload: r.edit || (r.self && !!c.emp) }));
  const store = r.edit || r.view ? (await storageOverview(u.cid)).provider : undefined;
  return {
    emp: { _id: emp._id, name: emp.name, eid: emp.eid, desig: emp.desig, dept: emp.dept, branch: emp.branch },
    items, checklist, cats, canEdit: r.edit, self: r.self, store,
    expiring: items.filter((d) => d.expires && d.expires <= addDays(today, 60)).map((d) => ({ _id: d._id, cat: d.cat, title: d.title, expires: d.expires })),
  };
}
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Everyone in reach with how complete their documents are. For HR and Finance. */
export async function docsOverview(u: SessionUser, q: { search?: string; filter?: string }) {
  const actor = await loadActor(u);
  if (!can(actor, "document.view") && !can(actor, "document.edit")) throw new HttpError(403, "Not allowed");
  const perm = can(actor, "document.view") ? "document.view" : "document.edit";
  const rx = q.search?.trim() ? new RegExp(q.search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
  const emps: A[] = await User.find({ cid: u.cid, role: "emp", del: { $ne: true }, exited: { $ne: true }, ...reachFilter(actor, perm), ...(rx ? { $and: [{ $or: [{ name: rx }, { eid: rx }] }] } : {}) })
    .select(EMP_FIELDS).sort({ eid: 1 }).limit(1000).lean();
  const ids = emps.map((e) => e._id);
  const docs: A[] = await EmpDoc.find({ cid: u.cid, uid: { $in: ids }, del: { $ne: true } }).select("uid cat st expires empSees byEmp").lean();
  const by = new Map<string, A[]>();
  for (const d of docs) (by.get(String(d.uid)) ?? by.set(String(d.uid), []).get(String(d.uid))!).push(d);
  const today = todayIST(), soon = addDays(today, 60);
  let rows = emps.map((e) => {
    const r = rightsOver(u, actor, e);
    const mine = (by.get(String(e._id)) ?? []).filter((d) => sees(r, d));
    const missing = NEEDED.filter((k) => !mine.some((d) => d.cat === k && d.st !== "rejected"));
    return {
      _id: e._id, name: e.name, eid: e.eid, dept: e.dept, branch: e.branch, total: mine.length, missing: missing.map((k) => catOf(k)!.n),
      done: NEEDED.length - missing.length, of: NEEDED.length, pending: mine.filter((d) => d.st === "submitted").length,
      expiring: mine.filter((d) => d.expires && d.expires <= soon).length,
    };
  });
  const counts = { people: rows.length, complete: rows.filter((x) => !x.missing.length).length, pending: rows.reduce((a, x) => a + x.pending, 0), expiring: rows.reduce((a, x) => a + x.expiring, 0) };
  if (q.filter === "missing") rows = rows.filter((x) => x.missing.length);
  if (q.filter === "pending") rows = rows.filter((x) => x.pending);
  if (q.filter === "expiring") rows = rows.filter((x) => x.expiring);
  const st = await storageOverview(u.cid);
  return { rows, counts, canEdit: can(actor, "document.edit"), store: { provider: st.provider, siteName: st.settings?.siteName ?? null },
    canSetup: hasCompanyWide(actor, "settings.edit") || hasCompanyWide(actor, "storage.manage") };
}

export type UploadIn = { uid?: string; cat: string; title?: string; expires?: string; empSees?: boolean; note?: string };

export async function uploadDoc(u: SessionUser, d: UploadIn, file: File) {
  const actor = await loadActor(u);
  const emp = await empFor(u, d.uid || String(u._id));
  const r = rightsOver(u, actor, emp);
  const cat = catOf(d.cat);
  if (!cat) throw new HttpError(400, "Choose what kind of document this is");
  // your own documents always go in as "submitted", for someone else to verify (HR included)
  const own = r.self;
  if (own ? !(cat.emp || r.edit) : !r.edit) throw new HttpError(own || r.view ? 403 : 404, own ? "HR adds this kind of document. Ask them." : r.view ? "Only HR can add documents" : "Not found");
  const saved = await saveFile(u.cid, emp._id, file, { purpose: "empdoc", folder: docFolder(emp.eid, String(emp._id), cat.k), maxBytes: DOC_MAX_BYTES, what: "A document" });
  const doc = await EmpDoc.create({
    cid: u.cid, uid: emp._id, cat: cat.k, title: d.title?.trim() || cat.n, note: d.note?.trim() || undefined, expires: d.expires || undefined,
    file: { id: saved.id, name: saved.name, type: saved.type, size: saved.size },
    st: own ? "submitted" : "verified", empSees: own ? true : d.empSees !== false, byEmp: own,
    by: u._id, bn: u.name, ...(own ? {} : { vby: u._id, vbn: u.name, vat: new Date() }),
  });
  await audit(u, "upload", "document", doc._id, `${cat.n} for ${emp.name} (${emp.eid ?? "-"})${own ? ", submitted for verification" : ""}`);
  return { id: String(doc._id), st: doc.st };
}

async function docFor(u: SessionUser, id: string) {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(404, "Not found");
  const d: A = await EmpDoc.findOne({ _id: id, cid: u.cid, del: { $ne: true } }).lean();
  if (!d) throw new HttpError(404, "Not found");
  const emp = await empFor(u, String(d.uid));
  const r = rightsOver(u, await loadActor(u), emp);
  if (!sees(r, d)) throw new HttpError(404, "Not found");
  return { d, emp, r };
}

/** Verify or reject a document. Never your own: someone else checks it. */
export async function reviewDoc(u: SessionUser, id: string, ok: boolean, why?: string) {
  const { d, emp, r } = await docFor(u, id);
  if (!r.edit) throw new HttpError(403, "Only HR can verify documents");
  if (r.self) throw new HttpError(403, "Someone else must verify your own documents");
  if (!ok && !why?.trim()) throw new HttpError(400, "Say why it is rejected, so the employee can fix it");
  const res = await EmpDoc.updateOne({ _id: d._id, st: d.st }, { $set: { st: ok ? "verified" : "rejected", vby: u._id, vbn: u.name, vat: new Date(), why: ok ? undefined : why!.trim() } });
  if (!res.modifiedCount) throw new HttpError(409, "This document was just changed by someone else. Reload.");
  await audit(u, ok ? "verify" : "reject", "document", d._id, `${catOf(d.cat)?.n ?? d.cat} of ${emp.name}${ok ? "" : `: ${why}`}`);
}

/** Removing hides a document; the file and the record are kept (who, when and why). */
export async function removeDoc(u: SessionUser, id: string, why: string) {
  const { d, emp, r } = await docFor(u, id);
  const ownDraft = r.self && d.byEmp && d.st !== "verified";
  if (!r.edit && !ownDraft) throw new HttpError(403, "Only HR can remove a verified document");
  if (!why.trim()) throw new HttpError(400, "Give a reason for removing it");
  await EmpDoc.updateOne({ _id: d._id }, { $set: { del: true, delBy: u._id, delBn: u.name, delWhy: why.trim(), delAt: new Date() } });
  await audit(u, "remove", "document", d._id, `${catOf(d.cat)?.n ?? d.cat} of ${emp.name}: ${why.trim()}`);
}

export async function openDoc(u: SessionUser, id: string) {
  const { d, emp, r } = await docFor(u, id);
  const f = await readReceipt(u.cid, String(d.file.id));
  if (!r.self) await audit(u, "view", "document", d._id, `${catOf(d.cat)?.n ?? d.cat} of ${emp.name} (${emp.eid ?? "-"})`);
  return f;
}
