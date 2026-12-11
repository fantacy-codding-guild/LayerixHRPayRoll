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
  },
  opts
);

// One collection for HR + employees (fewer docs = less space)
const userSchema = new Schema(
  {
    cid: { type: Schema.Types.ObjectId, index: true },
    email: { type: String, unique: true, lowercase: true, trim: true },
    role: { type: String, enum: ["hr", "md", "emp"] }, // md = MD / owner (dashboard only)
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
    payDate: String, paid: { type: Boolean, default: false },
    pfDate: String, pfDone: { type: Boolean, default: false },
    pub: { type: Boolean, default: false },
  },
  { versionKey: false }
);
slipSchema.index({ uid: 1, m: 1 }, { unique: true });
slipSchema.index({ cid: 1, m: 1 });

export const Company = models.Company || model("Company", companySchema);
export const User = models.User || model("User", userSchema);
export const Payslip = models.Payslip || model("Payslip", slipSchema);

export const SAFE = "-pw -otp -otpExp -otpTries -otpAt -fails -lockTo";
