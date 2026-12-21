import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";
import { importResult } from "@/lib/payables";

// Upload the bank's result file for a released batch. dryRun=1 shows the matches; without it they are recorded.
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  if (await limited(`bank-result:${u._id}`, 30, 10 * 60e3)) throw new HttpError(429, "Too many uploads. Try again in a few minutes.");
  const form = await req.formData().catch(() => null);
  const f = form?.get("file");
  if (!(f instanceof File)) throw new HttpError(400, "No file uploaded");
  if (f.size > 5 * 1024 * 1024) throw new HttpError(400, "File is larger than 5 MB");
  await db();
  return ok(await importResult(u, id, { buf: Buffer.from(await f.arrayBuffer()), name: f.name }, String(form?.get("tpl") ?? ""), form?.get("dryRun") === "1"));
});
