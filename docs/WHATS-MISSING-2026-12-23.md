# Layerix HR & Payroll: what is missing

**Date:** 23 December 2026

**How it was checked:** I read the code, then rebuilt your setup on a throwaway test database (three branches, admin
accounts as branch heads, a few technicians) and signed in as each kind of person. Your live data was not touched.

## Status: steps 1 to 4 are built (23 December)

| Step | Status |
|---|---|
| 1. One list of branches and departments | Built. The old lists convert by themselves the first time HR opens Organisation or adds a person. Settings no longer has a copy. |
| 2. HR pages and downloads limited to the person's branches | Built |
| 3. One list of people | Built. **Add employee** starts with "Who is this person?". An HR login can become an employee and keep the same sign-in. |
| 4. Menu and home page by role | Built, with a team overview for managers and a dashboard by branch |
| 5. The employee fills in their own details | **Not built yet.** Adding someone now needs only name, email, employee ID and joining date; HR can add the rest later. |
| 6. Small items | Invite emails for HR, Finance and MD, and the extra import columns: built. "Send invite again" and one backup page: not yet. |

The rest of this report describes the app **before** these changes.

## The short answer

The rules for "who may see what" exist and mostly work. **The screens were never connected to them.** You can give
someone a role, but their menu and pages don't change. The app decides what to show from the *type of account* a person
has, and there are only two types you can create: a full HR administrator, or an employee.

That causes nearly everything you noticed:

1. Branches and departments are kept in two separate lists.
2. People are created in two places, and nobody can be both an employee and HR.
3. There is no way to create a branch HR.
4. A branch manager has no dashboard and no employee list.
5. HR has to type details that the technician should fill in.

## Check these now

| What | Why it matters |
|---|---|
| **Swaminathan R and Vijaya Lakshmi Ganesh are full HR administrators** | Once they activate, they can see every salary and bank number in all branches, run payroll and change settings. If they should only manage a branch, that is far too much access. Today the app offers no smaller HR account. |
| **The Delhi branch is saved with the state Karnataka** | Professional tax follows the branch's state. Karnataka charges it and Delhi doesn't, so Delhi staff could have it deducted wrongly if automatic professional tax is on. Fix: Organisation → Branches → Edit. |
| **Their accounts still say "Invited"** | The app sends no email when you add an admin account. Tell them to open the site and choose "First time login". |

## What is missing

### 1. Branches and departments: two lists

| Today | Result |
|---|---|
| **Settings** has name lists. **Organisation** has the real records, with head, state and code. | A branch added in Organisation appears in Settings. A branch or department added in Settings **never** appears in Organisation. In the test, "Mumbai" and a department added in Settings did not show up there. |
| The Excel import adds new branches and departments to the Settings list. | They have no head, no state and no manager. |
| Organisation tells you to run `npm run migrate:org`. | You should never have to run a command. A new company should start in the new structure. |

### 2. People: two places, and no link between them

| Today | Result |
|---|---|
| **Admin accounts** and **Employees** are separate, and one email can be used only once. | An employee can't be made HR: "Email already registered". |
| Admin accounts are not employees. | HR staff have no payslip, attendance or leave, and are not in payroll. |
| "Reports to" lists only employees. | Swaminathan heads all three branches, but nobody can be set to report to him. |
| A manager can be made in four ways: head of a branch, "Manager access", "Reports to", or a role assignment. Finance can be made in two. | The ways don't agree with each other, so results are unpredictable. |
| "Manager access" and "Finance access" on the employee form use the old structure. | After converting to the new one, they stop working. A person with the Finance tick sees the Payments menu but is refused when they open it. |

### 3. Each role's screens

| Person | What works | What is missing |
|---|---|---|
| **Company HR** | Everything | Their own payslip, leave and attendance |
| **Branch HR** | The rules can limit HR to one branch | **No screen can create one.** Give an employee the HR role for a branch and they still see only the employee menu. Opening the HR pages sends them back to sign-in. |
| **Branch manager** | Approvals, team spend, check-in locations | No dashboard and no employee list. "Team attendance" was **empty** for a branch head, because that page still reads the old settings. |
| **Finance** | The rules work | A person given the Finance role gets **no Payments menu** |
| **Owner / MD** | Dashboard, reports, payments (view) | No view by branch |
| **Employee / technician** | Attendance, leave, payslips, claims, documents | Can't fill in or correct their own details |

### 4. Not safe for branch HR yet

These pages ignore the branch limit. **Nobody can reach them this way today**, because no screen creates a branch HR.
They must be fixed before one can.

- The dashboard showed the whole company's salary total and top earners.
- The employee download included other branches' staff.
- Statutory reports and tax challans cover the whole company.
- Branch HR could mark another branch's employee as "left".

### 5. Adding an employee

HR must fill about 30 boxes, and the employee can change none of them. Their profile page says "Ask HR if anything needs
to change".

| HR should enter | The employee should enter at first sign-in |
|---|---|
| Name, email, employee ID, designation | Photo, date of birth, gender, mobile |
| Branch, department, reports to | PAN, last 4 digits of Aadhaar, UAN, PF and ESIC numbers |
| Joining date, salary, PF and ESIC applicable | Bank account and IFSC, with a cancelled cheque or passbook |

HR should check PAN and bank details before payroll uses them.

### 6. Smaller gaps

- There is no "send invite again" button.
- The Excel import has no "Reports to", gender, team or biometric number column.
- Backup is in two places: Settings, and Company details.

## The structure I recommend

**One website and one sign-in. The menu and home page follow the person's role.** Separate websites for each role would
mean several logins and several copies of the same page, and someone who is both a manager and an employee would need
two accounts.

Everyone is a person in one list. Access is added on top:

| Role | Covers | Home page and menu |
|---|---|---|
| Employee / technician | Self | My attendance, leave, payslips, claims, documents, profile |
| Team lead or department manager | Their team or department | The above + My team: people, attendance, approvals, spend |
| Branch manager | Their branch | The above + branch dashboard: headcount, present today, pending approvals. **No salaries.** |
| Branch HR | Chosen branches | HR pages for those branches only |
| Company HR | All branches | All HR pages, with a branch filter |
| Finance | Whole company | Payroll review, payments, reports |
| Owner / MD | Whole company, view only | Company dashboard, compared by branch |

This allows either way of working: one HR for the whole company, or an HR in each branch. You can start with one and add
branch HR later without another rebuild.

## Order of work

| Step | What | Why in this order |
|---|---|---|
| 1 | One list of branches and departments. Convert automatically and remove the Settings copy. | Everything else depends on it |
| 2 | Limit every HR page and download to the person's branches | Must come before branch HR exists |
| 3 | One list of people. Any person can be given HR, Finance or Owner access from their own page. | Replaces Admin accounts and the old ticks |
| 4 | Menu and home page by role, with the new branch manager dashboard | Needs steps 1 to 3 |
| 5 | Short "Add employee" form, and the employee completes their own profile for HR to check | Can follow separately |
| 6 | Invite emails, extra import columns, one backup page | Small items |

Each step gets tests that sign in as every role and try to open another branch's data.
