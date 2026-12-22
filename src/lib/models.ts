import { Schema, model, models } from "mongoose";
import { enc, dec } from "./crypto";

const opts = { versionKey: false as const, toJSON: { getters: true }, toObject: { getters: true } };
// Encrypted with the record's company key when it is loaded (lib/keys.ts), else with DATA_KEY. `this` is the document,
// or the query for update calls; a cid we can't read plainly falls back to DATA_KEY, which still decrypts.
const HEX24 = /^[0-9a-f]{24}$/i;
function cidOf(t: unknown): string {
  const o = t as { cid?: unknown; getFilter?: () => { cid?: unknown }; getUpdate?: () => { cid?: unknown; $set?: { cid?: unknown } } } | undefined;
  const c = o?.getFilter ? (o.getFilter()?.cid ?? o.getUpdate?.()?.$set?.cid ?? o.getUpdate?.()?.cid) : o?.cid;
  const v = c ? String(c) : "";
  return HEX24.test(v) ? v : "";
}
const secret = { type: String, set(this: unknown, v?: string | null) { return enc(v, cidOf(this)); }, get: dec };

const companySchema = new Schema(
  {
    name: { type: String, required: true },
    cin: String, gstin: String, pan: String, tan: String,
    pfRegNo: String, esicRegNo: String,
    address: String, state: String, pincode: String, phone: String,
    salaryDay: { type: Number, default: 5 }, // salary credited on this day of NEXT month
    dualAbove: { type: Number, default: 0 }, // a payment batch above this total needs two different people to release it (0 = off)
    pfDay: { type: Number, default: 15 },    // PF due on this day of NEXT month
    pfCeiling: { type: Boolean, default: true }, // PF wages capped at the statutory ceiling (lib/statrates.ts: Rs 15,000; Rs 25,000 from 17 Sep 2026)
    pfSp: { type: Boolean, default: false },     // special allowance counts as PF / gratuity wages (CA-CONFIRM)
    adminPct: { type: Number, default: 1 },      // admin charges = this % of basic salary
    epfo: { type: Boolean, default: false },     // EPFO charges: admin 0.50% + EDLI 0.50% of PF wages (instead of adminPct)
    // Phase 7.8 / 7.9: platform suspension, and a requested deletion (purged at `due` unless cancelled)
    suspended: { at: Date, by: String, reason: String },
    deletion: { at: Date, by: Schema.Types.ObjectId, bn: String, due: Date },
    legalHold: { at: Date, by: String, reason: String }, // nothing of this company may be deleted while set (court order, tax inquiry)
    mfaRequired: Boolean, // Phase 9: HR, Finance and the owner must use two-step login (launch gate 5)
    brandColor: String, logoAt: Date,              // Phase 7.5 branding: accent colour (#rrggbb); when the logo (collection logos) last changed
    dek: { type: String, select: false }, dekOld: { type: String, select: false }, dekAt: { type: Date, select: false },          // Phase 7.4: this company's data key, wrapped with DATA_KEY. Never sent out.
    finFlow: { type: Boolean, default: false },  // Phase 6: payroll is published only when Finance confirms a submission
    lwfAuto: { type: Boolean, default: false },  // Labour Welfare Fund from the branch state (rates to confirm with the CA)
    bonusPct: { type: Number, default: 8.33 },   // statutory bonus % (8.33 to 20)
    minWage: { type: Number, default: 0 },       // monthly minimum wage used for bonus when above Rs 7,000
    bandLow: { type: Number, default: 25000 },   // monthly gross below this = Low band
    bandHigh: { type: Number, default: 60000 },  // monthly gross at/above this = High band
    branches: [String],
    departments: [String],
    weeklyOff: { type: [Number], default: [0] }, // 0 = Sunday ... 6 = Saturday
    holidays: [new Schema({ d: String, n: String, br: String }, { _id: false })], // br empty = all branches
    // Phase 8.3: GPS check-in policy; keepDays = how long coordinates are kept
    geo: { on: Boolean, keepDays: Number, maxAcc: Number }, // the locations themselves: GeoSite (set by HR and managers)
    leaveTypes: [new Schema({ c: String, n: String, q: Number, p: String, enc: Boolean }, { _id: false })], // p = cl | ml | lop | none
    components: [new Schema({ k: String, n: String, t: String }, { _id: false })], // t = e (earning) | d (deduction)
    mail: {
      financeEmail: String, cc: String, fromName: String,
      invite: { type: Boolean, default: true }, published: { type: Boolean, default: true }, approvals: { type: Boolean, default: true },
      escalateDays: { type: Number, default: 3 },
    },
    policy: {
      claimDays: { type: Number, default: 30 },   // reimbursement must be claimed within N days of the bill
      billAbove: { type: Number, default: 500 },  // bill number mandatory above this amount
      loanMultiple: { type: Number, default: 3 }, // max loan = N x monthly gross
      loanMonths: { type: Number, default: 24 },
      attDays: { type: Number, default: 2 },      // employee can mark/edit attendance N days back
      mgrDays: { type: Number, default: 7 },      // manager can fill missed days up to N days back
    },
    branchList: [new Schema({ name: String, code: String, state: String, address: String, pincode: String }, { _id: false })], // names are mirrored into `branches`
    travel: {
      bikeRate: { type: Number, default: 5 },     // Rs per km for own two-wheeler
      daFood: { type: Number, default: 300 },     // daily allowance when food is provided
      daNoFood: { type: Number, default: 600 },   // daily allowance when food is not provided
      billAbove: { type: Number, default: 200 },  // receipt mandatory for a line above this amount
      skipMgrUpTo: { type: Number, default: 0 },  // claims up to this total skip the manager step (0 = never)
    },
    neft: { debitAcct: String, mode: { type: String, default: "NEFT" }, columns: [String] },
    ptAuto: { type: Boolean, default: false },    // deduct professional tax automatically (verify the slabs first)
    ptSlabs: [new Schema({ state: String, slabs: [new Schema({ upto: Number, amt: Number }, { _id: false })], feb: Number }, { _id: false })],
    bioKeyHash: { type: String, index: true },    // SHA-256 of the biometric webhook key
    bioKeyHint: String,
    lockedMonths: [String],
    lastBackup: Date,
    autoSync: { type: Boolean, default: true },  // fill LOP / leave from attendance when generating payslips
    tdsAuto: { type: Boolean, default: false },  // suggest TDS automatically (verify with your CA first)
    orgV2: { type: Boolean, default: false },    // true once scripts/migrate-org.mjs has moved this company to Branch/Department/Role records
  },
  opts
);

// One collection for HR + employees (fewer docs = less space)
const userSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, index: true },
    email: { type: String, unique: true, lowercase: true, trim: true },
    role: { type: String, enum: ["hr", "md", "emp", "fin"] }, // md = MD / owner (dashboard only), fin = finance staff
    name: String,
    pw: String,
    active: { type: Boolean, default: false },
    exited: { type: Boolean, default: false },
    lwd: String, // last working day (when marked as left)
    otp: String, otpExp: Number, otpTries: { type: Number, default: 0 }, otpAt: Number,
    fails: { type: Number, default: 0 }, lockTo: Number,
    // employee details
    eid: String, desig: String, dept: String, doj: String, phone: String, loc: String, dob: String,
    gender: String,               // m | f | o: some states' professional tax differs for women (Maharashtra)
    payFreq: String,              // monthly (default) | semi (1st-15th, 16th-end) | weekly
    pan: secret, aadhaar4: String, uan: String, pfNo: String, esicNo: String,
    bank: String, acc: secret, ifsc: String,
    basic: Number, hra: Number, ta: Number, sp: Number,
    pf: { type: Boolean, default: true },
    esic: { type: Boolean, default: false },
    photo: String, // ~3-4 KB 96x96 JPEG data URL
    branch: String,               // display copy of the branch name; branchId is the source of truth
    branchId: { type: Schema.Types.ObjectId, index: true },
    deptId: { type: Schema.Types.ObjectId, index: true },  // `dept` above is its display copy
    teamId: { type: Schema.Types.ObjectId, index: true },
    payGroupId: { type: Schema.Types.ObjectId, index: true }, // pay group (weekly / 15-day / monthly payout cycle); empty = company default
    mgr: Schema.Types.ObjectId,   // reports to
    mscope: String,               // manager access: "" | "dept" | "branch" (direct reports are always visible)
    fin: { type: Boolean, default: false },    // finance access: sees approved payments, marks them paid
    seeSal: { type: Boolean, default: false }, // manager may see team salary
    extras: [new Schema({ k: String, a: Number }, { _id: false })], // fixed monthly custom pay components
    tv: { type: Number, default: 0 }, // session version: bumped on password change
    bscope: [String],                 // branch names this HR / finance account is limited to (empty = whole company)
    devices: [new Schema({ t: String, p: String, at: { type: Date, default: Date.now } }, { _id: false })], // push tokens
    fnf: Schema.Types.Mixed,          // saved full-and-final settlement
    tax: { fy: String, regime: String, d80c: Number, d80d: Number, rent: Number, hli: Number, nps: Number, oth: Number, at: Date },
    // soft delete: the record, payslips, requests and attendance stay; the email is freed (original kept in delEmail)
    geoOk: { at: Date, v: Number },
    bioId: String, // Phase 8.4: this person's user number on the biometric device, when it isn't the employee code // Phase 8.3: consent to the location notice (version v); unset = no consent
    deletedAt: Date, deletedBy: Schema.Types.ObjectId, delReason: String, delEmail: String, legalHold: { type: Boolean, default: false },
    // two-step login (TOTP). key is encrypted like PAN; step = last time-step used (no replay); rc = hashed one-time recovery codes
    // fails / lockTo are separate from the password counters: a correct password never resets them, only a correct code
    mfa: { on: { type: Boolean, default: false }, key: secret, pend: secret, step: Number, rc: [String], at: Date, fails: Number, lockTo: Number },
  },
  opts
);

// Payslips, requests and batches carry money: "__v" + optimisticConcurrency make a stale save fail instead of overwriting.
const slipSchema = new Schema(
  {
    uid: { type: Schema.Types.ObjectId, ref: "User" },
    cid: Schema.Types.ObjectId,
    m: String, // YYYY-MM
    wd: Number, lop: Number, cl: Number, ml: Number, pd: Number,
    basic: Number, hra: Number, ta: Number, sp: Number, gross: Number,
    pfE: Number, esiE: Number, ptax: Number, adv: Number, net: Number,
    pfR: Number, esiR: Number, adm: Number, ctc: Number,
    emi: Number, tds: Number, exE: Number, exD: Number,
    edli: Number, lwfE: Number, lwfR: Number, lwfState: String, lwfManual: Boolean, otHrs: Number, otAmt: Number, // Phase 5
    arr: [new Schema({ rev: Schema.Types.ObjectId, from: String, to: String, a: Number }, { _id: false })], // salary-revision arrears paid on this slip
    fnf: Schema.Types.ObjectId, // the full and final settlement this slip carries
    finSt: String, finRef: Schema.Types.ObjectId, // Phase 6: submitted | confirmed (by Finance); the PaySub it belongs to (finSub below is an older, unused flag)
    ps: String, pe: String, pn: Number, pof: Number, pfW: Number, // pay period start / end, number n of `pof` in the month; PF wages used
    adj: [new Schema({ n: String, t: String, a: Number, src: String }, { _id: false })], // arrears and F&F lines (kept through a sync)
    ptManual: Boolean, ptState: String, ptNote: String, ptWarn: String, // PT typed in by HR (not recalculated) / state it was worked out for / how / what to check
    finSub: Boolean, finAt: Date, finBy: String, // finSub = submitted to finance for payout
    ex: [new Schema({ n: String, t: String, a: Number }, { _id: false })], // custom components on this payslip
    payDate: String, paid: { type: Boolean, default: false },
    pfDate: String, pfDone: { type: Boolean, default: false },
    pub: { type: Boolean, default: false },
  },
  { versionKey: "__v", optimisticConcurrency: true }
);
// one payslip per person per pay period. Older payslips have no ps (one per month). Weekly / twice-monthly pay needs the
// old { uid, m } unique index dropped first: npm run migrate:periods (see scripts/migrate-periods.mjs).
slipSchema.index({ uid: 1, m: 1, ps: 1 }, { unique: true });
slipSchema.index({ cid: 1, m: 1 });

// r = step kind (legacy "mgr" / "hr", or a Phase 2 policy step such as "team_lead"). Phase 2 adds:
// uid / un = the approver snapshotted at submission (org changes later don't move it), role = a group step's role key,
// since = when the step became current, esc = overdue reminder sent, obo = the approver a delegate acted for.
const stepSchema = new Schema({
  r: String, st: { type: String, default: "pending" }, by: Schema.Types.ObjectId, bn: String, at: Date, nt: String,
  uid: Schema.Types.ObjectId, un: String, role: String, via: String, since: Date, esc: Boolean, obo: Schema.Types.ObjectId, oboN: String,
}, { _id: false });
const cmSchema = new Schema({ by: Schema.Types.ObjectId, bn: String, at: { type: Date, default: Date.now }, t: String, hr: Boolean }, { _id: false });

// One collection for every approval workflow: leave, reimbursement, loan/advance, help desk
const reqSchema = new Schema(
  {
    cid: Schema.Types.ObjectId, uid: Schema.Types.ObjectId,
    ty: String, // leave | reimb | loan | help
    st: { type: String, default: "pending" }, // pending | approved | rejected | cancelled | paid | open | answered | closed
    d: Schema.Types.Mixed,
    steps: [stepSchema], cm: [cmSchema],
    pay: { ref: String, on: String, batch: Schema.Types.ObjectId },
  },
  { versionKey: "__v", optimisticConcurrency: true, timestamps: true }
);
reqSchema.index({ cid: 1, st: 1 });
reqSchema.index({ uid: 1, ty: 1 });

// Phase 8.3 / 8.4: src = gps | bio when the app or a biometric device marked it; gin / gout = the fix at check-in / out
// (la / lo erased after the company's retention period; site and dist stay)
const fixSchema = new Schema({ la: Number, lo: Number, acc: Number, site: String, dist: Number, at: Date }, { _id: false });
const attSchema = new Schema(
  { cid: Schema.Types.ObjectId, uid: Schema.Types.ObjectId, d: String, s: String, tin: String, tout: String, by: Schema.Types.ObjectId, bn: String, why: String,
    src: String, gin: fixSchema, gout: fixSchema, dev: String },
  { versionKey: false }
);
attSchema.index({ uid: 1, d: 1 }, { unique: true });
attSchema.index({ cid: 1, d: 1 });

const annSchema = new Schema(
  { cid: Schema.Types.ObjectId, t: String, b: String, by: Schema.Types.ObjectId, bn: String, pin: Boolean, at: { type: Date, default: Date.now } },
  { versionKey: false }
);

// Audit trail, auto-deleted after 400 days to protect the free-tier storage
const auditSchema = new Schema(
  { cid: Schema.Types.ObjectId, by: Schema.Types.ObjectId, bn: String, a: String, e: String, r: String, sm: String, at: { type: Date, default: Date.now } }, // kept for good (no TTL): audit rows are legal records
  { versionKey: false }
);
auditSchema.index({ cid: 1, at: -1 });

const batchSchema = new Schema(
  { cid: Schema.Types.ObjectId, no: Number, items: [Schema.Types.ObjectId], total: Number, by: Schema.Types.ObjectId, bn: String,
    st: { type: String, default: "sent" }, ref: String, on: String, at: { type: Date, default: Date.now },
    pby: Schema.Types.ObjectId, pbn: String, pat: Date, // who marked it paid: never the person who made the batch (maker-checker)
    // Phase 4 ledger batches: st = prepared -> released -> paid ("sent" = a batch made before the ledger existed)
    ledger: Boolean, mode: String, source: String, rby: Schema.Types.ObjectId, rbn: String, rat: Date, why: String,
    paidN: Number, failN: Number, paidTotal: Number, // ledger batches: st = prepared | released | paid | cancelled
    tpl: Schema.Types.ObjectId, // bank file format used for the download
    appr: [new Schema({ by: Schema.Types.ObjectId, bn: String, at: Date }, { _id: false })], // first release approval, when the batch needs two
    unmatched: [new Schema({ row: Number, ref: String, acc4: String, amount: Number, status: String, at: Date }, { _id: false })], // bank result rows that matched no line
  },
  { versionKey: "__v", optimisticConcurrency: true }
);
batchSchema.index({ cid: 1, no: 1 }, { unique: true }); // two batches can never share a number

// ---------------- payables ledger (Phase 4) ----------------
// One row per thing the company owes someone: an approved expense / reimbursement / loan, or a published payslip.
// status: approved -> batched -> released -> paid, or failed (back to approved with a reason), held, cancelled.
// Only "approved" rows can join a batch, inside a transaction, so nothing is ever paid twice.
const payHistSchema = new Schema({ st: String, by: Schema.Types.ObjectId, bn: String, at: { type: Date, default: Date.now }, note: String }, { _id: false });
const payableSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    uid: { type: Schema.Types.ObjectId, required: true },
    source: { type: String, required: true }, // expense | reimbursement | loan | salary (later: fnf, bonus)
    sourceId: { type: Schema.Types.ObjectId, required: true }, // the Req or Payslip
    amount: { type: Number, required: true },
    label: String, // "Expense claim, 5 lines (1 Dec to 19 Dec)" / "Salary December 2026"
    month: String, // salary month, YYYY-MM
    dueDate: String, payGroupId: Schema.Types.ObjectId,
    status: { type: String, default: "approved" },
    mode: String, batchId: Schema.Types.ObjectId, lineRef: String, utr: String, paidOn: String, failReason: String, holdReason: String,
    createdBy: Schema.Types.ObjectId, releasedBy: Schema.Types.ObjectId,
    approvedOn: String, // IST date it became payable: the payout calendar's cut-off counts from here
    hist: [payHistSchema], // every status change: who, when, why
  },
  { versionKey: "__v", optimisticConcurrency: true, timestamps: true }
);
payableSchema.index({ source: 1, sourceId: 1 }, { unique: true }); // one payable per approved item, ever
payableSchema.index({ cid: 1, status: 1 });
payableSchema.index({ batchId: 1 });

// ---------------- organisation (Phase 1) ----------------
// `src` marks who created a record: "migration" rows are removed by `migrate-org.mjs --rollback`,
// "head" rows are role grants kept in step with a unit's head / team lead.
const branchSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true }, code: String, state: String, address: String, pincode: String,
    isMain: { type: Boolean, default: false },
    head: Schema.Types.ObjectId,
    active: { type: Boolean, default: true },
    src: String,
  },
  { timestamps: true }
);
branchSchema.index({ cid: 1, name: 1 }, { unique: true });
branchSchema.index({ cid: 1 }, { unique: true, partialFilterExpression: { isMain: true } }); // at most one main branch

const deptSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true }, code: String,
    branchId: { type: Schema.Types.ObjectId, default: null }, // null = company-wide department
    head: Schema.Types.ObjectId,
    active: { type: Boolean, default: true },
    src: String,
  },
  { timestamps: true }
);
deptSchema.index({ cid: 1, branchId: 1, name: 1 }, { unique: true });

const teamSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true },
    deptId: { type: Schema.Types.ObjectId, required: true },
    lead: Schema.Types.ObjectId,
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
teamSchema.index({ cid: 1, deptId: 1, name: 1 }, { unique: true });

const roleSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    key: String, // set for seeded system roles (hr_admin, branch_manager, ...)
    name: { type: String, required: true, trim: true },
    system: { type: Boolean, default: false },
    perms: [String],
    defaultScope: { type: String, default: "self" },
    upg: Number, // permission upgrades already applied to this seeded role
    sitesUpg: Number, // 1 = attendance.sites added once (Phase 8.3); HR may remove it afterwards
  },
  { timestamps: true }
);
roleSchema.index({ cid: 1, name: 1 }, { unique: true });
roleSchema.index({ cid: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: "string" } } });

const userRoleSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    uid: { type: Schema.Types.ObjectId, required: true, index: true },
    roleId: { type: Schema.Types.ObjectId, required: true, index: true },
    scope: { type: String, required: true }, // self | team | dept | branch | company
    scopeId: Schema.Types.ObjectId,          // the team / dept / branch; empty = the holder's own unit
    src: { type: String, default: "manual" }, // manual | head | migration
    by: Schema.Types.ObjectId,
  },
  { timestamps: true }
);
userRoleSchema.index({ cid: 1, uid: 1 });

// ---------------- approvals (Phase 2) ----------------
const policySchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true, index: true },
    name: { type: String, trim: true },
    type: { type: String, required: true },       // leave | reimb | loan
    minAmount: { type: Number, default: 0 },      // rupees; days for leave
    maxAmount: { type: Number, default: null },   // null = no upper limit
    branchId: { type: Schema.Types.ObjectId, default: null },
    deptId: { type: Schema.Types.ObjectId, default: null },
    steps: [String],                              // see lib/approvals.ts StepKind
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const delegationSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    fromUid: { type: Schema.Types.ObjectId, required: true },
    toUid: { type: Schema.Types.ObjectId, required: true },
    fromDate: { type: String, required: true }, toDate: { type: String, required: true }, // YYYY-MM-DD, inclusive
    types: [String],                              // empty = every request type
    reason: String,
    by: Schema.Types.ObjectId,
  },
  { timestamps: true }
);
delegationSchema.index({ cid: 1, toUid: 1, toDate: 1 });
delegationSchema.index({ cid: 1, fromUid: 1 });

// ---------------- expenses (Phase 3) ----------------
const expCatSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true, index: true },
    key: String, // seeded categories: bike | ticket | da | material | food | other
    name: { type: String, required: true, trim: true },
    kind: { type: String, required: true }, // actual | per_km | per_day
    rate: Number, rateFoodProvided: Number, rateFoodNotProvided: Number,
    dailyLimit: { type: Number, default: null }, monthlyLimit: { type: Number, default: null },
    receiptAbove: { type: Number, default: null }, receiptHard: Boolean, needsReason: Boolean, needsRoute: Boolean,
    taxTreatment: { type: String, default: "reimbursement" }, // reimbursement | taxable_allowance (confirm with CA)
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
expCatSchema.index({ cid: 1, name: 1 }, { unique: true });

// Where each company keeps its documents: Layerix storage (default, billable by usage) or its own cloud / NAS.
// secret = the password / client secret / secret key, encrypted with DATA_KEY and never sent back to the browser.
// A change of store makes a NEW row and deactivates the old one, which is kept: files saved there still open.
const storageCfgSchema = new Schema(
  { cid: { type: Schema.Types.ObjectId, required: true }, provider: { type: String, required: true }, settings: Schema.Types.Mixed, secret: secret,
    active: { type: Boolean, default: true }, ok: Boolean, checkedAt: Date, by: Schema.Types.ObjectId, bn: String, at: { type: Date, default: Date.now },
    // proposed by someone who can't see every document (Finance): waits for an HR admin before any file goes there
    pending: Boolean, okBy: Schema.Types.ObjectId, okBn: String, okAt: Date },
  { versionKey: false, toJSON: { getters: true }, toObject: { getters: true } }
);
storageCfgSchema.index({ cid: 1, active: 1 });
export const StorageConfig = models.StorageConfig || model("StorageConfig", storageCfgSchema);

// Where each stored file lives: store = layerix | m365 | webdav | s3 ("gridfs" = Layerix storage, older rows), cfg = the
// StorageConfig it was saved with, ref = the file's id in that store. Receipts saved before this table existed have no row:
// they are in Layerix storage (GridFS), found by their own metadata.
const storedFileSchema = new Schema(
  { cid: Schema.Types.ObjectId, uid: Schema.Types.ObjectId, purpose: String, key: String, name: String, type: String, size: Number, store: String, cfg: Schema.Types.ObjectId, ref: String, at: { type: Date, default: Date.now } },
  { versionKey: false }
);
storedFileSchema.index({ cid: 1, purpose: 1 });
export const StoredFile = models.StoredFile || model("StoredFile", storedFileSchema);

// Employee documents (PAN, offer letter, certificates...). The file itself is a StoredFile in the company's chosen store,
// filed as employees/<Emp ID>/<category>/. Never hard-deleted: removing marks it deleted with who and why (records law).
const empDocSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true }, uid: { type: Schema.Types.ObjectId, required: true },
    cat: { type: String, required: true }, title: String, note: String, expires: String, // YYYY-MM-DD, for passports, visas, contracts
    file: { id: Schema.Types.ObjectId, name: String, type: { type: String }, size: Number }, // "type" spelled out: a bare type: String would make the whole field a string
    st: { type: String, default: "verified" }, // submitted (by the employee) | verified | rejected
    empSees: { type: Boolean, default: true }, byEmp: Boolean, by: Schema.Types.ObjectId, bn: String,
    vby: Schema.Types.ObjectId, vbn: String, vat: Date, why: String, // verified / rejected by, and the reason given
    del: Boolean, delBy: Schema.Types.ObjectId, delBn: String, delWhy: String, delAt: Date,
  },
  { timestamps: true }
);
empDocSchema.index({ cid: 1, uid: 1, del: 1 });
empDocSchema.index({ cid: 1, st: 1 });
export const EmpDoc = models.EmpDoc || model("EmpDoc", empDocSchema);

// Salary revisions (Phase 5, F20). The employee's structure changes from `eff` (YYYY-MM); months already paid at the old
// rate get arrears = new - old for the days actually paid, carried on the next payslip that is generated or synced.
const salaryRevSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true }, uid: { type: Schema.Types.ObjectId, required: true },
    eff: { type: String, required: true }, // first month at the new rate
    old: { basic: Number, hra: Number, ta: Number, sp: Number }, now: { basic: Number, hra: Number, ta: Number, sp: Number },
    why: String, by: Schema.Types.ObjectId, bn: String,
    arr: [new Schema({ m: String, a: Number }, { _id: false })], arrTotal: { type: Number, default: 0 }, paidIn: String, // month the arrears were paid in
  },
  { timestamps: true }
);
salaryRevSchema.index({ cid: 1, uid: 1, eff: -1 });
export const SalaryRev = models.SalaryRev || model("SalaryRev", salaryRevSchema);

// Full and final settlement (Phase 5, F21): worked out on leaving, checked by a second person, then carried by the
// final month's payslip (so it is paid through the normal salary run and ledger).
const fnfSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true }, uid: { type: Schema.Types.ObjectId, required: true }, lwd: String, m: String, // m = month of the final payslip
    lines: [new Schema({ k: String, n: String, t: String, a: Number, why: String, auto: Boolean }, { _id: false })],
    earn: Number, ded: Number, net: Number,
    st: { type: String, default: "draft" }, // draft | approved | paid
    by: Schema.Types.ObjectId, bn: String, okBy: Schema.Types.ObjectId, okBn: String, okAt: Date, note: String,
  },
  { timestamps: true }
);
fnfSchema.index({ cid: 1, uid: 1 }, { unique: true });
export const FnF = models.FnF || model("FnF", fnfSchema);

// TDS challans (Phase 5, F24): what was deposited for which month, so Form 24Q can be filled.
const challanSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true }, m: { type: String, required: true }, // salary month the TDS is for
    amt: Number, bsr: String, no: String, date: String, // BSR code, challan serial number, deposit date (YYYY-MM-DD)
    by: Schema.Types.ObjectId, bn: String,
  },
  { timestamps: true }
);
challanSchema.index({ cid: 1, m: 1 });
export const Challan = models.Challan || model("Challan", challanSchema);

// Phase 6: one month's payroll for one branch, sent by (branch) HR to Finance. Finance confirms (the payslips are then
// published and go to the payables ledger) or returns it with a reason. Settled once every salary in it is paid.
const paySubSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true, index: true },
    m: { type: String, required: true },
    branchId: Schema.Types.ObjectId, unit: String, // unit: the branch name as shown, "No branch" or "All branches"
    st: { type: String, default: "submitted" }, // submitted | withdrawn | returned | confirmed | settled
    slips: [Schema.Types.ObjectId], uids: [Schema.Types.ObjectId], n: Number,
    totals: { gross: Number, ded: Number, net: Number, er: Number, ctc: Number },
    warn: Number, note: String,
    by: Schema.Types.ObjectId, bn: String, at: Date,
    dby: Schema.Types.ObjectId, dbn: String, dat: Date, why: String, // Finance's decision
    setAt: Date,
  },
  { timestamps: true }
);
paySubSchema.index({ cid: 1, m: 1, st: 1 });
export const PaySub = models.PaySub || model("PaySub", paySubSchema);

// Phase 7: a signup waiting for its email code. Nothing else exists until the code is entered; gone after a day.
const signupSchema = new Schema({
  email: { type: String, required: true, unique: true },
  co: Schema.Types.Mixed, hrName: String, pw: String, // company details as entered; the password already hashed
  otp: String, exp: Number, tries: { type: Number, default: 0 }, sentAt: Number, ip: String,
  nh: String, // hash of the browser nonce (cookie "su"): only the browser that entered these details can finish
  at: { type: Date, default: Date.now, expires: 86400 },
});
export const Signup = models.Signup || model("Signup", signupSchema);
export const Payable = models.Payable || model("Payable", payableSchema);

const receiptSchema = new Schema({ id: Schema.Types.ObjectId, name: String, type: String, size: Number }, { _id: false });

// A draft line, saved as the employee spends. Submitting copies lines into an "exp" request (Req.d.lines) and marks them.
const expLineSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, required: true },
    uid: { type: Schema.Types.ObjectId, required: true },
    catId: Schema.Types.ObjectId, catName: String, kind: String, taxTreatment: String,
    date: String, km: Number, foodProvided: Boolean, rate: Number, amount: Number,
    from: String, to: String, mode: String, ticketRef: String, item: String, vendor: String, billNo: String, reason: String,
    receipts: [receiptSchema],
    st: { type: String, default: "draft" }, // draft | submitted
    reqId: Schema.Types.ObjectId,
  },
  { timestamps: true }
);
expLineSchema.index({ cid: 1, uid: 1, st: 1, date: 1 });
expLineSchema.index({ cid: 1, billNo: 1 });

// Phase 7.8: what platform operators did. Kept apart from company audit logs, never deleted with a company.
const platformAuditSchema = new Schema({ at: { type: Date, default: Date.now }, by: Schema.Types.ObjectId, email: String, act: String, cid: Schema.Types.ObjectId, cname: String, note: String, ip: String }, { versionKey: false });
platformAuditSchema.index({ at: -1 });
export const PlatformAudit = models.PlatformAudit || model("PlatformAudit", platformAuditSchema);

// Phase 7.6: usage per company per month, the basis of billing (lib/billing.ts). Highest value seen in the month.
const usageSchema = new Schema({ cid: { type: Schema.Types.ObjectId, required: true }, m: { type: String, required: true }, seats: Number, staff: Number, bytes: Number, at: Date }, { versionKey: false });
usageSchema.index({ cid: 1, m: 1 }, { unique: true });
export const Usage = models.Usage || model("Usage", usageSchema);

// Phase 8.1 / 8.2: a signed-in phone. Refresh tokens rotate on every use; only their hashes are stored. A refresh
// token used twice (stolen and replayed) revokes the device. fcm = its push token.
const deviceSchema = new Schema({
  cid: { type: Schema.Types.ObjectId, required: true }, uid: { type: Schema.Types.ObjectId, required: true },
  name: String, platform: String, rh: String, prevRh: String, tv: Number, mfa: Boolean,
  fcm: String, fcmAt: Date, ip: String, last: Date, created: { type: Date, default: Date.now }, revokedAt: Date, revokeWhy: String,
}, { versionKey: false });
deviceSchema.index({ uid: 1, revokedAt: 1 });
deviceSchema.index({ fcm: 1 }, { sparse: true });
export const Device = models.Device || model("Device", deviceSchema);

// Phase 8.3: check-in locations. scope says who checks in here: company = everyone; branch / dept / team = that unit
// (by id, plus the name for companies not yet on the new organisation); mgr = that manager's direct reports.
const geoSiteSchema = new Schema({
  cid: { type: Schema.Types.ObjectId, required: true }, name: { type: String, required: true }, lat: Number, lng: Number, r: Number,
  scope: { type: String, required: true }, branchId: Schema.Types.ObjectId, branch: String, deptId: Schema.Types.ObjectId, dept: String,
  teamId: Schema.Types.ObjectId, mgr: Schema.Types.ObjectId, label: String, by: Schema.Types.ObjectId, bn: String,
}, { versionKey: false, timestamps: true });
geoSiteSchema.index({ cid: 1, scope: 1 });
export const GeoSite = models.GeoSite || model("GeoSite", geoSiteSchema);

// Phase 8.4: biometric devices. A key per device (or per gateway), stored hashed; events are idempotent by device event id.
const bioKeySchema = new Schema({ cid: { type: Schema.Types.ObjectId, required: true }, name: String, kh: { type: String, unique: true }, pre: String,
  by: Schema.Types.ObjectId, bn: String, at: { type: Date, default: Date.now }, last: Date, n: { type: Number, default: 0 }, revokedAt: Date }, { versionKey: false });
export const BioKey = models.BioKey || model("BioKey", bioKeySchema);
const bioEventSchema = new Schema({ cid: { type: Schema.Types.ObjectId, required: true }, eid: { type: String, required: true }, code: String, uid: Schema.Types.ObjectId,
  ts: Date, dir: String, key: Schema.Types.ObjectId, st: String, at: { type: Date, default: Date.now, expires: 400 * 86400 } }, { versionKey: false });
bioEventSchema.index({ cid: 1, eid: 1 }, { unique: true });
export const BioEvent = models.BioEvent || model("BioEvent", bioEventSchema);

// Phase 7.5: one logo per company, kept apart so reading the company never loads the image
const logoSchema = new Schema({ cid: { type: Schema.Types.ObjectId, required: true, unique: true }, type: String, data: Buffer, w: Number, h: Number, by: Schema.Types.ObjectId, at: Date }, opts);
export const CompanyLogo = models.CompanyLogo || model("CompanyLogo", logoSchema, "logos");
export const Company = models.Company || model("Company", companySchema);
export const ExpenseCategory = models.ExpenseCategory || model("ExpenseCategory", expCatSchema);
export const ExpenseLine = models.ExpenseLine || model("ExpenseLine", expLineSchema);
export const ApprovalPolicy = models.ApprovalPolicy || model("ApprovalPolicy", policySchema);
export const Delegation = models.Delegation || model("Delegation", delegationSchema);
export const Branch = models.Branch || model("Branch", branchSchema);
export const Department = models.Department || model("Department", deptSchema);
export const Team = models.Team || model("Team", teamSchema);
export const Role = models.Role || model("Role", roleSchema);
export const UserRole = models.UserRole || model("UserRole", userRoleSchema);
export const User = models.User || model("User", userSchema);
export const Payslip = models.Payslip || model("Payslip", slipSchema);
export const Req = models.Req || model("Req", reqSchema);
export const Att = models.Att || model("Att", attSchema);
export const Ann = models.Ann || model("Ann", annSchema);
export const Audit = models.Audit || model("Audit", auditSchema);
export const Batch = models.Batch || model("Batch", batchSchema);

export const SAFE = "-pw -otp -otpExp -otpTries -otpAt -fails -lockTo -mfa.key -mfa.pend -mfa.rc -mfa.step -mfa.fails -mfa.lockTo";
export const LIST_SAFE = SAFE + " -photo -pan -acc -tax -extras"; // heavy or decrypted fields kept out of list queries

// ---------------- payout calendar (Phase 4b) ----------------
// When each kind of payment goes out. sources: ["salary"] or ["expense","reimbursement","loan"].
// freq monthly: days [1] or [5,20] (31 = last day); weekly: weekday 0-6; fortnightly: anchor date then every 14 days.
// time = HH:MM IST. scope narrows it to a branch / department / chosen people (most specific wins).
// sent = payout dates already reminded about (so the cron never emails twice).
const payoutSchedSchema = new Schema(
  { cid: { type: Schema.Types.ObjectId, required: true }, name: String, sources: [String], freq: String, days: [Number], weekday: Number, anchor: String,
    time: { type: String, default: "10:00" }, cutoffDays: { type: Number, default: 2 }, remindDays: { type: Number, default: 3 },
    scope: { type: String, default: "all" }, scopeIds: [String], active: { type: Boolean, default: true }, sent: [String],
    by: Schema.Types.ObjectId, bn: String },
  { timestamps: true }
);
payoutSchedSchema.index({ cid: 1, active: 1 });
export const PayoutSchedule = models.PayoutSchedule || model("PayoutSchedule", payoutSchedSchema);

// ---------------- bank file formats (Phase 4c / 4d) ----------------
// Mapped from the bank's own sample file: one column per header, each filled from a field or a fixed value.
// resp = how to read the bank's result file: which column holds the line ref / account / amount / status / UTR / reason / date,
// and which status words mean "paid".
const bankTplSchema = new Schema(
  { cid: { type: Schema.Types.ObjectId, required: true }, name: { type: String, required: true }, bank: String,
    format: { type: String, default: "xlsx" }, delimiter: { type: String, default: "," }, header: { type: Boolean, default: true },
    columns: [new Schema({ header: String, field: String, value: String }, { _id: false })],
    resp: { ref: String, acc: String, amount: String, status: String, utr: String, reason: String, date: String, okWords: [String] },
    isDefault: Boolean, by: Schema.Types.ObjectId, bn: String,
    // maker-checker: a format decides where money goes, so every change waits for a second person's approval
    ok: { type: Boolean, default: false }, okBy: Schema.Types.ObjectId, okBn: String, okAt: Date },
  { timestamps: true }
);
bankTplSchema.index({ cid: 1, name: 1 }, { unique: true });
export const BankTemplate = models.BankTemplate || model("BankTemplate", bankTplSchema);
