---
name: payroll-rules
description: Use when editing payroll, payslip, PF, ESIC, professional tax, TDS, gratuity or pay-period code in Layerix.
---

# Payroll rules for Layerix

- Store money as integer paise. Never use floats for amounts. Round once, at the end of each line.
- Statutory rates, ceilings and slabs (PF, ESIC, PT, LWF, EPFO admin, EDLI) live in data tables with an effective date. Never hardcode them in functions.
- State professional tax comes from `Branch.state`, not from a company-wide setting.
- Payslips are per pay period. Fields: `periodStart`, `periodEnd`, `payGroupId`. Unique index: `uid + periodStart`. Do not assume one slip per month.
- PF, ESIC, PT and TDS are assessed per calendar month. When pay is weekly or every 15 days, total the month's slips first, then apply ceilings and limits.
- Basic pay should be at least 50% of total remuneration. Warn or block as the company policy says.
- Every change in `lib/payroll.ts` or `lib/payservice.ts` needs a test with a fixed expected payslip.
- Statutory values are unconfirmed until the CA signs off. Mark any new rule `// CA-CONFIRM`.
- Never edit a locked month. Corrections go in the next period as arrears.
- Never log or email PAN or bank account numbers. Mask them in logs and exports.
