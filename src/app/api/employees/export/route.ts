import { db } from "@/lib/db";
import { Team, User, SAFE } from "@/lib/models";
import { handler } from "@/lib/api";
import { requireHr } from "@/lib/auth";
import { loadActor, reachFilter } from "@/lib/org";
import { tableResponse } from "@/lib/table";
import { EMP_FIELDS } from "@/lib/empfields";
import { positionReader } from "@/lib/position";
import { positionInfo } from "@/lib/positionkinds";

// Column names come from the import (lib/empfields), so an export can be edited and imported again.
// Status and Last Working Day are for reading only: the import ignores them (mark leavers on the employee page).
const HEAD = [...EMP_FIELDS.map((f) => f.label), "Status", "Last Working Day"];

export const GET = handler(async (req: Request) => {
  const u = await requireHr();
  const format = new URL(req.url).searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  await db();
  // the file holds salaries and bank details, so it covers only people whose salary this HR may see
  const list = await User.find({ cid: u.cid, role: "emp", deletedAt: { $exists: false }, ...reachFilter(await loadActor(u), "salary.view") }).select(SAFE + " -photo").sort({ eid: 1 });
  const yn = (b?: boolean) => (b === false ? "No" : "Yes");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ref = new Map<string, string>((await User.find({ cid: u.cid, _id: { $in: list.map((e) => e.mgr).filter(Boolean) } }).select("eid email role").lean()).map((x: any) => [String(x._id), x.role === "emp" && x.eid ? x.eid : x.email]));
  const teams = new Map((await Team.find({ cid: u.cid }).select("name").lean()).map((t) => [String(t._id), t.name as string]));
  const kinds = new Map<string, string>();
  const position = await positionReader(u.cid);
  for (const e of list) { const p = positionInfo(position(e).kind); kinds.set(String(e._id), p.office ? "" : p.label); } // office roles can't be imported, so they stay empty
  const GENDER: Record<string, string> = { m: "Male", f: "Female", o: "Other" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cell = (e: any, k: string) => (k === "gross" ? (e.basic || 0) + (e.hra || 0) + (e.ta || 0) + (e.sp || 0) || undefined : k === "pf" ? yn(e.pf) : k === "esic" ? (e.esic ? "Yes" : "No") : k === "mgr" ? ref.get(String(e.mgr)) : k === "team" ? teams.get(String(e.teamId)) : k === "posn" ? kinds.get(String(e._id)) : k === "gender" ? GENDER[e.gender] : e[k]);
  const rows = list.map((e) => [...EMP_FIELDS.map((f) => cell(e, f.key)), e.exited ? "Left" : e.active ? "Active" : "Invited", e.lwd]);
  return tableResponse("Employees", HEAD, rows, format);
});
