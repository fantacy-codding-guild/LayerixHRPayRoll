import { Schema, model, models } from "mongoose";
import { enc, dec } from "./crypto";

const opts = { versionKey: false as const, toJSON: { getters: true }, toObject: { getters: true } };
const secret = { type: String, set: enc, get: dec };

const companySchema = new Schema(
  {
    name: { type: String, required: true },
    cin: String, gstin: String, pan: String, tan: String,
    pfRegNo: String, esicRegNo: String,
    address: String, state: String, pincode: String, phone: String,
    salaryDay: { type: Number, default: 5 }, // salary credited on this day of NEXT month
    pfDay: { type: Number, default: 15 },    // PF due on this day of NEXT month
    pfCeiling: { type: Boolean, default: true }, // PF on max Rs 15,000 wage
    adminPct: { type: Number, default: 1 },      // admin charges = this % of basic salary
    bandLow: { type: Number, default: 25000 },   // monthly gross below this = Low band
    bandHigh: { type: Number, default: 60000 },  // monthly gross at/above this = High band
    branches: [String],
    departments: [String],
    weeklyOff: { type: [Number], default: [0] }, // 0 = Sunday ... 6 = Saturday
    holidays: [new Schema({ d: String, n: String, br: String }, { _id: false })], // br empty = all branches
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
    pan: secret, aadhaar4: String, uan: String, pfNo: String, esicNo: String,
    bank: String, acc: secret, ifsc: String,
    basic: Number, hra: Number, ta: Number, sp: Number,
    pf: { type: Boolean, default: true },
    esic: { type: Boolean, default: false },
    photo: String, // ~3-4 KB 96x96 JPEG data URL
    branch: String,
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
  },
  opts
);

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
    ptManual: Boolean, finSub: Boolean, finAt: Date, finBy: String, // finSub = submitted to finance for payout
    ex: [new Schema({ n: String, t: String, a: Number }, { _id: false })], // custom components on this payslip
    payDate: String, paid: { type: Boolean, default: false },
    pfDate: String, pfDone: { type: Boolean, default: false },
    pub: { type: Boolean, default: false },
  },
  { versionKey: false }
);
slipSchema.index({ uid: 1, m: 1 }, { unique: true });
slipSchema.index({ cid: 1, m: 1 });

const stepSchema = new Schema({ r: String, st: { type: String, default: "pending" }, by: Schema.Types.ObjectId, bn: String, at: Date, nt: String }, { _id: false });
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
  { versionKey: false, timestamps: true }
);
reqSchema.index({ cid: 1, st: 1 });
reqSchema.index({ uid: 1, ty: 1 });

const attSchema = new Schema(
  { cid: Schema.Types.ObjectId, uid: Schema.Types.ObjectId, d: String, s: String, tin: String, tout: String, by: Schema.Types.ObjectId, bn: String, why: String },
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
  { cid: Schema.Types.ObjectId, by: Schema.Types.ObjectId, bn: String, a: String, e: String, r: String, sm: String, at: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 400 } },
  { versionKey: false }
);
auditSchema.index({ cid: 1, at: -1 });

const batchSchema = new Schema(
  { cid: Schema.Types.ObjectId, no: Number, items: [Schema.Types.ObjectId], total: Number, by: Schema.Types.ObjectId, bn: String,
    st: { type: String, default: "sent" }, ref: String, on: String, at: { type: Date, default: Date.now } },
  { versionKey: false }
);
batchSchema.index({ cid: 1, no: -1 });

export const Company = models.Company || model("Company", companySchema);
export const User = models.User || model("User", userSchema);
export const Payslip = models.Payslip || model("Payslip", slipSchema);
export const Req = models.Req || model("Req", reqSchema);
export const Att = models.Att || model("Att", attSchema);
export const Ann = models.Ann || model("Ann", annSchema);
export const Audit = models.Audit || model("Audit", auditSchema);
export const Batch = models.Batch || model("Batch", batchSchema);

export const SAFE = "-pw -otp -otpExp -otpTries -otpAt -fails -lockTo";
export const LIST_SAFE = SAFE + " -photo -pan -acc -tax -extras"; // heavy or decrypted fields kept out of list queries
