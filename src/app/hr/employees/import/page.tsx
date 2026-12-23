"use client";
import Link from "next/link";
import ImportWizard, { Field } from "@/components/ImportWizard";
import { EMP_FIELDS, EMP_SAMPLE } from "@/lib/empfields";
import { PageHeader, btnCls } from "@/components/ui";

const fields: Field[] = EMP_FIELDS.map(({ key, label, required, aliases }) => ({ key, label, required, aliases }));

export default function ImportEmployees() {
  return (
    <>
      <PageHeader title="Import employees" subtitle="Only Name and Email are required. Every other column is optional and stays empty if missing. Branches, departments and teams in the file that don't exist yet are created for you, Role makes someone the manager of their branch, department or team, and a Monthly Gross is split into Basic, HRA, travel and special with your company's percentages."
        actions={<Link href="/hr/employees" className={btnCls("sec")}>Back to employees</Link>} />
      <ImportWizard fields={fields} endpoint="/api/employees/import" sample={EMP_SAMPLE} templateName="employees-template.csv" templateHref="/api/employees/import" showMode linkKeys={["mgr", "posn"]} />
    </>
  );
}
