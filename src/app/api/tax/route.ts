import { z } from "zod";
import { db } from "@/lib/db";
import { User } from "@/lib/models";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { fyOf, todayIST } from "@/lib/dates";
import { audit } from "@/lib/audit";

const num = z.coerce.number().min(0).max(100000000).default(0);

export const GET = handler(async () => {
  const u = await requireUser("emp");
  await db();
  const e = await User.findById(u._id).select("tax");
  const fy = fyOf(todayIST().slice(0, 7));
  return ok({ fy, decl: e?.tax?.fy === fy ? e.tax : null });
});

// Employee tells payroll which regime and investments to consider (affects TDS only if the company enabled automatic TDS)
export const PUT = handler(async (req: Request) => {
  const u = await requireUser("emp");
  const d = await body(req, z.object({ regime: z.enum(["new", "old"]), d80c: num, d80d: num, rent: num, hli: num, nps: num, oth: num }));
  await db();
  const fy = fyOf(todayIST().slice(0, 7));
  await User.updateOne({ _id: u._id }, { $set: { tax: { ...d, fy, at: new Date() } } });
  await audit(u, "tax", "declaration", u._id, `${u.name} submitted tax declaration for ${fy} (${d.regime} regime)`);
  return ok();
});
