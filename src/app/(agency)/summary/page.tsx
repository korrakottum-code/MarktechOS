"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FLAG_LABELS } from "@/lib/page-status";
import { thDate, thDay } from "@/lib/thai-date";
import { AlertTriangle, Check, ClipboardCopy, Loader2, Moon } from "lucide-react";

// ── Evening summary: one page the team reads before going home ───────────────
// Built from the same APIs as ภาพรวมบัญชี, งานวันนี้ and งานที่มอบหมาย, so the
// numbers always match those pages. The text block is ready to paste into LINE
// until the LINE OA is connected and this can be sent automatically.

type Day = { inbox: number; spend: number; cpi: number | null };
interface Account { pageId: string; pageName: string; owner: string; status: "red" | "yellow" | "green" | "off"; flags: boolean[]; fast: { base: Day; recent: Day; y: Day } }
interface Action { id: string; level: "urgent" | "today" | "routine"; pageName: string; title: string; owner: string }
interface Task { id: string; title: string; assignee: string; dueDate: string; status: string; doneAt: string | null }

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const baht = (n: number | null) => (n == null ? "–" : `฿${fmt(n)}`);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}%`;
const bkkToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const FLAG = FLAG_LABELS;

export default function SummaryPage() {
  const [data, setData] = useState<{ accounts: Account[]; end: string; actions: Action[]; tasks: Task[] } | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    const get = (u: string) => fetch(u, { signal: ctrl.signal }).then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j; });
    Promise.all([get("/api/accounts"), get("/api/actions"), get("/api/tasks").catch(() => ({ tasks: [] }))])
      .then(([a, b, t]) => setData({ accounts: a.accounts, end: a.end, actions: b.items, tasks: t.tasks ?? [] }))
      .catch(e => { if (!ctrl.signal.aborted) setError(String(e.message ?? e)); });
    return () => ctrl.abort();
  }, []);

  const s = useMemo(() => {
    if (!data) return null;
    const live = data.accounts.filter(a => a.status !== "off");
    const sum = (k: "y" | "base", f: "spend" | "inbox") => live.reduce((x, a) => x + a.fast[k][f], 0);
    const ySpend = sum("y", "spend"), yInbox = sum("y", "inbox"), bSpend = sum("base", "spend"), bInbox = sum("base", "inbox");
    const yCpi = yInbox ? ySpend / yInbox : null, bCpi = bInbox ? bSpend / bInbox : null;
    const red = live.filter(a => a.status === "red"), yellow = live.filter(a => a.status === "yellow");
    const urgent = data.actions.filter(a => a.level === "urgent");
    const today = bkkToday();
    const open = data.tasks.filter(t => t.status === "todo" || t.status === "doing");
    const late = open.filter(t => t.dueDate < today);
    const dueToday = open.filter(t => t.dueDate === today);
    const doneToday = data.tasks.filter(t => t.status === "done" && t.doneAt && new Date(new Date(t.doneAt).getTime() + 7 * 3600_000).toISOString().slice(0, 10) === today);
    const inboxPct = bInbox ? (yInbox / bInbox - 1) * 100 : 0;
    const cpiPct = yCpi && bCpi ? (yCpi / bCpi - 1) * 100 : 0;
    const why = (a: Account) => a.flags.map((f, i) => (f ? FLAG[i] : "")).filter(Boolean).join(", ");
    const lines = [
      `สรุปประจำวัน ${thDate(today)}`,
      `แอดวันที่ ${thDay(data.end)}: ใช้ ${baht(ySpend)} ได้ ${fmt(yInbox)} แชท (${signed(inboxPct)} เทียบเฉลี่ย 7 วันก่อนหน้า) ค่าแชท ${baht(yCpi)} (${signed(cpiPct)} เทียบเฉลี่ย 7 วันก่อนหน้า)`,
      `เพจวิกฤต ${red.length} · เฝ้าระวัง ${yellow.length} · ปกติ ${live.length - red.length - yellow.length}`,
      ...red.slice(0, 10).map(a => `🔴 ${a.pageName}${a.owner ? ` (${a.owner})` : ""}: ${why(a)}`),
      `งานด่วนจากระบบ ${urgent.length} งาน`,
      `งานที่มอบหมาย: เสร็จวันนี้ ${doneToday.length} · ครบกำหนดวันนี้ ${dueToday.length} · เลยกำหนด ${late.length}`,
      ...late.slice(0, 10).map(t => `⏰ ${t.assignee}: ${t.title} (ครบ ${thDay(t.dueDate)})`),
    ];
    return { ySpend, yInbox, yCpi, inboxPct, cpiPct, red, yellow, urgent, late, dueToday, doneToday, why, text: lines.join("\n") };
  }, [data]);

  const copy = async () => { if (!s) return; await navigator.clipboard.writeText(s.text); setCopied(true); setTimeout(() => setCopied(false), 1500); };

  if (error) return <div className="mx-auto max-w-[1100px] rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-rose-500/30">{error}</div>;
  if (!s) return <div className="flex items-center gap-2 p-10 text-os-muted"><Loader2 size={16} className="animate-spin" /> กำลังสรุป…</div>;

  const card = "rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06]";
  return (
    <div className="mx-auto max-w-[1100px] space-y-6">
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-6 ring-1 ring-white/[0.06]">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-violet/10 blur-3xl" />
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted"><Moon size={12} /> แอด Meta ถึง {thDate(data!.end)}</span>
        <h1 className="mt-3 text-[28px] font-bold tracking-tight text-os-text">สรุปประจำวัน</h1>
        <p className="mt-1 text-sm text-os-muted">อ่านก่อนเลิกงาน ดูว่าอะไรแย่ลง ใครต้องตามอะไรต่อพรุ่งนี้</p>
        <div className="relative mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className={card}><p className="text-[12px] text-os-muted">ใช้เงินเมื่อวาน</p><p className="mt-1 text-[22px] font-bold text-os-text">{baht(s.ySpend)}</p></div>
          <div className={card}><p className="text-[12px] text-os-muted">แชทเมื่อวาน</p><p className="mt-1 text-[22px] font-bold text-os-text">{fmt(s.yInbox)}</p>
            <p className={`text-[12px] ${s.inboxPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{s.inboxPct >= 0 ? "มากขึ้น" : "น้อยลง"} {fmt(Math.abs(s.inboxPct))}% <span className="text-os-faint">จากเฉลี่ย 7 วันก่อน</span></p></div>
          <div className={card}><p className="text-[12px] text-os-muted">ค่าแชทเมื่อวาน</p><p className="mt-1 text-[22px] font-bold text-os-text">{baht(s.yCpi)}</p>
            <p className={`text-[12px] ${s.cpiPct <= 0 ? "text-emerald-300" : "text-rose-300"}`}>{s.cpiPct <= 0 ? "ถูกลง" : "แพงขึ้น"} {fmt(Math.abs(s.cpiPct))}% <span className="text-os-faint">จากเฉลี่ย 7 วันก่อน</span></p></div>
          <div className={card}><p className="text-[12px] text-os-muted">เพจวิกฤต / เฝ้าระวัง</p><p className="mt-1 text-[22px] font-bold"><span className="text-rose-300">{s.red.length}</span> <span className="text-os-faint">/</span> <span className="text-amber-200">{s.yellow.length}</span></p></div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06]">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-os-text"><AlertTriangle size={15} className="text-rose-300" /> เพจวิกฤต</h2>
          <div className="mt-3 space-y-2">
            {s.red.length === 0 && <p className="text-sm text-os-muted">ไม่มีเพจวิกฤต</p>}
            {s.red.map(a => (
              <Link key={a.pageId} href={`/page/${a.pageId}`} className="block rounded-xl bg-white/[0.03] px-3 py-2 hover:bg-white/[0.05]">
                <p className="truncate text-[13px] font-semibold text-os-text">{a.pageName}</p>
                <p className="text-[12px] text-os-muted">{a.owner || "ยังไม่มีผู้ดูแล"} · {s.why(a)}</p>
              </Link>
            ))}
          </div>
        </section>
        <section className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06]">
          <h2 className="text-[15px] font-semibold text-os-text">งานของทีม</h2>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className={card}><p className="text-[20px] font-bold text-os-lime">{s.doneToday.length}</p><p className="text-[11px] text-os-muted">เสร็จวันนี้</p></div>
            <div className={card}><p className="text-[20px] font-bold text-os-text">{s.dueToday.length}</p><p className="text-[11px] text-os-muted">ครบกำหนดวันนี้</p></div>
            <div className={card}><p className="text-[20px] font-bold text-rose-300">{s.late.length}</p><p className="text-[11px] text-os-muted">เลยกำหนด</p></div>
          </div>
          <div className="mt-3 space-y-1.5">
            {s.late.slice(0, 8).map(t => <p key={t.id} className="truncate text-[13px] text-os-muted"><span className="text-os-text">{t.assignee}</span> · {t.title} <span className="text-rose-300">(ครบ {thDay(t.dueDate)})</span></p>)}
          </div>
          <p className="mt-3 text-[12px] text-os-muted">งานด่วนจากระบบวันนี้ {s.urgent.length} งาน · <Link href="/actions" className="text-os-lime hover:underline">ดูงานวันนี้</Link></p>
        </section>
      </div>

      <section className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06]">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-os-text">ข้อความสำหรับส่งในกลุ่ม LINE</h2>
          <button onClick={copy} className="inline-flex items-center gap-1.5 rounded-xl bg-os-lime px-3 py-1.5 text-[13px] font-bold text-os-bg hover:brightness-110">
            {copied ? <Check size={14} /> : <ClipboardCopy size={14} />} {copied ? "คัดลอกแล้ว" : "คัดลอก"}
          </button>
        </div>
        <pre className="mt-3 whitespace-pre-wrap rounded-xl bg-os-bg/70 p-4 font-sans text-[13px] leading-relaxed text-os-muted ring-1 ring-white/[0.06]">{s.text}</pre>
      </section>
    </div>
  );
}
