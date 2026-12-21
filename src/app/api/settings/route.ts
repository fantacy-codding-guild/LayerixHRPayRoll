import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { settingsZ } from "@/lib/validate";
import { requireHrAdmin } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { claimInSalaryMsg, claimLikeEarnings } from "@/lib/separation";

const KEYS = "orgV2 branches departments weeklyOff holidays leaveTypes components mail policy autoSync tdsAuto ptAuto lwfAuto epfo finFlow bonusPct minWage lockedMonths lastBackup";

export const GET = handler(async () => {
  const u = await requireHrAdmin();
  await db();
  return ok(await Company.findById(u.cid).select(KEYS));
});

export const PUT = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, settingsZ);
  const dup = (a: string[]) => new Set(a).size !== a.length;
  if (d.leaveTypes && dup(d.leaveTypes.map((x) => x.c))) throw new HttpError(400, "Leave type codes must be unique");
  if (d.components && dup(d.components.map((x) => x.k))) throw new HttpError(400, "Component keys must be unique");
  const claimy = claimLikeEarnings(d.components ?? []);
  if (claimy.length) throw new HttpError(400, claimInSalaryMsg(claimy)); // claims are paid through Payments, never in salary
  if (d.branches && dup(d.branches)) throw new HttpError(400, "Branch names must be unique");
  if (d.departments && dup(d.departments)) throw new HttpError(400, "Department names must be unique");
  await db();
  if ((d.branches || d.departments) && (await Company.exists({ _id: u.cid, orgV2: true })))
    throw new HttpError(400, "Branches and departments are managed on the Organisation screen");
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (k === "mail" || k === "policy") for (const [kk, vv] of Object.entries(v as object)) set[`${k}.${kk}`] = vv;
    else set[k] = v;
  }
  await db();
  await Company.updateOne({ _id: u.cid }, { $set: set });
  await audit(u, "update", "settings", u.cid, `Changed: ${Object.keys(d).join(", ")}`);
  return ok();
});
