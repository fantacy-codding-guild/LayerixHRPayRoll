import { z } from "zod";
import { db } from "@/lib/db";
import { Company } from "@/lib/models";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requirePerm } from "@/lib/org";
import { daySheet, mgrDaysOf, saveDay } from "@/lib/attservice";
import { ATT_STATUS, isLocked } from "@/lib/workflow";
import { oidZ, realDayZ } from "@/lib/validate";
import { todayIST } from "@/lib/dates";

// Day sheet: everyone you look after on one day (?d=YYYY-MM-DD, default today)
export const GET = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("attendance.view");
  const today = todayIST();
  const d = realDayZ().parse(new URL(req.url).searchParams.get("d") || today);
  await db();
  const co = await Company.findById(u.cid).select("weeklyOff holidays policy lockedMonths").lean();
  return ok({ d, today, locked: isLocked(co, d.slice(0, 7)), mgrDays: mgrDaysOf(co), hr: u.acc.hr, rows: await daySheet(u, actor, co, d) });
});

const markZ = z.object({
  d: realDayZ(),
  marks: z.array(z.object({ uid: oidZ, s: z.string().refine((s) => s === "" || ATT_STATUS.includes(s), "Choose a status") })).min(1).max(500),
  why: z.string().trim().max(200).default(""),
});

// Mark people present, absent and so on for one day. Each person is checked separately.
export const POST = handler(async (req: Request) => {
  const { u, actor } = await requirePerm("attendance.view");
  const f = await body(req, markZ);
  await db();
  const co = await Company.findById(u.cid).select("policy lockedMonths").lean();
  if (!co) throw new HttpError(404, "Company not found");
  return ok(await saveDay(u, actor, co, f.d, f.marks, f.why || "Marked on the day sheet"));
});
