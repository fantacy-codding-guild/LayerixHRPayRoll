# Layerix HR & Payroll

Next.js 16 (App Router) + MongoDB (Mongoose). HR, payroll, approvals, expenses and payments for one company per account.

## Run it

```bash
npm ci
cp .env.example .env.local   # or create .env.local with the variables below
npm run dev                  # http://localhost:3000
```

The server **refuses to start** if a required secret is missing or malformed (see `src/instrumentation.ts`). It names the setting, never its value.

## Environment variables

| Variable | Required | What it is |
|---|---|---|
| `MONGODB_URI` | yes | MongoDB connection string, including the database name. Atlas needs a replica set (all Atlas tiers are), because payment batches use transactions. |
| `JWT_SECRET` | yes | Signs session cookies. At least 32 random characters. Changing it signs everyone out. |
| `OTP_SECRET` | yes | Keys the hashes of email codes and two-step recovery codes. At least 16 random characters. |
| `DATA_KEY` | yes | AES-256 key for PAN, bank account numbers and two-step keys: exactly 64 hex characters. **Never change it on a live database**: stored values can't be read with a new key. Keep a copy somewhere safe. |
| `RESEND_API_KEY` | for email | Resend API key. Empty = emails and email codes are only printed in the server console (useful for tests). |
| `MAIL_FROM` | for email | Sender, e.g. `Layerix Payroll <payroll@yourdomain.com>`. |
| `APP_URL` | for email | Public URL used in email links, e.g. `https://payroll.yourdomain.com`. |
| `CRON_SECRET` | for escalation and payout reminders | Bearer token the scheduler sends to `POST /api/cron/escalate` (approval escalation, daily) and `POST /api/cron/payouts` (payout reminders, hourly). |
| `ALLOW_MORE_COMPANIES` | no | `true` allows signing up a second company. Keep it off until multi-tenant hardening is done. |
| `COOKIE_INSECURE` | no | `1` allows the session cookie over plain HTTP with `next start` (local testing only). |
| `ALLOW_PRIVATE_STORAGE` | no | `true` lets a company's document storage (NAS / S3) use office-network addresses. Only for a self-hosted install inside that office. Cloud metadata addresses stay blocked. |

Make secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` (that output is also a valid `DATA_KEY`).

## Tests

```bash
npm test                     # unit tests (permissions, approvals, expenses, two-step codes, startup check)
```

The end-to-end suites (`npm run e2e:org`, `e2e:approvals`, `e2e:expenses`, `e2e:phase0`, `e2e:storage`, `e2e:payables`, `e2e:payouts`) need a running server and a **throwaway database whose name ends in `_e2e`**. They refuse to run otherwise and drop that database at the end. Start the server on the test database with mail off:

```bash
MONGODB_URI=<uri ending in /payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
E2E_MONGODB_URI=<same uri> npm run e2e:phase0
```

## Document storage

Each company chooses where receipts and documents are kept, under HR → Document storage (setup guides are on that page):
Layerix storage (default, metered for billing), its own Microsoft 365 SharePoint site, its own NAS over WebDAV (Synology, QNAP, Nextcloud), or an S3-compatible bucket.
Secrets are encrypted with `DATA_KEY`. Switching store needs a two-step-login session; files saved earlier stay where they are and keep opening.
`e2e:storage` runs a fake NAS on 127.0.0.1, so start its server with `ALLOW_PRIVATE_STORAGE=true`.

## Data safety

- Employees and admin accounts are **soft deleted**: payslips, requests, attendance and the record itself are kept.
- Audit log rows are kept for good (the old 400-day expiry was removed).
- The Excel backup masks PAN and bank numbers. The full version needs the full-backup permission and a two-step-login session.
- Marking payments or salary as paid needs a two-step-login session, and the person who made a payment batch can't mark it paid.
- The free MongoDB tier has no backups. Download the backup monthly, or move to a paid tier with point-in-time restore before going live.
