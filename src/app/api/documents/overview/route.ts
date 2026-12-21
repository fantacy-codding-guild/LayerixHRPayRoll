import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { docsOverview } from "@/lib/docservice";

// ?search= &filter=missing|pending|expiring
export const GET = handler(async (req: Request) => {
  const u = await requireUser();
  const p = new URL(req.url).searchParams;
  await db();
  return ok(await docsOverview(u, { search: (p.get("search") ?? "").slice(0, 60), filter: p.get("filter") ?? "" }));
});
