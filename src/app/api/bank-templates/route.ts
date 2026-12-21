import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { bankTplZ } from "@/lib/validate";
import { listTemplates, saveTemplate } from "@/lib/bankservice";

// Bank file formats, mapped from each bank's own sample file
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  return ok(await listTemplates(u));
});

export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const d = await body(req, bankTplZ);
  await db();
  return ok(await saveTemplate(u, d));
});
