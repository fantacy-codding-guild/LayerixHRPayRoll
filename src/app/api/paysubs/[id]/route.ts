import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { decideSub, getSub, withdrawPayroll } from "@/lib/finflow";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler(async (_: Request, { params }: Ctx) => {
  await db();
  const u = await requireUser();
  return ok(await getSub(u, (await params).id));
});

// { action: "withdraw" } by HR, or Finance's decision { ok: true } / { ok: false, why }
export const POST = handler(async (req: Request, { params }: Ctx) => {
  await db();
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.union([
    z.object({ action: z.literal("withdraw") }),
    z.object({ ok: z.boolean(), why: z.string().trim().max(300).optional() }),
  ]));
  return ok("action" in d ? await withdrawPayroll(u, id) : await decideSub(u, id, d));
});
