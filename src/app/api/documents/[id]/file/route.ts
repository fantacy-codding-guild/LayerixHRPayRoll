import { db } from "@/lib/db";
import { handler } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { openDoc } from "@/lib/docservice";

// Served only through this authorised route, never a sharing link. Sandboxed so a PDF can't run script in the app's origin.
export const GET = handler(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const u = await requireUser();
  const { id } = await params;
  await db();
  const f = await openDoc(u, id);
  const dl = new URL(req.url).searchParams.get("download") === "1";
  return new Response(new Uint8Array(f.body), { headers: {
    "content-type": f.type, "content-disposition": `${dl ? "attachment" : "inline"}; filename="${f.name.replace(/[^\w.\- ]/g, "_")}"`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
  } });
});
