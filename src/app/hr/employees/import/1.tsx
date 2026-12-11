// "use client";
// import Link from "next/link";
// import ImportWizard, { Field } from "../../../../components/ImportWizard";

// const fields: Field[] = [
//   {
//     key: "name",
//     label: "Name",
//     required: true,
//     aliases: ["employee name", "full name"],
//   },
//   {
//     key: "email",
//     label: "Email",
//     required: true,
//     aliases: ["email id", "mail", "official email"],
//   },
//   {
//     key: "eid",
//     label: "Employee ID",
//     aliases: ["emp id", "empid", "employee code", "emp code", "id"],
//   },
//   {
//     key: "desig",
//     label: "Designation",
//     aliases: ["title", "role", "position"],
//   },
//   { key: "dept", label: "Department", aliases: ["dept"] },
//   {
//     key: "doj",
//     label: "Date of Joining",
//     aliases: ["doj", "joining date", "date of join"],
//   },
//   {
//     key: "phone",
//     label: "Mobile",
//     aliases: ["phone", "mobile number", "contact", "contact number"],
//   },
//   { key: "pan", label: "PAN", aliases: ["pan number", "pan no"] },
//   {
//     key: "aadhaar4",
//     label: "Aadhaar",
//     aliases: ["aadhar", "aadhaar number", "aadhar number"],
//   },
//   { key: "uan", label: "UAN", aliases: ["uan number"] },
//   {
//     key: "pfNo",
//     label: "PF Number",
//     aliases: ["pf account number", "pf no", "pf account"],
//   },
//   {
//     key: "esicNo",
//     label: "ESIC Number",
//     aliases: ["esic no", "esi number", "esi no"],
//   },
//   { key: "bank", label: "Bank Name", aliases: ["bank"] },
//   {
//     key: "acc",
//     label: "Account Number",
//     aliases: ["bank account", "account no", "bank account number", "a/c no"],
//   },
//   { key: "ifsc", label: "IFSC", aliases: ["ifsc code"] },
//   { key: "basic", label: "Basic", aliases: ["basic salary", "basic pay"] },
//   { key: "hra", label: "HRA", aliases: ["house rent allowance"] },
//   {
//     key: "ta",
//     label: "Travel Allowance",
//     aliases: ["ta", "travel", "conveyance"],
//   },
//   { key: "sp", label: "Special Allowance", aliases: ["sp", "special"] },
//   { key: "pf", label: "PF Applicable", aliases: ["pf"] },
//   { key: "esic", label: "ESIC Applicable", aliases: ["esic", "esi"] },
// ];

// const sample = [
//   "Asha Rao",
//   "asha@company.com",
//   "LX001",
//   "Engineer",
//   "IT",
//   "01/06/2024",
//   "9876543210",
//   "ABCDE1234F",
//   "1234",
//   "100123456789",
//   "",
//   "",
//   "HDFC Bank",
//   "50100123456789",
//   "HDFC0001234",
//   "20000",
//   "8000",
//   "2000",
//   "10000",
//   "Yes",
//   "No",
// ];

// export default function ImportEmployees() {
//   return (
//     <>
//       <div className="mb-3 flex items-center justify-between">
//         <h1 className="text-xl font-bold">Import employees</h1>
//         <Link href="/hr" className="text-sm text-indigo-600">
//           Back to employees
//         </Link>
//       </div>
//       <p className="mb-4 text-sm text-gray-600">
//         Only <b>Name</b> and <b>Email</b> are required (email is the
//         employee&apos;s login). Every other column is optional and stays empty
//         if missing. Without a Basic salary no payslip is generated for that
//         person until you add it.
//       </p>
//       <ImportWizard
//         fields={fields}
//         endpoint="/api/employees/import"
//         sample={sample}
//         templateName="employees-template.csv"
//         showMode
//       />
//     </>
//   );
// }
