import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { assertCan, loadActor } from "@/lib/org";
import { annualPdf } from "@/lib/pdf2";
import { fyOf, todayIST } from "@/lib/dates";

// ?fy=2026-27 (default: current). Your own published payslips; whoever may see a person's salary can pass &uid=.
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const p = new URL(req.url).searchParams;
  const fy = /^\d{4}-\d{2}$/.test(p.get("fy") || "") ? (p.get("fy") as string) : fyOf(todayIST().slice(0, 7));
  const other = !!p.get("uid") && p.get("uid") !== String(u._id) && u.acc.hr;
  const uid = other ? p.get("uid") : u._id;
  const start = Number(fy.slice(0, 4));
  await db();
  const e = await User.findOne({ _id: uid, cid: u.cid, role: "emp" });
  if (!e) throw new HttpError(404, "Employee not found");
  if (other) assertCan(await loadActor(u), "salary.view", e);
  const f: Record<string, unknown> = { uid: e._id, m: { $gte: `${start}-04`, $lte: `${start + 1}-03` } };
  if (!other) f.pub = true;
  const slips = await Payslip.find(f).sort({ m: 1 }).lean();
  if (!slips.length) throw new HttpError(404, "No payslips for this financial year yet");
  const co = await Company.findById(u.cid);
  const bytes = await annualPdf(e.toJSON(), co?.toJSON(), fy, slips, e.tax?.fy === fy ? e.tax : undefined);
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Tax_statement_${fy}.pdf"`, "Cache-Control": "private, no-store" } });
});
