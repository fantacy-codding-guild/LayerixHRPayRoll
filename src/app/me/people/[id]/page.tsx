import EmployeeForm from "@/components/EmployeeForm";

// For a role that lets someone outside HR edit people (an area supervisor). The API decides what they see.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EmployeeForm id={id} base="/me/people" />;
}
