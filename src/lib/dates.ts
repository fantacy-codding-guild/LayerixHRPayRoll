// All dates in the app are plain YYYY-MM-DD strings in Indian time, so there are no timezone surprises.
const pad = (n: number) => String(n).padStart(2, "0");
export const todayIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
export const nowTimeIST = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(11, 16);
export const monthOf = (d: string) => d.slice(0, 7);
export const dayOfWeek = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();
export const addDays = (d: string, n: number) => new Date(new Date(d + "T00:00:00Z").getTime() + n * 86400e3).toISOString().slice(0, 10);
export const eachDay = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };
export const monthDays = (m: string) => { const [y, mo] = m.split("-").map(Number); const n = new Date(Date.UTC(y, mo, 0)).getUTCDate(); return Array.from({ length: n }, (_, i) => `${m}-${pad(i + 1)}`); };
export const addMonths = (m: string, n: number) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7); };
export const monthsBetween = (a: string, b: string) => { const [y1, m1] = a.split("-").map(Number); const [y2, m2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1); };
/** A real calendar day: "2026-02-29" (not a leap year), "2026-02-30" and "2026-04-31" are refused. JavaScript would quietly
 *  roll them into March / May, so the parsed date must give back the same text. */
export const isDate = (s: unknown): s is string => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = new Date(s + "T00:00:00Z");
  return !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
};
export const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const fyOf = (m: string) => { const [y, mo] = m.split("-").map(Number); const s = mo >= 4 ? y : y - 1; return `${s}-${pad((s + 1) % 100)}`; }; // "2026-27"
export const fyStartMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return `${mo >= 4 ? y : y - 1}-04`; };
