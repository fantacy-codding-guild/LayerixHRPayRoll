import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";

// Stable link used in emails: sends each person to the right place
export default async function Page() {
  const u = await getUser();
  redirect(!u ? "/login" : u.acc.staff ? "/hr/payments" : "/me/payments");
}
