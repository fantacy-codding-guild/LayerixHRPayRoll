import { z } from "zod";
import { db } from "../../../../lib/db";
import { User } from "../../../../lib/models";
import { handler, body, ok } from "../../../../lib/api";
import { requireUser } from "../../../../lib/auth";
import { cleanEmp } from "../../../../lib/import";

const bodyZ = z.object({
  dryRun: z.boolean().default(false),
  mode: z.enum(["skip", "update"]).default("update"),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(300),
});

type Res = {
  row: number;
  status: "created" | "updated" | "skipped" | "error";
  msg?: string;
};

// Bulk import. dryRun=true validates everything and writes nothing.
export const POST = handler(async (req: Request) => {
  const u = await requireUser("hr");
  const { dryRun, mode, rows } = await body(req, bodyZ);
  await db();

  const parsed = rows.map((r, i) => ({
    row: Number(r._row) || i + 1,
    ...cleanEmp(r),
  }));
  const emails = parsed.flatMap((p) =>
    p.data ? [p.data.email as string] : [],
  );
  const byEmail = new Map(
    (await User.find({ email: { $in: emails } })).map((e) => [
      e.email as string,
      e,
    ]),
  );
  const eidOwner = new Map<string, string>(
    (
      await User.find({
        cid: u.cid,
        role: "emp",
        eid: { $exists: true, $ne: null },
      }).select("eid email")
    ).map((e) => [e.eid as string, e.email as string]),
  );

  const out: Res[] = [];
  const seen = new Set<string>();
  const toCreate: Record<string, unknown>[] = [];
  const toUpdate: {
    doc: InstanceType<typeof User>;
    data: Record<string, unknown>;
  }[] = [];

  for (const p of parsed) {
    if (!p.data) {
      out.push({ row: p.row, status: "error", msg: p.error });
      continue;
    }
    const email = p.data.email as string;
    const eid = p.data.eid as string | undefined;
    if (seen.has(email)) {
      out.push({
        row: p.row,
        status: "error",
        msg: "duplicate email in this file",
      });
      continue;
    }
    seen.add(email);
    const ex = byEmail.get(email);
    if (ex && (String(ex.cid) !== String(u.cid) || ex.role !== "emp")) {
      out.push({
        row: p.row,
        status: "error",
        msg: "this email is already used by another account",
      });
      continue;
    }
    if (eid && eidOwner.has(eid) && eidOwner.get(eid) !== email) {
      out.push({
        row: p.row,
        status: "error",
        msg: `Employee ID ${eid} already belongs to ${eidOwner.get(eid)}`,
      });
      continue;
    }
    if (eid) eidOwner.set(eid, email);
    if (ex) {
      if (mode === "skip")
        out.push({
          row: p.row,
          status: "skipped",
          msg: "email already exists",
        });
      else {
        toUpdate.push({ doc: ex, data: p.data });
        out.push({ row: p.row, status: "updated" });
      }
    } else {
      toCreate.push({ ...p.data, cid: u.cid, role: "emp", active: false });
      out.push({ row: p.row, status: "created" });
    }
  }

  if (!dryRun) {
    for (const { doc, data } of toUpdate) {
      const rest = { ...data };
      delete rest.email;
      Object.assign(doc, rest); // only provided fields: blanks never overwrite existing data
      await doc.save();
    }
    if (toCreate.length) await User.insertMany(toCreate, { ordered: false });
  }
  return ok({ results: out.sort((a, b) => a.row - b.row) });
});
