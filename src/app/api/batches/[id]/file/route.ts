import { z } from "zod";
import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { bankFile, bankFileLink } from "@/lib/payables";

// Bank file of a batch (full account numbers). POST gives a 5-minute link for this person, batch and format;
// GET with that link returns the file. Both need prepare or release rights and a two-step-login session; never cached.
export const POST = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const d = await body(req, z.object({ tpl: z.string().regex(/^[0-9a-f]{24}$/).optional() }));
  await db();
  return ok(await bankFileLink(u, id, d.tpl));
});

export const GET = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  const t = new URL(req.url).searchParams.get("t");
  if (!t) throw new HttpError(400, "Ask for a download link on the Payments screen first.");
  await db();
  const f = await bankFile(u, id, t);
  return new Response(new Uint8Array(f.buf), {
    headers: { "Content-Type": f.mime, "Content-Disposition": `attachment; filename="${f.name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
});
