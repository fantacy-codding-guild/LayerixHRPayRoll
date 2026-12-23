"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { Avatar, Logo } from "./ui";
import { Icon, IconName } from "./icons";
import { api } from "@/lib/client";
import type { Workspace } from "@/lib/nav";

export type NavEntry = { section: string } | { href: string; label: string; icon: IconName; badge?: boolean };

export type Brand = { logo: string | null; name: string; bundled: boolean };

// an uploaded logo (HR > Company > Branding), else the bundled Layerix logo
function BrandMark({ brand, className }: { brand?: Brand; className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (brand?.logo) return <img src={brand.logo} alt={brand.name} className={`w-auto max-w-[200px] object-contain ${className}`} />;
  return <Logo className={className} />;
}

const hasBadge = (nav: NavEntry[]) => nav.some((n) => "badge" in n && n.badge);
const holds = (w: Workspace, path: string) => w.nav.some((n) => "href" in n && n.href !== "/me" && (path === n.href || path.startsWith(n.href + "/")));

/** `accounts`: what this login can switch between (office, manager, own). Someone with one account sees no switch. */
export default function Shell({ name, roleLabel, accounts, securityHref, brand, children }: { name: string; roleLabel: string; accounts: Workspace[]; securityHref: string; brand?: Brand; children: ReactNode }) {
  const path = usePathname();
  const byKey = (k: Workspace["key"]) => accounts.find((w) => w.key === k);
  const mgr = byKey("mgr");
  const here = (path.startsWith("/hr") ? byKey("hr") : mgr && holds(mgr, path) ? mgr : byKey("me")) ?? accounts[0];
  const others = accounts.filter((w) => w !== here), nav = here?.nav ?? [];
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const wantsBadge = accounts.some((w) => hasBadge(w.nav));
  const active = (h: string) => (h === "/hr" || h === "/me" ? path === h : path === h || path.startsWith(h + "/"));

  useEffect(() => {
    if (!wantsBadge) return;
    api<{ n: number }>("/api/approvals/count").then((r) => setCount(r.n)).catch(() => {});
  }, [wantsBadge, path]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  // requests waiting in the account you are not in
  const waiting = (w: Workspace) => count > 0 && hasBadge(w.nav) && !hasBadge(nav) && <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">{count}</span>;

  const sidebar = (
    <div className="flex h-full flex-col bg-white">
      <div className="border-b border-slate-100 px-5 py-5"><BrandMark brand={brand} className="h-11" /></div>
      {others.length > 0 && (
        <div className="mx-3 mt-3 space-y-1.5">
          <p className="px-1 text-xs text-slate-500">You are in <b className="font-semibold text-slate-900">{here.label}</b></p>
          {others.map((w) => (
            <Link key={w.key} href={w.href} onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800 hover:bg-brand-100">
              <Icon name="swap" className="h-4 w-4" /> <span className="flex-1">Switch to {w.label}</span>{waiting(w)}
            </Link>
          ))}
        </div>
      )}
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {nav.map((n, i) =>
          "section" in n ? (
            <p key={i} className="px-3 pb-1.5 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400 first:pt-1">{n.section}</p>
          ) : (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)}
              className={`relative mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${active(n.href) ? "bg-brand-50 text-brand-800 before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-gold-500" : "text-slate-600 hover:translate-x-0.5 hover:bg-slate-50 hover:text-slate-900"}`}>
              <Icon name={n.icon} className={`h-[18px] w-[18px] ${active(n.href) ? "text-brand-600" : "text-slate-400"}`} />
              <span className="flex-1">{n.label}</span>
              {n.badge && count > 0 && <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">{count}</span>}
            </Link>
          )
        )}
      </nav>
      <div className="border-t border-slate-100 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <Avatar name={name} />
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-900">{name}</p><p className="truncate text-xs text-slate-500">{roleLabel}</p></div>
        </div>
        <Link href={securityHref} onClick={() => setOpen(false)} className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">
          <Icon name="lock" className="h-[18px] w-[18px]" /> Security
        </Link>
        <button onClick={logout} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-red-50 hover:text-red-600">
          <Icon name="logout" className="h-[18px] w-[18px]" /> Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 lg:block">{sidebar}</aside>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:hidden">
        <BrandMark brand={brand} className="h-8" />
        {others[0] && <Link href={others[0].href} className="ml-auto mr-2 flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1.5 text-xs font-medium text-brand-800"><Icon name="swap" className="h-3.5 w-3.5" />{others[0].label}{waiting(others[0])}</Link>}
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Icon name="menu" /></button>
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 animate-fade bg-brand-900/40 backdrop-blur-[2px]" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 shadow-xl">
            {sidebar}
            <button onClick={() => setOpen(false)} aria-label="Close menu" className="absolute right-3 top-4 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><Icon name="x" /></button>
          </div>
        </div>
      )}
      <main className="lg:pl-64"><div key={path} className="mx-auto max-w-7xl animate-rise px-4 py-6 sm:px-8 sm:py-8">{children}</div></main>
    </div>
  );
}
