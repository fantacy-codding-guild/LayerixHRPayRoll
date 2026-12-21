import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { releaseBatch } from "@/lib/payables";

// Checker step: someone other than the preparer, with payment.release and two-step login
export const POST = handler(async (_: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  await releaseBatch(u, id);
  return ok();
});
