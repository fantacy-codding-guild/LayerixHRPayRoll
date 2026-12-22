# Mayura: what you must do by hand before launch

The code is built and tested (see `docs/TEST-REPORT.md`). What's left needs a person: accounts to open, keys to
paste in, people to sign off. Work through this list top to bottom. Prices and free limits change often: check each
provider's own page before you rely on a number here (checked December 2026).

## 1. Accounts and API keys you need

| # | Service | What it's for in Mayura | Setting(s) | Free option | When you must pay |
|---|---|---|---|---|---|
| 1 | **MongoDB Atlas** | The database | `MONGODB_URI` | M0 cluster: free, 512 MB, **no backups**, may be paused when idle. Fine for testing only | **Before real payroll.** A paid cluster with continuous backup (point-in-time restore). Payroll data must be backed up |
| 2 | **Resend** (email) | Sign-in codes, payslip notices, approvals, deletion notices | `RESEND_API_KEY`, `MAIL_FROM` | Free plan: 3,000 emails a month, at most 100 a day, one sending domain | When you send more than 100 emails on a day (payslip day for a 100-person company already hits it) |
| 3 | **Your domain** | The web address, and the email sender domain (needed by Resend) | `APP_URL` | None: about ₹800 to ₹1,200 a year for a .com or .in | From day one |
| 4 | **Cloudflare** | Free HTTPS and DNS in front of the server; **Turnstile** CAPTCHA on signup | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | DNS, HTTPS and Turnstile are free | Not needed. Confirm Turnstile's terms for business use |
| 5 | **Server (hosting)** | Runs the app (Docker image included) | — | Oracle Cloud "Always Free" ARM VM, or a free credit on Google Cloud, AWS or Azure for the first months. Don't use Vercel Hobby: its terms forbid commercial use | A small VPS (2 vCPU, 4 GB) from about ₹500 to ₹1,500 a month: DigitalOcean, Hetzner, AWS Lightsail Mumbai |
| 6 | **Firebase (FCM)** | Push notifications to the mobile app | `FCM_SERVICE_ACCOUNT` | Free, no limit for notifications | Never |
| 7 | **Slack, Teams or Google Chat** incoming webhook | Error alerts to you | `ALERT_WEBHOOK_URL` | Free | Never |
| 8 | **Payment gateway**: Razorpay, Cashfree or PayU | Charging customers for subscriptions (feature 7.7, not built yet) | (to be added) | No setup fee. You pay about 2% of each payment | Per payment |
| 9 | **Storage for documents** (optional) | Receipts and employee files outside the database | Set per company in the app | Cloudflare R2: 10 GB free, no download fees. Customers can also plug in their own SharePoint or NAS | Above the free storage |
| 10 | **Biometric machines** (optional) | Attendance from punch machines | A per-company key, created in the app | Free (part of Mayura). The machine or its cloud service (eSSL, ZKTeco, Realtime) must be able to send punches to a web address | Not applicable |

You do **not** need Google Maps or any paid maps API: GPS check-in uses the phone's own location, and managers paste
coordinates from Google Maps or use "Use my current location".

Cheapest way to start, as a sketch: the free tiers of 1, 2, 4, 6 and 7, a free cloud credit or Oracle free VM for 5, and
your domain (about ₹1,000 a year). **Switch the database to a paid tier before any company runs real payroll.**

## 2. Decisions only you can make

- [ ] **Prices** for Mayura (per employee a month, or a flat plan). See `docs/MARKET-AND-USP.md` for what others
  charge.
- [ ] **Payment gateway** choice (Razorpay, Cashfree or PayU).
- [ ] **Your legal details for GST invoices:** registered business name, GSTIN, address and state. Until you give
  these, feature 7.7 (invoices and subscription payments) stays unbuilt, because an invoice can't carry an invented
  GSTIN.
- [ ] **Trademark check for the name "Mayura"** in India (ipindia.gov.in, class 9 and class 42), plus the domain and
  company-name availability. Rename before launch if it is taken.
- [ ] The open questions in `docs/planning/master-plan-and-status.md` section 11: your banks, states, approval chains.

## 3. Sign-offs from people outside the code

- [ ] **CA or labour-law consultant** confirms:
  - PF and EPS ceilings: Rs 25,000 from 17 September 2026 (S.O. 5109(E)). The app splits September 2026 by days,
    so the ceiling for that month is Rs 19,667. Confirm the split, or whether October is the first month at Rs 25,000;
  - "wages" under the Code on Social Security, s.2(88). The app uses at least half of basic + HRA + travel + special
    for PF and gratuity from December 2025. Confirm that start month (or 1 July 2026, the EPF Scheme 2026), and
    **whether special allowance counts fully as wages**. The company setting "Special allowance counts as PF and
    gratuity wages" is off by default;
  - ESIC rates and the half-year rule;
  - professional tax slabs for each state you serve (one slab in your guide, Tamil Nadu example D, is wrong);
  - **LWF rates**, which no guide confirmed;
  - TDS under both regimes;
  - EPFO admin and EDLI charges (switched off by default);
  - bonus, gratuity and overtime rules.

  Every such value is marked `CA-CONFIRM` in the code.
- [ ] **Bank files:** upload your bank's real blank bulk-payment file and a real result file under
  *Bank file formats*. Then send one small test batch through the bank's test upload.
- [ ] **Penetration test** by an outside security firm before you open public signup. Ask for the OWASP top 10 plus
  cross-company access, and give them `scripts/e2e-tenancy.mjs` as a starting point.
- [ ] **Privacy policy and terms of service** written for India's DPDP Act. Mayura processes employee data for the
  customer company, which is the "data fiduciary". Your terms should say so, along with:
  - retention;
  - the 30-day deletion;
  - breach notification;
  - where the data is stored (choose an Indian region, e.g. Atlas Mumbai).

## 4. One-time technical steps on the live database

Each of these has a dry run. Read what it would change first.

- [ ] Restart your own `npm run dev` on port 3000, so it picks up the new fields.
- [ ] `npm run migrate:org`, then `npm run migrate:org -- --apply`: moves branches and departments to the new
  organisation model.
- [ ] `npm run migrate:keys`, then `npm run migrate:keys -- --apply`: gives each company its own data key. Then set
  `COMPANY_KEYS=on`.
- [ ] `npm run migrate:periods -- --apply`: only before anyone is paid weekly or twice a month.
- [ ] Turn on two-step login for every HR and Finance account. Then make it required under
  *HR → Company details*.
- [ ] Set `CRON_SECRET` and schedule the five jobs (`docs/runbooks.md` section 5).

## 5. Release gates (all must be ticked before public signup)

- [ ] Your own company has run real payroll on Mayura for at least two months.
- [ ] Paid database tier with point-in-time backup, and a restore drill done (`npm run restore:check`).
- [ ] Per-company keys live (`COMPANY_KEYS=on`).
- [ ] Two-step login required for HR and Finance.
- [ ] CA sign-off received (section 3).
- [ ] Penetration test done, and its findings fixed.
- [ ] Privacy policy and terms published.
- [ ] Beta with two or three friendly companies (see `docs/runbooks.md` section 8).
