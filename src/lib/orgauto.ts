// Runs the organisation conversion (lib/orgmigrate.ts) by itself, once, the first time HR opens or changes the
// organisation, adds a person or imports a file. Before this, someone had to run `npm run migrate:org` by hand.
import mongoose from "mongoose";
import { Company } from "./models";
import { HttpError } from "./api";
import { audit } from "./audit";
import { dropCompanySessions } from "./auth";
import { dropGrants, ensureSystemRoles } from "./org";
import { migrateOrg, type MigrateResult } from "./orgmigrate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any;

/** The caller must already have checked that `u` may do what they came to do. Safe to call often: a done company costs one read. */
export async function ensureOrgV2(u: { _id: unknown; cid: unknown; name: string }) {
  const done: A = await Company.findById(u.cid).select("orgV2").lean();
  if (!done || done.orgV2) return;
  await ensureSystemRoles(u.cid); // outside the transaction: it may create the collection's first documents
  const session = await mongoose.startSession();
  let r: MigrateResult | null = null;
  try {
    // all or nothing. Two people arriving together: the loser's write conflicts, is retried, and then finds it done.
    await session.withTransaction(async () => {
      r = null;
      const db = mongoose.connection.db!;
      const co = await db.collection("companies").findOneAndUpdate({ _id: u.cid as A, orgV2: { $ne: true } }, { $set: { orgConv: new Date() } }, { session, returnDocument: "after" });
      if (!co) return;
      r = await migrateOrg({ db, co, write: true, newId: () => new mongoose.Types.ObjectId(), session });
    });
  } finally {
    await session.endSession();
  }
  const out = r as MigrateResult | null;
  if (!out) return;
  if (!out.ok) throw new HttpError(409, out.reason);
  dropGrants();
  dropCompanySessions(u.cid);
  await audit(u, "convert", "organisation", u.cid, `Branch and department names became one list: ${out.branches} branch(es) and ${out.departments} department(s) added, ${out.linked} people linked, ${out.assignments} role(s) carried over`);
}
