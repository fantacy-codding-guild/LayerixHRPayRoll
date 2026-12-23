import { z } from "zod";
import { REQ_TYPES } from "./approvals.ts";
import { POSITION_KINDS } from "./positionkinds.ts";
import { isDate } from "./dates.ts";

// a real calendar day (February has 28 days, 29 in a leap year)
const BAD_DAY = "That date doesn't exist (February has 28 days, 29 in a leap year)";
export const realDayZ = (msg = "Date must be YYYY-MM-DD") => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, msg).refine(isDate, BAD_DAY);
const optDayZ = (msg: string) => z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, msg).refine((s) => s === "" || isDate(s), BAD_DAY);

export const RE = {
  gstin: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  pan: /^[A-Z]{5}\d{4}[A-Z]$/,
  tan: /^[A-Z]{4}\d{5}[A-Z]$/,
  cin: /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/,
  ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/,
  pin: /^[1-9]\d{5}$/,
  uan: /^\d{12}$/,
  phone: /^[6-9]\d{9}$/,
};

const up = (re: RegExp, msg: string) =>
  z.string().trim().transform((s) => s.toUpperCase()).refine((s) => !s || re.test(s), msg).default("");
const txt = (n: number) => z.string().trim().max(n).default("");
const plain = (re: RegExp, msg: string) =>
  z.string().trim().refine((s) => !s || re.test(s), msg).default("");

export const emailZ = z.string().trim().toLowerCase().pipe(z.email("Invalid email"));
export const pwZ = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .regex(/[A-Za-z]/, "Password needs a letter")
  .regex(/\d/, "Password needs a number");
export const monthZ = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Invalid month");
const dateZ = optDayZ("Date must be YYYY-MM-DD");

export const companyZ = z.object({
  name: z.string().trim().min(2, "Company name is required").max(120),
  cin: up(RE.cin, "Invalid CIN"),
  gstin: up(RE.gstin, "Invalid GSTIN"),
  pan: up(RE.pan, "Invalid company PAN"),
  tan: up(RE.tan, "Invalid TAN"),
  pfRegNo: txt(30),
  esicRegNo: txt(30),
  address: txt(200),
  state: txt(40),
  pincode: plain(RE.pin, "Invalid PIN code"),
  phone: txt(15),
  salaryDay: z.coerce.number().int().min(1).max(31).default(5),
  pfDay: z.coerce.number().int().min(1).max(31).default(15),
  pfCeiling: z.boolean().default(true),
  pfSp: z.boolean().default(false),
  adminPct: z.coerce.number().min(0).max(5).default(1),
  bandLow: z.coerce.number().min(0).max(100000000).default(25000),
  bandHigh: z.coerce.number().min(0).max(100000000).default(60000),
});

export const signupZ = companyZ.extend({
  hrName: z.string().trim().min(2, "Your name is required").max(80),
  email: emailZ,
  password: pwZ,
});

export const empZ = z.object({
  name: z.string().trim().min(2, "Employee name is required").max(80),
  email: emailZ,
  eid: z.string().trim().min(1, "Employee ID is required").max(20),
  bioId: z.string().trim().max(40).regex(/^[\w-]*$/, "Device number: letters, digits, - and _ only").optional().default(""),
  desig: txt(60),
  dept: txt(60),
  loc: txt(60),
  dob: optDayZ("Date of birth must be YYYY-MM-DD").default(""),
  gender: z.enum(["", "m", "f", "o"]).default(""),
  doj: realDayZ("Date of joining is required"),
  phone: plain(RE.phone, "Invalid mobile number"),
  pan: up(RE.pan, "Invalid PAN"),
  aadhaar4: plain(/^\d{4}$/, "Aadhaar: enter last 4 digits only"),
  uan: plain(RE.uan, "UAN must be 12 digits"),
  pfNo: txt(30),
  esicNo: txt(20),
  bank: txt(60),
  acc: plain(/^\d{9,18}$/, "Account number must be 9-18 digits"),
  ifsc: up(RE.ifsc, "Invalid IFSC"),
  basic: z.coerce.number().min(0).max(10000000).default(0),
  hra: z.coerce.number().min(0).max(10000000).default(0),
  ta: z.coerce.number().min(0).max(10000000).default(0),
  sp: z.coerce.number().min(0).max(10000000).default(0),
  pf: z.boolean().default(true),
  esic: z.boolean().default(false),
  payFreq: z.enum(["", "monthly", "semi", "weekly"]).default(""), // "" = monthly
  photo: z
    .string()
    .max(15000)
    .refine((s) => !s || s.startsWith("data:image/jpeg;base64,"), "Invalid photo")
    .default(""),
  exited: z.boolean().optional(),
  branch: txt(60),
  mgr: z.string().regex(/^([0-9a-f]{24})?$/, "Invalid manager").default(""),
  teamId: z.string().regex(/^([0-9a-f]{24})?$/, "Invalid team").optional(), // left out = unchanged
  seeSal: z.boolean().optional(),                                             // left out = unchanged
  extras: z.array(z.object({ k: z.string().max(40), a: z.coerce.number().min(0).max(100000000) })).max(20).default([]),
});

const n = (max = 100000000) => z.number().min(0).max(max);
export const slipPatchZ = z
  .object({
    wd: z.number().int().min(1).max(31), lop: n(31), cl: n(31), ml: n(31),
    adv: n(), ptax: n(), tds: n(), lwfE: n(), lwfR: n(), otHrs: z.number().min(0).max(300),
    ex: z.array(z.object({ n: z.string().trim().min(1).max(40), t: z.enum(["e", "d"]), a: z.number().min(0).max(100000000) })).max(20),
    payDate: dateZ, pfDate: dateZ,
    paid: z.boolean(), pfDone: z.boolean(), pub: z.boolean(), recalc: z.boolean(), sync: z.boolean(),
  })
  .partial();

export const bulkZ = z.object({
  m: monthZ,
  pub: z.boolean().optional(),
  paid: z.boolean().optional(),
  pfDone: z.boolean().optional(),
  payDate: dateZ.optional(),
  pfDate: dateZ.optional(),
});

export const staffZ = z.object({
  name: z.string().trim().min(2, "Name is required").max(80),
  email: emailZ,
  role: z.enum(["hr", "md", "fin"]),
});
export const staffPatchZ = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  role: z.enum(["hr", "md", "fin"]).optional(),
});
export const statusZ = z.object({
  action: z.enum(["left", "rejoin"]),
  lwd: dateZ.optional(),
});

const nameList = z.array(z.string().trim().min(1).max(60)).max(60);
export const settingsZ = z.object({
  branches: nameList, departments: nameList,
  weeklyOff: z.array(z.number().int().min(0).max(6)).max(7),
  holidays: z.array(z.object({ d: realDayZ(), n: z.string().trim().min(1).max(60), br: z.string().max(60).default("") })).max(80),
  leaveTypes: z.array(z.object({ c: z.string().trim().toUpperCase().min(1).max(8), n: z.string().trim().min(1).max(40), q: z.coerce.number().min(0).max(366), p: z.enum(["cl", "ml", "lop", "none"]) })).max(12),
  components: z.array(z.object({ k: z.string().trim().min(1).max(30).regex(/^[a-z0-9_]+$/, "Use lowercase letters, digits and _"), n: z.string().trim().min(1).max(40), t: z.enum(["e", "d"]) })).max(20),
  mail: z.object({ financeEmail: z.string().max(200).default(""), cc: z.string().max(200).default(""), fromName: z.string().max(60).default(""),
    invite: z.boolean(), published: z.boolean(), approvals: z.boolean(), escalateDays: z.coerce.number().int().min(1).max(30) }),
  policy: z.object({ claimDays: z.coerce.number().int().min(1).max(365), billAbove: z.coerce.number().min(0), loanMultiple: z.coerce.number().min(0).max(24),
    loanMonths: z.coerce.number().int().min(1).max(60), attDays: z.coerce.number().int().min(0).max(30), mgrDays: z.coerce.number().int().min(0).max(31) }),
  wageRule: z.enum(["basic", "code"]), ctcGrat: z.boolean(), ctcBonus: z.boolean(), ctcIns: z.coerce.number().int().min(0).max(100000),
  salSplit: z.object({ basic: z.coerce.number().min(1).max(100), hra: z.coerce.number().min(0).max(100), ta: z.coerce.number().min(0).max(100) })
    .refine((s) => s.basic + (s.basic * s.hra) / 100 + s.ta <= 100.001, "Basic, HRA and travel add up to more than the gross"),
  autoSync: z.boolean(), tdsAuto: z.boolean(), ptAuto: z.boolean(), lwfAuto: z.boolean(), epfo: z.boolean(), finFlow: z.boolean(),
  bonusPct: z.coerce.number().min(8.33).max(20), minWage: z.coerce.number().int().min(0).max(1000000),
}).partial();
export const changePwZ = z.object({ current: z.string().min(1).max(100), password: pwZ });

// ---------------- organisation (Phase 1) ----------------
export const oidZ = z.string().regex(/^[0-9a-f]{24}$/, "Invalid id");
const optOid = z.union([oidZ, z.literal(""), z.null()]).transform((v) => v || null).default(null);
const unitName = z.string().trim().min(1, "Name is required").max(60);
export const branchZ = z.object({
  name: unitName, code: txt(20), state: z.string({ error: "State is required (professional tax depends on it)" }).trim().min(2, "State is required (professional tax depends on it)").max(40), address: txt(200), pincode: plain(RE.pin, "Invalid PIN code"),
  isMain: z.boolean().default(false), head: optOid, active: z.boolean().default(true),
});
export const deptZ = z.object({ name: unitName, code: txt(20), branchId: optOid, head: optOid, active: z.boolean().default(true) });
export const teamZ = z.object({ name: unitName, deptId: oidZ, lead: optOid, active: z.boolean().default(true), members: z.array(oidZ).max(500).optional() });
export const roleZ = z.object({
  name: z.string().trim().min(2, "Role name is required").max(60),
  perms: z.array(z.string().max(40)).max(60),
  defaultScope: z.enum(["self", "team", "dept", "branch", "company"]),
});
export const assignZ = z.object({ uid: oidZ, roleId: oidZ, scope: z.enum(["self", "team", "dept", "branch", "company"]), scopeId: optOid });

// "Who is this person?" (lib/positionkinds.ts)
export const positionZ = z.object({ kind: z.enum(POSITION_KINDS), branchIds: z.array(oidZ).max(60).default([]), deptId: optOid, teamId: optOid });
/** Adding someone: their position, and `from` when a login-only HR / Finance / owner account becomes an employee. */
export const empNewZ = empZ.extend({ position: positionZ.optional(), from: oidZ.optional() });
export const empEditZ = empZ.extend({ position: positionZ.optional() });

// ---------------- approvals (Phase 2) ----------------
const ymd = realDayZ();
export const policyZ = z.object({
  name: txt(60),
  type: z.enum(REQ_TYPES),
  minAmount: z.coerce.number().min(0).max(100000000).default(0),
  maxAmount: z.union([z.coerce.number().min(0).max(100000000), z.literal(""), z.null()]).transform((v) => (v === "" || v === null ? null : v)).default(null),
  branchId: optOid, deptId: optOid,
  steps: z.array(z.string().max(40)).min(1, "Add at least one approval step").max(6),
  active: z.boolean().default(true),
});
export const delegationZ = z.object({
  fromUid: optOid, // empty = yourself; HR with role.manage may set it for someone else
  toUid: oidZ,
  fromDate: ymd, toDate: ymd,
  types: z.array(z.enum(REQ_TYPES)).max(REQ_TYPES.length).default([]),
  reason: txt(200),
});

// ---------------- expenses (Phase 3) ----------------
const optMoney = z.union([z.coerce.number().min(0).max(10000000), z.literal(""), z.null()]).transform((v) => (v === "" || v === null ? null : v)).default(null);
export const expCatZ = z.object({
  name: z.string().trim().min(2, "Name is required").max(60),
  kind: z.enum(["actual", "per_km", "per_day"]),
  rate: optMoney, rateFoodProvided: optMoney, rateFoodNotProvided: optMoney,
  dailyLimit: optMoney, monthlyLimit: optMoney, receiptAbove: optMoney,
  receiptHard: z.boolean().default(false), needsReason: z.boolean().default(false), needsRoute: z.boolean().default(false),
  taxTreatment: z.enum(["reimbursement", "taxable_allowance"]),
  active: z.boolean().default(true),
});

// Payout calendar (Phase 4b)
export const scheduleZ = z.object({
  name: z.string().trim().min(2, "Give the schedule a name").max(60),
  sources: z.array(z.enum(["salary", "expense", "reimbursement", "loan"])).min(1, "Pick what this schedule pays"),
  freq: z.enum(["monthly", "weekly", "fortnightly"]),
  days: z.array(z.coerce.number().int().min(1).max(31)).max(10).optional(),
  weekday: z.coerce.number().int().min(0).max(6).optional(),
  anchor: realDayZ().optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time as HH:MM, for example 10:00"),
  cutoffDays: z.coerce.number().int().min(0).max(30),
  remindDays: z.coerce.number().int().min(0).max(30),
  scope: z.enum(["all", "branch", "dept", "people"]).default("all"),
  scopeIds: z.array(z.string().trim().min(1).max(60)).max(500).optional(),
  active: z.boolean().default(true),
});

// Bank file formats (Phase 4c / 4d)
const colName = z.string().trim().max(80);
export const bankTplZ = z.object({
  name: z.string().trim().min(2, "Give the format a name").max(60), bank: z.string().trim().max(60).optional(),
  format: z.enum(["xlsx", "csv", "txt"]), delimiter: z.enum([",", ";", "|", "\t"]).optional(), header: z.boolean().default(true), isDefault: z.boolean().optional(),
  columns: z.array(z.object({ header: colName.min(1), field: z.string().max(20), value: z.string().trim().max(80).optional() })).min(2).max(60),
  resp: z.object({ ref: colName.optional(), acc: colName.optional(), amount: colName.optional(), status: colName.optional(), utr: colName.optional(), reason: colName.optional(), date: colName.optional(),
    okWords: z.array(z.string().trim().min(1).max(30)).max(12).optional() }).optional(),
});
export const tplApproveZ = z.object({ seen: z.string().trim().min(10).max(40) });
