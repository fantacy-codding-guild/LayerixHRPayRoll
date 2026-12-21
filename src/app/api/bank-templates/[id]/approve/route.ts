import { db } from "@/lib/db";
import { handler, body, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { tplApproveZ } from "@/lib/validate";
import { approveTemplate } from "@/lib/bankservice";

export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, tplApproveZ);
  await db();
  return ok(await approveTemplate(u, id, d.seen));
});
