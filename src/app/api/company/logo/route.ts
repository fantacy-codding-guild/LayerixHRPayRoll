import { db } from "@/lib/db";
import { CompanyLogo } from "@/lib/models";
import { handler, HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { logoData } from "@/lib/brand";

// The signed-in person's own company logo. Only PNG / JPEG are ever stored (checked on upload), served with nosniff.
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  const l = await CompanyLogo.findOne({ cid: u.cid }).select("type data").lean<{ type?: string; data?: unknown }>();
  if (!l?.data || (l.type !== "image/png" && l.type !== "image/jpeg")) throw new HttpError(404, "No logo");
  return new Response(new Uint8Array(logoData(l.data)), {
    headers: { "content-type": l.type, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" },
  });
});
