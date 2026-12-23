import { db } from "@/lib/db";
import { pushTo } from "@/lib/push";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { slipPatchZ } from "@/lib/validate";
import { requireMfa } from "@/lib/auth";
import { assertSlipInReach, payAccess, payAccessFor } from "@/lib/payscope";
import { assertNotWithFinance, assertPublishAllowed, settleSubs } from "@/lib/finflow";
import { loadCtx, markArrears, recalcSlip } from "@/lib/payservice";
import { isLocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";
import { APP_URL, layout, mailOn, sendMail } from "@/lib/mail";
import { monthName } from "@/lib/fmt";
import { assertSlipsFree, syncSlips } from "@/lib/payables";
import { claimInSalaryMsg, claimLikeEarnings } from "@/lib/separation";

export const PUT = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await db();
  const a = await payAccess();
  const u = a.u;
  const { id } = await params;
  const { recalc, sync, ...d } = await body(req, slipPatchZ);
  const s = await Payslip.findOne({ _id: id, cid: u.cid });
  assertSlipInReach(a, s);
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");

  const amountKeys = ["wd", "lop", "cl", "ml", "adv", "ptax", "tds", "lwfE", "lwfR", "otHrs"] as const;
  const changed = amountKeys.some((k) => d[k] !== undefined && d[k] !== (s[k] ?? 0)) || (d.ex !== undefined && JSON.stringify(d.ex) !== JSON.stringify((s.ex ?? []).map((x: { n: string; t: string; a: number }) => ({ n: x.n, t: x.t, a: x.a }))));
  const willPub = d.pub ?? s.pub;
  const locked = isLocked(co, s.m);
  // HR people can be on the payroll too: nobody types their own pay figures or marks their own salary as paid
  if (String(s.uid) === String(u._id) && (changed || (d.paid !== undefined && !!d.paid !== !!s.paid))) throw new HttpError(403, "This is your own payslip. Someone else must change its amounts or mark it paid.");
  // submitted to / confirmed by Finance: amounts and publishing are frozen until it is returned or withdrawn (marking it paid is not)
  if (changed || recalc || sync || (d.pub !== undefined && d.pub !== !!s.pub)) assertNotWithFinance([s]);
  if (d.pub !== undefined && d.pub !== !!s.pub) {
    const pp = await payAccessFor(u, a.actor, "payroll.publish");
    if (!pp.has(s.uid)) throw new HttpError(403, "You can't publish or unpublish this payslip");
    if (d.pub) assertPublishAllowed(co, [s]);
  }
  if (s.pub && willPub && (changed || recalc || sync)) throw new HttpError(400, "Unpublish this payslip before changing amounts");
  if (locked && (changed || recalc || sync || (d.pub !== undefined && d.pub !== s.pub))) throw new HttpError(423, `${s.m} is locked. Unlock it to change amounts or publishing.`);

  // a claim typed in as a salary earning would be paid twice (once here, once through Payments)
  const claimy = claimLikeEarnings(d.ex ?? (willPub && !s.pub ? s.ex : []) ?? []);
  if (claimy.length) throw new HttpError(400, claimInSalaryMsg(claimy));
  if (d.paid !== undefined && !!d.paid !== !!s.paid) requireMfa(u); // marking salary credited releases money
  await assertSlipsFree([s._id]); // a salary inside a payment batch is frozen until the batch is done
  const wasPub = s.pub;
  if (d.ptax !== undefined && d.ptax !== (s.ptax ?? 0)) s.ptManual = true; // HR's own figure: automatic PT leaves it alone
  if ((d.lwfE !== undefined && d.lwfE !== (s.lwfE ?? 0)) || (d.lwfR !== undefined && d.lwfR !== (s.lwfR ?? 0))) s.lwfManual = true;
  Object.assign(s, d);
  if ((s.lop || 0) + (s.cl || 0) + (s.ml || 0) > s.wd) throw new HttpError(400, "Leave + LOP days exceed working days");
  if (willPub && !wasPub && (s.net ?? 0) < 0) throw new HttpError(400, "Net pay is below zero: reduce the deductions before publishing");

  if (!willPub && (changed || recalc || sync)) {
    const e = await User.findById(s.uid);
    if (!e) throw new HttpError(404, "Employee not found");
    recalcSlip(s, e, co, await loadCtx(u.cid, s.m, [s.uid]), !!sync);
  }
  await s.save();
  if (sync) await markArrears(u.cid, [s]);
  await syncSlips(u.cid, { ids: [s._id] }, u); // published = owed in the payables ledger; credited = paid
  if (s.paid && s.finRef) await settleSubs(u.cid, [s._id]);
  await audit(u, d.pub !== undefined && d.pub !== wasPub ? (d.pub ? "publish" : "unpublish") : "edit", "payslip", s._id, `${s.m}: ${Object.keys(d).join(", ")}${sync ? " + sync" : ""}`);

  if (!wasPub && s.pub) void pushTo([s.uid], { title: "Your payslip is ready", body: `Your payslip for ${monthName(s.m)} has been published.`, link: "/me/payslips" });
  if (!wasPub && s.pub && (await mailOn(u.cid, "published"))) {
    const e = await User.findById(s.uid).select("email name");
    if (e) void sendMail(e.email, `Your payslip for ${monthName(s.m)} is ready`, layout("Your payslip is ready", `Hello ${e.name}, your payslip for ${monthName(s.m)} has been published.`, undefined, { label: "View payslip", path: "/me/payslips" }), { cid: u.cid });
  }
  return ok();
});
