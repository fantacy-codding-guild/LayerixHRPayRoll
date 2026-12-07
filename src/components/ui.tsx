"use client";
import { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { useRouter } from "next/navigation";

export const inputCls =
  "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:bg-gray-100";

export function Input({ label, hint, ...p }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      <input {...p} className={inputCls} />
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

export function Check({ label, ...p }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-center gap-2 text-sm text-gray-700">
      <input type="checkbox" {...p} className="h-4 w-4 rounded border-gray-300" />
      {label}
    </label>
  );
}

export function Btn({
  variant = "pri", className = "", ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "pri" | "sec" | "danger" }) {
  const v = {
    pri: "bg-indigo-600 text-white hover:bg-indigo-700",
    sec: "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50",
    danger: "bg-red-600 text-white hover:bg-red-700",
  }[variant];
  return (
    <button
      {...p}
      className={`rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50 ${v} ${className}`}
    />
  );
}

export function Card({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-4 rounded-lg bg-white p-4 shadow-sm ring-1 ring-gray-200">
      {(title || right) && (
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Msg({ err, ok }: { err?: string; ok?: string }) {
  if (err) return <p className="mb-3 rounded-md bg-red-50 p-2 text-sm text-red-700">{err}</p>;
  if (ok) return <p className="mb-3 rounded-md bg-green-50 p-2 text-sm text-green-700">{ok}</p>;
  return null;
}

export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow ring-1 ring-gray-200">
        <h1 className="mb-4 text-xl font-bold">{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Logout() {
  const r = useRouter();
  return (
    <button
      className="text-sm text-gray-600 hover:text-red-600"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        r.replace("/login");
        r.refresh();
      }}
    >
      Logout
    </button>
  );
}
