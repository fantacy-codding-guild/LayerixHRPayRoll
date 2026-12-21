import { db } from "@/lib/db";
import { handler, body, ok, HttpError } from "@/lib/api";
import { requireOrgEditor } from "@/lib/orgguard";
import { isKind, removeOrg, saveOrg, schemaOf } from "@/lib/orgservice";

type Ctx = { params: Promise<{ kind: string; id: string }> };

export const PUT = handler(async (req: Request, { params }: Ctx) => {
  const { kind, id } = await params;
  if (!isKind(kind)) throw new HttpError(404, "Not found");
  const u = await requireOrgEditor(kind);
  const d = await body(req, schemaOf(kind));
  await db();
  await saveOrg(u, kind, d, id);
  return ok();
});

export const DELETE = handler(async (_: Request, { params }: Ctx) => {
  const { kind, id } = await params;
  if (!isKind(kind)) throw new HttpError(404, "Not found");
  const u = await requireOrgEditor(kind);
  await db();
  await removeOrg(u, kind, id);
  return ok();
});
