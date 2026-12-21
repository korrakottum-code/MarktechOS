"use client";

import { useEffect, useMemo, useState } from "react";
import { useMyName } from "@/lib/use-my-name";
import Link from "next/link";
import { FLAG_LABELS } from "@/lib/page-status";
import type { LeadSourceInfo } from "@/lib/lead-source";
import { REASON_TEXT } from "@/lib/lead-source";
import { LeadSourceNote, MetaChip, PancakeChip } from "@/components/agency/LeadLabels";
import { ArrowDownRight, ArrowUpRight, Check, ChevronDown, ChevronUp, Gauge, Info, Loader2, Pencil, Search, UserRound, X } from "lucide-react";

// ── Types (mirror /api/accounts) ─────────────────────────────────────────────
type Status = "red" | "yellow" | "green" | "off";
interface Day { inbox: number; spend: number; cpi: number | null }
interface Account {
  pageId: string; pageName: string; owner: string;
  status: Status; flags: [boolean, boolean, boolean, boolean]; isNew: boolean;
  fast: { base: Day; recent: Day; y: Day };
  ySpend: number; yInbox: number; yCpi: number | null;
  inbox28: number; inboxPrev: number; inboxPct: number | null;
  leadSource: LeadSourceInfo;
  spend28: number; leads28: number; leadsPrev: number;
  yLeads: number; yCpl: number | null;
  weeks: number[];
  cpiPrev: number | null; cpiLast: number | null; cpiPct: number | null;
  daily: { inbox: number; spend: number }[];
}
interface AccountsData { end: string; start: string; days: string[]; accounts: Account[]; leadSources: Record<string, LeadSourceInfo>; canEditOwners: boolean }
const hasPancake = (a: Account) => a.leadSource?.source === "pancake";

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const baht = (n: number | null, d = 0) => (n == null ? "–" : `฿${fmt(n, d)}`);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}%`;
const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const thDay = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return `${d} ${TH_MONTHS[m - 1]} ${y + 543}`; };
const shortDay = (ymd: string) => { const [, m, d] = ymd.split("-").map(Number); return `${d} ${TH_MONTHS[m - 1]}`; };

const STATUS: Record<Status, { label: string; dot: string; chip: string }> = {
  red: { label: "วิกฤต", dot: "bg-rose-400", chip: "bg-rose-400/15 text-rose-300" },
  yellow: { label: "เฝ้าระวัง", dot: "bg-amber-400", chip: "bg-amber-400/15 text-amber-200" },
  green: { label: "ปกติ", dot: "bg-emerald-400", chip: "bg-emerald-400/15 text-emerald-300" },
  off: { label: "ไม่มีงบ", dot: "bg-zinc-500", chip: "bg-white/[0.06] text-os-muted" },
};
// Same colours as the daily report: under ฿150 green, ฿150–200 yellow, over ฿200 red.
const cpiTone = (c: number | null) =>
  c == null ? "bg-white/[0.06] text-os-muted" : c < 150 ? "bg-emerald-400/15 text-emerald-300" : c <= 200 ? "bg-amber-400/15 text-amber-200" : "bg-rose-400/15 text-rose-300";
const CRITERIA = ["แชท 3 วันลด ≥20%", "ค่าแชท 3 วันแพงขึ้น ≥25%", "เมื่อวานแชทน้อยหรือแพงผิดปกติ", "แชท 28 วันลด ≥15%"];
const isNv = (name: string) => /\bnv\b/i.test(name);

// ── 28-day chart: grey daily line, 7-day average coloured up/down ────────────
function Trend({ a, days }: { a: Account; days: string[] }) {
  const W = 560, H = 110, pt = 8, pb = 4;
  const ib = a.daily.map(d => d.inbox);
  const ma = ib.map((_, i) => { const s = ib.slice(Math.max(0, i - 6), i + 1); return s.reduce((x, y) => x + y, 0) / s.length; });
  const mx = Math.max(1, ...ib) * 1.1;
  const x = (i: number) => (i / 27) * W, y = (v: number) => pt + (H - pt - pb) * (1 - v / mx);
  const line = ib.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = `${line}L${W},${H}L0,${H}Z`;
  const gid = `g${a.pageId}`;
  return (
    <div>
      <div className="grid grid-cols-4 text-[11px] text-os-faint">
        {a.weeks.map((w, k) => {
          const ch = k && a.weeks[k - 1] ? (w / a.weeks[k - 1] - 1) * 100 : null;
          return (
            <span key={k} className={k ? "border-l border-dashed border-white/[0.08] pl-2" : ""}>
              {fmt(w, 1)}/วัน{ch != null && <span className={`ml-1 font-semibold ${ch >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{ch >= 0 ? "▲" : "▼"}{fmt(Math.abs(ch))}%</span>}
            </span>
          );
        })}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mt-1 h-[92px] w-full">
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#c6f36b" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#c6f36b" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[7, 14, 21].map(i => <line key={i} x1={x(i - 0.5)} x2={x(i - 0.5)} y1={0} y2={H} stroke="#ffffff" strokeOpacity="0.06" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />)}
        <path d={area} fill={`url(#${gid})`} />
        <path d={line} fill="none" stroke="#6e6e7a" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        {ma.slice(1).map((v, j) => (
          <line key={j} x1={x(j)} y1={y(ma[j])} x2={x(j + 1)} y2={y(v)} stroke={v >= ma[j] ? "#34d399" : "#fb7185"}
            strokeWidth="2.6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-os-faint">
        <span>{shortDay(days[0])}</span><span>{shortDay(days[14])}</span><span>{shortDay(days[27])}</span>
      </div>
    </div>
  );
}


// ── Owner chip (admins can edit) ─────────────────────────────────────────────
function OwnerChip({ a, canEdit, known, onSaved }: { a: Account; canEdit: boolean; known: string[]; onSaved: (owner: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(a.owner);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/page-owners", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageId: a.pageId, owner: val }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      onSaved(j.owner); setEditing(false);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  if (editing) {
    return (
      <span className="inline-flex items-center gap-1">
        <input autoFocus value={val} onChange={e => setVal(e.target.value)} list={`owners-${a.pageId}`} placeholder="ชื่อผู้ดูแล (เว้นว่าง = ไม่มี)"
          onKeyDown={e => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }}
          className="w-[170px] rounded-lg bg-os-bg px-2 py-0.5 text-[12px] text-os-text outline-none ring-1 ring-os-lime/40" />
        <datalist id={`owners-${a.pageId}`}>{known.map(k => <option key={k} value={k} />)}</datalist>
        <button onClick={save} disabled={busy} className="rounded-md p-1 text-os-lime hover:bg-white/[0.06]">{busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}</button>
        <button onClick={() => { setEditing(false); setVal(a.owner); }} className="rounded-md p-1 text-os-faint hover:bg-white/[0.06]"><X size={13} /></button>
        {err && <span className="text-[11px] text-rose-300">{err}</span>}
      </span>
    );
  }
  return (
    <button disabled={!canEdit} onClick={() => setEditing(true)}
      className={`group inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] ${a.owner ? "bg-os-violet/15 text-os-violet" : "bg-white/[0.04] text-os-faint"} ${canEdit ? "hover:ring-1 hover:ring-os-violet/40" : "cursor-default"}`}>
      <UserRound size={11} />{a.owner || "ยังไม่มีผู้ดูแล"}
      {canEdit && <Pencil size={10} className="opacity-0 transition group-hover:opacity-100" />}
    </button>
  );
}

// Row sorting: click a column heading (desktop) or pick from the menu (phone).
// "status" keeps the API order (วิกฤต → เฝ้าระวัง → ปกติ, then the biggest 28-day drop).
type SortKey = "status" | "name" | "inbox" | "cpi" | "leads" | "pct";
const SORTS: { k: SortKey; label: string; first: 1 | -1 }[] = [
  { k: "status", label: "สถานะ (แย่ก่อน)", first: 1 },
  { k: "name", label: "ชื่อเพจ", first: 1 },
  { k: "inbox", label: "แชทเมื่อวาน", first: -1 },
  { k: "cpi", label: "ค่าแชทเมื่อวาน", first: -1 },
  { k: "leads", label: "ลีดเมื่อวาน", first: -1 },
  { k: "pct", label: "แชท 28 วัน", first: 1 },
];
// Spend with no chats counts as the most expensive cost per chat, so it is not hidden at the bottom.
const sortVal = (a: Account, k: SortKey): number | string | null =>
  k === "name" ? a.pageName : k === "inbox" ? a.yInbox : k === "cpi" ? (a.yCpi ?? (a.ySpend > 0 ? Infinity : null)) : k === "leads" ? (hasPancake(a) ? a.yLeads : null) : k === "pct" ? a.inboxPct : null;

// Short names for the 4 rules, shown on a row only when the page breaks them.
const CRITERIA_SHORT = FLAG_LABELS;
const ROW_COLS = "lg:grid-cols-[minmax(0,1fr)_88px_104px_88px_150px_minmax(0,0.9fr)_28px]";

// The change in chats over 28 days. A page with almost nothing before, or
// nothing now, gets words instead of a percentage nobody can read (815%, -100%).
function Pct({ a }: { a: Account }) {
  const word = (t: string, tone = "bg-os-violet/15 text-os-violet") =>
    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{t}</span>;
  if (a.inboxPct == null) return word("เพจใหม่");
  if (a.inbox28 === 0) return word(a.spend28 > 0 ? "ไม่มีแชทเลย" : "หยุดแอดแล้ว", "bg-white/[0.06] text-os-muted");
  if (a.inboxPct >= 300) return word(`เพิ่ม ${fmt(a.inboxPct / 100 + 1, 0)} เท่า`, "bg-emerald-400/15 text-emerald-300");
  return (
    <span className={`inline-flex items-center gap-0.5 font-semibold ${a.inboxPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
      {a.inboxPct >= 0 ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}{fmt(Math.abs(a.inboxPct))}%
    </span>
  );
}

// One line per page: status, yesterday's key numbers, 28-day change and why it is red/yellow.
// The chart, rules and 28-day detail open below the row on click.
function AccountRow({ a, days, canEdit, known, onOwner }: { a: Account; days: string[]; canEdit: boolean; known: string[]; onOwner: (owner: string) => void }) {
  const [open, setOpen] = useState(false);
  const st = STATUS[a.status];
  const why = CRITERIA_SHORT.filter((_, i) => a.flags[i]);
  // Pages without Pancake have no lead number: show their Meta chats, labelled, never as leads.
  const lead = hasPancake(a)
    ? <b className="text-os-lime">{fmt(a.yLeads)}</b>
    : <span className="inline-flex items-center gap-1" title={REASON_TEXT[a.leadSource?.reason ?? "no_pancake"]}><span className="font-semibold text-amber-300/90">{fmt(a.yInbox)}</span><MetaChip short /></span>;
  const cpi = <span className={`inline-block rounded-md px-1.5 font-semibold ${cpiTone(a.yCpi)}`}>{a.yCpi == null ? (a.ySpend > 0 ? "ไม่มีแชท" : "ไม่ได้ยิง") : baht(a.yCpi)}</span>;
  return (
    <div className={`border-t border-white/[0.05] first:border-t-0 ${open ? "bg-white/[0.02]" : ""}`}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open}
        className={`grid w-full grid-cols-[minmax(0,1fr)_20px] items-center gap-x-4 gap-y-1.5 px-4 py-3 text-left transition hover:bg-white/[0.03] lg:px-5 ${ROW_COLS}`}>
        <span className="flex min-w-0 items-center gap-3">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.dot} ${a.status === "red" ? "shadow-[0_0_0_4px_rgba(251,113,133,0.15)]" : ""}`} title={st.label} />
          <span className="min-w-0">
            <span className="block truncate text-[14px] font-semibold text-os-text" title={a.pageName}>{a.pageName}</span>
            <span className="block truncate text-[12px] text-os-faint">{a.owner || "ยังไม่มีผู้ดูแล"}</span>
          </span>
        </span>
        {/* Phone: numbers on one line under the name */}
        <ChevronDown size={16} className={`justify-self-end text-os-faint transition lg:hidden ${open ? "rotate-180" : ""}`} />
        <span className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-1 pl-[22px] text-[12px] text-os-muted lg:hidden">
          <span>แชท <b className="text-os-text">{fmt(a.yInbox)}</b></span>
          <span className="text-[12px]">{cpi}</span>
          <span className="inline-flex items-center gap-1">{hasPancake(a) ? "ลีด" : ""} {lead}</span>
          <span>28 วัน {fmt(a.inbox28)} แชท <Pct a={a} /></span>
        </span>
        {/* Desktop columns */}
        <span className="hidden text-right text-[14px] font-semibold text-os-text lg:block">{fmt(a.yInbox)}</span>
        <span className="hidden text-right text-[13px] lg:block">{cpi}</span>
        <span className="hidden text-right text-[14px] font-semibold lg:block">{lead}</span>
        <span className="hidden text-right text-[13px] lg:block"><span className="mr-1.5 text-os-text">{fmt(a.inbox28)}</span><Pct a={a} /></span>
        <span className={`col-span-2 flex flex-wrap gap-1 pl-[22px] lg:col-span-1 lg:pl-0 ${why.length ? "" : "hidden lg:flex"}`}>
          {why.map(w => <span key={w} className="rounded-full bg-rose-400/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">{w}</span>)}
        </span>
        <ChevronDown size={16} className={`hidden justify-self-end text-os-faint transition lg:block ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <AccountDetail a={a} days={days} canEdit={canEdit} known={known} onOwner={onOwner} />}
    </div>
  );
}

function AccountDetail({ a, days, canEdit, known, onOwner }: { a: Account; days: string[]; canEdit: boolean; known: string[]; onOwner: (owner: string) => void }) {
  return (
    <div className="grid gap-5 px-4 pb-5 pt-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:px-5 lg:pl-[42px]">
      <div>
        <p className="mb-2 text-[12px] text-os-muted">แชทต่อวัน 28 วันล่าสุด {a.isNew ? "(เพจใหม่ ยังไม่มีข้อมูล 28 วันก่อน)" : `· ${fmt(a.inboxPrev)} → ${fmt(a.inbox28)} แชท เทียบ 28 วันก่อน`}</p>
        <Trend a={a} days={days} />
      </div>
      <div className="space-y-3 text-[12px] text-os-muted">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-os-faint">ผู้ดูแล</span>
          <OwnerChip key={a.owner} a={a} canEdit={canEdit} known={known} onSaved={onOwner} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-xl bg-white/[0.03] px-3 py-2"><p className="text-[11px] text-os-faint">งบเมื่อวาน</p><p className="text-[14px] font-semibold text-os-text">{baht(a.ySpend)}</p></div>
          <div className="rounded-xl bg-white/[0.03] px-3 py-2"><p className="text-[11px] text-os-faint">ค่าลีดเมื่อวาน</p><p className="text-[14px] font-semibold text-os-text">{hasPancake(a) ? baht(a.yCpl) : "ไม่มี"}</p></div>
        </div>
        <p className="flex flex-wrap items-center gap-1.5">
          {hasPancake(a) ? <PancakeChip /> : <MetaChip />}
          <span>{hasPancake(a) ? "ลีด = แชทจากแอดที่ลูกค้าให้เบอร์ นับจาก Pancake" : `${REASON_TEXT[a.leadSource?.reason ?? "no_pancake"]} จึงไม่มีตัวเลขลีด ช่องลีดแสดงแชทจาก Meta แทน`}</span>
        </p>
        <p>3 วันล่าสุด {fmt(a.fast.recent.inbox, 1)} แชท/วัน · {baht(a.fast.recent.cpi)} เทียบ 7 วันก่อน {fmt(a.fast.base.inbox, 1)} · {baht(a.fast.base.cpi)}</p>
        {hasPancake(a) && <p>ลีด 28 วัน {fmt(a.leads28)}{a.leads28 > 0 && ` · ${baht(a.spend28 / a.leads28)}/ลีด`}{a.inbox28 > 0 && ` · ${fmt((a.leads28 / a.inbox28) * 100)}% ของแชท`}</p>}
        <div className="flex flex-wrap gap-1.5">
          {CRITERIA.map((c, i) => (
            <span key={c} className={`rounded-full px-2.5 py-0.5 text-[11px] ${a.flags[i] ? "bg-rose-400/15 font-semibold text-rose-300" : "bg-white/[0.04] text-os-faint"}`}>{i + 1}. {c}</span>
          ))}
        </div>
        <div className="flex gap-4">
          <Link href={`/page/${a.pageId}`} className="inline-flex items-center gap-1 text-os-lime hover:underline">รายงานแอด <ArrowUpRight size={12} /></Link>
          <Link href={`/journey?pages=${a.pageId}`} className="inline-flex items-center gap-1 text-os-lime hover:underline">เส้นทางลูกค้า <ArrowUpRight size={12} /></Link>
        </div>
      </div>
    </div>
  );
}

function SortHead({ k, label, sort, onSort, right }: { k: SortKey; label: string; sort: { k: SortKey; dir: 1 | -1 }; onSort: (k: SortKey) => void; right?: boolean }) {
  const on = sort.k === k;
  const Icon = sort.dir === 1 ? ChevronUp : ChevronDown;
  return (
    <button onClick={() => onSort(k)} title="กดเพื่อเรียง"
      className={`inline-flex items-center gap-0.5 transition hover:text-os-text ${right ? "justify-self-end" : "justify-self-start"} ${on ? "font-semibold text-os-lime" : ""}`}>
      {label}{on ? <Icon size={12} /> : <ChevronDown size={12} className="opacity-30" />}
    </button>
  );
}

export default function AccountsPage() {
  const [result, setResult] = useState<{ data: AccountsData | null; error: string | null } | null>(null);
  const [status, setStatus] = useState<Status | "all">("all");
  const [group, setGroup] = useState<"all" | "nv" | "other">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "status", dir: 1 });
  const [personPick, setPerson] = useState<string | null>(null);
  const [ownerEdits, setOwnerEdits] = useState<Record<string, string>>({});

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/accounts", { signal: ctrl.signal })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j as AccountsData; })
      .then(data => setResult({ data, error: null }))
      .catch(e => { if (e.name !== "AbortError") setResult({ data: null, error: e.message }); });
    return () => ctrl.abort();
  }, []);

  const data = result?.data ?? null;
  const all = useMemo(() => (data?.accounts ?? []).map(a => (a.pageId in ownerEdits ? { ...a, owner: ownerEdits[a.pageId] } : a)), [data, ownerEdits]);
  const people = useMemo(() => [...new Set(all.map(a => a.owner).filter(Boolean))].sort(), [all]);
  // Open on the signed-in person's own pages and tasks when their name is in the list.
  const me = useMyName(people);
  const person = personPick ?? me ?? "all";
  const inGroup = useMemo(() => all.filter(a =>
    (group === "all" || (group === "nv") === isNv(a.pageName)) &&
    (person === "all" || (person === "" ? !a.owner : a.owner === person))), [all, group, person]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const rows = inGroup.filter(a => (status === "all" || a.status === status) && (!s || a.pageName.toLowerCase().includes(s)));
    if (sort.k === "status") return sort.dir === 1 ? rows : [...rows].reverse();
    return rows.map((a, i) => ({ a, i, v: sortVal(a, sort.k) })).sort((x, y) => {
      if (x.v == null || y.v == null) return x.v == null && y.v == null ? x.i - y.i : x.v == null ? 1 : -1; // empty values always last
      const c = typeof x.v === "string" ? x.v.localeCompare(y.v as string, "th") : x.v - (y.v as number);
      return c * sort.dir || x.i - y.i;
    }).map(r => r.a);
  }, [inGroup, status, q, sort]);
  const sortBy = (k: SortKey) => setSort(cur => cur.k === k ? { k, dir: cur.dir === 1 ? -1 : 1 } : { k, dir: SORTS.find(x => x.k === k)!.first });

  const t = useMemo(() => {
    const ys = inGroup.reduce((s, a) => s + a.ySpend, 0), yi = inGroup.reduce((s, a) => s + a.yInbox, 0);
    const old = inGroup.filter(a => !a.isNew);
    const cur = old.reduce((s, a) => s + a.inbox28, 0), prev = old.reduce((s, a) => s + a.inboxPrev, 0);
    const n: Record<Status, number> = { red: 0, yellow: 0, green: 0, off: 0 };
    for (const a of inGroup) n[a.status]++;
    // Leads and ฿/lead only over pages with Pancake; their chats/spend are the base.
    const lp = inGroup.filter(hasPancake);
    const yl = lp.reduce((s, a) => s + a.yLeads, 0), yls = lp.reduce((s, a) => s + a.ySpend, 0);
    return { ys, yi, yl, lp: lp.length, cpl: yl ? yls / yl : null, cpi: yi ? ys / yi : null, in28: inGroup.reduce((s, a) => s + a.inbox28, 0), pct: prev ? (cur / prev - 1) * 100 : null, n };
  }, [inGroup]);

  const seg = (on: boolean) => `rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${on ? "bg-os-lime text-os-bg" : "text-os-muted hover:text-os-text"}`;

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-5 ring-1 ring-white/[0.06] lg:p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-lime/10 blur-3xl" />
        <div className="relative">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted">
            <Gauge size={12} className="text-os-lime" /> {data ? `แอด Meta ถึง ${thDay(data.end)}` : "กำลังโหลด"}
          </p>
          <h1 className="mt-2 text-[26px] font-bold tracking-tight text-os-text">ภาพรวมบัญชี</h1>
          <p className="mt-1 max-w-2xl text-sm text-os-muted">เมื่อวานเป็นยังไง และเพจไหนต้องดู กดที่แถวเพื่อดูกราฟและรายละเอียด</p>

          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              { k: "งบเมื่อวาน", v: baht(t.ys) },
              { k: "แชทเมื่อวาน", v: fmt(t.yi), sub: t.cpi != null ? `${baht(t.cpi)} ต่อแชท` : "" },
              { k: "ลีดเมื่อวาน", lead: true, v: fmt(t.yl), sub: `${t.cpl != null ? `${baht(t.cpl)} ต่อลีด · ` : ""}นับ ${t.lp} จาก ${inGroup.length} เพจ` },
              { k: "แชท 28 วัน", v: fmt(t.in28), sub: t.pct != null ? `${signed(t.pct)} เทียบ 28 วันก่อน` : "" },
            ].map(x => (
              <div key={x.k} className="rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06]">
                <p className="flex items-center gap-1.5 text-[12px] text-os-muted">{x.k}{"lead" in x && <PancakeChip short />}</p>
                <p className="mt-1 text-[26px] font-bold leading-none text-os-text">{x.v}</p>
                {x.sub && <p className="mt-1.5 text-[11px] text-os-faint">{x.sub}</p>}
              </div>
            ))}
            <div className="col-span-2 rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06] lg:col-span-1">
              <p className="text-[12px] text-os-muted">สถานะเพจ</p>
              <div className="mt-2.5 flex h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
                {(["red", "yellow", "green", "off"] as Status[]).map(s => (
                  <div key={s} className={STATUS[s].dot} style={{ width: `${inGroup.length ? (t.n[s] / inGroup.length) * 100 : 0}%` }} />
                ))}
              </div>
              <div className="mt-2 flex gap-3 text-[12px] text-os-muted">
                <span><b className="text-rose-300">{t.n.red}</b> วิกฤต</span>
                <span><b className="text-amber-200">{t.n.yellow}</b> เฝ้าระวัง</span>
                <span><b className="text-emerald-300">{t.n.green}</b> ปกติ</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {data && (
        <LeadSourceNote sources={data.leadSources ?? {}} pages={inGroup.map(a => ({ pageId: a.pageId, pageName: a.pageName }))}
          totals={{
            spend: t.ys, inbox: t.yi, leads: t.yl,
            leadSpend: inGroup.filter(hasPancake).reduce((s, a) => s + a.ySpend, 0),
            leadInbox: inGroup.filter(hasPancake).reduce((s, a) => s + a.yInbox, 0),
          }} period="เมื่อวาน" />
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="flex w-fit flex-wrap gap-1 rounded-2xl bg-white/[0.03] p-1 ring-1 ring-white/[0.06]">
          <button onClick={() => setStatus("all")} className={seg(status === "all")}>ทั้งหมด {inGroup.length}</button>
          {(["red", "yellow", "green"] as Status[]).map(s => (
            <button key={s} onClick={() => setStatus(s)} className={seg(status === s)}>
              <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${STATUS[s].dot}`} />{STATUS[s].label} {t.n[s]}
            </button>
          ))}
        </div>
        <div className="flex w-fit gap-1 rounded-2xl bg-white/[0.03] p-1 ring-1 ring-white/[0.06]">
          {([["all", "ทุกคลินิก"], ["nv", "NV Clinic"], ["other", "คลินิกอื่น"]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setGroup(k)} className={seg(group === k)}>{l}</button>
          ))}
        </div>
        {people.length > 0 && (
          <select value={person} onChange={e => setPerson(e.target.value)}
            className="w-fit rounded-xl bg-os-card px-3 py-2.5 text-[13px] text-os-text outline-none ring-1 ring-white/[0.06] focus:ring-os-lime/50">
            <option value="all">ผู้ดูแล: ทุกคน</option>
            {people.map(p => <option key={p} value={p}>ผู้ดูแล: {p}</option>)}
            <option value="">ยังไม่มีผู้ดูแล</option>
          </select>
        )}
        <select value={`${sort.k}:${sort.dir}`} onChange={e => { const [k, d] = e.target.value.split(":"); setSort({ k: k as SortKey, dir: Number(d) as 1 | -1 }); }}
          className="w-fit rounded-xl bg-os-card px-3 py-2.5 text-[13px] text-os-text outline-none ring-1 ring-white/[0.06] focus:ring-os-lime/50 lg:hidden">
          {SORTS.flatMap(x => x.k === "status"
            ? [<option key="s1" value="status:1">เรียง: สถานะ (แย่ก่อน)</option>, <option key="s-1" value="status:-1">เรียง: สถานะ (ดีก่อน)</option>]
            : x.k === "name"
              ? [<option key="n1" value="name:1">เรียง: ชื่อเพจ ก–ฮ</option>, <option key="n-1" value="name:-1">เรียง: ชื่อเพจ ฮ–ก</option>]
              : [<option key={`${x.k}-1`} value={`${x.k}:-1`}>เรียง: {x.label} มากไปน้อย</option>, <option key={`${x.k}1`} value={`${x.k}:1`}>เรียง: {x.label} น้อยไปมาก</option>])}
        </select>
        <div className="relative lg:ml-auto lg:w-[280px]">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-os-faint" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="ค้นหาเพจ"
            className="w-full rounded-xl bg-os-card py-2.5 pl-9 pr-3 text-sm text-os-text outline-none ring-1 ring-white/[0.06] focus:ring-os-lime/50" />
        </div>
      </div>

      {result?.error && <div className="rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-rose-500/30">{result.error}</div>}
      {!result && <div className="flex items-center gap-2 text-sm text-os-muted"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && (
        <div className="overflow-hidden rounded-[20px] bg-os-card ring-1 ring-white/[0.06]">
          <div className={`hidden gap-x-4 border-b border-white/[0.06] px-5 py-2.5 text-[11px] text-os-faint lg:grid ${ROW_COLS}`}>
            <SortHead k="name" label="เพจ · ผู้ดูแล" sort={sort} onSort={sortBy} />
            <SortHead k="inbox" label="แชทเมื่อวาน" sort={sort} onSort={sortBy} right />
            <SortHead k="cpi" label="ค่าแชทเมื่อวาน" sort={sort} onSort={sortBy} right />
            <SortHead k="leads" label="ลีดเมื่อวาน (Pancake)" sort={sort} onSort={sortBy} right />
            <SortHead k="pct" label="แชท 28 วัน · เทียบ 28 วันก่อน" sort={sort} onSort={sortBy} right />
            <SortHead k="status" label="ทำไมต้องดู" sort={sort} onSort={sortBy} />
            <span />
          </div>
          {shown.map(a => <AccountRow key={a.pageId} a={a} days={data.days} canEdit={data.canEditOwners} known={people} onOwner={o => setOwnerEdits(m => ({ ...m, [a.pageId]: o }))} />)}
          {shown.length === 0 && <p className="p-5 text-sm text-os-muted">ไม่มีเพจที่ตรงกับตัวกรอง</p>}
        </div>
      )}

      <details className="group rounded-2xl bg-white/[0.02] text-[12px] leading-relaxed text-os-muted ring-1 ring-white/[0.05]">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 hover:text-os-text">
          <Info size={14} className="shrink-0 text-os-lime" /> สถานะและสีคิดยังไง
          <ChevronDown size={14} className="ml-auto transition group-open:rotate-180" />
        </summary>
        <div className="space-y-1 px-4 pb-4 pl-10">
          <p>สถานะดูจาก 4 ข้อ (ข้อ 1–3 เทียบ 3 วันล่าสุดและเมื่อวาน กับ 7 วันก่อนหน้านั้น):</p>
          <p><b>1</b> แชทต่อวันลด 20% ขึ้นไป · <b>2</b> ค่าแชทแพงขึ้น 25% ขึ้นไป · <b>3</b> เมื่อวานแชทน้อยกว่าปกติ 40% ขึ้นไป หรือค่าแชทแพงกว่าปกติ 50% ขึ้นไป หรือใช้เงินแต่ไม่ได้แชทเลย · <b>4</b> แชท 28 วันลด 15% ขึ้นไปเทียบ 28 วันก่อน</p>
          <p>ติดข้อ 1–3 ตั้งแต่ 2 ข้อ = วิกฤต (ระบบสร้างงานในหน้างานวันนี้ให้เอง) · ติด 1 ข้อ หรือติดแค่ข้อ 4 = เฝ้าระวัง</p>
          <p>ค่าแชทเมื่อวาน: เขียวต่ำกว่า ฿150 · เหลือง ฿150–200 · แดงเกิน ฿200 · เส้นหนาในกราฟ = เฉลี่ย 7 วัน (เขียวขึ้น แดงลง)</p>
          <p>ที่มาของตัวเลข (เหมือนกันทุกหน้า): งบและแชท มาจาก Meta · ลีด ปิด และคิว มาจากแชทใน Pancake · เพจที่ไม่มี Pancake ไม่มีตัวเลขลีด ช่องลีดจะแสดงแชทจาก Meta สีส้มแทน</p>
        </div>
      </details>
    </div>
  );
}
