import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { inboxFor } from "@/lib/inbox";

// Number of requests waiting for ME (shown as a badge in the menu)
export const GET = handler(async () => {
  const u = await requireUser();
  if (u.role === "md") return ok({ n: 0 });
  await db();
  const rows = (await inboxFor(u)) as { act: boolean }[];
  return ok({ n: rows.filter((x) => x.act).length });
});
