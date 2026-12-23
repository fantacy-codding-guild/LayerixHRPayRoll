import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireOrgEditor } from "@/lib/orgguard";
import { ensureOrgV2 } from "@/lib/orgauto";
import { isKind, saveOrg, schemaOf } from "@/lib/orgservice";

type Ctx = { params: Promise<{ kind: string }> };

export const POST = handler(async (req: Request, { params }: Ctx) => {
  const { kind } = await params;
  if (!isKind(kind)) throw new HttpError(404, "Not found");
  const u = await requireOrgEditor(kind);
  const d = await body(req, schemaOf(kind));
  await db();
  await ensureOrgV2(u);
  const x = await saveOrg(u, kind, d);
  return ok({ id: String(x._id) });
});
