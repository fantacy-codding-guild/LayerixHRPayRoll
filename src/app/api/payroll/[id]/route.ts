import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { slipPatchZ } from "@/lib/validate";
import { requireHr, requireMfa } from "@/lib/auth";
import { loadCtx, recalcSlip } from "@/lib/payservice";
import { isLocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";
import { APP_URL, layout, mailOn, sendMail } from "@/lib/mail";
import { monthName } from "@/lib/fmt";
import { assertSlipsFree, syncSlips } from "@/lib/payables";
import { claimInSalaryMsg, claimLikeEarnings } from "@/lib/separation";

export const PUT = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireHr();
  const { id } = await params;
  const { recalc, sync, ...d } = await body(req, slipPatchZ);
  await db();
  const s = await Payslip.findOne({ _id: id, cid: u.cid });
  if (!s) throw new HttpError(404, "Payslip not found");
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");

  const amountKeys = ["wd", "lop", "cl", "ml", "adv", "ptax", "tds"] as const;
  const changed = amountKeys.some((k) => d[k] !== undefined && d[k] !== (s[k] ?? 0)) || (d.ex !== undefined && JSON.stringify(d.ex) !== JSON.stringify((s.ex ?? []).map((x: { n: string; t: string; a: number }) => ({ n: x.n, t: x.t, a: x.a }))));
  const willPub = d.pub ?? s.pub;
  const locked = isLocked(co, s.m);
  if (s.pub && willPub && (changed || recalc || sync)) throw new HttpError(400, "Unpublish this payslip before changing amounts");
  if (locked && (changed || recalc || sync || (d.pub !== undefined && d.pub !== s.pub))) throw new HttpError(423, `${s.m} is locked. Unlock it to change amounts or publishing.`);

  // a claim typed in as a salary earning would be paid twice (once here, once through Payments)
  const claimy = claimLikeEarnings(d.ex ?? (willPub && !s.pub ? s.ex : []) ?? []);
  if (claimy.length) throw new HttpError(400, claimInSalaryMsg(claimy));
  if (d.paid !== undefined && !!d.paid !== !!s.paid) requireMfa(u); // marking salary credited releases money
  await assertSlipsFree([s._id]); // a salary inside a payment batch is frozen until the batch is done
  const wasPub = s.pub;
  Object.assign(s, d);
  if ((s.lop || 0) + (s.cl || 0) + (s.ml || 0) > s.wd) throw new HttpError(400, "Leave + LOP days exceed working days");

  if (!willPub && (changed || recalc || sync)) {
    const e = await User.findById(s.uid);
    if (!e) throw new HttpError(404, "Employee not found");
    recalcSlip(s, e, co, await loadCtx(u.cid, s.m, [s.uid]), !!sync);
  }
  await s.save();
  await syncSlips(u.cid, { ids: [s._id] }, u); // published = owed in the payables ledger; credited = paid
  await audit(u, d.pub !== undefined && d.pub !== wasPub ? (d.pub ? "publish" : "unpublish") : "edit", "payslip", s._id, `${s.m}: ${Object.keys(d).join(", ")}${sync ? " + sync" : ""}`);

  if (!wasPub && s.pub && (await mailOn(u.cid, "published"))) {
    const e = await User.findById(s.uid).select("email name");
    if (e) void sendMail(e.email, `Your payslip for ${monthName(s.m)} is ready`, layout("Your payslip is ready", `Hello ${e.name}, your payslip for ${monthName(s.m)} has been published.`, undefined, { label: "View payslip", path: "/me/payslips" }), { cid: u.cid });
  }
  return ok();
});
