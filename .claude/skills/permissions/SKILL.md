---
name: permissions
description: Use when adding or changing any API route, server action, page or query that returns employee, salary, expense or payment data.
---

# Access control rules

- Check access on the server with `can(user, permission, target)`. A hidden button is not security.
- Every API route calls `can()` first. No route trusts a role name, a query parameter or a client-sent scope.
- Scope comes from the user's role assignments (branch, department, team, self), never from request input.
- Lists must filter by scope in the database query, not after fetching.
- A user can never approve, release or pay their own item. Check `createdBy !== actor` for payments and `uid !== actor` for approvals.
- Payment preparation (`payment.prepare`) and release (`payment.release`) are separate permissions held by different people.
- Salary figures need `salary.view` and scope. Bank and PAN fields need their own permission and are masked by default.
- When adding a permission, add it to the seed, the role editor and a permission-matrix test.
- Test the API directly with a user from another branch. A passing screen test is not enough.
- Log permission denials and every status change to the audit log with actor and time.
