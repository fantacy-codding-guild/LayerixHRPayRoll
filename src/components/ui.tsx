"use client";
import { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { Icon } from "./icons";

export const inputCls =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:bg-slate-100 disabled:text-slate-500";

/** Mayura's mark: a peacock-feather eye (teal, turquoise, gold, indigo heart) and a classic serif wordmark.
 *  Inline SVG so it stays sharp at any size and uses the page's serif font. `dark` = for teal backgrounds. */
export function Logo({ className = "h-9", dark = false }: { className?: string; dark?: boolean }) {
  return (
    <svg viewBox="0 0 196 48" role="img" aria-label="Mayura HR and Payroll" className={`w-auto ${className}`}>
      <FeatherEye dark={dark} />
      <text x="50" y="28" className="font-serif" fontSize="25" fontWeight="600" fill={dark ? "#ffffff" : "#003d44"}>Mayura</text>
      <text x="51" y="42" fontSize="9.6" fontWeight="600" fill={dark ? "#7fd3d8" : "#00737f"} letterSpacing="2">HR &amp; PAYROLL</text>
    </svg>
  );
}

/** The feather eye alone, drawn in a 48 x 48 box. */
export function FeatherEye({ dark = false }: { dark?: boolean }) {
  return (
    <g>
      <path d="M24 3 C31 11 38 19 38 28 A14 14 0 0 1 10 28 C10 19 17 11 24 3 Z" fill={dark ? "#0a8f99" : "#00737f"} />
      <ellipse cx="24" cy="29" rx="9.5" ry="10.5" fill="#d4af37" />
      <ellipse cx="24" cy="30" rx="6.6" ry="7.4" fill="#2fa3a9" />
      <ellipse cx="24" cy="31" rx="3.6" ry="4.3" fill="#1b2a6b" />
      <path d="M24 42 Q24.5 45 23 47" stroke={dark ? "#7fd3d8" : "#003d44"} strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </g>
  );
}

export function Input({ label, hint, ...p }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-slate-600">{label}</span>
      <input {...p} className={inputCls} />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Check({ label, ...p }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" {...p} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
      {label}
    </label>
  );
}

type Variant = "pri" | "sec" | "danger" | "ghost";
export const btnCls = (variant: Variant = "pri", extra = "") =>
  `inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
    {
      pri: "bg-brand-600 text-white shadow-sm hover:bg-brand-700",
      sec: "border border-slate-300 bg-white text-slate-700 shadow-sm hover:bg-slate-50",
      danger: "bg-red-600 text-white shadow-sm hover:bg-red-700",
      ghost: "text-slate-600 hover:bg-slate-100",
    }[variant]
  } ${extra}`;

export function Btn({ variant = "pri", className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button {...p} className={btnCls(variant, className)} />;
}

export function Card({
  title, subtitle, right, flush = false, children, className = "",
}: { title?: string; subtitle?: string; right?: ReactNode; flush?: boolean; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(0,44,49,0.04),0_4px_16px_-8px_rgba(0,44,49,0.08)] ${className}`}>
      {(title || right) && (
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-serif text-[15px] font-semibold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {right}
        </div>
      )}
      <div className={flush ? "" : "p-5"}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-serif text-[1.7rem] font-semibold leading-tight text-brand-900">{title}</h1>
        <span aria-hidden className="mt-2 block h-0.5 w-10 rounded-full bg-gold-500" />
        {subtitle && <p className="mt-2 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const tones = {
  brand: "border-l-brand-600",
  accent: "border-l-accent-500",
  amber: "border-l-amber-500",
  slate: "border-l-slate-400",
  sapphire: "border-l-sapphire-500",
  plum: "border-l-plum-500",
  gold: "border-l-gold-500",
};
export function Stat({ label, value, sub, tone = "brand" }: { label: string; value: ReactNode; sub?: ReactNode; tone?: keyof typeof tones }) {
  return (
    <div className={`rounded-xl border border-l-4 border-slate-200 bg-white p-4 shadow-sm hover:-translate-y-0.5 hover:shadow-md motion-safe:transition ${tones[tone]}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
      {sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

const badgeTones = {
  green: "bg-accent-50 text-accent-700 ring-accent-600/20",
  amber: "bg-amber-50 text-amber-700 ring-amber-600/20",
  red: "bg-red-50 text-red-700 ring-red-600/20",
  slate: "bg-slate-100 text-slate-600 ring-slate-500/20",
  blue: "bg-brand-50 text-brand-700 ring-brand-600/20",
  sapphire: "bg-sapphire-50 text-sapphire-700 ring-sapphire-500/20",
  plum: "bg-plum-50 text-plum-700 ring-plum-500/20",
  gold: "bg-gold-50 text-gold-700 ring-gold-500/30",
};
export function Badge({ tone = "slate", children }: { tone?: keyof typeof badgeTones; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${badgeTones[tone]}`}>{children}</span>;
}

export function Msg({ err, ok }: { err?: string; ok?: string }) {
  if (err) return <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 animate-fade">{err}</p>;
  if (ok) return <p className="mb-4 rounded-lg border border-accent-100 bg-accent-50 px-3 py-2 text-sm text-accent-700 animate-fade">{ok}</p>;
  return null;
}

export function Empty({ title, text }: { title: string; text?: string }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {text && <p className="mt-1 text-sm text-slate-500">{text}</p>}
    </div>
  );
}

export function Avatar({ name, src, size = "h-9 w-9 text-xs" }: { name?: string; src?: string; size?: string }) {
  const ini = (name || "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  // eslint-disable-next-line @next/next/no-img-element
  if (src) return <img src={src} alt="" className={`${size} shrink-0 rounded-full object-cover`} />;
  return <span className={`${size} flex shrink-0 items-center justify-center rounded-full bg-brand-100 font-semibold text-brand-700`}>{ini || "?"}</span>;
}

export function AuthShell({ title, subtitle, children, wide = false }: { title: string; subtitle?: string; children: ReactNode; wide?: boolean }) {
  const points = ["Payslips and PF details, available any time", "Role-based access for HR, management and staff", "Built for Indian payroll: PF, ESIC and professional tax"];
  return (
    <div className="flex min-h-screen">
      <aside className="relative hidden w-[40%] max-w-lg flex-col justify-between overflow-hidden bg-gradient-to-br from-brand-800 via-brand-700 to-brand-900 p-10 text-white lg:flex">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/5" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-plum-500/25" />
        <div className="pointer-events-none absolute right-10 top-1/2 h-40 w-40 rounded-full bg-gold-500/10" />
        <div className="relative inline-block self-start rounded-xl bg-white px-4 py-3 shadow-lg"><Logo className="h-10" /></div>
        <div className="relative">
          <h2 className="font-serif text-3xl font-semibold leading-tight">Payroll and HR in one secure portal</h2>
          <ul className="mt-6 space-y-3 text-sm text-brand-100">
            {points.map((t) => (
              <li key={t} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gold-500 text-brand-900"><Icon name="check" className="h-3 w-3" /></span>
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-brand-200">&copy; Mayura HR &amp; Payroll</p>
      </aside>
      <main className="flex flex-1 justify-center overflow-y-auto px-5 py-10 sm:items-center">
        <div className={`w-full animate-rise ${wide ? "max-w-3xl" : "max-w-md"}`}>
          <div className="mb-6 lg:hidden"><Logo className="h-9" /></div>
          <h1 className="font-serif text-2xl font-semibold text-brand-900">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">{children}</div>
        </div>
      </main>
    </div>
  );
}
