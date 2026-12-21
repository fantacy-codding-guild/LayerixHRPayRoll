import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";

// Stable link used in emails (Phase 6): sends each person to the right place, keeping the submission id
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const u = await getUser();
  const { id } = await searchParams;
  const q = id && /^[0-9a-f]{24}$/.test(id) ? `?id=${id}` : "";
  redirect(!u ? "/login" : u.role === "emp" ? `/me/payroll-review${q}` : `/hr/payroll-review${q}`);
}
