# Mayura HR & Payroll: setup and customer guide

Mayura runs HR, payroll, attendance, expenses and payments for Indian companies. One install serves many companies.
Each company sees only its own data.

- **Part A** is for the person who installs and runs Mayura (you, the operator).
- **Part B** is for a customer company: how HR, Finance, managers and employees use it, day by day.

Words used here: *operator* = whoever runs the install. *Company administrator* = the customer's main HR person,
with company-wide access.

---

# Part A: Setting up Mayura (operator)

## A1. What you need

| Item | Why | Free option to start |
|---|---|---|
| A server that runs Docker or Node.js 24 | Runs the app | Any small VPS. See `docs/LAUNCH-CHECKLIST.md` for options |
| MongoDB (replica set) | Stores everything | MongoDB Atlas M0 for **testing only**. Live payroll needs a paid tier with backups |
| A domain name and HTTPS | People sign in over the internet | Cloudflare in front of the server gives free HTTPS |
| An email-sending service (Resend) | Sign-in codes, payslip notices, approvals | Resend free plan: 3,000 emails a month, 100 a day |
| Cloudflare Turnstile keys | Stops bots on the public signup page | Free |
| Firebase (FCM) service account | Push notifications to the mobile app | Free |
| A chat webhook (Slack, Teams or Google Chat) | Error alerts to you | Free |

## A2. First install (about 30 minutes)

1. **Get the code** on the server: `git clone <your repository>` then `cd` into it.
2. **Make the secrets.** Run this three times and keep each output in a password manager:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
   Use them for `JWT_SECRET`, `OTP_SECRET` and `DATA_KEY`. **Losing `DATA_KEY` means losing every PAN and bank
   number.** Keep two copies in two places, never in the database or in git.
3. **Create the settings file** `prod.env` from `.env.example`. Fill in at least:
   `MONGODB_URI`, `JWT_SECRET`, `OTP_SECRET`, `DATA_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL`, `CRON_SECRET`,
   `COMPANY_KEYS=on`, `PLATFORM_ADMINS=<your email>`, `ALERT_WEBHOOK_URL`.
   For public signup also set `SIGNUP_OPEN=true`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.
4. **Build and start:**
   ```bash
   docker build -t mayura --build-arg APP_VERSION=$(git describe --tags --always) .
   docker run -d --restart unless-stopped -p 3000:3000 --env-file prod.env mayura
   ```
   Without Docker: `npm ci && npx next build && npx next start -p 3000`.
5. **Check it:** open `https://<your domain>/api/health`. It should say `"ok":true,"db":"up"`.
6. **Schedule the five jobs** (see `docs/runbooks.md` section 5). Each is a `POST` with the header
   `Authorization: Bearer <CRON_SECRET>`:
   - every hour: `/api/cron/payouts`;
   - every day: `/api/cron/escalate`, `/api/cron/usage`, `/api/cron/purge` and `/api/cron/cleanup`.

   Kubernetes users get all of these from `deploy/k8s/layerix.yaml`.
7. **Create the first company:** open `/signup`. The very first company is the install owner. Sign in, then turn on
   two-step login under *Security*. The operator console is at `/platform` and needs two-step login.

## A3. Before the first real payroll

- Move the database to a paid tier with continuous backup, then do the restore drill in `docs/runbooks.md` section 1.
- Have a CA confirm PF, ESIC, professional tax, LWF and TDS settings (see the list in `docs/LAUNCH-CHECKLIST.md`).
- Run one month alongside the old payroll method and compare every payslip before anything is paid.

## A4. Day-to-day running

Everything is in `docs/runbooks.md`:
- backups and restore;
- rotating keys;
- incidents and the error reference codes;
- company deletion and legal hold;
- the schedulers;
- releases.

---

# Part B: Customer guide

## B1. Getting started (company administrator, first day)

1. **Sign up** at the web address you were given. Enter your company name, your name and work email. Type the
   6-digit code from your email.
2. **Turn on two-step login.** Go to *Security* and scan the QR code with Google Authenticator or Microsoft
   Authenticator. Save the 10 recovery codes on paper. Two-step login is needed to release payments and download
   full backups.
3. **Company details** (*HR → Company details*): legal name, address, PF / ESIC / PT numbers. Upload your logo and
   pick your colour. They appear on payslips and emails.
4. **Organisation** (*HR → Organisation and roles*): add branches (each with its **state**; professional tax follows
   the branch's state), departments and teams. A small company can skip this and keep one main office.
5. **Settings** (*HR → Settings*):
   - weekly off and holidays;
   - leave types;
   - salary components;
   - automatic PT, TDS and LWF;
   - minimum wage;
   - whether Finance must confirm payroll.
6. **Add employees** (*HR → Employees*): one by one, or import from Excel. Each employee gets an email to set their
   password.
7. **Admin accounts** (*HR → Admin accounts*): invite Finance staff and branch HR. Give each the narrowest access
   they need (one branch only, for example).
8. **Optional:**
   - *Document storage*: keep employee files in your own SharePoint, NAS or S3 bucket instead of Mayura storage.
   - *Check-in locations and devices*: GPS check-in sites and biometric machines.
   - *Approval rules*: who approves leave and claims, and above which amount.

## B2. Every month: payroll

| Step | Who | Where |
|---|---|---|
| 1. Check attendance and leave are complete | HR / managers | *Attendance*, *Leave and holidays* |
| 2. Run the pre-payroll check and fix what it flags (missing bank details, salary under minimum wage, and so on) | HR | *Payroll* |
| 3. Generate payslips for the month or pay period | HR | *Payroll* |
| 4. Submit to Finance (if your company uses Finance confirmation) | Branch HR | *Payroll* |
| 5. Confirm, or return with a reason | Finance | *Finance review* |
| 6. Payslips are published; employees get an email and a push notice | automatic | |
| 7. Make the bank file, upload it to your bank, then upload the bank's result file | Finance | *Payments*, *Bank file formats* |
| 8. Mark paid (needs two-step login; the person who made the batch can't mark it paid) | a second Finance person | *Payments* |
| 9. Statutory reports: PF ECR, ESIC, PT, TDS 24Q data | HR / Finance | *Statutory reports* |
| 10. Lock the month. A locked month can't be changed; corrections go into next month as arrears | HR administrator | *Payroll* |

Reimbursements are paid apart from salary, on their own dates (for example the 5th and the 20th). Mayura tracks what
is pending and what is already paid, so nothing is paid twice.

## B3. Managers and team leaders

- **Approvals:** leave, expense claims and help-desk requests from your team arrive under *Approvals*. You can
  approve part of a claim line (₹800 of ₹1,000, for example).
- **Away?** Under *Away? Hand off approvals* you can name someone to approve for you while you're out.
- **Team attendance** and **team spend** show only your own people.
- **Check-in locations:** you can add your team's office or site, with a radius, so the team can check in by GPS.

## B4. Employees

- **Payslips:** download any month as a PDF.
- **Attendance:** check in and out from the phone or browser (GPS, if your company uses it; you agree to the location
  notice first and can withdraw it).
- **Leave:** apply, see your balance and the holiday list.
- **Expense claims:** add receipts (photo or PDF). Fuel and travel amounts the system calculates can't be edited.
- **Tax declaration:** choose old or new regime and declare investments, so TDS is right.
- **Loans and advances**, **My documents**, **Help desk** and **My profile**: the last one keeps your bank details,
  which are only shown masked.

## B5. Security, in plain words

- Each company's PAN and bank numbers are encrypted with that company's own key.
- Every change a person makes is written to the *Audit log*, which is never deleted.
- Payments need two different people and a two-step login code.
- The company administrator can make two-step login required for all HR, Finance and owner accounts
  (*HR → Company details*).
- **Leaving:** the administrator can download all the company's data in one file at any time, and can ask for the
  company to be deleted. There is a 30-day wait, and it can be cancelled until then.

## B6. Getting help

If you see an error message with a **ref code** (for example "Server error (ref K7Q2MX)"), send that code to support.
It points straight to what went wrong, without anyone needing your data.
