import EmployeeForm from "@/components/EmployeeForm";

// ?account=<id>: turn a login-only HR / Finance / owner account into an employee (from the Admin accounts page)
export default async function Page({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  const { account } = await searchParams;
  return <EmployeeForm account={account && /^[0-9a-f]{24}$/.test(account) ? account : undefined} />;
}
