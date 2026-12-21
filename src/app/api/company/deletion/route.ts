import { z } from "zod";
import { db } from "@/lib/db";
import { Company, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireHrAdmin } from "@/lib/auth";
import { loadActor } from "@/lib/org";
import { hasCompanyWide } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { esc, layout, sendMail } from "@/lib/mail";
import { DELETE_GRACE_DAYS } from "@/lib/platform";

type Co = { _id: unknown; name: string; deletion?: { at?: Date; bn?: string; due?: Date } };

async function gate() {
  const u = await requireHrAdmin();
  const actor = await loadActor(u);
  if (!hasCompanyWide(actor, "role.manage")) throw new HttpError(403, "Only a company-wide administrator can delete the company");
  if (!u.mfaOk) throw new HttpError(403, "This needs two-step login. Turn it on under Security, then sign in again with your code.");
  return u;
}
async function tellAdmins(cid: unknown, subject: string, title: string, intro: string) {
  const hrs = await User.find({ cid, role: "hr", active: true, exited: { $ne: true }, deletedAt: { $exists: false } }).select("email").lean<{ email: string }[]>();
  await Promise.all(hrs.map((h) => sendMail(h.email, subject, layout(title, intro, undefined, { label: "Open company settings", path: "/hr/company" }), { cid })));
}

// Phase 7.9: is a deletion pending?
export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  const c = await Company.findById(u.cid).select("deletion").lean<Co>();
  return ok({ pending: c?.deletion?.due ? { at: c.deletion.at, by: c.deletion.bn, due: c.deletion.due } : null, graceDays: DELETE_GRACE_DAYS });
});

// Ask for the company to be deleted. Nothing is removed for 30 days and it can be cancelled until then.
export const POST = handler(async (req: Request) => {
  const u = await gate();
  const { confirm } = await body(req, z.object({ confirm: z.string().trim().max(200) }));
  await db();
  const c = await Company.findById(u.cid).select("name deletion legalHold").lean<Co & { legalHold?: { at?: Date } }>();
  if (!c) throw new HttpError(404, "Company not found");
  if (c.legalHold?.at) throw new HttpError(409, "Your records are under a legal hold, so the company can't be deleted now. Contact support.");
  if (confirm.toLowerCase() !== c.name.trim().toLowerCase()) throw new HttpError(400, "Type the company name exactly as shown to confirm");
  if (c.deletion?.due) throw new HttpError(409, "Deletion is already scheduled");
  const due = new Date(Date.now() + DELETE_GRACE_DAYS * 86400_000);
  await Company.updateOne({ _id: u.cid, "deletion.due": { $exists: false } }, { $set: { deletion: { at: new Date(), by: u._id, bn: u.name, due } } });
  await audit(u, "delete-request", "company", u.cid, `Company deletion requested; everything is deleted on ${due.toISOString().slice(0, 10)} unless cancelled`);
  void tellAdmins(u.cid, `${c.name}: account deletion scheduled`, "Account deletion scheduled",
    `${esc(u.name)} asked for <b>${esc(c.name)}</b> and all its data to be deleted. It happens on <b>${due.toISOString().slice(0, 10)}</b>. Until then everything works as normal and any company-wide administrator can cancel it. Download the full export first if you need your records: payroll records must usually be kept for 8 years.`);
  return ok({ due });
});

export const DELETE = handler(async () => {
  const u = await gate();
  await db();
  const r = await Company.updateOne({ _id: u.cid, "deletion.due": { $exists: true } }, { $unset: { deletion: 1 } });
  if (!r.modifiedCount) throw new HttpError(409, "No deletion is scheduled");
  await audit(u, "delete-cancel", "company", u.cid, "Company deletion cancelled");
  void tellAdmins(u.cid, "Account deletion cancelled", "Deletion cancelled", `${esc(u.name)} cancelled the scheduled deletion. Nothing will be removed.`);
  return ok({ cancelled: true });
});
