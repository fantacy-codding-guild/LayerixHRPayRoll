import { z } from "zod";
import { db } from "@/lib/db";
import { assertSlipsFree, syncSlips } from "@/lib/payables";
import { Company, Payslip, User } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { monthZ } from "@/lib/validate";
import { requireMfa } from "@/lib/auth";
import { payAccess } from "@/lib/payscope";
import { bool, normDate, num, str } from "@/lib/import";
import { compute, daysInMonth, nextMonthDate, payrollFilter } from "@/lib/payroll";
import { assertUnlocked } from "@/lib/workflow";
import { audit } from "@/lib/audit";

const bodyZ = z.object({
  m: monthZ,
  dryRun: z.boolean().default(false),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(300),
});

type Res = { row: number; status: "created" | "updated" | "error"; msg?: string };
const AMT = ["wd", "lop", "cl", "ml", "adv", "ptax"] as const;

// Import attendance / advance / pay dates / credited / PF status for one month.
// Blank cell = keep existing value (or default for a new payslip: 0, company dates, not credited).
export const POST = handler(async (req: Request) => {
  await db();
  const a = await payAccess();
  const u = a.u;
  const { m, dryRun, rows } = await body(req, bodyZ);
  if (!dryRun && rows.some((r) => bool(str(r, "paid")) !== undefined)) requireMfa(u); // the credited column releases money
  const co = await Company.findById(u.cid);
  if (!co) throw new HttpError(404, "Company not found");
  assertUnlocked(co, m);

  const emps = await User.find(a.emps(payrollFilter(u.cid, m, false))); // rows for people outside reach read as "not found"
  const byEid = new Map(emps.filter((e) => e.eid).map((e) => [String(e.eid).toLowerCase(), e]));
  const byEmail = new Map(emps.map((e) => [e.email as string, e]));
  const slipOf = new Map((await Payslip.find(a.slips({ m }))).map((s) => [String(s.uid), s]));

  const out: Res[] = [];
  const seen = new Set<string>();
  const toCreate: Record<string, unknown>[] = [];
  const toSave: InstanceType<typeof Payslip>[] = [];

  rows.forEach((r, i) => {
    const row = Number(r._row) || i + 1;
    const fail = (msg: string) => out.push({ row, status: "error", msg });

    const eidv = str(r, "eid").toLowerCase();
    const emv = str(r, "email").toLowerCase();
    const emp = (eidv && byEid.get(eidv)) || (emv && byEmail.get(emv)) || null;
    if (!emp) return fail("employee not found (check Employee ID / email, and that they are not exited)");
    const key = String(emp._id);
    if (seen.has(key)) return fail("this employee appears twice in the file");
    seen.add(key);
    if (key === String(a.u._id)) return fail("this is your own payslip: someone else must import it");
    if (["submitted", "confirmed"].includes(slipOf.get(key)?.finSt)) return fail("this payroll is with Finance: withdraw it or have Finance return it first");
    if ((emp.payFreq && emp.payFreq !== "monthly") || slipOf.get(key)?.ps) return fail("paid weekly or twice a month: generate and edit their payslips on the payroll page");

    const p: Record<string, number | string | boolean> = {};
    const errs: string[] = [];
    for (const k of AMT) {
      const n = num(str(r, k));
      if (n === null) errs.push(`${k} must be a number`);
      else if (n !== undefined) p[k] = n;
    }
    if (p.wd !== undefined && (!Number.isInteger(p.wd) || (p.wd as number) < 1 || (p.wd as number) > 31)) errs.push("working days must be 1-31");
    for (const k of ["payDate", "pfDate"]) {
      const d = normDate(str(r, k));
      if (d === null) errs.push(`${k}: use DD/MM/YYYY or YYYY-MM-DD`);
      else if (d) p[k] = d;
    }
    for (const k of ["paid", "pfDone"]) {
      const b = bool(str(r, k));
      if (b === null) errs.push(`${k} must be Yes/No`);
      else if (b !== undefined) p[k] = b;
    }
    if (errs.length) return fail(errs.join("; "));

    const s = slipOf.get(key);
    if (s) {
      const changed = AMT.some((k) => p[k] !== undefined && p[k] !== (s[k] ?? 0));
      if (s.pub && changed) return fail("payslip is published: unpublish it before changing attendance/advance/tax");
      const merged = { wd: s.wd, lop: s.lop || 0, cl: s.cl || 0, ml: s.ml || 0, adv: s.adv || 0, ptax: s.ptax || 0, ...p } as Record<string, number>;
      if (merged.lop + merged.cl + merged.ml > merged.wd) return fail("leave + LOP days exceed working days");
      Object.assign(s, p);
      if (p.ptax !== undefined) s.ptManual = true; // typed in: automatic PT leaves it alone
      if (changed) Object.assign(s, compute(emp, { m, wd: merged.wd, lop: merged.lop, adv: merged.adv, ptax: merged.ptax, emi: s.emi || 0, tds: s.tds || 0, ex: [...(s.ex ?? []), ...(s.adj ?? [])], lwfE: s.lwfE || 0, lwfR: s.lwfR || 0, otHrs: s.otHrs || 0, ceiling: co.pfCeiling, spWage: !!co.pfSp, adminPct: co.adminPct ?? 1, epfo: !!co.epfo }));
      toSave.push(s);
      out.push({ row, status: "updated" });
    } else {
      if (!(emp.basic > 0)) return fail("no salary structure (Basic) for this employee: import/edit employee first");
      const v = { wd: daysInMonth(m), lop: 0, cl: 0, ml: 0, adv: 0, ptax: 0, ...p } as Record<string, number>;
      if (v.lop + v.cl + v.ml > v.wd) return fail("leave + LOP days exceed working days");
      toCreate.push({
        uid: emp._id, cid: u.cid, m, wd: v.wd, lop: v.lop, cl: v.cl, ml: v.ml, adv: v.adv, ptax: v.ptax, ptManual: p.ptax !== undefined,
        ...compute(emp, { m, wd: v.wd, lop: v.lop, adv: v.adv, ptax: v.ptax, ceiling: co.pfCeiling, spWage: !!co.pfSp, adminPct: co.adminPct ?? 1, epfo: !!co.epfo }),
        payDate: (p.payDate as string) ?? nextMonthDate(m, co.salaryDay), paid: (p.paid as boolean) ?? false,
        pfDate: (p.pfDate as string) ?? nextMonthDate(m, co.pfDay), pfDone: (p.pfDone as boolean) ?? false,
        pub: false,
      });
      out.push({ row, status: "created" });
    }
  });

  if (!dryRun) {
    await assertSlipsFree(toSave.map((s) => s._id));
    for (const s of toSave) await s.save();
    if (toCreate.length) await Payslip.insertMany(toCreate, { ordered: false });
    await syncSlips(u.cid, { m }, u);
    await audit(u, "import", "payroll", m, `Imported attendance for ${m}: ${toCreate.length} created, ${toSave.length} updated`);
  }
  return ok({ results: out.sort((a, b) => a.row - b.row) });
});
