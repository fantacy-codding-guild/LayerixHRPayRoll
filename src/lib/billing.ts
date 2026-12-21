/**
 * Phase 7.6: usage per company per month (seats, admin accounts, Layerix storage), snapshotted daily by
 * /api/cron/usage. A month's seat number only ever goes up within that month, so a company can't lower its bill by
 * removing people just before the month closes. Prices and invoices come later (7.7), on top of these numbers.
 */
import { Payslip, StoredFile, Usage, User } from "./models";
import { seatFilter } from "./seats";
import { todayIST } from "./dates";

export async function measure(cid: unknown, m: string) {
  const [onBooks, paid, staff, files] = await Promise.all([
    User.find({ cid, ...seatFilter(m) }).select("_id").lean<{ _id: unknown }[]>(),
    Payslip.distinct("uid", { cid, m }),
    User.countDocuments({ cid, role: { $ne: "emp" }, active: true, deletedAt: { $exists: false } }),
    StoredFile.aggregate([{ $match: { cid, $or: [{ store: "layerix" }, { store: "gridfs" }, { cfg: null }] } }, { $group: { _id: null, b: { $sum: "$size" } } }]),
  ]);
  const ids = new Set([...onBooks.map((u) => String(u._id)), ...paid.map(String)]);
  return { seats: ids.size, staff, bytes: files[0]?.b ?? 0 };
}

/** Record this month's usage for one company (seats and storage never go down within the month). */
export async function snapshot(cid: unknown, m = todayIST().slice(0, 7)) {
  const u = await measure(cid, m);
  await Usage.updateOne({ cid, m }, { $max: { seats: u.seats, staff: u.staff, bytes: u.bytes }, $set: { at: new Date() } }, { upsert: true });
  return u;
}
