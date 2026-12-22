# Layerix HR & Payroll: full test report

> This run was made on the multi-company version this install was copied from, before signup, the platform console,
> billing and company deletion were removed. Re-run the suites (section 6) for the standalone Layerix version.

**Version:** 0.10.0 · **Date:** 22 December 2026 · **Result: all checks pass**

This is the complete test run promised at the end of development: every unit test, the type check, lint, a production
build, and all 13 end-to-end suites. The end-to-end suites ran against a running server on a throwaway database
(`payroll_e2e`, dropped after each suite). The live database was never touched.

## 1. Summary

| Check | Result |
|---|---|
| Unit tests (`npm test`) | **121 / 121 pass** |
| Type check (`npx tsc --noEmit`) | **clean** |
| Lint (`npx eslint .`) | **clean** |
| Production build (`npx next build`) | **succeeds** |
| End-to-end suites (13) | **860 / 860 checks pass** |

## 2. End-to-end suites

Each suite ran on a freshly started server (`next start -p 3100`), with signup, platform console, per-company keys
and schedulers switched on.

| Suite | What it proves | Result |
|---|---|---|
| `phase0` | Safety: soft delete, audit log kept for good, two-step login, two-person payment release, masked backup, security headers | 52 / 52 |
| `org` | Branches, departments, teams, roles; a branch manager can't see another branch through the API | 45 / 45 |
| `approvals` | Approval rules, hand-offs while away, escalation, parallel approvals give one decision | 35 / 35 |
| `expenses` | Claims, receipts, line-by-line approval, partial amounts, duplicate bill detection, team spend | 47 / 47 |
| `payables` | Ledger: salary and claims apart, paid vs pending vs cancelled, nothing paid twice | 64 / 64 |
| `payouts` | Payout calendar, pay groups, cut-off, reminders, bank-file formats, result upload, two-person release above a limit | 63 / 63 |
| `storage` | Layerix storage, own NAS (WebDAV), S3, switching back and forth; private-network addresses blocked | 33 / 33 |
| `pt` | Professional tax by branch state, half-yearly and annual states, Maharashtra by gender | 22 / 22 |
| `phase5` | Pre-payroll check, LWF, EPFO admin and EDLI, revisions and arrears, full and final, bonus, gratuity, TDS, weekly and 15-day periods, documents | 64 / 64 |
| `phase6` | Branch HR to Finance: submit, confirm, return, reopen, notices | 50 / 50 |
| `phase7` | Signup with email code and CAPTCHA, per-company keys and migration, branding, platform console, suspend, legal hold, export, 30-day deletion, seats, **required two-step login** | 91 / 91 |
| `phase8` | Phone tokens and refresh rotation, device sign-out, push tokens, GPS check-in with consent and anti-spoofing, managers' check-in locations, biometric webhook, health checks | 70 / 70 |
| `tenancy` | Every route attacked with a session from another company: nothing leaks, nothing changes | 224 / 224 |

## 3. Problems the test run found, and their fixes

| # | Found by | Problem | Fix |
|---|---|---|---|
| 1 | `phase7` | **Real bug.** After a company made two-step login required, staff without a code could keep working for up to 20 seconds, because signed-in sessions are cached briefly | Turning the rule on or off now clears that company's cached sessions at once (`dropCompanySessions`). Other servers follow within 20 s |
| 2 | `phase7` | Saving an employee re-encrypted their PAN and bank number even when unchanged. No data was wrong, but it rewrote secrets for nothing and hid which values the key migration still had to move | Unchanged encrypted fields are now left as stored |
| 3 | `phase8` | The biometric test sent punches for 09:00 to 17:30 *today*. Run at 3 a.m. IST, those were in the future and correctly refused | Test fixed: the punches are now for yesterday. The app's behaviour was right |
| 4 | `phase0` | The audit-log check failed when the server had already connected to the database before the test planted its old index (the test runner's health check did that) | Runner fixed: it waits on the liveness check, which doesn't touch the database. The app's behaviour was right |

## 4. Unit test coverage (121 tests)

Payroll maths with fixed expected payslips, professional tax per state, leap years and February, IST midnight and the
31 March year end, the approval engine, expenses, the payout schedule, bank files, permissions, two-step codes
(RFC 6238 vectors), encryption and key rotation, seat counting, GPS distance and spoof checks, storage providers
(SharePoint, WebDAV, S3 signatures), private-address blocking, error scrubbing, the startup secret check.

## 5. Not covered by automated tests

These need people:

- a penetration test by an outside firm;
- a restore drill on a paid backup;
- real bank files from your bank;
- CA sign-off on statutory values (marked `CA-CONFIRM` in the code);
- a parallel payroll run at Layerix;
- the phone app itself (only its server side is tested here).

## 6. How to repeat this run

```bash
npm test && npx tsc --noEmit && npx eslint . && npx next build
# then, for each suite, on a fresh server against a database whose name ends in _e2e:
MONGODB_URI=<…/payroll_e2e> CRON_SECRET=e2e-cron-secret COOKIE_INSECURE=1 ALLOW_PRIVATE_STORAGE=true \
  COMPANY_KEYS=on RESEND_API_KEY= npx next start -p 3100
E2E_MONGODB_URI=<same> npm run e2e:<suite>
```

GitHub runs all of this automatically on every push (`.github/workflows/ci.yml`).
