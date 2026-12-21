import { PageHeader } from "@/components/ui";
import DelegationsView from "@/components/DelegationsView";

export default function Page() {
  return (
    <>
      <PageHeader title="Hand off approvals" subtitle="While you are away, someone else can approve requests that are waiting for you." />
      <DelegationsView />
    </>
  );
}
