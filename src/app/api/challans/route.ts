import { z } from "zod";
import { db } from "@/lib/db";
import { Challan } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireHr } from "@/lib/auth";
import { monthZ } from "@/lib/validate";
import { audit } from "@/lib/audit";
import { fyStartMonth } from "@/lib/dates";

// TDS challans of the financial year that m falls in
export const GET = handler(async (req: Request) => {
  const u = await requireHr();
  const m = monthZ.parse(new URL(req.url).searchParams.get("m"));
  await db();
  const from = fyStartMonth(m), to = `${Number(from.slice(0, 4)) + 1}-03`;
  return ok({ items: await Challan.find({ cid: u.cid, m: { $gte: from, $lte: to } }).sort({ m: 1 }).lean() });
});

export const POST = handler(async (req: Request) => {
  const u = await requireHr();
  const d = await body(req, z.object({ m: monthZ, amt: z.number().int().min(1).max(1000000000), bsr: z.string().regex(/^\d{7}$/, "BSR code is 7 digits"), no: z.string().regex(/^\d{1,5}$/, "Challan serial number is up to 5 digits"), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }));
  await db();
  const c = await Challan.create({ cid: u.cid, ...d, by: u._id, bn: u.name });
  await audit(u, "challan", "tds", c._id, `TDS challan for ${d.m}: Rs ${d.amt}, BSR ${d.bsr}, no ${d.no}, ${d.date}`);
  return ok({ id: String(c._id) });
});
