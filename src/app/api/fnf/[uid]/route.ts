import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { approveFnf, getFnf, saveFnf } from "@/lib/fnf";

type Ctx = { params: Promise<{ uid: string }> };
const line = z.object({ k: z.string().max(40), n: z.string().trim().min(1).max(80), t: z.enum(["e", "d"]), a: z.number().int().min(0).max(100000000), why: z.string().max(200).optional(), auto: z.boolean().optional() });

export const GET = handler(async (_: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { uid } = await params;
  await db();
  return ok(await getFnf(u, uid));
});

// save a draft (refresh = work the automatic lines out again)
export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { uid } = await params;
  const d = await body(req, z.object({ lines: z.array(line).max(40).optional(), notice: z.object({ days: z.number().int().min(0).max(180), by: z.enum(["emp", "er"]) }).optional(), refresh: z.boolean().optional(), note: z.string().trim().max(300).optional() }));
  await db();
  return ok(await saveFnf(u, uid, d));
});

// approve (second person) or reopen
export const POST = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { uid } = await params;
  const d = await body(req, z.object({ ok: z.boolean() }));
  await db();
  return ok(await approveFnf(u, uid, d.ok));
});
