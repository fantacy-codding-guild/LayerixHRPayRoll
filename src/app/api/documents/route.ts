import { z } from "zod";
import { db } from "@/lib/db";
import { handler, ok, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";
import { listDocs, uploadDoc } from "@/lib/docservice";
import { realDayZ } from "@/lib/validate";

// ?uid= one employee's documents (omit for your own)
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  await db();
  return ok(await listDocs(u, new URL(req.url).searchParams.get("uid") || undefined));
});

const upZ = z.object({
  uid: z.string().regex(/^[0-9a-f]{24}$/).optional(), cat: z.string().max(20), title: z.string().trim().max(80).optional(),
  expires: realDayZ().optional(), note: z.string().trim().max(200).optional(), empSees: z.enum(["0", "1"]).optional(),
});

// multipart: file + uid, cat, title, expires, note, empSees
export const POST = handler(async (req: Request) => {
  const u = await requireUser();
  if (await limited(`doc-up:${u._id}`, 60, 10 * 60_000)) throw new HttpError(429, "Too many uploads. Try again in a few minutes.");
  const fd = await req.formData().catch(() => null);
  const file = fd?.get("file");
  if (!(file instanceof File)) throw new HttpError(400, "Choose a file");
  const g = (k: string) => { const v = fd!.get(k); return typeof v === "string" && v !== "" ? v : undefined; };
  const p = upZ.safeParse({ uid: g("uid"), cat: g("cat"), title: g("title"), expires: g("expires"), note: g("note"), empSees: g("empSees") });
  if (!p.success) throw new HttpError(400, p.error.issues[0]?.message ?? "Invalid details");
  await db();
  return ok(await uploadDoc(u, { ...p.data, empSees: p.data.empSees !== "0" }, file));
});
