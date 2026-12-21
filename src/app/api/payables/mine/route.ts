import { db } from "@/lib/db";
import { handler, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { myPayables } from "@/lib/payables";

// Your own payments only (salary vs claims, paid vs pending). Anyone signed in; never anyone else's rows.
export const GET = handler(async () => {
  const u = await requireUser();
  await db();
  return ok(await myPayables(u));
});
