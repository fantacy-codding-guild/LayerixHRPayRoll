import { redirect } from "next/navigation";
import { getUser, homeOf } from "@/lib/auth";
import { SetupMfa } from "@/components/SetupMfa";

// Phase 9: the only page staff can open until they set up two-step login, when their company requires it.
export default async function Page() {
  const u = await getUser();
  if (!u) redirect("/login");
  if (!u.mfaNeeded) redirect(homeOf(u));
  return <SetupMfa home={homeOf(u)} />;
}
