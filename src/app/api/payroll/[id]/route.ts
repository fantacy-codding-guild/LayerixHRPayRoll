import { db } from "../../../../lib/db";
import { Company, Payslip, User } from "../../../../lib/models";
import { handler, body, ok, HttpError } from "../../../../lib/api";
import { slipPatchZ } from "../../../../lib/validate";
import { requireUser } from "../../../../lib/auth";
import { compute } from "../../../../lib/payroll";

export const PUT = handler(
  async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
    const u = await requireUser("hr");
    const { id } = await params;
    const { recalc, ...d } = await body(req, slipPatchZ);
    await db();
    const s = await Payslip.findOne({ _id: id, cid: u.cid });
    if (!s) throw new HttpError(404, "Payslip not found");

    const amountKeys = ["wd", "lop", "cl", "ml", "adv", "ptax"] as const;
    const changed = amountKeys.some((k) => d[k] !== undefined && d[k] !== s[k]);
    const willPub = d.pub ?? s.pub;
    if (s.pub && willPub && (changed || recalc))
      throw new HttpError(
        400,
        "Unpublish this payslip before changing amounts",
      );

    Object.assign(s, d);
    if ((s.lop || 0) + (s.cl || 0) + (s.ml || 0) > s.wd)
      throw new HttpError(400, "Leave + LOP days exceed working days");

    if (!willPub && (changed || recalc)) {
      const e = await User.findById(s.uid);
      const co = await Company.findById(u.cid);
      if (!e || !co) throw new HttpError(404, "Employee not found");
      Object.assign(
        s,
        compute(e, s.wd, s.lop || 0, s.adv || 0, s.ptax || 0, co.pfCeiling),
      );
    }
    await s.save();
    return ok();
  },
);
