import { z } from "zod";
import { db } from "../../../lib/db";
import { Company, Payslip, User } from "../../../lib/models";
import { handler, body, ok, HttpError } from "../../../lib/api";
import { monthZ } from "../../../lib/validate";
import { requireUser } from "../../../lib/auth";
import { compute, daysInMonth, nextMonthDate } from "../../../lib/payroll";

export const GET = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const p = monthZ.safeParse(new URL(req.url).searchParams.get("m"));
  if (!p.success) throw new HttpError(400, "Invalid month");
  await db();
  const slips = await Payslip.find({ cid: u.cid, m: p.data })
    .populate("uid", "name eid")
    .lean();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  slips.sort((a: any, b: any) =>
    String(a.uid?.eid).localeCompare(String(b.uid?.eid), undefined, {
      numeric: true,
    }),
  );
  const total = await User.countDocuments({
    cid: u.cid,
    role: "emp",
    exited: false,
    basic: { $gt: 0 },
  });
  return ok({ slips, total });
});

// Generate draft payslips for every active employee who doesn't have one yet
export const POST = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const { m } = await body(req, z.object({ m: monthZ }));
  await db();
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  const wd = daysInMonth(m);
  const monthEnd = `${m}-${String(wd).padStart(2, "0")}`;
  const emps = await User.find({
    cid: u.cid,
    role: "emp",
    exited: false,
    basic: { $gt: 0 },
  });
  const have = new Set(
    (await Payslip.find({ cid: u.cid, m }).select("uid")).map((s) =>
      String(s.uid),
    ),
  );
  const docs = emps
    .filter((e) => !have.has(String(e._id)) && (!e.doj || e.doj <= monthEnd))
    .map((e) => ({
      uid: e._id,
      cid: u.cid,
      m,
      wd,
      lop: 0,
      cl: 0,
      ml: 0,
      adv: 0,
      ptax: 0,
      ...compute(e, wd, 0, 0, 0, co.pfCeiling),
      payDate: nextMonthDate(m, co.salaryDay),
      pfDate: nextMonthDate(m, co.pfDay),
    }));
  if (docs.length) await Payslip.insertMany(docs);
  return ok({ created: docs.length });
});
