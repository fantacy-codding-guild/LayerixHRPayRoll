import EmployeeForm from "@/components/EmployeeForm";
import EmployeeDocs from "@/components/EmployeeDocs";
import SalaryRevisions from "@/components/SalaryRevisions";
import FnfPanel from "@/components/FnfPanel";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <EmployeeForm id={id} />
      <SalaryRevisions uid={id} />
      <FnfPanel uid={id} />
      <section id="documents" className="mt-10 border-t border-slate-200 pt-8">
        <h2 className="mb-4 font-serif text-xl font-semibold text-slate-900">Documents</h2>
        <EmployeeDocs uid={id} header={false} />
      </section>
    </>
  );
}
