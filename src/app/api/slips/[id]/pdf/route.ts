import { db } from "@/lib/db";
import { Company, Payslip, User } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { loadActor, targetOf } from "@/lib/org";
import { can } from "@/lib/permissions";
import { slipPdf } from "@/lib/pdf";
import { logoBytes } from "@/lib/brand";

// Indian financial year starts in April
const fyStart = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${mo >= 4 ? y : y - 1}-04`;
};
const YTD_KEYS = ["basic", "hra", "ta", "sp", "gross", "pfE", "esiE", "ptax", "adv", "emi", "tds", "net"] as const;

// PDFs are generated on the fly and never stored -> zero extra DB space
export const GET = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  const s = await Payslip.findById(id).lean();
  if (!s || String(s.cid) !== String(u.cid)) throw new HttpError(404, "Not found");
  const e = await User.findById(s.uid);
  if (String(s.uid) === String(u._id)) { if (!s.pub) throw new HttpError(404, "Not found"); } // your own: once it is published
  else {
    // someone else's: whoever may see their salary, or pays it
    const actor = await loadActor(u);
    if (!e || !(can(actor, "salary.view", targetOf(e)) || can(actor, "payment.prepare", targetOf(e)))) throw new HttpError(404, "Not found");
  }
  const c = await Company.findById(s.cid);
  if (!e || !c) throw new HttpError(404, "Not found");
  const fy = await Payslip.find({ uid: s.uid, m: { $gte: fyStart(s.m), $lte: s.m } }).lean();
  const ytd: Record<string, number> = {};
  for (const k of YTD_KEYS) ytd[k] = fy.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const logo = await logoBytes(s.cid); // the company's own logo (Phase 7.5)
  const bytes = await slipPdf(s, e.toJSON(), c.toJSON(), ytd, logo);
  const safe = String(e.eid || "emp").replace(/[^A-Za-z0-9_-]/g, "");
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="Payslip_${safe}_${s.m}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
});
