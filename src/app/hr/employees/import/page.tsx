"use client";
import Link from "next/link";
import ImportWizard, { Field } from "../../../../components/ImportWizard";
import { PageHeader, btnCls } from "../../../../components/ui";

const fields: Field[] = [
  { key: "name", label: "Name", required: true, aliases: ["employee name", "full name"] },
  { key: "email", label: "Email", required: true, aliases: ["email id", "mail", "official email"] },
  { key: "eid", label: "Employee ID", aliases: ["emp id", "empid", "employee code", "emp code", "id"] },
  { key: "desig", label: "Designation", aliases: ["title", "role", "position"] },
  { key: "dept", label: "Department", aliases: ["dept"] },
  { key: "loc", label: "Location", aliases: ["work location", "branch", "office"] },
  { key: "doj", label: "Date of Joining", aliases: ["doj", "joining date", "date of join"] },
  { key: "dob", label: "Date of Birth", aliases: ["dob", "birth date"] },
  { key: "phone", label: "Mobile", aliases: ["phone", "mobile number", "contact", "contact number"] },
  { key: "pan", label: "PAN", aliases: ["pan number", "pan no"] },
  { key: "aadhaar4", label: "Aadhaar", aliases: ["aadhar", "aadhaar number", "aadhar number"] },
  { key: "uan", label: "UAN", aliases: ["uan number"] },
  { key: "pfNo", label: "PF Number", aliases: ["pf account number", "pf no", "pf account"] },
  { key: "esicNo", label: "ESIC Number", aliases: ["esic no", "esi number", "esi no"] },
  { key: "bank", label: "Bank Name", aliases: ["bank"] },
  { key: "acc", label: "Account Number", aliases: ["bank account", "account no", "bank account number", "a/c no"] },
  { key: "ifsc", label: "IFSC", aliases: ["ifsc code"] },
  { key: "basic", label: "Basic", aliases: ["basic salary", "basic pay"] },
  { key: "hra", label: "HRA", aliases: ["house rent allowance"] },
  { key: "ta", label: "Travel Allowance", aliases: ["ta", "travel", "conveyance"] },
  { key: "sp", label: "Special Allowance", aliases: ["sp", "special"] },
  { key: "pf", label: "PF Applicable", aliases: ["pf"] },
  { key: "esic", label: "ESIC Applicable", aliases: ["esic", "esi"] },
];

const sample = {
  name: "Asha Rao", email: "asha@company.com", eid: "LX001", desig: "Engineer", dept: "IT", loc: "Bangalore", doj: "01/06/2024", dob: "15/08/1995",
  phone: "9876543210", pan: "ABCDE1234F", aadhaar4: "1234", uan: "100123456789", bank: "HDFC Bank", acc: "50100123456789", ifsc: "HDFC0001234",
  basic: "20000", hra: "8000", ta: "2000", sp: "10000", pf: "Yes", esic: "No",
};

export default function ImportEmployees() {
  return (
    <>
      <PageHeader title="Import employees" subtitle="Only Name and Email are required. Every other column is optional and stays empty if missing."
        actions={<Link href="/hr/employees" className={btnCls("sec")}>Back to employees</Link>} />
      <ImportWizard fields={fields} endpoint="/api/employees/import" sample={sample} templateName="employees-template.csv" showMode />
    </>
  );
}
