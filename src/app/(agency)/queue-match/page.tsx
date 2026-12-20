"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, FileSpreadsheet, Info, Link2, Loader2, Search, ShieldCheck, Upload } from "lucide-react";
import type { SheetBooking } from "@/lib/queue-sheet";
import { QUEUE_PRESETS, presetForFile } from "@/lib/queue-presets";

// ── Types (mirror /api/queue-match) ──────────────────────────────────────────
interface ClinicMatch {
  clinicKey: string; clinicName: string; pageIds: string[];
  bookings: number; withPhone: number;
  fromChatPhone: number; fromChatNameOnly: number; fromChatClosed: number; notFromChat: number;
  chatCloses: number; chatClosesConfirmed: number; chatClosesWithKeys: number;
}
interface MatchData {
  month: string;
  clinics: ClinicMatch[];
  contacts: { chats: number; pagesDone: number; pagesTotal: number } | null;
}
interface PageItem { pageId: string; pageName: string }

const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const fmt = (n: number) => n.toLocaleString("en-US");
const thisMonth = () => {
  const d = new Date(Date.now() + 7 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const thaiMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${TH_MONTHS[m - 1]} ${y + 543}`;
};

// ── Small visual pieces ──────────────────────────────────────────────────────
function Gauge({ value, color }: { value: number; color: string }) {
  // half-circle gauge, value 0..1
  const r = 40, c = Math.PI * r, v = Math.max(0, Math.min(1, value));
  return (
    <svg viewBox="0 0 100 56" className="h-[64px] w-[112px]">
      <path d="M10 50 A40 40 0 0 1 90 50" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" className="text-white/[0.06]" />
      <path d="M10 50 A40 40 0 0 1 90 50" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round"
        strokeDasharray={`${c * v} ${c}`} className={`${color} transition-all duration-700`} />
    </svg>
  );
}

function Bar({ parts, total }: { parts: { v: number; cls: string }[]; total: number }) {
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
      {parts.map((p, i) => (
        <div key={i} className={`${p.cls} h-full transition-all duration-500`} style={{ width: `${total ? (p.v / total) * 100 : 0}%` }} />
      ))}
    </div>
  );
}

function StepDot({ n, done, active }: { n: number; done: boolean; active: boolean }) {
  return (
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ring-1 transition
      ${done ? "bg-emerald-400/15 text-emerald-300 ring-emerald-400/40" : active ? "bg-os-lime/15 text-os-lime ring-os-lime/50" : "bg-white/[0.04] text-os-muted ring-white/[0.08]"}`}>
      {done ? <Check size={14} /> : n}
    </span>
  );
}

// ── Bulk import: drop many sheets at once, each matched to a known clinic by its file name ─
type BulkRow = { file: File; preset: string; state: "wait" | "busy" | "done" | "error"; msg: string };
function BulkPanel({ onDone }: { onDone: () => void }) {
  const [rows, setRows] = useState<BulkRow[]>([]);
  const [month, setMonth] = useState(thisMonth());
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<BulkRow>) => setRows(r => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  const pick = (files: FileList | null) => {
    if (!files) return;
    setRows([...files].map(file => ({ file, preset: presetForFile(file.name)?.name ?? "", state: "wait", msg: "" })));
  };

  const run = async () => {
    setBusy(true);
    const { readQueueSheet } = await import("@/lib/queue-sheet");
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const p = QUEUE_PRESETS.find(x => x.name === r.preset);
      if (!p || p.pageIds.length === 0) { set(i, { state: "error", msg: p ? "ยังไม่รู้ว่าคลินิกนี้ใช้เพจไหน ใช้แบบทีละไฟล์ด้านล่าง" : "เลือกคลินิกก่อน" }); continue; }
      set(i, { state: "busy", msg: "กำลังอ่าน…" });
      try {
        const { rows: bookings } = await readQueueSheet(await r.file.arrayBuffer(), { month });
        if (bookings.length === 0) throw new Error("ไม่พบคิวในไฟล์ (หัวคอลัมน์อาจไม่ตรงแม่แบบ)");
        const res = await fetch("/api/queue-import", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clinicName: p.name, pageIds: p.pageIds, rows: bookings as SheetBooking[] }),
        });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
        set(i, { state: "done", msg: `${fmt(j.bookings)} คิว · ${j.months.join(", ")}` });
      } catch (e) {
        set(i, { state: "error", msg: e instanceof Error ? e.message : String(e) });
      }
    }
    setBusy(false);
    onDone();
  };

  const ready = rows.filter(r => r.preset).length;
  return (
    <div className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06] lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-base font-bold text-os-text">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-os-lime/10 text-os-lime"><FileSpreadsheet size={16} /></span>
          นำเข้าทีละหลายคลินิก
        </h3>
        <p className="text-[12px] text-os-muted">ดาวน์โหลดชีตคิวเป็น .xlsx แล้วเลือกพร้อมกันทุกไฟล์ ระบบดูชื่อไฟล์ว่าเป็นคลินิกไหน</p>
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-white/[0.12] px-4 py-2.5 text-[13px] text-os-muted transition hover:border-os-lime/50">
          <Upload size={15} /> เลือกไฟล์ (หลายไฟล์ได้)
          <input type="file" accept=".xlsx" multiple className="hidden" onChange={e => pick(e.target.files)} />
        </label>
        <label className="text-[12px] text-os-muted">เดือนของชีตแบบรายวัน (NV)
          <input type="month" value={month} onChange={e => setMonth(e.target.value)} className="mt-1 block rounded-xl bg-os-bg/70 px-3 py-2 text-sm text-os-text ring-1 ring-white/[0.08] outline-none focus:ring-os-lime/50" />
        </label>
        <button onClick={run} disabled={busy || ready === 0}
          className="ml-auto flex items-center gap-2 rounded-xl bg-os-lime px-4 py-2.5 text-sm font-bold text-os-bg transition hover:brightness-110 disabled:opacity-50">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} นำเข้า {ready} ไฟล์
        </button>
      </div>
      {rows.length > 0 && (
        <div className="mt-4 divide-y divide-white/[0.05] rounded-2xl bg-white/[0.02] ring-1 ring-white/[0.05]">
          {rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1 truncate text-os-text">{r.file.name}</span>
              <select value={r.preset} onChange={e => set(i, { preset: e.target.value })} disabled={busy}
                className="rounded-lg bg-os-bg px-2 py-1 text-[12px] text-os-text ring-1 ring-white/[0.08] outline-none">
                <option value="">เลือกคลินิก</option>
                {QUEUE_PRESETS.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
              </select>
              <span className={`w-[260px] truncate text-[12px] ${r.state === "error" ? "text-rose-300" : r.state === "done" ? "text-emerald-300" : "text-os-muted"}`}>
                {r.state === "busy" && <Loader2 size={12} className="mr-1 inline animate-spin" />}
                {r.state === "done" && <Check size={12} className="mr-1 inline" />}
                {r.msg || (r.preset ? "พร้อมนำเข้า" : "ไม่รู้ว่าเป็นคลินิกไหน")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Upload: the sheet is read in the browser; only booking fields go to the server ─
function UploadPanel({ pages, onDone }: { pages: PageItem[]; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [clinicName, setClinicName] = useState("");
  const [month, setMonth] = useState(thisMonth());
  const [pageIds, setPageIds] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<{ busy: boolean; msg: string; error?: boolean }>({ busy: false, msg: "" });

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pages.filter(p => pageIds.includes(p.pageId) || (q && p.pageName.toLowerCase().includes(q))).slice(0, 24);
  }, [pages, query, pageIds]);

  const pickFile = (f: File | null) => {
    setFile(f);
    if (f && !clinicName) setClinicName(f.name.replace(/\.xlsx$/i, "").replace(/^ลงคิว\s*/, "").replace(/\s*(ธ\.?ค|ม\.?ค|พ\.?ย).*$/, "").trim());
  };

  const step1 = !!file && !!clinicName.trim();
  const step2 = pageIds.length > 0;

  const upload = async () => {
    if (!step1 || !step2) {
      setStatus({ busy: false, msg: "เลือกไฟล์ ใส่ชื่อคลินิก และเลือกเพจของคลินิกนี้ก่อน", error: true });
      return;
    }
    setStatus({ busy: true, msg: "กำลังอ่านไฟล์ในเครื่อง…" });
    try {
      const { readQueueSheet } = await import("@/lib/queue-sheet");
      const { layout, rows } = await readQueueSheet(await file!.arrayBuffer(), { month });
      if (rows.length === 0) throw new Error("ไม่พบคิวในไฟล์นี้ (หัวคอลัมน์อาจไม่ตรงแม่แบบ)");
      setStatus({ busy: true, msg: `อ่านได้ ${fmt(rows.length)} คิว (${layout === "daily" ? "แท็บรายวัน" : "แท็บรายเดือน"}) กำลังส่ง…` });
      const res = await fetch("/api/queue-import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicName: clinicName.trim(), pageIds, rows: rows as SheetBooking[] }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
      setStatus({ busy: false, msg: `นำเข้าแล้ว ${fmt(j.bookings)} คิว เดือน ${j.months.join(", ")}` });
      setFile(null);
      onDone();
    } catch (e) {
      setStatus({ busy: false, msg: e instanceof Error ? e.message : String(e), error: true });
    }
  };

  const input = "w-full min-w-0 rounded-xl bg-os-bg/70 px-3 py-2 text-sm text-os-text ring-1 ring-white/[0.08] outline-none transition focus:ring-os-lime/50";

  return (
    <div className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06] lg:p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-base font-bold text-os-text">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-os-lime/10 text-os-lime"><Upload size={16} /></span>
          นำเข้าชีตคิว
        </h3>
        <span className="hidden items-center gap-1.5 rounded-full bg-emerald-400/10 px-3 py-1 text-[12px] text-emerald-300 sm:inline-flex">
          <ShieldCheck size={13} /> เบอร์และชื่อถูกแปลงเป็นรหัส ไม่ถูกเก็บ
        </span>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.3fr_auto]">
        {/* 1 file */}
        <div className="rounded-2xl bg-white/[0.02] p-4 ring-1 ring-white/[0.05]">
          <div className="flex items-center gap-2.5"><StepDot n={1} done={step1} active={!step1} /><p className="text-sm font-semibold text-os-text">เลือกไฟล์</p></div>
          <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-white/[0.12] px-3 py-3 transition hover:border-os-lime/50">
            <FileSpreadsheet size={20} className={file ? "text-emerald-300" : "text-os-muted"} />
            <span className="min-w-0 flex-1 truncate text-[13px] text-os-muted">{file ? file.name : "เลือกไฟล์ .xlsx ที่ดาวน์โหลดจาก Google Sheets"}</span>
            <input type="file" accept=".xlsx" className="hidden" onChange={e => pickFile(e.target.files?.[0] ?? null)} />
          </label>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="text-[12px] text-os-muted">ชื่อคลินิก
              <input value={clinicName} onChange={e => setClinicName(e.target.value)} className={`mt-1 ${input}`} />
            </label>
            <label className="text-[12px] text-os-muted">เดือน (ชีตแบบรายวัน)
              <input type="month" value={month} onChange={e => setMonth(e.target.value)} className={`mt-1 ${input}`} />
            </label>
          </div>
        </div>

        {/* 2 pages */}
        <div className="rounded-2xl bg-white/[0.02] p-4 ring-1 ring-white/[0.05]">
          <div className="flex items-center gap-2.5">
            <StepDot n={2} done={step2} active={step1 && !step2} />
            <p className="text-sm font-semibold text-os-text">เลือกเพจของคลินิกนี้</p>
            {step2 && <span className="ml-auto text-[12px] text-os-muted">เลือกแล้ว {pageIds.length} เพจ</span>}
          </div>
          <div className="relative mt-3">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-os-muted" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="พิมพ์ชื่อเพจเพื่อค้นหา" className={`${input} pl-9`} />
          </div>
          <div className="mt-3 flex max-h-[92px] flex-wrap gap-1.5 overflow-y-auto">
            {shown.map(p => {
              const on = pageIds.includes(p.pageId);
              return (
                <button key={p.pageId} onClick={() => setPageIds(on ? pageIds.filter(x => x !== p.pageId) : [...pageIds, p.pageId])}
                  className={`max-w-[300px] truncate rounded-full px-3 py-1 text-[12px] ring-1 transition ${on ? "bg-os-lime/15 text-os-lime ring-os-lime/40" : "bg-white/[0.03] text-os-muted ring-white/[0.08] hover:text-os-text"}`}>
                  {on && <Check size={11} className="mr-1 inline" />}{p.pageName}
                </button>
              );
            })}
            {shown.length === 0 && <p className="text-[12px] text-os-muted">พิมพ์ชื่อเพื่อหาเพจ เลือกได้หลายเพจ</p>}
          </div>
        </div>

        {/* 3 import */}
        <div className="flex flex-col justify-between gap-3 rounded-2xl bg-white/[0.02] p-4 ring-1 ring-white/[0.05] lg:w-[220px]">
          <div className="flex items-center gap-2.5"><StepDot n={3} done={false} active={step1 && step2} /><p className="text-sm font-semibold text-os-text">นำเข้า</p></div>
          <button onClick={upload} disabled={status.busy}
            className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-os-lime to-os-lime-strong px-4 py-2.5 text-sm font-bold text-os-bg shadow-lg shadow-os-lime/10 transition hover:brightness-110 disabled:opacity-50">
            {status.busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} นำเข้าคิว
          </button>
          <p className={`min-h-[18px] text-[12px] leading-snug ${status.error ? "text-rose-300" : "text-os-muted"}`}>
            {status.msg || "ไฟล์ถูกอ่านในเครื่องนี้ ส่งไปแค่ข้อมูลคิว"}
          </p>
        </div>
      </div>
    </div>
  );
}

export default function QueueMatchPage() {
  const [month, setMonth] = useState(thisMonth());
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; data: MatchData | null; error: string | null } | null>(null);
  const [pages, setPages] = useState<PageItem[]>([]);
  const key = `${month}|${reload}`;

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/pages", { signal: ctrl.signal }).then(r => r.json()).then(j => setPages(j.pages ?? [])).catch(() => {});
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/queue-match?month=${month}`, { signal: ctrl.signal })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j as MatchData; })
      .then(data => setResult({ key, data, error: null }))
      .catch(e => { if (e.name !== "AbortError") setResult({ key, data: null, error: e.message }); });
    return () => ctrl.abort();
  }, [key, month]);

  const data = result?.data ?? null;
  const loading = result?.key !== key;
  const total = useMemo(() => {
    const t = { bookings: 0, phone: 0, name: 0, closed: 0, closes: 0, confirmed: 0, none: 0 };
    for (const c of data?.clinics ?? []) {
      t.bookings += c.bookings; t.phone += c.fromChatPhone; t.name += c.fromChatNameOnly;
      t.closed += c.fromChatClosed; t.closes += c.chatCloses; t.confirmed += c.chatClosesConfirmed; t.none += c.notFromChat;
    }
    return t;
  }, [data]);
  const fromChat = total.phone + total.name;
  const backfill = data?.contacts;

  const funnel = [
    { label: "คิวในชีต", value: total.bookings, sub: `${data?.clinics.length ?? 0} คลินิก`, cls: "from-sky-400/80 to-sky-500/60" },
    { label: "มาจากแชท", value: fromChat, sub: `${pct(fromChat, total.bookings)} ของคิว`, cls: "from-violet-400/80 to-violet-500/60" },
    { label: "ระบบนับว่าปิด", value: total.closed, sub: `${pct(total.closed, fromChat)} ของคิวที่มาจากแชท`, cls: "from-emerald-400/80 to-emerald-500/60" },
  ];

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-6 ring-1 ring-white/[0.06] lg:p-7">
        <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-violet-500/10 blur-3xl" />
        <div className="pointer-events-none absolute -right-20 -bottom-24 h-72 w-72 rounded-full bg-os-lime/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted">
              <Link2 size={12} className="text-os-lime" /> ชีตคิว × แชท Pancake
            </p>
            <h1 className="mt-3 text-[28px] font-bold tracking-tight text-os-text">จับคู่คิวกับแชท</h1>
            <p className="mt-1 max-w-xl text-sm text-os-muted">
              คิวไหนมาจากแชทจริง และแชทที่ระบบนับว่าปิดได้ มีคิวจริงในชีตรองรับไหม
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="rounded-2xl bg-white/[0.04] px-4 py-2.5 ring-1 ring-white/[0.06]">
              <p className="text-[12px] text-os-muted">เดือน</p>
              <input type="month" value={month} onChange={e => setMonth(e.target.value)}
                className="bg-transparent text-sm font-semibold text-os-text outline-none [color-scheme:dark]" />
            </div>
            {backfill && (
              <div className="rounded-2xl bg-white/[0.04] px-4 py-2.5 ring-1 ring-white/[0.06]">
                <p className="text-[12px] text-os-muted">ย้อนอ่านแชทเก่า</p>
                <p className="text-sm font-semibold text-os-text">{backfill.pagesDone}/{backfill.pagesTotal} เพจ · {fmt(backfill.chats)} แชท</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {result?.error && <div className="rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-rose-500/30">{result.error}</div>}
      {loading && !data && <div className="flex items-center gap-2 text-sm text-os-muted"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && (
        <div className={`space-y-6 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.5fr_1fr]">
            {/* Funnel */}
            <div className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06] lg:p-6">
              <div className="flex items-baseline justify-between">
                <h3 className="text-base font-bold text-os-text">คิวเดินทางมาจากไหน</h3>
                <span className="text-[12px] text-os-muted">{thaiMonth(data.month)}</span>
              </div>
              <div className="mt-5 space-y-3">
                {funnel.map(f => {
                  const w = total.bookings ? Math.max(8, (f.value / total.bookings) * 100) : 8;
                  return (
                    <div key={f.label} className="flex items-center gap-4">
                      <p className="w-[88px] shrink-0 sm:w-[120px] text-[13px] text-os-muted">{f.label}</p>
                      <div className="relative h-11 flex-1">
                        <div className={`flex h-full items-center rounded-xl bg-gradient-to-r ${f.cls} px-3 transition-all duration-700`} style={{ width: `${w}%` }}>
                          <span className="text-[15px] font-bold text-white drop-shadow">{fmt(f.value)}</span>
                        </div>
                      </div>
                      <p className="hidden w-[150px] shrink-0 text-right sm:block text-[12px] text-os-muted">{f.sub}</p>
                    </div>
                  );
                })}
              </div>
              <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1 border-t border-white/[0.05] pt-4 text-[12px] text-os-muted">
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-violet-400" /> เบอร์ตรง {fmt(total.phone)}</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-violet-300/50" /> ชื่อ FB ตรง {fmt(total.name)}</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-white/20" /> ไม่พบแชท {fmt(total.none)}</span>
              </div>
            </div>

            {/* Gauges */}
            <div className="grid grid-cols-2 gap-4">
              {[
                { label: "คิวที่มาจากแชท ระบบนับว่าปิดได้", v: ratio(total.closed, fromChat), color: "text-violet-400", sub: `${fmt(total.closed)} จาก ${fmt(fromChat)} คิว` },
                { label: "แชทที่ระบบบอกว่าปิด มีคิวจริง", v: ratio(total.confirmed, total.closes), color: "text-emerald-400", sub: `${fmt(total.confirmed)} จาก ${fmt(total.closes)} แชท` },
              ].map(g => (
                <div key={g.label} className="flex flex-col items-center justify-center rounded-[20px] bg-os-card p-5 text-center ring-1 ring-white/[0.06]">
                  <p className="text-[13px] text-os-muted">{g.label}</p>
                  <div className="relative mt-2">
                    <Gauge value={g.v} color={g.color} />
                    <p className="absolute inset-x-0 bottom-0 text-[24px] font-bold leading-none text-os-text">{Math.round(g.v * 100)}%</p>
                  </div>
                  <p className="mt-2 text-[12px] text-os-muted">{g.sub}</p>
                </div>
              ))}
              <div className="col-span-2 flex items-start gap-2.5 rounded-2xl bg-white/[0.02] p-4 text-[12px] leading-relaxed text-os-muted ring-1 ring-white/[0.05]">
                <Info size={14} className="mt-0.5 shrink-0 text-os-lime" />
                <p>สองตัวนี้บอกว่าตัวเลข &quot;ปิดได้&quot; ของระบบเชื่อได้แค่ไหน · ตัวซ้ายต่ำ = ลูกค้าได้คิวจริงแต่ระบบไม่นับว่าปิด (ระบบนับขาด) · ตัวขวาต่ำ = ระบบนับว่าปิดแต่ไม่มีคิวในชีต (ระบบนับเกิน)</p>
              </div>
            </div>
          </div>

          {/* Per clinic */}
          <div className="overflow-hidden rounded-[20px] bg-os-card ring-1 ring-white/[0.06]">
            <div className="flex items-center justify-between px-5 pt-5 lg:px-6">
              <h3 className="text-base font-bold text-os-text">แยกตามคลินิก</h3>
              <div className="hidden gap-4 text-[12px] text-os-muted md:flex">
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-violet-400" /> เบอร์ตรง</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-violet-300/50" /> ชื่อ FB</span>
                <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-white/10" /> ไม่พบแชท</span>
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="text-[12px] text-os-muted">
                    <th className="px-5 py-2.5 font-medium lg:px-6">คลินิก</th>
                    <th className="px-3 py-2.5 text-right font-medium">คิว</th>
                    <th className="min-w-[220px] px-3 py-2.5 font-medium">คิวมาจากแชท</th>
                    <th className="px-3 py-2.5 text-right font-medium">ระบบนับว่าปิด</th>
                    <th className="min-w-[180px] px-3 py-2.5 font-medium">แชทที่ระบบบอกว่าปิด มีคิวจริง</th>
                  </tr>
                </thead>
                <tbody>
                  {data.clinics.map(c => {
                    const matched = c.fromChatPhone + c.fromChatNameOnly;
                    const conf = ratio(c.chatClosesConfirmed, c.chatCloses);
                    return (
                      <tr key={c.clinicKey} className="border-t border-white/[0.04] text-sm transition hover:bg-white/[0.02]">
                        <td className="px-5 py-3 lg:px-6">
                          <p className="font-semibold text-os-text">{c.clinicName}</p>
                          <p className="text-[12px] text-os-muted">คิวที่มีเบอร์ {pct(c.withPhone, c.bookings)}</p>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-os-text">{fmt(c.bookings)}</td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <Bar total={c.bookings} parts={[{ v: c.fromChatPhone, cls: "bg-violet-400" }, { v: c.fromChatNameOnly, cls: "bg-violet-300/50" }]} />
                            <span className="w-11 shrink-0 text-right text-[13px] font-semibold text-os-text">{pct(matched, c.bookings)}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <span className="text-os-text">{fmt(c.fromChatClosed)}</span>
                          <span className="ml-1 text-[12px] text-os-muted">({pct(c.fromChatClosed, matched)})</span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${c.chatCloses === 0 ? "bg-white/[0.05] text-os-muted" : conf >= 0.7 ? "bg-emerald-400/15 text-emerald-300" : conf >= 0.4 ? "bg-amber-400/15 text-amber-200" : "bg-rose-400/15 text-rose-300"}`}>
                              {pct(c.chatClosesConfirmed, c.chatCloses)}
                            </span>
                            <span className="text-[12px] text-os-muted">{fmt(c.chatClosesConfirmed)}/{fmt(c.chatCloses)} แชท</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {data.clinics.length === 0 && (
                    <tr><td colSpan={5} className="px-6 py-10 text-center text-sm text-os-muted">ยังไม่มีชีตคิวของเดือนนี้ กด &quot;นำเข้าชีตคิว&quot; ด้านล่าง</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 text-[12px] leading-relaxed text-os-muted md:grid-cols-2 xl:grid-cols-4">
            {[
              "จับคู่ด้วยเบอร์โทรก่อน (แน่นอน) แล้วค่อยใช้ชื่อ FB (น่าจะใช่) และนับเฉพาะแชทในเพจของคลินิกนั้น",
              "\"ไม่พบแชท\" คือ walk-in โทรมา LINE ลูกค้าเก่า หรือแชทที่ไม่มีเบอร์และชื่อไม่ตรง",
              "\"มีคิวจริง\" คือแชทที่ระบบบอกว่าปิด แล้วเจอลูกค้าคนเดียวกันในชีตคิวของคลินิกนั้น",
              "ไม่เก็บเบอร์หรือชื่อลูกค้า เก็บแค่รหัสที่ย้อนกลับไม่ได้ ใช้รหัสเดียวกันต่อ POS ได้ในอนาคต",
            ].map(t => (
              <div key={t} className="rounded-2xl bg-white/[0.02] p-4 ring-1 ring-white/[0.05]">{t}</div>
            ))}
          </div>
        </div>
      )}

      {/* Folded once the month has sheets: most visits are to read the results. */}
      {result && <details key={!data?.clinics.length ? "empty" : "has"} open={!data?.clinics.length} className="group rounded-[20px] bg-os-card ring-1 ring-white/[0.06]">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-[15px] font-semibold text-os-text hover:text-os-lime lg:px-6">
          <Upload size={16} className="text-os-lime" /> นำเข้าชีตคิว
          <span className="text-[12px] font-normal text-os-muted">ไฟล์ .xlsx ที่ดาวน์โหลดจาก Google Sheets · ทีละหลายคลินิก หรือทีละคลินิก</span>
          <ChevronDown size={16} className="ml-auto text-os-faint transition group-open:rotate-180" />
        </summary>
        <div className="space-y-4 px-3 pb-4 lg:px-4">
          <BulkPanel onDone={() => setReload(n => n + 1)} />
          <UploadPanel pages={pages} onDone={() => setReload(n => n + 1)} />
        </div>
      </details>}
    </div>
  );
}
