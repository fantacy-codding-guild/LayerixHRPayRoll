import { RE, emailZ } from "./validate.ts";
import { positionFromText, positionInfo } from "./positionkinds.ts";

export type Raw = Record<string, unknown>;
export const str = (r: Raw, k: string) => String(r[k] ?? "").trim();
const digits = (s: string) => s.replace(/[\s-]/g, "");

// "" = empty, null = invalid. Accepts YYYY-MM-DD and Indian DD/MM/YYYY (also - or . separators)
export function normDate(s: string): string | null {
  if (!s) return "";
  let y = "", m = "", d = "";
  let x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (x) [, y, m, d] = x;
  else if ((x = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [, d, m, y] = x;
  else return null;
  const t = new Date(Date.UTC(+y, +m - 1, +d));
  if (t.getUTCFullYear() !== +y || t.getUTCMonth() !== +m - 1 || t.getUTCDate() !== +d) return null;
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

// undefined = empty, null = invalid
export function num(s: string): number | null | undefined {
  if (!s) return undefined;
  const t = s.replace(/[₹,\s]|rs\.?/gi, "");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

export function bool(s: string): boolean | null | undefined {
  if (!s) return undefined;
  const t = s.toLowerCase();
  if (["y", "yes", "true", "1", "applicable"].includes(t)) return true;
  if (["n", "no", "false", "0", "na", "n/a", "not applicable"].includes(t)) return false;
  return null;
}

/** Clean one employee row. Only NON-EMPTY fields are returned, so missing data stays null in MongoDB. */
export function cleanEmp(r: Raw): { data?: Record<string, unknown>; error?: string } {
  const d: Record<string, unknown> = {};
  const err: string[] = [];

  const name = str(r, "name");
  if (name.length < 2) err.push("name is required");
  else d.name = name.slice(0, 80);

  const em = emailZ.safeParse(str(r, "email"));
  if (!em.success) err.push("a valid email is required (it is the login)");
  else d.email = em.data;

  for (const [k, max] of [["eid", 20], ["desig", 60], ["dept", 60], ["branch", 60], ["team", 60], ["mgr", 120], ["loc", 60], ["bank", 60], ["pfNo", 30], ["esicNo", 20]] as const) {
    const v = str(r, k);
    if (!v) continue;
    if (v.length > max) err.push(`${k} is too long (max ${max})`);
    else d[k] = v;
  }

  // who they are: a manager heads the unit named in their own row. Office roles see salaries or money, so a typing
  // mistake in a file must never hand one out: HR adds those one at a time.
  const pos = positionFromText(str(r, "posn"));
  if (pos === null) err.push("role must be Employee, Team lead, Department manager or Branch manager");
  else if (pos && positionInfo(pos).office) err.push(`${positionInfo(pos).label} can't be given from a file: leave Role empty here, then choose it on the person's page`);
  else if (pos) {
    d.posn = pos;
    const need = { team_lead: "team", dept_manager: "dept", branch_manager: "branch" }[pos as string];
    if (need && !str(r, need)) err.push(`a ${positionInfo(pos).label.toLowerCase()} needs the ${need === "dept" ? "department" : need} column filled`);
  }
  if (str(r, "team") && !str(r, "dept")) err.push("a team needs the department column filled");

  const g = str(r, "gender").toLowerCase();
  if (g) {
    const v = ({ m: "m", male: "m", man: "m", f: "f", female: "f", woman: "f", o: "o", other: "o" } as Record<string, string>)[g];
    if (v) d.gender = v;
    else err.push("gender must be Female, Male or Other");
  }

  const doj = normDate(str(r, "doj"));
  if (doj === null) err.push("date of joining: use DD/MM/YYYY or YYYY-MM-DD");
  else if (doj) d.doj = doj;

  const dob = normDate(str(r, "dob"));
  if (dob === null) err.push("date of birth: use DD/MM/YYYY or YYYY-MM-DD");
  else if (dob) d.dob = dob;

  const ph = digits(str(r, "phone")).replace(/^(\+?91|0)(?=\d{10}$)/, "");
  if (ph) RE.phone.test(ph) ? (d.phone = ph) : err.push("mobile must be a 10-digit Indian number");

  const pan = str(r, "pan").toUpperCase();
  if (pan) RE.pan.test(pan) ? (d.pan = pan) : err.push("invalid PAN");

  const aad = digits(str(r, "aadhaar4"));
  if (aad) {
    if (/^\d{12}$/.test(aad)) d.aadhaar4 = aad.slice(-4); // only last 4 are ever stored
    else if (/^\d{4}$/.test(aad)) d.aadhaar4 = aad;
    else err.push("Aadhaar must be 12 digits (last 4 are kept) or last 4 digits");
  }

  const uan = digits(str(r, "uan"));
  if (uan) RE.uan.test(uan) ? (d.uan = uan) : err.push("UAN must be 12 digits");

  const accRaw = str(r, "acc");
  if (accRaw) {
    const acc = digits(accRaw);
    if (/\d[eE]\+?\d+$/.test(acc)) err.push("account number looks like Excel scientific notation (e.g. 5.01E+13): format the column as Text and re-save the CSV");
    else if (/^\d{9,18}$/.test(acc)) d.acc = acc;
    else err.push("account number must be 9-18 digits");
  }

  const ifsc = str(r, "ifsc").toUpperCase();
  if (ifsc) RE.ifsc.test(ifsc) ? (d.ifsc = ifsc) : err.push("invalid IFSC");

  for (const k of ["gross", "basic", "hra", "ta", "sp"]) {
    const n = num(str(r, k));
    if (n === null) err.push(`${k} must be a number`);
    else if (n !== undefined) n > 10000000 ? err.push(`${k} is too large`) : (d[k] = n);
  }
  for (const k of ["pf", "esic"]) {
    const b = bool(str(r, k));
    if (b === null) err.push(`${k} must be Yes/No`);
    else if (b !== undefined) d[k] = b;
  }

  return err.length ? { error: err.join("; ") } : { data: d };
}
