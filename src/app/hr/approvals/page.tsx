import ApprovalsInbox from "@/components/ApprovalsInbox";
import { getUser } from "@/lib/auth";

export default async function Page() {
  return <ApprovalsInbox hr={!!(await getUser())?.acc.hr} />; // the owner and Finance see only what waits for them
}
