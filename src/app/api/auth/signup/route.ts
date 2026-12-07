import bcrypt from "bcryptjs";
import { db } from "../../../../lib/db";
import { Company, User } from "../../../../lib/models";
import { handler, body, ok, HttpError } from "../../../../lib/api";
import { signupZ } from "../../../../lib/validate";
import { setSession } from "../../../../lib/auth";

export const POST = handler(async (req: Request) => {
  const d = await body(req, signupZ);
  await db();
  // Safety: only the first company can self-register. Set ALLOW_MORE_COMPANIES=true to open it.
  if (
    (await Company.estimatedDocumentCount()) > 0 &&
    process.env.ALLOW_MORE_COMPANIES !== "true"
  )
    throw new HttpError(403, "Signup is closed. Ask your HR admin.");
  if (await User.exists({ email: d.email }))
    throw new HttpError(409, "Email already registered");
  const { hrName, email, password, ...co } = d;
  const c = await Company.create(co);
  const u = await User.create({
    cid: c._id,
    email,
    role: "hr",
    name: hrName,
    active: true,
    pw: await bcrypt.hash(password, 10),
  });
  await setSession(String(u._id));
  return ok({ role: "hr" });
});
