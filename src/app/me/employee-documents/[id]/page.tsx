import EmployeeDocs from "@/components/EmployeeDocs";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EmployeeDocs uid={id} back="/me/employee-documents" />;
}
