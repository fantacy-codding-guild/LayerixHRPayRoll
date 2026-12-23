import { db } from "@/lib/db";
import { Company, Req, User } from "@/lib/models";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { createRequest, leaveBalances } from "@/lib/workflow";
import { loanOutstanding } from "@/lib/payroll";
import { todayIST } from "@/lib/dates";
import { audit } from "@/lib/audit";
import { REQ_TYPES } from "@/lib/approvals";

// My requests of one type (+ leave balances / loan outstanding)
export const GET = handler(async (req: Request) => {
  const u = await requireUser("emp");
  const ty = new URL(req.url).searchParams.get("ty") || "";
  if (![...REQ_TYPES, "help"].includes(ty)) throw new HttpError(400, "Unknown type");
  await db();
  const items = await Req.find({ uid: u._id, ty }).sort({ createdAt: -1 }).limit(100).lean();
  const extra: Record<string, unknown> = {};
  if (ty === "leave") {
    const [emp, co] = await Promise.all([User.findById(u._id), Company.findById(u.cid)]);
    extra.balances = await leaveBalances(emp, co, todayIST().slice(0, 4));
  }
  if (ty === "loan") {
    const m = todayIST().slice(0, 7);
    extra.outstanding = items.reduce((a: number, r: { d?: { amt?: number }; st?: string }) => a + loanOutstanding(r, m), 0);
  }
  return ok({ items, ...extra });
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser("emp");
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { throw new HttpError(400, "Invalid request"); }
  await db();
  const emp = await User.findById(u._id);
  if (!emp) throw new HttpError(404, "Account not found");
  const r = await createRequest(emp, String(b.ty), b);
  await audit(u, "create", r.ty === "att" ? "attendance" : r.ty, r._id, r.ty === "att" ? `${emp.name} asked for ${r.d.n} missed day(s) to be marked = ${r.d.s}: ${r.d.days.join(", ")}` : `${emp.name} raised a ${b.ty} request`);
  return ok({ id: String(r._id), to: r.steps?.[0]?.un ?? "HR" }); // to = who decides first
});
