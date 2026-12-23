<img src="public/layerix-logo.png" alt="Layerix Networking Experts" height="64">

# Layerix HR & Payroll

Next.js 16 (App Router) + MongoDB (Mongoose). HR, payroll, attendance, approvals, expenses and payments for
**Layerix only**: a standalone, single-company install. There is no public signup, no platform console and no billing.

On a fresh, empty database, open `/signup` once to set up Layerix (company details and the first HR administrator,
confirmed by an emailed code). After that, setup is closed for good and HR adds everyone else from inside the app.

| Document | For |
|---|---|
| [docs/SETUP-AND-CUSTOMER-GUIDE.md](docs/SETUP-AND-CUSTOMER-GUIDE.md) | Installing Layerix HR & Payroll, and how HR, managers and employees use it |
| [docs/TEST-REPORT.md](docs/TEST-REPORT.md) | The full test run and its results |
| [docs/runbooks.md](docs/runbooks.md) | Running it: backups, keys, incidents, releases |
| [docs/planning/](docs/planning/) | The phase plan and status |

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
| `DATA_KEY` | yes | Master key, exactly 64 hex characters. PAN, bank account numbers, two-step keys and storage passwords are sealed with the company data key, which is kept in the database sealed with `DATA_KEY` (see *Data keys* below). **Don't just swap it**: rotate with `npm run migrate:keys -- --rotate`. Keep a copy somewhere safe: without it nothing encrypted can be read. |
| `RESEND_API_KEY` | for email | Resend API key. Empty = emails and email codes are only printed in the server console (useful for tests). |
| `MAIL_FROM` | for email | Sender, e.g. `Layerix Payroll <payroll@yourdomain.com>`. |
| `APP_URL` | for email | Public URL used in email links, e.g. `https://payroll.yourdomain.com`. |
| `CRON_SECRET` | for escalation, payout reminders and clean-up | Bearer token the scheduler sends to `POST /api/cron/escalate` (approval escalation, daily), `POST /api/cron/payouts` (payout reminders, hourly) and `POST /api/cron/cleanup` (erases GPS coordinates past retention, signs out phones unused for 60 days, daily). |
| `COMPANY_KEYS` | no | `on` makes the company data key automatically (at first-time setup, or at the next sign-in). Off by default; see *Data keys*. |
| `FCM_SERVICE_ACCOUNT` | for push | Firebase service-account JSON (or the same, base64) for push notifications to the mobile app. Without it pushes are only logged. |
| `TRUST_PROXY_HOPS` | no | How many proxies in front of the app add to `X-Forwarded-For` (default 1). Rate limits by IP use the address that many entries from the right, so a client can't fake it. `X-Real-IP` wins when present. |
| `ALERT_WEBHOOK_URL` | recommended in production | Slack, Microsoft Teams or Google Chat incoming-webhook URL. Server errors are posted there with their `ref` code (no personal data: emails, PAN, phone and bank numbers are scrubbed). One post per distinct error every 10 minutes, at most 30 an hour. Errors are always logged as JSON lines either way. |
| `COOKIE_INSECURE` | no | `1` allows the session cookie over plain HTTP with `next start` (local testing only). |
| `ALLOW_PRIVATE_STORAGE` | no | `true` lets document storage (NAS / S3) use office-network addresses. Only for a self-hosted install inside that office. Cloud metadata addresses stay blocked. |

Make secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` (that output is also a valid `DATA_KEY`).

## Branding

The Layerix logo (`public/layerix-logo.png`, and `public/layerix-logo-pdf.png` for payslips) is used on the sign-in pages,
the sidebar, payslip PDFs and the browser icon (`src/app/icon.png`, `src/app/apple-icon.png`). HR can upload a
replacement logo and accent colour under HR → Company details → Branding; removing it goes back to the Layerix logo.

## Tests

```bash
npm test                     # unit tests (payroll, PT, permissions, approvals, expenses, dates, keys, GPS, ...)
npx tsc --noEmit && npx eslint .
```

CI (`.github/workflows/ci.yml`) runs type check, lint, unit tests and `npm audit` on every push and pull request, then
every end-to-end suite against a throwaway MongoDB replica set with fresh random secrets.

The end-to-end suites (`npm run e2e:org`, `e2e:roles` (signs in as every kind of person), `e2e:approvals`, `e2e:attendance`, `e2e:expenses`, `e2e:phase0`, `e2e:storage`, `e2e:payables`, `e2e:payouts`) need a running server and a **throwaway database whose name ends in `_e2e`**. They refuse to run otherwise and drop that database at the end. Start the server on the test database with mail off:

```bash
MONGODB_URI=<uri ending in /payroll_e2e> RESEND_API_KEY= COOKIE_INSECURE=1 npx next start -p 3100
E2E_MONGODB_URI=<same uri> npm run e2e:phase0
```

## Document storage

HR chooses where receipts and documents are kept, under HR → Document storage (setup guides are on that page):
Layerix storage (default, in the database), a Microsoft 365 SharePoint site, a NAS over WebDAV (Synology, QNAP, Nextcloud), or an S3-compatible bucket.
Secrets are encrypted with `DATA_KEY`. Switching store needs a two-step-login session; files saved earlier stay where they are and keep opening.
`e2e:storage` runs a fake NAS on 127.0.0.1, so start its server with `ALLOW_PRIVATE_STORAGE=true`.

## Data keys

The company can have its own random data key (`companies.dek`), sealed with `DATA_KEY`. The key is made by `npm run migrate:keys -- --apply`, or automatically (at first-time setup or the next sign-in) once `COMPANY_KEYS=on` is set. Without either, nothing changes: values stay sealed with `DATA_KEY` directly, which keeps working.

```bash
npm run migrate:keys                 # dry run: says whether the company has a key and counts values still on DATA_KEY
npm run migrate:keys -- --apply      # gives the company a key and re-seals the older values with it
NEW_DATA_KEY=<64 hex> npm run migrate:keys -- --rotate   # re-wraps the company key only, then set DATA_KEY to the new value and restart
```

Deleting the company's `dek` makes its encrypted values unreadable everywhere, backups included.

## Mobile app API (Phase 8)

- `POST /api/auth/token` `{ email, password, device: { name, platform } }` returns `{ access, refresh, expiresIn, deviceId }`, or `{ mfa: true, ticket }`; then send `{ ticket, code, device }`. Send `Authorization: Bearer <access>` on every call.
- `POST /api/auth/token/refresh` `{ refresh }` returns a new pair. Refresh tokens are single use: a reused one signs the phone out. Access tokens last 15 minutes.
- `POST /api/auth/token/revoke` signs this phone out. `GET /api/me/devices` and `DELETE /api/me/devices/:id` list and sign out phones (also under Security in the web app). Revoked phones stop within 5 seconds on every server.
- `POST /api/me/device` `{ fcm }` registers the phone's push token (null turns push off).
- `GET/POST /api/me/geo` shows the location notice and records or withdraws consent (withdrawing deletes stored locations). `POST /api/attendance/checkin` `{ dir: "in"|"out", lat, lng, acc, ts, mock }`: the phone's mock-location flag, poor accuracy, a wrong clock or an impossible jump are refused. Employees can also check in from a phone browser on the Attendance page.

## Attendance devices and GPS

Check-in locations (name, place, radius) are set by whoever manages the people concerned: HR and the owner for anyone (one company-wide location is all a small company without branches needs), branch and department managers for their unit, team leads for their team, and line managers for their direct reports (permission *Set check-in locations*, under Organisation and roles). Each person can check in at the company-wide locations plus those of their branch, department, team and manager. HR sets the company policy under HR → Check-in locations and devices: on / off, how long coordinates are kept (default 90 days) and the accuracy needed. Coordinates are stored rounded to about 11 m; HR and managers see the location name and distance, never coordinates.
Biometric devices: create a key per device or gateway (shown once), then the device sends `POST /api/biometric/events` with `x-api-key` and `{ "events": [{ "id", "code", "ts", "dir"? }] }` (up to 500). The same event id is ignored if sent again; events older than 7 days or in the future are refused. `code` is the person's *Biometric device number*, else their employee ID. Days filled by a manager or HR and locked months are never changed.

## Deploying (Docker / Kubernetes)

```bash
docker build -t layerix-hr --build-arg APP_VERSION=$(git describe --tags --always) .
docker run -p 3000:3000 --env-file prod.env layerix-hr
```

The image runs the standalone server as a non-root user; secrets come from the environment (never baked in). `GET /api/health` is the readiness check (database ping) and `/api/health?live=1` the liveness check. `deploy/k8s/layerix.yaml` has a 2-replica Deployment, Service, disruption budget and the scheduler CronJobs. More than one replica needs nothing extra (no Redis): rate limits, session and device revocation and the company key are shared through MongoDB, and per-server caches last at most 5 to 60 seconds.

## Backup and restore (one click each)

Under HR → Company details → *Your data* (company-wide HR admin with the full-backup permission, signed in with two-step login):

- **Download full backup**: every record of the company as one gzipped JSON file, with PAN and bank numbers readable. Tick *Include documents and receipts* to add the files kept in Layerix storage. Logins (passwords, two-step keys) and storage passwords are never in a backup.
- **Restore a backup**: choose the file, then either *Add missing only* (records not here yet are added; nothing is changed) or *Replace everything* (the company's records become the backup's; a copy of the current data is downloaded first; type REPLACE to confirm). Files in the backup can be restored too.
  The browser sends the file in pieces (Vercel takes about 4.5 MB per request); nothing changes until the last piece, and records are applied in one transaction. People who exist keep their sign-in; others use *First time login*. Audit rows are never removed, and the company keeps its data key.
  The person restoring keeps their own role, pay, bank details, payslips, requests, attendance and payments as they are now; the file's records about them are not used. If theirs are missing (for example after losing the database), someone else in HR restores the same file with *Add missing only*. Approved claims or published payslips without a payment record come back on hold.

## Running it in production

`docs/runbooks.md` covers backups and the quarterly restore drill (`RESTORE_URI=… npm run restore:check`, read-only),
rotating keys, incidents, the schedulers, two-step login and releases.

Under HR → Company details a company-wide administrator can make **two-step login required** for HR, Finance and the
owner. Anyone in those roles without a code session can then only open the set-up page.

## Data safety

- Employees and admin accounts are **soft deleted**: payslips, requests, attendance and the record itself are kept.
- Audit log rows are kept for good (the old 400-day expiry was removed).
- The Excel backup masks PAN and bank numbers. The full version needs the full-backup permission and a two-step-login session.
- Marking payments or salary as paid needs a two-step-login session, and the person who made a payment batch can't mark it paid.
- The free MongoDB tier has no backups. Download the backup monthly, or move to a paid tier with point-in-time restore before going live.
