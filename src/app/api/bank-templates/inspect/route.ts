import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { inspectSample } from "@/lib/bankservice";

// Read the headers of a bank's sample file (upload format or result file) and suggest a mapping. No rows are kept.
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  const f = (await req.formData().catch(() => null))?.get("file");
  if (!(f instanceof File)) throw new HttpError(400, "No file uploaded");
  if (f.size > 5 * 1024 * 1024) throw new HttpError(400, "File is larger than 5 MB");
  await db();
  return ok(await inspectSample(u, { buf: Buffer.from(await f.arrayBuffer()), name: f.name }));
});
