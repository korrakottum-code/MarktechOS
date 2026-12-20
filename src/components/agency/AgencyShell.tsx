"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftRight, BarChart3, ClipboardList, Gauge, Link2, ListChecks, LogOut, Menu, Route, Settings, X, Moon } from "lucide-react";
import { useAuthSession } from "@/lib/use-auth-session";
import { ExcludedPagesProvider } from "@/lib/use-excluded-pages";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

const NAV = [
  {
    group: "วันนี้",
    items: [
      { href: "/accounts", label: "ภาพรวมบัญชี", icon: Gauge },
      { href: "/actions", label: "งานวันนี้", icon: ListChecks },
      { href: "/tasks", label: "งานที่มอบหมาย", icon: ClipboardList },
      { href: "/summary", label: "สรุปประจำวัน", icon: Moon },
    ],
  },
  {
    group: "ลูกค้า",
    items: [
      { href: "/journey", label: "เส้นทางลูกค้า", icon: Route },
      { href: "/queue-match", label: "จับคู่คิวกับแชท", icon: Link2 },
    ],
  },
  {
    group: "รายงาน",
    items: [
      { href: "/report", label: "รายงานแอด", icon: BarChart3, clientToo: true },
      { href: "/compare", label: "เทียบเดือน", icon: ArrowLeftRight },
    ],
  },
  {
    group: "ตั้งค่า",
    items: [
      { href: "/admin", label: "ผู้ใช้และสิทธิ์", icon: Settings, adminOnly: true },
    ],
  },
] as { group: string; items: { href: string; label: string; icon: typeof Gauge; adminOnly?: boolean; clientToo?: boolean }[] }[];
const TITLES: Record<string, string> = { "/report": "รายงานแอด", "/compare": "เทียบเดือน", "/admin": "ผู้ใช้และสิทธิ์", "/accounts": "ภาพรวมบัญชี", "/tasks": "งานที่มอบหมาย", "/actions": "งานวันนี้", "/summary": "สรุปประจำวัน", "/journey": "เส้นทางลูกค้า", "/queue-match": "จับคู่คิวกับแชท" };
const ROLE_TH: Record<string, string> = { ceo: "ผู้บริหาร", admin: "แอดมินระบบ", finance: "บัญชี", am: "ผู้ดูแลลูกค้า", content: "คอนเทนต์", ads: "คนยิงแอด", client: "ลูกค้า" };

const TH_DAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
function bangkokToday() {
  const d = new Date(Date.now() + 7 * 3600_000);
  return `${TH_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`;
}

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-3 px-2">
      <span className="grid h-9 w-9 place-items-center rounded-[10px] bg-os-lime text-[15px] font-extrabold text-os-bg">M</span>
      <span className="leading-tight">
        <span className="block text-[15px] font-bold tracking-tight text-os-text">Marktech</span>
        <span className="block text-[12px] font-medium text-os-faint">Agency OS</span>
      </span>
    </Link>
  );
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user } = useAuthSession();
  const isAdmin = user?.role === "admin" || user?.role === "ceo";
  const isClient = user?.role === "client";
  const groups = NAV
    .map(g => ({ ...g, items: g.items.filter(it => (!it.adminOnly || isAdmin) && (!isClient || it.clientToo)) }))
    .filter(g => g.items.length > 0);
  return (
    <nav className="mt-8 space-y-6">
      {groups.map(g => (
        <div key={g.group}>
          <p className="px-3 text-[12px] font-medium text-os-faint">{g.group}</p>
          <ul className="mt-2 space-y-0.5">
            {g.items.map(it => {
              const active = pathname === it.href || (it.href === "/report" && pathname.startsWith("/page/"));
              const Icon = it.icon;
              return (
                <li key={it.href}>
                  <Link href={it.href} onClick={onNavigate}
                    className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium transition
                      ${active ? "bg-os-raised text-os-text" : "text-os-muted hover:bg-white/[0.03] hover:text-os-text"}`}>
                    {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-os-lime" />}
                    <Icon size={18} className={active ? "text-os-lime" : "text-os-faint group-hover:text-os-muted"} />
                    {it.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function UserCard() {
  const router = useRouter();
  const { user } = useAuthSession();
  const name = user?.username ?? "ผู้ใช้";
  const logout = async () => {
    await getSupabaseBrowserClient().auth.signOut();
    router.push("/login");
    router.refresh();
  };
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-os-card p-3 ring-1 ring-white/[0.05]">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-os-violet to-os-lime text-[14px] font-bold text-os-bg">
        {name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[14px] font-semibold text-os-text">{name}</p>
        <p className="text-[12px] text-os-faint">{user ? ROLE_TH[user.role] ?? user.role : "—"}</p>
      </div>
      <button onClick={logout} title="ออกจากระบบ" className="rounded-lg p-2 text-os-faint transition hover:bg-white/[0.05] hover:text-os-text">
        <LogOut size={16} />
      </button>
    </div>
  );
}

function SidebarBody({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col px-4 py-6">
      <Logo />
      <Nav onNavigate={onNavigate} />
      <div className="mt-auto space-y-3">
        <UserCard />
      </div>
    </div>
  );
}

export default function AgencyShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const today = bangkokToday();

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[248px] border-r border-white/[0.05] bg-os-panel lg:block">
        <SidebarBody />
      </aside>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/70" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[264px] bg-os-panel">
            <button onClick={() => setOpen(false)} className="absolute right-3 top-5 rounded-lg p-2 text-os-muted"><X size={18} /></button>
            <SidebarBody onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-[248px]">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-4 border-b border-white/[0.05] bg-os-bg/80 px-4 backdrop-blur-xl sm:px-8">
          <button onClick={() => setOpen(true)} className="rounded-lg p-2 text-os-muted lg:hidden"><Menu size={20} /></button>
          <div className="flex items-center gap-2 text-[14px]">
            <span className="text-os-faint">Agency OS</span>
            <span className="text-os-faint">/</span>
            <span className="font-semibold text-os-text">{TITLES[pathname] ?? (pathname.startsWith("/page/") ? "รายงานรายเพจ" : "")}</span>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <span suppressHydrationWarning className="hidden rounded-xl bg-os-card px-3 py-2 text-[13px] font-medium text-os-muted ring-1 ring-white/[0.05] sm:block">{today}</span>
          </div>
        </header>
        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-8"><ExcludedPagesProvider>{children}</ExcludedPagesProvider></main>
      </div>
    </div>
  );
}
