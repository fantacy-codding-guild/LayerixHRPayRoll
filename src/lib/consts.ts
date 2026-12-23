export const REIMB_CATS = ["Travel", "Food and meals", "Fuel", "Phone and internet", "Client entertainment", "Office supplies", "Training", "Other"];
export const HELP_CATS = ["Payslip query", "Leave or attendance", "Reimbursement or loan", "Personal details", "IT or access", "Other"];
/** Types Finance pays out. */
export const PAYABLE_TYPES = ["reimb", "loan", "exp"];
/** What to pay: an expense claim pays the approved amount (lines may have been reduced), the rest the requested amount. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const payAmount = (r: any): number => (r.ty === "exp" ? r.d?.apAmt ?? 0 : r.d?.amt ?? 0);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const payDetail = (r: any): string => r.ty === "exp" ? `Expense claim, ${r.d?.lines?.length ?? 0} line(s) ${r.d?.from ?? ""} to ${r.d?.to ?? ""}` : r.ty === "reimb" ? `${r.d.cat}${r.d.billNo ? `, bill ${r.d.billNo}` : ""}` : `${r.d.kind}, ${r.d.months} month(s)`;
export const TYPE_LABEL: Record<string, string> = { leave: "Leave", reimb: "Reimbursement", loan: "Loan / advance", help: "Help desk", exp: "Expense claim", att: "Attendance" };
/** What an attendance mark means. */
export const ATT_LABEL: Record<string, string> = { P: "Present", WFH: "Work from home", CS: "Client site", HD: "Half day", A: "Absent" };
