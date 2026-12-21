# Layerix HR & Payroll: runbooks

What to do, step by step, for the jobs that come up when running Layerix for real companies. Each runbook says when
to use it, what you need and how to check it worked. Setup and environment variables are in `README.md`.

Rules that hold in every runbook:

- Never paste PAN, bank numbers, `DATA_KEY`, `JWT_SECRET` or database passwords into chat, tickets or alerts.
- Never edit a locked payroll month in the database. Corrections go in the next month as arrears.
- Write down what you did (time, who, what) in the incident or change log.

---

## 1. Backups and the restore drill

**Backups.** Use a paid MongoDB Atlas tier with continuous backup (point-in-time restore). The free tier has no
backups, so it must not hold live payroll data. Keep `DATA_KEY` in a password manager or secrets vault **outside** the
database. A backup without the key can't be read, and a key kept with the backup protects nothing.

**Restore drill.** Do it before going live, then once a quarter. Gate 3 of the launch gates needs it.

1. In Atlas, choose *Backup → Restore → Point in time* and pick a time from about an hour ago.
2. Restore into a **new** cluster, or into a database with a different name. Never restore over live data.
3. On a computer with the same `DATA_KEY` in `.env.local`, run:
   ```bash
   RESTORE_URI="mongodb+srv://…/payroll_restore" npm run restore:check
   ```
   The check only reads. It confirms every collection is there and counts it, that each company's data key opens,
   and that encrypted fields (PAN, bank, two-step keys, storage passwords) decrypt. It never prints a value. It also
   shows the newest audit row and payslip month, so you can see how recent the restore point is.
4. Optionally, start the app on the restored copy and sign in. Use `next start` with `MONGODB_URI` set to the copy,
   `RESEND_API_KEY` left empty so nobody gets an email, and `CRON_SECRET` left empty so no schedulers run.
5. Record the date, the restore point, how long it took and the check's result. Delete the restored copy.

**Restoring for real** (data loss or corruption):

1. Stop writes: scale the app to 0, or set the load balancer to a maintenance page. Stop the CronJobs too.
2. Restore to a new cluster at the last good time, then run `restore:check` on it.
3. Point `MONGODB_URI` at the restored cluster and start the app.
4. Anything done after the restore point is lost: tell the affected companies what to re-enter, using the audit log
   on the old cluster if it can still be read.
5. Payment batches made after the restore point: check with the bank what was actually paid before paying again.

**A company's own copy.** HR → Company details → *Your data* gives one gzipped file in MongoDB Extended JSON format
(`layerix-export/2`). IDs and dates keep their types, so `mongoimport` or any EJSON reader can load it. Passwords,
two-step keys and storage passwords are left out on purpose. People set them again after a restore.

## 2. Rotating keys

| What | When | How |
|---|---|---|
| `DATA_KEY` (master key) | Suspected leak, a person with access leaves, or yearly | `NEW_DATA_KEY=<64 hex> npm run migrate:keys -- --rotate` (dry run first, then `--apply`). It re-wraps every company key with the new master key. Then set `DATA_KEY` to the new value on **every** server and restart them all within a minute. Servers keep the old key in memory until they reload (they reload every 60 s), so no request fails. Keep the old key for 30 days in the vault, then destroy it. |
| `JWT_SECRET` | Suspected leak | Change it and restart. Everyone is signed out (web and phones). |
| `OTP_SECRET` | Suspected leak | Change it and restart. Codes already emailed and unused two-step **recovery codes** stop working. Tell staff to create new recovery codes under Security. |
| `CRON_SECRET` | Leak, or yearly | Change it in the app and in the scheduler (Kubernetes secret) together. |
| Biometric device key | Device lost, or vendor changed | HR → Check-in locations and devices → revoke the key and create a new one. Then enter it in the device. |
| Database password | Person leaves, or yearly | Create a new Atlas user, update `MONGODB_URI`, restart, then delete the old user. |

Before first use on a database that already has data, turn on per-company keys once:
`npm run migrate:keys` (dry run) and then `npm run migrate:keys -- --apply`. Leave `COMPANY_KEYS=on` set afterwards.

## 3. Incidents

**Severity.** S1: payroll or payments wrong, data exposed, or app down on a pay day. S2: one feature broken for many
companies. S3: one company, or a workaround exists.

1. **See it.** Server errors are logged as JSON with a `ref` code, and the user sees the same code
   ("Server error (ref ABC123)"). With `ALERT_WEBHOOK_URL` set (Slack, Teams or Google Chat incoming webhook), the
   first error of each kind is posted there: one post per distinct error every 10 minutes, at most 30 an hour. Ask the
   user for the ref, then search the logs for it.
2. **Contain.**
   - A bad release: roll back to the previous image tag (`kubectl rollout undo deployment/layerix-hr`).
   - Someone abusing one company: suspend it in `/platform` (operator log keeps the reason).
   - A stolen session or phone: the person changes their password (every other web session and phone is signed out),
     or signs the phone out under Security → Devices. If they can't, HR deactivates the account until it's sorted.
   - Payments: do not mark a batch paid while anything is in doubt. Batches need two people and a code session.
3. **Data exposure** (PAN, bank, salary seen by someone who shouldn't): note what, whose, when and how. Under India's
   DPDP Act, tell the affected company (they are the data fiduciary) without delay, so they can inform the Data
   Protection Board and the people affected. Keep the audit and operator logs. Rotate any key that may have leaked
   (section 2).
4. **Fix and test** on a copy (`_e2e` database). Release with a new version tag.
5. **Write it up** within a week: timeline, cause, fix, and what stops it happening again.

## 4. A company asks to leave or to be deleted

1. Their company-wide administrator downloads the export (needs two-step login), then asks for deletion under
   HR → Company details. Every administrator is emailed. Deletion waits 30 days and can be cancelled until then.
2. If a tax authority, court or auditor needs their records kept, the operator puts a **legal hold** on the company in
   `/platform`. Deletion can't run while the hold is on. Release it when the matter closes.
3. After 30 days, `/api/cron/purge` (daily) deletes everything, including the company's data key, so nothing left in
   a backup can be read either. Files in their own SharePoint, NAS or bucket stay with them.
4. Payroll records may have to be kept for years under labour and tax law. Tell them to keep their export. Confirm
   the period with your CA.

## 5. Schedulers (crons)

All need `Authorization: Bearer $CRON_SECRET`. The Kubernetes manifest has them as CronJobs. Elsewhere, any scheduler
that can send a POST works.

| Job | When | If it stops |
|---|---|---|
| `POST /api/cron/payouts` | Hourly | No payout-day reminders. Payments still work. |
| `POST /api/cron/escalate` | Daily | Overdue approvals aren't moved up. |
| `POST /api/cron/usage` | Daily | Seat counts for billing go stale. |
| `POST /api/cron/purge` | Daily | Due deletions wait. Nothing is lost. |
| `POST /api/cron/cleanup` | Daily | GPS coordinates stay past their retention, and unused phones stay signed in. Fix within days: the retention promise is part of the consent notice. |

Check a job by calling it once by hand with the secret. It returns what it did.

## 6. Two-step login

- **Make it required** (launch gate 5): a company-wide HR administrator, signed in with a code, opens HR → Company
  details → *Two-step login for staff*. From then on HR, Finance and owner accounts without a code session can only
  open the set-up page.
- **Someone lost their phone:** they sign in with a recovery code. If they have none left, another company-wide
  administrator resets it under HR → Users. The reset is audited. The person sets it up again at their next sign-in.
- **The only administrator lost everything:** an operator confirms who they are outside the app (a phone call to a
  number on file, and the company's registered email). Then the operator clears `mfa` on that one user in the
  database and writes an audit row by hand. Never do this on request by email alone.

## 7. Releasing a new version

1. `npx tsc --noEmit`, `npx eslint .`, `npm test`. CI (`.github/workflows/ci.yml`) runs these plus every e2e suite
   against a throwaway MongoDB on each push.
2. Migrations: run the dry run against live, read what it would change, take an Atlas snapshot, then `--apply`.
3. Bump `package.json`, tag `vX.Y.Z`, and build the image with `--build-arg APP_VERSION=$(git describe --tags)`.
4. Roll out. Kubernetes keeps one replica up (disruption budget). Watch `/api/health` and the alert channel for 30 minutes.
5. Never release on the 1st, the 5th, the 20th or the last working day of a month (payroll and payout days).

## 8. Beta with the first companies

- Pick two or three friendly companies with fewer than 50 people, ideally in different states (PT rules differ).
- Run their first payroll **alongside** their old method and compare every payslip before anything is paid.
- Ask them to report problems with the ref code from any error message.
- Weekly: read the alert channel, the platform console (seats, suspended companies) and their feedback; fix S1/S2 first.
