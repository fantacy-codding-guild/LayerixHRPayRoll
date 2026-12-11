// import { db } from "../../../../../lib/db";
// import { Company, Payslip, User } from "../../../../../lib/models";
// import { handler, HttpError } from "../../../../../lib/api";
// import { requireUser } from "../../../../../lib/auth";
// import { slipPdf } from "../../../../../lib/pdf";

// // PDFs are generated on the fly and never stored -> zero extra DB space
// export const GET = handler(
//   async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
//     const u = await requireUser();
//     const { id } = await params;
//     await db();
//     const s = await Payslip.findById(id).lean();
//     if (!s || String(s.cid) !== String(u.cid))
//       throw new HttpError(404, "Not found");
//     if (u.role === "emp" && (String(s.uid) !== String(u._id) || !s.pub))
//       throw new HttpError(404, "Not found");
//     const e = await User.findById(s.uid);
//     const c = await Company.findById(s.cid);
//     if (!e || !c) throw new HttpError(404, "Not found");
//     const bytes = await slipPdf(s, e.toJSON(), c.toJSON());
//     const safe = String(e.eid || "emp").replace(/[^A-Za-z0-9_-]/g, "");
//     return new Response(Buffer.from(bytes), {
//       headers: {
//         "Content-Type": "application/pdf",
//         "Content-Disposition": `attachment; filename="Payslip_${safe}_${s.m}.pdf"`,
//         "Cache-Control": "private, no-store",
//       },
//     });
//   },
// );
