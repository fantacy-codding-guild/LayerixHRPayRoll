import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { bankTplZ } from "@/lib/validate";
import { deleteTemplate, saveTemplate } from "@/lib/bankservice";

export const PUT = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, bankTplZ);
  await db();
  return ok(await saveTemplate(u, d, id));
});

export const DELETE = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  await deleteTemplate(u, id);
  return ok();
});
