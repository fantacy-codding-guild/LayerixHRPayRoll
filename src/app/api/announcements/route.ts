import { z } from "zod";
import { db } from "@/lib/db";
import { Ann, User } from "@/lib/models";
import { pushTo } from "@/lib/push";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireHrAdmin, requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";

export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  return ok({ items: await Ann.find({ cid: u.cid }).sort({ pin: -1, at: -1 }).limit(30).lean() });
});

export const POST = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const d = await body(req, z.object({ t: z.string().trim().min(3).max(120), b: z.string().trim().min(3).max(2000), pin: z.boolean().default(false) }));
  await db();
  const a = await Ann.create({ cid: u.cid, ...d, by: u._id, bn: u.name });
  await audit(u, "create", "announcement", a._id, d.t);
  const people = await User.find({ cid: u.cid, active: true, exited: { $ne: true }, deletedAt: { $exists: false } }).select("_id").lean<{ _id: unknown }[]>();
  void pushTo(people.map((p) => p._id), { title: "New announcement", body: d.t, link: "/me" });
  return ok();
});

export const DELETE = handler(async (req: Request) => {
  const u = await requireHrAdmin();
  const id = new URL(req.url).searchParams.get("id");
  await db();
  const a = await Ann.findOneAndDelete({ _id: id, cid: u.cid });
  if (!a) throw new HttpError(404, "Not found");
  await audit(u, "delete", "announcement", a._id, a.t);
  return ok();
});
