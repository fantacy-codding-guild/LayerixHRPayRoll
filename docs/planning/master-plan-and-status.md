# Layerix HR & Payroll: Master Plan, Current Status and Feature-to-Phase Map

**Date:** 22 December 2026
**Replaces:** the status sections of `docs/planning/gap-analysis-and-phased-plan.md`. That file keeps the full gap analysis and the Spec error list. This file is the one to work from.

## 0. How to read this file

| Tag | Meaning |
|---|---|
| **[Certain]** | Read from your code or documents in this conversation, or a stable rule. |
| **[Likely]** | Strong inference, or a rule that changed recently. Verify before relying on it. |
| **[Guessing]** | Estimate or assumption. |

**Status words:** `DONE (reported)` means you told me it is finished and I have **not** seen the code. `NEXT` means it is the next phase to build. `NOT STARTED`.

**Legal warning:** statutory items are [Likely] at best. Confirm with a CA or labour-law consultant. Section 9 lists what to confirm.

---

## 1. Where you are now

| Phase | What | Status | Verified? |
|---|---|---|---|
| 0 | Safety fixes: soft delete, audit log kept, two-step login, someone other than the batch creator marks it paid, masked backup, security headers | DONE | Yes, 21 Dec 2026: `npm run e2e:phase0` 50/50. Open: HR (Radha) has not enrolled two-step login yet. |
| 1 | Branches, departments, teams, roles and access rules | DONE | Yes, 21 Dec 2026: `npm run e2e:org` 44/44. Migration not yet applied to the live database. |
| 2 | Approval rules, handing off approvals while away, auto-escalation | DONE | Yes, 21 Dec 2026: `npm run e2e:approvals` 35/35. `CRON_SECRET` and schedule not yet set. |
| 3 | Expense claims, receipts, line-by-line approval, team spend | DONE | Yes, 21 Dec 2026: `npm run e2e:expenses` 46/46. |
| **4** | **Payables ledger, payout calendar, reminders, bank files, settlement, pay groups** | **DONE (built and tested); 4c/4d still to confirm with your bank's real files** | Verified 21 Dec 2026: `npm run e2e:payouts` 52/52 (calendar, pay groups, cut-off, reminders, bank format mapping, 5-minute bank-file link, result-file upload, settled-till, two-person release above a limit), `e2e:payables` 63/63, phase0 52/52, org 45/45, approvals 35/35, expenses 47/47, storage 26/26; unit tests 66/66. Open: upload your bank's real blank bulk file and result file under Bank file formats, and run one test batch through the bank's test upload. Set `CRON_SECRET` and call `/api/cron/payouts` hourly. |
| 5 | Payroll depth and statutory (PT, LWF, F&F, revisions, **weekly / 15-day pay periods**), employee documents | DONE: F18 pre-payroll check, F19 state PT, LWF, EPFO admin / EDLI, ESIC half-year rule, F20 revisions and arrears, F21 full and final settlement, F23 bonus / gratuity / overtime, F24 TDS challans and 24Q data, F25 weekly and twice-monthly pay periods, F30 employee documents. Not built: leave accrual, perquisites, 12BB proof linking. | Verified 22 Dec 2026: `e2e:phase5` 63/63, `e2e:pt` 22/22, unit tests 90/90. Open: run `npm run migrate:periods -- --apply` once on the live database before anyone is paid weekly or twice a month; CA to confirm LWF rates (not from your guide). |
| 6 | Monthly workflow from branch HR to Finance | DONE: F26 branch-scoped payroll, Submit to Finance (pre-payroll check first, payslips frozen), Finance confirm (publishes, salaries enter the ledger) / return with reason / reopen before payment, email with totals and a link, branch HR told on confirm / return / paid. Switch: Settings > Finance confirms payroll. | Verified 22 Dec 2026: `e2e:phase6` 50/50; regression phase0 52/52, org 45/45, approvals 35/35, expenses 47/47, payables 64/64, payouts 63/63, storage 26/26, pt 22/22, phase5 63/63. |
| 7 | Multi-company SaaS (signup, billing, per-company keys) | BUILT except 7.7: tenancy suite (every route attacked from another company), shared rate limit, email-verified signup with CAPTCHA (bound to the signing-up browser), per-company data keys (`migrate:keys`, off until `COMPANY_KEYS=on` or `--apply`), branding (logo, colour), server-side seat counts and monthly usage, platform console with operator log, suspend and legal hold, company export and 30-day deletion. **7.7 GST invoices and payment gateway waiting on: gateway choice, prices, seller legal name / GSTIN / address.** | Verified 22 Dec 2026: `e2e:phase7` 91/91, `e2e:tenancy` (every route from another company) passes, unit tests pass. |
| 8 | Mobile app, biometric devices, scale | BUILT. The Android app for employees and managers is the separate Expo project `LayerixMobile` (v0.1.0); phone sign-in is refused for HR, Finance and admin accounts (they use the website). Server side: mobile tokens (15-minute access, rotating refresh with reuse detection, per-device sign-out within seconds), FCM push on payslip / request decision / announcement, GPS check-in (consent notice, ~11 m rounding, retention purge, mock / accuracy / clock / jump checks; also from a phone browser), biometric webhook (per-company keys, idempotent events, 7-day replay window, manual days kept), `/api/health`, standalone Docker image, Kubernetes manifests and CronJobs. No Redis needed: limits and revocation are shared through MongoDB. | Verified 22 Dec 2026: `e2e:phase8` 73/73 (with the employee-only phone sign-in checks), unit tests pass. Released as v0.8.0; phone app restriction in v0.10.1. |
| 9 | Launch hardening and beta | BUILT (the parts that are code): error monitoring (JSON logs with a ref code shown to the user, scrubbed alerts to a chat webhook, throttled), required two-step login for HR / Finance / owner (gate 5), CI on every push (types, lint, unit tests, dependency audit, every e2e suite on a throwaway MongoDB), read-only restore check (`npm run restore:check`), restorable company export (Extended JSON), date tests (IST midnight, 31 March), runbooks (`docs/runbooks.md`), lint clean. **Still to do by people:** penetration test, restore drill on the paid Atlas tier, beta with two or three friendly companies, CA sign-off. | Verified 22 Dec 2026 in the full test run (`docs/TEST-REPORT.md`): all 13 suites and 121 unit tests pass. Released as v0.9.0; tested release v0.10.0. |

**[Certain] Open issue:** you also reported an error earlier without including its text. Phase 4 should not start until that error is fixed, because the ledger will depend on the base you built in Phases 0 to 3.

---

## 2. Prove Phases 0 to 3 before building Phase 4

[Certain] "Done" means these checks pass. If any fails, fix it before Phase 4.

| Phase | Check | Pass condition |
|---|---|---|
| 0 | Delete an employee | Payslips, requests and attendance still exist, and the record shows `deletedAt`. |
| 0 | Two users batch the same item at the same time | Exactly one succeeds. |
| 0 | Batch creator marks their own batch paid | "Not allowed". |
| 0 | Start the app with `JWT_SECRET` removed | It refuses to start. |
| 0 | Audit rows older than 400 days | Still exist. |
| 0 | HR login after two-step login was added | Works, and MFA is enrolled. |
| 1 | Branch manager calls the employees API for another branch | Denied (test the API, not only the screen). |
| 1 | Rename a branch | No employee loses their branch. |
| 1 | Create a custom role with a scope, assign it | The user sees only that scope. |
| 2 | Change an employee's manager after they submit a request | The existing request keeps its original approvers. |
| 2 | Two approvers click Approve together | One decision and one clear error. |
| 2 | A manager submits their own claim | It goes one level up, never to themselves. |
| 3 | Employee edits a computed bike amount | Rejected by the server. |
| 3 | A TL approves ₹800 of a ₹1,000 line | The approved amount is ₹800. |
| 3 | Branch manager opens team spend | Sees their own branch only. |
| 3 | Same bill number used by another employee | Flagged. |

---

## 3. All requirements, and the phase where each is built

| Req | Requirement | Phase | State |
|---|---|---|---|
| R1 | Create new roles | 1 | DONE (reported) |
| R2 | Multiple branches, a main branch, multiple departments | 1 | DONE (reported) |
| R3 | Heads: department manager / TL, branch manager / TL, main-branch manager / TL | 1 | DONE (reported) |
| R4 | Who reports to whom | 1, 2 | DONE (reported) |
| R5 | Managers see their team's extra expenditure (travel, food, DA) | 3 | DONE (reported) |
| R6 | Employees add their own expenditures | 3 | DONE (reported) |
| R7 | TL or manager cross-checks each expenditure | 2, 3 | DONE (reported) |
| R8 | HR sets reminders for salary and reimbursement settlement dates | **4** | NEXT |
| R9 | Upload the bank's NEFT Excel format, choose NEFT or another mode | **4** | NEXT |
| R10 | Download the filled data, upload the result after payment | **4** | NEXT |
| R11 | Show that settled payments are already done, then start the next cycle | **4** | NEXT |
| R12 | Pick a from–to range: settled, remaining, upcoming | **4** | NEXT |
| R13 | Salary on different cycles: weekly, every 15 days, or monthly on the salary day, set by HR or Finance | **4 (payout side), 5 (payroll engine)** | NEXT / NOT STARTED |
| R14 | Reminders and reports follow each pay cycle | **4** | NEXT |

---

## 4. Every new feature and the stage it is added

| # | Feature | Phase | Item |
|---|---|---|---|
| F1 | `Payable` ledger with a status per line (approved, batched, released, paid, failed, held, cancelled) | 4 | 4a DONE |
| F2 | Approved expenses, loans and advances create payables automatically | 4 | 4a DONE |
| F3 | Salary flows into the ledger, `Payslip.paid` becomes derived | 4 | 4a DONE |
| F4 | Payout calendar per source (dates, cut-off day) | 4 | 4b DONE |
| F5 | Scheduler route (`/api/cron/*`) and reminder emails to HR and Finance | 4 | 4b DONE |
| F6 | Dashboard banner "Next payout 20 Jan: 14 items, ₹86,400" | 4 | 4b DONE |
| F7 | Pay groups: weekly (weekday), every 15 days (anchor or 1st and 16th), monthly (salary day), with a lag in days, by branch, department or hand-picked people | 4 | 4b DONE |
| F8 | Reminders and dashboard dates per pay group | 4 | 4b DONE |
| F9 | Bank template upload and column mapping | 4 | 4c DONE |
| F10 | Payment mode per line (NEFT, IMPS, RTGS, UPI, cheque) | 4 | 4c DONE |
| F11 | Download of the filled bank file through an authenticated, expiring link | 4 | 4c DONE |
| F12 | Bank response upload and matching (by `lineRef`, else account + amount) with a UTR per line | 4 | 4d DONE |
| F13 | Failed lines return to approved with a reason. Unmatched lines go to a manual list | 4 | 4d DONE |
| F14 | A paid line can never join another batch | 4 | 4d DONE |
| F15 | Release step by a second person, a second approval above a set amount | 4 | 4d DONE |
| F16 | Settled-till view with four buckets (paid, pending, upcoming, in approval), failed lines and a per-batch reconciliation | 4 | 4e DONE |
| F17 | "Already settled till DD-MMM" marker, filterable by pay group | 4 | 4e DONE |
| F18 | Pre-payroll error guard (blockers and warnings) | 5 | BUILT |
| F19 | State professional tax as data tables, Labour Welfare Fund | 5 | PT BUILT (slabs from your FY 2026-27 guide, CA to confirm); LWF next |
| F20 | Salary revision history, arrears | 5 | |
| F21 | Full and final settlement and PDF | 5 | |
| F22 | EPFO admin and EDLI as separate rates, ESIC half-yearly rule | 5 | |
| F23 | Bonus, gratuity provision, overtime, leave accrual, perquisites | 5 | |
| F24 | TDS challan ledger, Form 24Q data pack, Form 12BB proofs | 5 | |
| F25 | **Pay periods in payroll (weekly and 15-day payslips)** | **5** | item 12 |
| F30 | Employee documents: checklist, employee uploads verified by HR, Finance view (not confidential), filed as employees/<Emp ID>/<kind>/ in your SharePoint, NAS or bucket; Finance can set up document storage | 5 | BUILT |
| F26 | Branch HR submits to Finance, Finance confirms, branch HR is notified | 6 | BUILT |
| F27 | Open signup, per-company keys, billing, GST invoices, super-admin | 7 | |
| F28 | Bearer-token auth, push tokens, GPS check-in with consent, biometric webhook, Redis, health route | 8 | |
| F29 | Tests, CI, monitoring, penetration test, restore drill, beta | 9 | |

---

## 5. Backfill: small changes needed in the finished phases

[Guessing] I have not seen your Phase 0 to 3 code, so check each item and skip it if it already exists. Doing these now is cheaper than editing Phase 4 later.

| Phase | Check or add | Why |
|---|---|---|
| 1 | Permissions `payable.view`, `payment.prepare`, `payment.release` and `payroll.schedule` exist and are seeded to HR and Finance | Phase 4 screens need them. |
| 1 | `User.payGroupId` (optional ObjectId, empty for now) | Avoids a migration inside Phase 4. |
| 1 | `Branch.state` exists and is required | Phase 5 state professional tax reads it. |
| 1 | A Finance role scoped to a branch can be created | Needed by Phase 6. |
| 2 | An approval "final step completed" hook or event | Phase 4 creates the `Payable` there. Without it you will patch every approval path separately. |
| 3 | Each expense line stores `claimedAmount`, `approvedAmount`, `approvedBy`, `approvedAt` | [Certain] The ledger must receive the approved amount, not the claimed one. |
| 3 | Category `taxTreatment` stored on the line (`reimbursement` or `taxable_allowance`) | Phase 4 sends reimbursements to the ledger and sends taxable allowances to payroll instead. Needs CA input. |
| 3 | Receipts held in object storage with signed URLs | Retention and 8-year records. |
| 0 | Batch maker-checker uses the same permission names (`payment.prepare`, `payment.release`) | The old batch route is replaced by the ledger in Phase 4. Keep one permission set. |

---

## 6. Phase 4 in detail (NEXT)

### 6.1 Models

```text
Payable {
  cid, uid, source: expense|loan|advance|salary|fnf|bonus, sourceId,
  amount, dueDate, payGroupId?,
  status: approved|batched|released|paid|failed|held|cancelled,
  mode: NEFT|IMPS|RTGS|UPI|cheque,
  batchId, lineRef, utr, paidOn, failReason, createdBy, releasedBy
}
PayoutSchedule { cid, source, dates: [dayOfMonth] , cutoffDay, reminderDaysBefore, notify: [userId|role] }
PayGroup       { cid, name, frequency: weekly|fortnightly|semi_monthly|monthly,
                 weekday?, anchorDate?, days?: [1,16], salaryDay?, lagDays,
                 scope: branch|dept|list, scopeIds, active }
BankTemplate   { cid, bank, mode, columns: [{ header, field }], format: xlsx|csv|txt }
Batch          { ..., templateId, mode, status: draft|released|settled }
```

### 6.2 Build order inside Phase 4

| Step | Delivers | Needs | Done when |
|---|---|---|---|
| 4a | `Payable` ledger, auto-creation from approvals, salary into the ledger | Hook from Phase 2 | Every approved item shows as a payable with the correct approved amount. |
| 4b | Payout calendar, pay groups, scheduler, reminders, dashboard banner | 4a | A reminder arrives N days before a group's payout date. |
| 4c | Bank template mapping, mode per line, filled-file download link | 4a | The generated file opens in the bank's portal test upload. |
| 4d | Response upload, matching, UTR, failure handling, release step, no re-batching | 4c | A real result file marks lines paid, failed and unmatched correctly. |
| 4e | Settled-till view, four buckets, reconciliation, pay-group filter | 4d | Totals of the four buckets equal all approved items in the range. |

### 6.3 Rules to build in

- **Cut-off:** items approved before the cut-off join the next payout of their group. Items after it wait for the following one.
- **Re-batch protection:** only `approved` lines can be batched. Batching moves lines to `batched` inside a MongoDB transaction.
- **Maker-checker:** the person who prepares a batch cannot release it. Releasing needs `payment.release`. [Certain] Settlement is by bank-response upload. A manual "mark paid" exists only with a reason and a second approver.
- **No bank details in email:** reminders and notices carry totals and a link, never account numbers or an attachment.
- **Failed lines:** the line returns to `approved`, keeps its failure reason and appears in the next batch of its group.
- **Salary and reimbursements together or apart:** a batch is created per source and pay group by default. HR can merge them.
- **Audit:** every status change is recorded with the person and time.

### 6.4 Acceptance checks for Phase 4

1. Upload a real bank result file: matched lines become paid with UTR, a failed line returns to pending, an unknown line lands in the manual list.
2. A paid line cannot be batched again, even through the API.
3. Select 1 Jan to 31 Jan: the four buckets add up to all approved items in that range.
4. HR receives a reminder email three days before a payout date, for each pay group separately.
5. The batch creator cannot release the batch.
6. A weekly group shows a payout every week and a monthly group shows one on its salary day, in the same calendar.
7. Two users batching the same payable: one succeeds.

### 6.5 What I need before 4c and 4d

[Guessing] Bank formats differ, so do not build the template mapping without these:
- One real bulk-upload file from your bank (the blank format).
- One real result or return file from your bank.
- The names of the bank(s) and modes (NEFT, IMPS, RTGS) you use.

---

## 7. Phase 5 in detail (NOT STARTED)

| # | Work |
|---|---|
| 1 | Pre-payroll error guard: missing bank details, duplicate account (with an override reason), exited employee overrun, negative net, net variance over 20%, missing UAN or PAN, basic under 50% of gross. |
| 2 | State professional tax as data tables, per state and effective date, with the February rule. Manual override is logged. |
| 3 | Labour Welfare Fund by state. |
| 4 | Wage-definition check (basic at least 50% of total remuneration), warn or block by company policy. |
| 5 | Salary revision history (effective-dated) and arrears. |
| 6 | Full and final settlement: pro-rata salary, leave encashment, loan and notice recovery, gratuity if eligible, PDF statement. |
| 7 | EPFO admin and EDLI as separate rates. |
| 8 | ESIC half-yearly contribution-period rule. |
| 9 | Statutory bonus, gratuity provision, overtime, leave accrual and carry-forward. |
| 10 | Perquisite valuation for concessional loans. |
| 11 | TDS challan ledger, Form 24Q data pack, previous-employer income, Form 12BB proofs. |
| **12** | **Pay periods (weekly, 15-day, monthly).** See 7.1. |

### 7.1 Pay periods (R13), the largest change

- `Payslip` moves from one per month to one per pay period: add `periodStart`, `periodEnd`, `payGroupId`, and change the unique index from `uid + m` to `uid + periodStart`. [Certain] Today the index is `uid + m`, so this needs a reversible migration of existing monthly payslips.
- Weekly and 15-day slips prorate monthly salary by days in the period. Attendance, leave and LOP count inside the period only.
- [Likely] PF, ESIC, professional tax and TDS are still assessed per calendar month even when pay is weekly. The ECR, ESIC and PT returns must total a month's slips, and the PF ceiling and the ESIC wage limit apply to the month's total. Your CA must confirm this.
- Loan EMIs and advances need a rule for which period deducts them (default: the last period of the month).
- Month locking must handle a period that crosses a month end.
- Reports (register, PF, ECR, ESIC, PT, TDS) aggregate by month across pay groups. A new "register by pay group" is added.
- Changing an employee's pay group in the middle of a month must not create overlapping or missing periods.
- [Likely] A wage period cannot be longer than one month under the wage codes, so weekly, 15-day and monthly are all within the limit. Confirm each cycle's payment deadline.

**Recommendation:** ship the payout-side pay groups in Phase 4 first. They already cover reimbursements on any cycle. Build item 12 only if you really have salaried staff paid weekly or every 15 days.

---

## 8. Phases 6 to 9

| Phase | Contents | Gate to start |
|---|---|---|
| 6 | `finSubmitted` fields. Submit to Finance runs the error guard first. Finance notice has totals and a download link, not an attachment. Settlement by bank-response upload. Confirmation to branch HR. Branch scoping uses the Phase 1 permissions. | Phase 4 and 5 items 1 to 4 done. |
| 7 | Open signup with verification and CAPTCHA, shared rate limit, tenant isolation helper and cross-company tests on every route, per-company data keys, branding, billing with server-side seat counts, GST invoices, super-admin with audit trail, data export and deletion, paid database tier with backups. | Section 10 gates all green. |
| 8 | Bearer tokens and revocation, push tokens, GPS check-in with consent and retention limit, biometric webhook with idempotency, Redis for rate limits and sessions, health route, container setup. | Phase 7. |
| 9 | Unit tests (payroll maths, PT, gratuity, bonus), golden payslips, permission matrix, concurrency and bank-import tests, date tests (IST midnight, 31 March), CI, monitoring, penetration test, restore drill, beta with two or three friendly customers, runbooks. | Phase 8. |

Effort figures from the earlier file still apply: [Guessing] about 31 to 44 weeks in total for one developer, with Phase 4 at 4 to 6 weeks and Phase 5 at 4 to 6 weeks, longer if item 12 is included.

---

## 9. Items for your CA or labour-law consultant

1. Which labour-code provisions apply to your headcount and states.
2. The 50% wage rule and its effect on PF and gratuity.
3. Current professional tax and Labour Welfare Fund slabs for each state.
4. EPFO admin and EDLI rates.
5. ESIC half-yearly handling.
6. Tax treatment of bike-km, daily allowance and material claims (decides whether each category goes to the ledger or to payroll).
7. Perquisite valuation for loans.
8. Gratuity eligibility for your staff types.
9. How PF, ESIC, PT and TDS are assessed for weekly and 15-day pay.
10. Payment deadlines for each pay cycle.
11. Required registers and forms, and record retention periods.
12. TDS challan, 24Q and Form 130 timelines.
13. DPDP consent, notice and breach-reporting wording.
14. GST treatment and invoicing for your SaaS.

---

## 10. Gates before opening public signup (Phase 7)

1. Phases 0 to 4 are used by Layerix itself for at least two payroll cycles.
2. The cross-company test suite passes on every route.
3. Per-company keys are live and a restore drill is done.
4. A paid database tier with point-in-time backup.
5. MFA is enforced for HR and Finance.
6. Audit retention, soft delete and legal hold are in place.
7. The CA has signed off on PF, ESIC, PT, TDS and expense tax treatment.
8. A shared rate limit and abuse controls are live.

---

## 11. Open decisions

1. Which employees would be on weekly or 15-day pay: all, or only some groups?
2. The approval chains you actually use, written as "X approves, then Y approves above ₹N".
3. Which states do your branches sit in?
4. Which bank(s) do you pay from, and can you share a sample upload file and a sample result file?
5. Is daily allowance a fixed allowance or a reimbursement with proof?
6. Should salary enter the ledger in Phase 4 (recommended) or later?
