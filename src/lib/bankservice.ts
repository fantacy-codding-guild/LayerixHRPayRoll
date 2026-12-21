import { Types } from "mongoose";
import { BankTemplate } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import type { SessionUser } from "./auth";
import { loadActor } from "./org";
import { hasCompanyWide } from "./permissions";
import { FIELDS, columnProblem, readTable, suggestField, suggestResp, type Resp } from "./bankfile";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** Bank formats hold no personal data, but they decide where money goes: company-wide prepare or schedule rights to change them. */
async function rights(u: SessionUser) {
  const actor = await loadActor(u);
  const view = actor.grants.some((g) => g.perms.includes("payable.view") || g.perms.includes("payment.prepare"));
  return { view, edit: hasCompanyWide(actor, "payment.prepare") || hasCompanyWide(actor, "payroll.schedule"), approve: hasCompanyWide(actor, "payment.release") };
}

export async function listTemplates(u: SessionUser) {
  const r = await rights(u);
  if (!r.view) throw new HttpError(403, "Not allowed");
  const items = await BankTemplate.find({ cid: u.cid }).sort({ isDefault: -1, name: 1 }).lean();
  return { items, fields: FIELDS, canEdit: r.edit, canApprove: r.approve, me: String(u._id) };
}

/** The headers of an uploaded sample (bank upload format or result file), with suggested mappings. Rows are not returned. */
export async function inspectSample(u: SessionUser, file: { buf: Buffer; name: string }) {
  if (!(await rights(u)).edit) throw new HttpError(403, "Not allowed");
  let t;
  try { t = await readTable(file.buf, file.name, 5); } catch (e) { throw new HttpError(400, (e as Error).message); }
  const format = /\.csv$/i.test(file.name) ? "csv" : /\.txt$/i.test(file.name) ? "txt" : "xlsx";
  return { format, headers: t.headers, columns: t.headers.map((h) => ({ header: h, field: suggestField(h) })), resp: suggestResp(t.headers) };
}

export type TplInput = {
  name: string; bank?: string; format: "xlsx" | "csv" | "txt"; delimiter?: string; header: boolean; isDefault?: boolean;
  columns: { header: string; field: string; value?: string }[]; resp?: Resp;
};

export async function saveTemplate(u: SessionUser, d: TplInput, id?: string) {
  if (!(await rights(u)).edit) throw new HttpError(403, "Only someone who prepares payments for the whole company can change bank formats.");
  const problem = columnProblem(d.columns);
  if (problem) throw new HttpError(400, problem);
  // every save, new or edited, waits for a second person before it can be used for a bank file or result upload
  const doc = { ...d, delimiter: d.format === "xlsx" ? "," : d.delimiter || ",", by: u._id, bn: u.name, ok: false };
  let t: A;
  if (id) {
    if (!Types.ObjectId.isValid(id)) throw new HttpError(404, "Bank format not found");
    t = await BankTemplate.findOneAndUpdate({ _id: id, cid: u.cid }, { $set: doc, $unset: { okBy: 1, okBn: 1, okAt: 1 } }, { new: true });
    if (!t) throw new HttpError(404, "Bank format not found");
  } else t = await BankTemplate.create({ cid: u.cid, ...doc });
  if (d.isDefault) await BankTemplate.updateMany({ cid: u.cid, _id: { $ne: t._id } }, { $set: { isDefault: false } });
  await audit(u, id ? "edit" : "create", "bank-format", t._id, `${d.name}: ${d.columns.length} columns, ${d.format}${d.resp?.ref || d.resp?.acc ? ", result file mapped" : ""}`);
  return { id: String(t._id) };
}

/**
 * The checker step for a format: someone with company-wide release rights, not the person who last changed it,
 * approves exactly the version they looked at (seen = its updatedAt). A later edit needs approving again.
 */
export async function approveTemplate(u: SessionUser, id: string, seen: string) {
  if (!(await rights(u)).approve) throw new HttpError(403, "Only someone who releases payments for the whole company can approve a bank format.");
  if (!Types.ObjectId.isValid(id)) throw new HttpError(404, "Bank format not found");
  const t: A = await BankTemplate.findOne({ _id: id, cid: u.cid }).lean();
  if (!t) throw new HttpError(404, "Bank format not found");
  if (String(t.by) === String(u._id)) throw new HttpError(403, "You changed this format last, so a different person must approve it (maker-checker).");
  if (t.ok) return { ok: true };
  const at = new Date(seen);
  if (isNaN(+at) || +at !== +new Date(t.updatedAt)) throw new HttpError(409, "This format was changed after you opened it. Look at it again before approving.");
  const r = await BankTemplate.updateOne({ _id: t._id, updatedAt: t.updatedAt, by: t.by }, { $set: { ok: true, okBy: u._id, okBn: u.name, okAt: new Date() } }, { timestamps: false });
  if (!r.modifiedCount) throw new HttpError(409, "This format was changed after you opened it. Look at it again before approving.");
  const fixed = (t.columns ?? []).filter((c: A) => c.field === "fixed").map((c: A) => `${c.header}=${c.value}`).join("; ");
  await audit(u, "approve", "bank-format", t._id, `${t.name} approved (changed by ${t.bn})${fixed ? `; fixed values: ${fixed}` : ""}`);
  return { ok: true };
}

export async function deleteTemplate(u: SessionUser, id: string) {
  if (!(await rights(u)).edit) throw new HttpError(403, "Not allowed");
  if (!Types.ObjectId.isValid(id)) throw new HttpError(404, "Bank format not found");
  const t: A = await BankTemplate.findOneAndDelete({ _id: id, cid: u.cid });
  if (!t) throw new HttpError(404, "Bank format not found");
  await audit(u, "delete", "bank-format", t._id, `${t.name} removed`);
}
