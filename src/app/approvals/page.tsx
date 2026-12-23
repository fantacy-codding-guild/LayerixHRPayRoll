import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";

export default async function Page() {
  const u = await getUser();
  redirect(!u ? "/login" : u.acc.staff ? "/hr/approvals" : "/me/approvals");
}
