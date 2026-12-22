import { db } from "@/lib/db";
import { User, SAFE } from "@/lib/models";
import { handler } from "@/lib/api";
import { requireHr } from "@/lib/auth";
import { tableResponse } from "@/lib/table";
import { EMP_FIELDS } from "@/lib/empfields";

// Column names come from the import (lib/empfields), so an export can be edited and imported again.
// Status and Last Working Day are for reading only: the import ignores them (mark leavers on the employee page).
const HEAD = [...EMP_FIELDS.map((f) => f.label), "Status", "Last Working Day"];

export const GET = handler(async (req: Request) => {
  const u = await requireHr();
  const format = new URL(req.url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  await db();
  const list = await User.find({ cid: u.cid, role: "emp" }).select(SAFE + " -photo").sort({ eid: 1 });
  const yn = (b?: boolean) => (b === false ? "No" : "Yes");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cell = (e: any, k: string) => (k === "pf" ? yn(e.pf) : k === "esic" ? (e.esic ? "Yes" : "No") : e[k]);
  const rows = list.map((e) => [...EMP_FIELDS.map((f) => cell(e, f.key)), e.exited ? "Left" : e.active ? "Active" : "Invited", e.lwd]);
  return tableResponse("Employees", HEAD, rows, format);
});
