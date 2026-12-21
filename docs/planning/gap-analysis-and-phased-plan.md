# Layerix HR & Payroll: Spec vs Requirements Gap Analysis and Phase-Wise Plan

**Inputs compared**
1. Your requirements (from this conversation).
2. `saas_product_engineering_specification.md` v3.0 (the "Spec").
3. The current codebase (`fantacy-codding-guild-layerixhrpayroll`).

**Date:** 21 December 2026.

## 0. How to read this file

| Tag | Meaning |
|---|---|
| **[Certain]** | Read from your code or the Spec, or a stable rule. |
| **[Likely]** | Strong inference, or a rule that changed recently. Verify before relying on it. |
| **[Guessing]** | Estimate or assumption. |

**Status words:** `COVERED` (Spec fully handles it), `PARTIAL`, `MISSING` (Spec does not mention it), `WRONG` (Spec conflicts with your requirement or with the law).

**Legal warning:** statutory items are [Likely] at best. Confirm with a CA or labour-law consultant before building rules from them. Section 11 lists what to verify.

---

## 1. Your requirements, restated as testable statements

| # | Requirement (your words, simplified) |
|---|---|
| R1 | Create new roles, not just a fixed list. |
| R2 | Create multiple branches (including a **main branch**) and multiple departments. |
| R3 | Each unit has a head: department manager / TL, branch manager / TL, main-branch manager / TL. |
| R4 | Define **who reports to whom**. |
| R5 | Managers and branch managers can **see their team's employees' extra expenditure** (travel, food, daily allowance). |
| R6 | Employees **add their own expenditures** according to what they spent. |
| R7 | Every expenditure is **cross-checked by the TL or manager** of that employee. |
| R8 | HR can set **reminders** for salary and reimbursement **settlement dates**. |
| R9 | HR/finance can **upload an Excel in NEFT format**, then pick the payment mode (NEFT or other) per bank. |
| R10 | HR/finance can **download the filled data** and **upload the result** once the payment is settled. |
| R11 | After settlement, the system shows HR/finance that those payments are **already done** and a **new payment cycle starts**. |
| R12 | HR can select **a date range (from–to)** and see what is settled, what remains, and what is **upcoming**. |

---

## 2. Traceability matrix: requirement vs Spec vs gap

| Req | Spec section | Status | What the Spec does | What is still missing |
|---|---|---|---|---|
| R1 custom roles | 2.2.1 | **PARTIAL / WRONG** | Adds two fixed enum values (`branch_hr`, `finance`). | [Certain] Still a hardcoded enum. No role builder, no permission list, no scope. This is not "new roles". |
| R2 branches, main branch | 2.2.1 | **PARTIAL** | Branch objects with `state`, `code`, `address`. | No `isMain` flag, no branch head. **Departments are not touched at all** (still strings). No department-to-branch link. |
| R3 heads / TL | none | **MISSING** | Nothing. | No Team entity, no TL, no department manager, no branch manager, no main-branch manager. |
| R4 reporting lines | none | **MISSING** | `User.mgr` already exists in code. | No chain across levels (TL → dept → branch → main). No approver snapshot. No delegation. |
| R5 managers see team expenses | 2.3 | **MISSING** | Expense lines are designed well. | No team-spend view by person, category and month. No scope check by branch or department. |
| R6 employee adds expenditures | 2.3 | **COVERED (strong)** | Itemised travel, DA and material lines, computed amounts, receipts. | Draft/daily entry vs submitted report is not defined. No category-limits engine beyond a few rates. |
| R7 TL/manager cross-check | 3.2 | **PARTIAL** | Duplicate and tamper checks. Self-approval block. | No multi-level chain. **No per-line partial approval** (approve ₹800 of ₹1,000). No auto flags shown to the approver. |
| R8 HR reminders | none | **MISSING** | Nothing. | No payout calendar, no cut-off dates, no scheduler or cron, no reminder emails, no dashboard banner. |
| R9 NEFT template upload and mode | 2.4.1 | **PARTIAL** | Export presets (Universal, HDFC, ICICI, SBI, Axis, Kotak). | [Certain] Hardcoded presets, not user-mapped templates. [Guessing] Preset layouts will drift from the banks' real formats. No upload of the bank's own template. No mode per line. |
| R10 download and upload result | 2.2.2 | **PARTIAL** | Finance clicks "Mark credited". | **No bank response upload.** No per-line UTR. No failed/returned handling. Marking credited is a human click, not bank proof. |
| R11 settled flag and next cycle | none | **MISSING** | None. | No payables ledger. No status per payout line. No "already settled, never re-batch" guard. |
| R12 from–to view | none | **MISSING** | None. | No Paid / Pending / Upcoming / In-approval buckets for a chosen range. |

**Summary:** of 12 requirements, the Spec fully covers **1**, partially covers **5**, and misses **6**. [Certain] The six missing ones are exactly the org structure, approvals, reminders and settlement ledger.

---

## 3. What the Spec adds that you did not ask for (and whether it helps)

| Spec item | Value now | Comment |
|---|---|---|
| SaaS billing, subscription, super-admin console | Low until the core product works | Revenue feature, not an HR feature. Sequence it late (Phase 7). |
| Open signup | **Risky now** | See section 4, SPEC-1. |
| Tenant branding (logo, colour) | Medium | Cheap. Safe to do in Phase 7. |
| Pre-payroll error guard | **High** | Prevents real payroll mistakes. Keep and extend (Phase 5). |
| State professional-tax engine | **High** | Fixes a real compliance gap (PRL-4 in the earlier report). |
| F&F settlement | **High** | Needed by law timelines. |
| Biometric webhook | Medium | Field or factory customers only. |
| Mobile apps, FCM, GPS check-in | Medium | Large effort. Do after the web product is solid. |
| Docker / Kubernetes notes | Low now | Needed only when you scale beyond one instance. |
| Pricing tiers | Business decision | See SPEC-12. |

---

## 4. Errors and risks inside the Spec

These are things the Spec gets wrong, omits, or states with too much confidence.

| ID | Problem | Why it matters | Fix | Sev |
|---|---|---|---|---|
| SPEC-1 | Removes the signup lock (`estimatedDocumentCount() > 0`) and opens signup to anyone. The code already has `ALLOW_MORE_COMPANIES`. | [Certain] You would be hosting strangers' PAN and bank data before tenant isolation has been tested, before per-tenant encryption keys exist, and with in-memory rate limits. | Keep the lock. Open signup only after Phase 7 gates pass (section 9). | P0 |
| SPEC-2 | One global `DATA_KEY` for all tenants (current code). Not mentioned. | [Certain] One leaked key exposes every company's PAN and bank data. | Per-tenant data keys wrapped by a master key (KMS). | P0 |
| SPEC-3 | Tenant isolation is assumed, not tested. | [Certain] Some routes fetch by `_id` first and check `cid` after (for example `slips/[id]/pdf`). One missed check leaks across companies. | Automated cross-tenant tests on every route. A `scoped(model, cid)` helper that forces `cid`. | P0 |
| SPEC-4 | "Mark credited" through `POST /api/payroll/bulk` by Finance. | [Certain] That route currently requires `hr`. [Certain] It also lets the same person who prepared the run mark it paid. Marking paid is not proof of payment. | Separate permission `payment.release`. Maker ≠ checker. Settlement by bank-response upload with UTR. | P0 |
| SPEC-5 | Emails an attachment with bank NEFT data to finance. | [Certain] Names, account numbers and IFSC travel through email. The current code already does this for batches. | Authenticated, expiring download links. Email contains only a link and totals. | P1 |
| SPEC-6 | Audit logs for 400 days is listed as a **Pro-tier feature**. | [Certain] Audit retention is a compliance need, not an upsell. The current TTL index deletes logs at 400 days. [Likely] Records must be kept for years. | Keep audit logs for all tiers, with configurable long retention. Remove the TTL. | P0 |
| SPEC-7 | Hard delete of employees and cascade deletes are not addressed. | [Certain] `DELETE /api/employees/[id]` removes payslips. | Soft delete with legal hold. | P0 |
| SPEC-8 | Pricing claims are marked **[Certain]** (Zoho free up to 10, ₹40–50 per extra employee, greytHR ₹45). | I cannot verify competitor prices. Prices change often. | Re-tag as [Guessing]. Check live pricing pages before publishing your price list. | P2 |
| SPEC-9 | "Missing PAN and gross > ₹25,000 triggers higher TDS under 206AA." | [Likely] The higher-rate rule applies to a missing PAN regardless of amount. The ₹25,000 cut-off looks invented. | Warn on any missing PAN. Confirm the rule with your CA. | P1 |
| SPEC-10 | Professional tax summary: Karnataka ₹200 at ≥ ₹25,000 and Maharashtra "₹200 (₹300 in Feb) if gross > ₹10,000". | [Likely] Karnataka also has a different February amount. [Likely] Maharashtra has more than one slab, with a lower slab for lower salaries and a different threshold for women. Slabs change. | Slab tables as data (per state, effective-dated), not code. Verify each state with its official notification. | P1 |
| SPEC-11 | Gratuity eligibility "≥ 4 years 240 days". | [Likely] Depends on whether the establishment has a 5-day or 6-day week, and fixed-term employees have a different rule under the new codes. A single constant is wrong. | Configurable rule and CA sign-off. | P1 |
| SPEC-12 | Gates compliance features by tier (e.g. State PT in Micro, F&F only in Pro). | [Likely] A free-tier customer who is missing F&F or audit logs is still legally exposed, and you carry the reputational risk. | Keep statutory features in every tier. Charge for convenience (apps, biometrics, integrations, support). | P1 |
| SPEC-13 | Duplicate bill detection is per employee only, for 90 days. | [Certain] The existing code checks across the company. Fraud usually crosses employees. | Company-wide, with the check window configurable. | P1 |
| SPEC-14 | `foodType: with_food / without_food` is ambiguous. | "With food" could mean the company provided food, or the employee ate. The higher rate (₹600) is for "without food", which is easy to misread. | Rename to `food_provided` / `food_not_provided`. Define the rate meaning in the policy screen. | P2 |
| SPEC-15 | DA and bike-km are paid as reimbursements, with no tax treatment. | [Likely] A fixed daily allowance and a per-km rate are not always the same as reimbursement against bills. | Category `taxTreatment` flag, signed off by your CA. | P0 |
| SPEC-16 | `billedSeats` is updated from the payment webhook. | Webhooks should confirm payment, not decide seat counts. | Compute seats server-side. Webhook only updates status. | P2 |
| SPEC-17 | No GST invoicing for your own SaaS billing. | [Likely] SaaS sold to Indian businesses carries GST. You need invoices, GSTIN capture and credit notes. | Add invoicing before charging. | P1 |
| SPEC-18 | Kubernetes notes say keep `replicas: 1`. MongoDB free tier (M0) is listed in earlier code comments. | [Certain] M0 has no backups, limited storage (512 MB) and limited connections. Not suitable for paying customers' payroll. | Paid Atlas tier with backups and point-in-time restore before launch. | P0 |
| SPEC-19 | GPS check-in in the Pro tier has no consent or privacy design. | [Likely] Location is personal data under the DPDP Act. Needs notice, consent and a retention limit. Fake-GPS is easy. | Add consent screen, store the minimum, retention limit. | P2 |
| SPEC-20 | No migration plan for existing data (`branches: [String]`, `User.branch: String`). | [Certain] Converting to objects without a migration orphans every employee's branch. | Scripted, reversible migration (Phase 1). | P1 |
| SPEC-21 | No test plan, no rollout plan, no phases. | The Spec is a feature list, not an execution plan. | This file. | P1 |

---

## 4a. What still needs to be added beyond the Spec (my earlier gaps still open)

[Certain] None of these appear in the Spec:
- Real role and permission model (R1).
- Department, Team and TL entities (R3).
- Approval policy engine with delegation and escalation (R4, R7).
- Payables ledger with per-line status (R11).
- Payout calendar, cut-offs and reminders (R8).
- Bank-template upload and mapping, bank-response import (R9, R10).
- Settled / pending / upcoming views by date range (R12).
- Salary revision history, arrears, LWF, bonus, leave accrual.
- Maker-checker and MFA.
- Soft delete, retention rules, encrypted backups.
- Tests, CI and monitoring.

---

## 5. Phase-wise plan

Effort numbers are [Guessing] for one experienced developer. Adjust to your team.

| Phase | Name | Effort | Depends on |
|---|---|---|---|
| 0 | Safety and compliance hotfixes | 1–2 weeks | none |
| 1 | Org foundation: branches, departments, teams, roles | 3–4 weeks | 0 |
| 2 | Approval engine and delegation | 2–3 weeks | 1 |
| 3 | Expenses: itemised claims, receipts, team spend view | 3–4 weeks | 1, 2 |
| 4 | Payables ledger, calendar, reminders, bank files, settlement | 4–6 weeks | 0, 2, 3 |
| 5 | Payroll depth and statutory (PT, LWF, F&F, revisions, guard) | 4–6 weeks | 1 |
| 6 | Branch HR → Finance monthly workflow | 1–2 weeks | 1, 4, 5 |
| 7 | Multi-tenant SaaS (signup, keys, billing, super-admin) | 4–5 weeks | 0–6 |
| 8 | Mobile, biometric, scale | 6–8 weeks | 7 |
| 9 | Launch hardening and beta | 3–4 weeks | all |

Rough total: **31–44 weeks** [Guessing]. Phases 0–4 deliver everything you listed (R1–R12).

---

### Phase 0: Safety and compliance hotfixes

**Goal:** stop data loss and money-handling risks before adding anything.

**Work**
1. Remove the audit TTL index (`models.ts` `auditSchema`). Archive instead.
2. Replace employee hard delete with soft delete (`deletedAt`, `deletedBy`, `reason`, `legalHold`). Payslips, requests and attendance stay.
3. Fail at startup if `JWT_SECRET`, `DATA_KEY`, `OTP_SECRET` are missing or `DATA_KEY` is not 64 hex characters.
4. Password-protect or encrypt the backup workbook. Mask PAN and account number by default, with a separate "full export" permission.
5. Batch creation inside a MongoDB transaction. Fix the double-batch race.
6. Maker-checker on batches: the creator cannot mark paid.
7. Login: return one generic message for non-activated and unknown accounts (stop enumeration).
8. MFA (TOTP) for `hr` and `finance` users, required before they can release payments.
9. Delete dead files: `api/slips/[id]/pdf/1.ts`, `hr/employees/import/1.tsx`, `components/1.tsx`.
10. Add security headers (CSP, frame-ancestors, HSTS) in `next.config.ts`.
11. Add `README` env variable list.
12. Re-enable Mongoose `versionKey` (optimistic concurrency) on money-related schemas.

**Acceptance criteria**
- Deleting an employee never removes a payslip.
- Two users batching the same item: exactly one succeeds.
- The batch creator receives "not allowed" when marking their own batch paid.
- App refuses to start with a missing secret.
- Audit rows older than 400 days still exist.

**Exit gate:** demo of all five checks above.

---

### Phase 1: Org foundation (R1, R2, R3, R4)

**New models**
```text
Branch      { cid, name, code, state, address, pincode, isMain, head: userId, active }
Department  { cid, name, code, branchId|null, head: userId, active }
Team        { cid, name, deptId, lead: userId, active }
Role        { cid, name, system: bool, perms: [string], defaultScope }
UserRole    { uid, roleId, scope: self|team|dept|branch|company, scopeId }
User        { ..., branchId, deptId, teamId, mgr }
```

**Seeded system roles:** HR Admin, MD/Owner, Finance, Main Branch Manager, Branch Manager, Department Manager, Team Lead, Employee. HR can create more.

**Permission strings (starter):** `employee.view`, `employee.edit`, `salary.view`, `attendance.view`, `attendance.fill`, `leave.approve`, `expense.submit`, `expense.approve`, `expense.view_team`, `payable.view`, `payment.prepare`, `payment.release`, `payroll.run`, `payroll.publish`, `report.statutory`, `settings.edit`, `role.manage`, `audit.view`.

**Work**
1. Create models and indexes. Add a `can(user, perm, target)` helper in `lib/permissions.ts`. Scope is enforced here, on the server.
2. Settings screens: Branches (with one marked **main**), Departments (linked to a branch), Teams, Roles (permission checklist, scope picker), Role assignment.
3. Replace `requireUser("hr")` calls one route at a time with `can(...)`. Keep HR behaviour identical by seeding HR with all permissions.
4. Replace `User.branch / dept` strings and `Company.branches / departments` string lists with IDs.
5. **Migration script** (reversible, dry-run mode):
   - Convert each distinct branch string into a `Branch` document; set `branchId` on matching users.
   - Same for departments.
   - Map existing `mscope: dept|branch` managers to `UserRole` rows.
   - Log users whose string matched nothing, for manual review.
6. Org chart and directory read the new reporting lines.
7. Edge-case handling: someone heading a team and a department; cross-branch reporting; deactivating a head (force reassignment).

**Acceptance criteria**
- HR creates "Area Supervisor" with a custom permission set and scope "branch", assigns it, and that user sees only their branch.
- A branch manager cannot read another branch's employees even by calling the API directly.
- Renaming a branch does not orphan any employee.
- Migration dry-run report shows zero unmatched users on your data, or a clear list.

**Exit gate:** permission-matrix test suite passes (every role × permission × scope, including cross-branch denial).

---

### Phase 2: Approval policy engine (R4, R7 foundation)

**Model**
```text
ApprovalPolicy { cid, type, minAmount, maxAmount, branchId?, deptId?, steps: [roleKey|"line_manager"|"team_lead"|"dept_manager"|"branch_manager"|"main_manager"|"hr"|"finance"] }
Delegation     { fromUid, toUid, fromDate, toDate, types }
```
Example policy:

| Type | Amount | Chain |
|---|---|---|
| Expense | up to ₹5,000 | TL → Dept manager |
| Expense | above ₹5,000 | TL → Dept manager → Branch manager → HR |
| Expense by a manager | any | start one level above the requester |
| Loan / advance | any | Dept manager → HR → Finance |
| Leave | any | TL → Dept manager |

**Work**
1. Resolve concrete approvers at creation and **snapshot** them on the request (`steps[].uid`).
2. Skip a step that resolves to the requester or has no holder. Escalate to the next level.
3. Delegation: an approver on leave hands off for a date range. Audited, never self-delegating into their own request.
4. Auto-escalate after N days (needs the scheduler from Phase 4, or a minimal cron added here).
5. Atomic decisions: update with `findOneAndUpdate` on `{ _id, "steps.$.st": "pending" }` so two approvers cannot both succeed.
6. HR configuration screen for policies.

**Acceptance criteria**
- Changing someone's manager after submission does not change who must approve existing requests.
- A manager's own claim never reaches themselves.
- Two simultaneous approvals produce one decision and one clear error.

---

### Phase 3: Expenses (R5, R6, R7)

**Config**
```text
ExpenseCategory { cid, name, kind: actual|per_day|per_km, rate, dailyLimit, monthlyLimit, receiptAbove, taxTreatment: reimbursement|taxable_allowance, gradeRates }
TravelPolicy    // bikeRatePerKm, daWithFood→daFoodProvided, daWithoutFood→daFoodNotProvided, requireBillAbove
```

**Claim structure** (keep the Spec's design, it is good):
- Travel lines (bike computed server-side: `totalKm × ratePerKm`, snapshot the rate; other modes with ticket reference and bills).
- Daily allowance lines (days × snapshot rate; no overlap with leave, holidays or an existing DA claim).
- Material lines (item, vendor, amount, reason ≥ 10 characters, bills mandatory).

**Additions beyond the Spec**
1. Draft lines saved daily, submitted as a **weekly or monthly report**.
2. **Per-line approval**: approve, reject, or approve a reduced amount, with a reason required for any change.
3. Auto flags visible to the approver: over limit, duplicate (company-wide), weekend/holiday claim, late claim, missing receipt, claim on a leave day.
4. **Team spend view** for managers (R5): by person, category, month, with drill-down to lines and receipts. Scope enforced by `can()`.
5. Receipts to Cloudflare R2 or S3 under `{cid}/{yyyy}/{mm}/{uuid}.{ext}`; signed URLs for viewing; virus/file-type check; 5 MB limit; retention lock.
6. Optional: advance against expense, settled when claims are approved.
7. Tax-treatment flag on every category (needs CA input, SPEC-15).

**Acceptance criteria**
- An employee cannot change a computed bike amount.
- A TL approves ₹800 of a ₹1,000 line and the ledger receives ₹800.
- A branch manager sees spend for their branch only, and a department manager for their department only.
- A bill number reused by another employee is flagged.

---

### Phase 4: Payables ledger, calendar, reminders, bank files, settlement (R8–R12)

This phase delivers the part of your request the Spec skipped.

**Model**
```text
Payable {
  cid, uid, source: expense|loan|advance|salary|fnf|bonus, sourceId,
  amount, dueDate, status: approved|batched|released|paid|failed|held|cancelled,
  mode: NEFT|IMPS|RTGS|UPI|cheque,
  batchId, lineRef, utr, paidOn, failReason, createdBy, releasedBy
}
PayoutSchedule { cid, source, dates: [dayOfMonth], cutoffDay, reminderDaysBefore, notify: [userId|role] }
BankTemplate   { cid, bank, mode, columns: [{ header, field }], format: xlsx|csv|txt }
```

**Work**
1. **Ledger:** every approved expense, loan, advance and salary line becomes a `Payable`.
2. **Payout calendar (R8):** HR sets dates per source (e.g. reimbursements on the 5th and 20th; salary on the company salary day) and a cut-off. Items approved before the cut-off join the next cycle.
3. **Scheduler:** a secured `/api/cron/*` route hit by Vercel Cron or an external pinger. Sends reminders N days before each date to HR and finance, plus a dashboard banner ("Next payout 20 Jan: 14 items, ₹86,400").
4. **Bank template mapping (R9):** HR uploads the bank's own sample file once and maps its columns to fields. Batches fill that template. Mode (NEFT, IMPS, RTGS) is stored per line. Replace the hardcoded bank presets as the default.
5. **Download (R10):** the filled file via an authenticated, expiring link. No bank data in email attachments (SPEC-5).
6. **Response upload (R10, R11):** HR uploads the bank's result file. Match on `lineRef`, else on account + amount. Matched → `paid` with UTR and date. Failed → back to `approved` with reason. Unmatched lines → a manual list. Settled lines can never join another batch.
7. **Maker-checker:** the preparer creates the batch. A different person with `payment.release` releases it. A second approval above a configurable amount.
8. **Settled-till view (R12):** pick from–to and see four buckets: **Paid**, **Pending** (approved, due, unpaid), **Upcoming** (approved, due later), **In approval**. Plus failed lines, a reconciliation total per batch, and an "already settled till DD-MMM" marker.
9. **Salary into the ledger:** `Payslip.paid` becomes derived from the ledger instead of a manual checkbox.

**Acceptance criteria**
- Upload a real bank result file: matched lines become paid with UTR; a deliberately failed line returns to pending; an unknown line goes to the manual list.
- A paid line cannot be batched again.
- Selecting 1 Jan to 31 Jan shows the four buckets and their totals, which add up to all approved items in that range.
- HR receives a reminder email three days before a payout date.
- The batch creator cannot release the batch.

**[Guessing]** Bank layouts and response files differ by bank. Do not build this without one real sample request and one real response file from your bank. I would not integrate a payment API yet.

---

### Phase 5: Payroll depth and statutory

**Work**
1. **Pre-payroll error guard** (from the Spec, section 3.1). Keep all items. Add: duplicate-account override with a reason, exited-employee overrun, negative net, variance over 20%, missing UAN/PAN, basic under 50%.
2. **State PT engine:** slab tables as data per state and effective date, with a state per branch, February handling, manual override logged.
3. **Labour Welfare Fund** per state.
4. **Wage-definition check** (basic at least 50% of total remuneration), as warn or block by company policy.
5. **Salary revision history** (effective-dated) and arrears.
6. **F&F settlement:** pro-rata salary, leave encashment, loan recovery, notice recovery, gratuity if eligible (rule configurable and CA-approved, SPEC-11), PDF statement. Triggered when an employee is marked left; payable within the statutory timeline.
7. **EPFO admin and EDLI** as separate rates (replace the single `adminPct`).
8. **ESIC contribution-period handling** (half-yearly stay-covered rule).
9. **Statutory bonus**, gratuity provisioning, overtime, leave accrual and carry-forward.
10. **Perquisite valuation** for concessional loans.
11. **TDS support data:** challan ledger and a Form 24Q data pack, previous-employer income capture, Form 12BB proofs.

**Acceptance criteria**
- A Karnataka branch employee over the threshold gets the correct PT for a normal month and February.
- A salary revision effective last month produces an arrears line this month.
- Marking an employee left produces an F&F statement with every component listed.

---

### Phase 6: Branch HR → Finance monthly workflow (Spec section 2.2.2)

**Work**
1. `finSubmitted`, `finSubmittedAt`, `finSubmittedBy` on `Payslip` (as in the Spec).
2. **Submit to Finance** runs the pre-payroll guard first and halts on blockers.
3. Notification to the branch's finance users with headcount and totals. The bank file is a **download link**, not an attachment.
4. Finance marks credited via **bank-response upload** (Phase 4), not a manual click. A manual override needs a reason and a second approver.
5. Confirmation email to the branch HR with the credited date and total.
6. `branchFilter` scoping uses the Phase 1 scoped permissions, not a parallel role list.

**Acceptance criteria**
- Branch HR for Pune cannot submit Bengaluru payroll.
- A blocked run lists each blocker with the employee and the field to fix.

---

### Phase 7: Multi-tenant SaaS

**Do not start until Phases 0–4 are live and the gates in section 9 are green.**

**Work**
1. Open signup with email verification (Spec 2.1.1), CAPTCHA, a shared (Redis) rate limit, and disposable-email blocking.
2. **Tenant isolation:** a `scoped(model, cid)` helper used by every query; automated cross-tenant tests over every route.
3. **Per-tenant data keys** wrapped by a master key; key rotation.
4. Branding (logo, colour) from the Spec. Replace `/layerix-logo.png` and PDF logo reads.
5. Subscription model and seat metering (seats computed server-side). Webhook only confirms payment status.
6. **GST invoicing** for your own billing, with credit notes.
7. Super-admin console (`SUPERADMIN_EMAILS`) with an audit trail of every override.
8. Tenant data export and deletion workflow (DPDP). Data processing agreement text.
9. Move production to a paid MongoDB tier with backups and point-in-time restore.

**Acceptance criteria**
- A user from company A cannot read or write any record of company B across 100% of routes (automated).
- Exporting a tenant produces all its data; deleting a tenant removes it after the legal-hold check.

---

### Phase 8: Mobile, biometric and scale

1. Bearer-token auth (`Authorization: Bearer`), refresh tokens, and device revocation.
2. FCM tokens with pruning (`POST /api/me/device`).
3. GPS check-in with a consent screen, minimal storage, retention limit and anti-spoof checks.
4. Biometric webhook (`x-api-key` per company, idempotency key, replay protection).
5. Redis for rate limits and session revocation. Then raise `replicas` above one.
6. `GET /api/health`, `output: "standalone"`, Docker and Kubernetes manifests.

**Acceptance criteria:** a revoked token stops working on all pods within seconds; a replayed biometric event is ignored.

---

### Phase 9: Launch hardening and beta

1. Unit tests (`compute`, `monthSummary`, `emiForMonth`, `annualTax`, PT, gratuity, bonus), golden payslips, permission matrix, concurrency tests, bank import tests, date tests (IST midnight, 31 March / 1 April, leap year).
2. CI, error monitoring and uptime alerts.
3. Penetration test and a DPDP readiness review.
4. Restore drill: restore a backup into a clean database and verify a payroll run.
5. Beta with two or three friendly customers, including your **free 1-month parallel shadow payroll** pitch.
6. Runbooks: payroll-day checklist, incident response, data-breach notification steps.

---

## 6. Data retention and records (apply from Phase 0)

> [Likely] The final retention periods depend on the new labour codes, state rules and your auditor. Default to the longest applicable period and let HR configure it.

| Record | Rule of thumb | Action |
|---|---|---|
| Payslips, wage registers | Several years; accounting books 8 years | Never delete. Soft delete only. |
| PF / ESIC challans and returns | 5+ years | Store challan number and date. |
| TDS records, Form 16/130, 24Q | 6–8 years | Challan ledger (Phase 5). |
| Attendance, leave, overtime | 3+ years | Keep at least 3 years (current backup holds 12 months). |
| Audit log | Same as the data it covers | Remove TTL. Archive. |
| Expense bills and receipts | 8 years | Object storage with retention lock. |
| Bank payment proof (UTR) | 8 years | Per-line UTR (Phase 4). |
| Employee file (offer, ID, nominations) | Employment + several years | Document store. |

---

## 7. Indian rules the plan depends on (verify before coding)

| Topic | Rule | Phase |
|---|---|---|
| Wage definition | [Likely] Basic + DA + retaining allowance should be around 50% or more of total remuneration. | 5 |
| Payment timelines | [Likely] Monthly wages by the 7th of the next month. Final settlement within two working days of leaving. | 5 |
| PF | [Certain] 12% employee, 12% employer, ₹15,000 wage ceiling by default, due by the 15th. [Likely] Admin and EDLI charges are separate rates. | 5 |
| ESIC | [Certain] 0.75% / 3.25%, wage limit ₹21,000. [Likely] Half-yearly contribution periods. | 5 |
| Professional tax and LWF | [Likely] State-specific, with their own slabs, returns and dates. | 5 |
| TDS on salary | [Likely] Section 192 (renumbered under the Income Tax Act 2025). Deposit by the 7th of the next month. Quarterly 24Q returns. Form 130 replaces Form 16 from 2026-27. | 5 |
| Missing PAN | [Likely] Higher-rate TDS (Section 206AA), not tied to a ₹25,000 gross (SPEC-9). | 5 |
| Gratuity | [Certain] 15/26 × last wages × completed years, ₹20 lakh cap as of the last revision. [Likely] Eligibility differs for fixed-term staff under the new code. | 5 |
| Bonus | [Certain] 8.33% to 20%, wage threshold ₹21,000/month, calculation ceiling the higher of ₹7,000 or the minimum wage. | 5 |
| Maternity benefit | [Certain] 26 weeks for the first two children. | 5 |
| Data protection | [Likely] DPDP Act 2023, with phased rules from late 2025. Consent, security, erasure and breach reporting. | 0, 7 |
| Payments | [Likely] NEFT 24×7. RTGS minimum ₹2 lakh. IMPS and UPI have per-transaction limits. | 4 |

---

## 8. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Bank file format mismatch | High | Payment delay | User-mapped templates, one real sample before building (Phase 4). |
| Permission bug leaks data across branches | Medium | High | `can()` with scope tests (Phase 1). |
| Cross-tenant leak after opening signup | Medium | Severe | Isolation tests, per-tenant keys (Phase 7). |
| Wrong statutory computation | Medium | High | CA sign-off on every rule, golden payslips. |
| Double payment | Medium | High | Transactions and ledger status (Phase 0, 4). |
| Lost encryption key | Low | Severe | Key backup, rotation procedure (Phase 7). |
| Free-tier database failure | Medium | Severe | Paid tier with backups before launch. |
| Scope creep into mobile before the core works | High | Delay | Respect the phase order. |

---

## 9. Gates before opening public signup

All must be true:
1. Phases 0–4 shipped and used by Layerix itself for at least two payroll cycles.
2. Cross-tenant test suite passes on every route.
3. Per-tenant keys live and a restore drill completed.
4. Paid database tier with point-in-time backup.
5. MFA enforced for HR and finance accounts.
6. Audit retention, soft delete and legal hold in place.
7. CA has signed off on PF, ESIC, PT, TDS and expense tax treatment.
8. Shared rate limit and abuse controls live.

---

## 10. Open decisions for you

1. Should **salary** move into the payables ledger in Phase 4, or after expenses? (I recommend Phase 4.)
2. Exact **approval chains** you want, as "X approves, then Y approves above ₹N".
3. Which states do your branches sit in? (Needed for the PT/LWF tables.)
4. Which bank(s) do you pay from? (Send a sample bulk-upload file and a sample response file.)
5. Is DA a **fixed allowance** or a **reimbursement with proof**? (Decides the tax flow.)
6. Do you want to run payroll for other companies before Layerix itself uses it for two cycles? (I advise against it.)

---

## 11. Items for your CA or labour-law consultant

1. Which labour-code provisions apply to your headcount and states.
2. The 50% wage rule's effect on your salary templates.
3. Current PT and LWF slabs for each state you operate in.
4. EPFO admin and EDLI rates.
5. ESIC half-yearly handling.
6. Tax treatment of bike-km, DA and material claims.
7. Perquisite valuation for loans.
8. Gratuity eligibility rule for your staff types.
9. Required registers and forms.
10. Record retention periods.
11. TDS challan, 24Q and Form 130 timelines.
12. DPDP consent, notice and breach-reporting wording.
13. GST treatment and invoicing for your SaaS.
