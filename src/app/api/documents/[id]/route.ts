import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { removeDoc, reviewDoc } from "@/lib/docservice";

type Ctx = { params: Promise<{ id: string }> };

// verify or reject
export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.object({ ok: z.boolean(), why: z.string().trim().max(200).optional() }));
  await db();
  await reviewDoc(u, id, d.ok, d.why);
  return ok();
});

// hide (kept on record with who and why)
export const DELETE = handler(async (req: Request, { params }: Ctx) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.object({ why: z.string().trim().min(1, "Give a reason").max(200) }));
  await db();
  await removeDoc(u, id, d.why);
  return ok();
});
