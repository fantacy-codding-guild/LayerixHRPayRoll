import { PageHeader } from "@/components/ui";
import SpendView from "@/components/SpendView";

export default function Page() {
  return (<><PageHeader title="Team spend" subtitle="Travel, food, allowance and other expenses claimed by the people you manage." /><SpendView /></>);
}
