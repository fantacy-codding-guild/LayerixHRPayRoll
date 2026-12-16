"use client";
import RequestPage from "@/components/RequestPage";
import { HELP_CATS } from "@/lib/consts";

export default function Page() {
  return (
    <RequestPage ty="help" title="Help desk" subtitle="Ask HR a question about your payslip, leave, attendance or details." submitLabel="Send to HR"
      fields={[
        { k: "cat", label: "Topic", kind: "select", required: true, options: HELP_CATS.map((c) => ({ v: c, l: c })) },
        { k: "sub", label: "Subject", kind: "text", required: true },
        { k: "body", label: "Your question", kind: "area", required: true },
      ]} />
  );
}
