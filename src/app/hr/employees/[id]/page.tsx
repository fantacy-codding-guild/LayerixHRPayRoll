import EmployeeForm from "../../../../components/EmployeeForm";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <EmployeeForm id={id} />;
}
