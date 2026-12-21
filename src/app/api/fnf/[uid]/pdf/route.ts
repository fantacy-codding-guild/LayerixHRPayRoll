import { db } from "@/lib/db";
import { handler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { Company } from "@/lib/models";
import { getFnf } from "@/lib/fnf";
import { fnfPdf } from "@/lib/pdf3";

export const GET = handler(async (_: Request, { params }: { params: Promise<{ uid: string }> }) => {
  const u = await requireUser();
  const { uid } = await params;
  await db();
  const r = await getFnf(u, uid);
  const co = await Company.findById(u.cid).select("name address").lean();
  const buf = await fnfPdf(co, r.emp, { ...r.fnf, m: r.m });
  return new Response(new Uint8Array(buf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="FnF_${String(r.emp.eid ?? "").replace(/[^\w-]/g, "_")}.pdf"`, "cache-control": "private, no-store" } });
});
