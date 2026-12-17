"use client";

import { useEffect, useMemo, useState } from "react";
import { useMyName } from "@/lib/use-my-name";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Check, Gauge, Info, Loader2, Pencil, Search, UserRound, X } from "lucide-react";

// ── Types (mirror /api/accounts) ─────────────────────────────────────────────
type Status = "red" | "yellow" | "green" | "off";
interface Day { inbox: number; spend: number; cpi: number | null }
interface Account {
  pageId: string; pageName: string; owner: string;
  status: Status; flags: [boolean, boolean, boolean, boolean]; isNew: boolean;
  fast: { base: Day; recent: Day; y: Day };
  ySpend: number; yInbox: number; yCpi: number | null;
  inbox28: number; inboxPrev: number; inboxPct: number | null;
  spend28: number; leads28: number; leadsPrev: number;
  yLeads: number; yCpl: number | null;
  weeks: number[];
  cpiPrev: number | null; cpiLast: number | null; cpiPct: number | null;
  daily: { inbox: number; spend: number }[];
}
interface AccountsData { end: string; start: string; days: string[]; accounts: Account[]; canEditOwners: boolean }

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
const CRITERIA = ["แชท 3 วันลด ≥20%", "ค่าแชท 3 วันแพงขึ้น ≥25%", "เมื่อวานแย่ผิดปกติ", "แชท 28 วันลด ≥15%"];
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

function AccountCard({ a, days, canEdit, known, onOwner }: { a: Account; days: string[]; canEdit: boolean; known: string[]; onOwner: (owner: string) => void }) {
  const st = STATUS[a.status];
  return (
    <div className="flex flex-col rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06] transition hover:ring-white/[0.12]">
      <div className="flex items-start gap-3">
        <span className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${st.dot} ${a.status === "red" ? "shadow-[0_0_0_4px_rgba(251,113,133,0.15)]" : ""}`} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-os-text" title={a.pageName}>{a.pageName}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-os-faint">
            <OwnerChip key={a.owner} a={a} canEdit={canEdit} known={known} onSaved={onOwner} />
            <span>{a.isNew ? "เพจใหม่ ยังไม่มีข้อมูล 28 วันก่อน" : `${fmt(a.inboxPrev)} → ${fmt(a.inbox28)} แชท ใน 28 วัน`}</span>
          </div>
        </div>
        {a.inboxPct != null ? (
          <span className={`flex items-center gap-0.5 text-[18px] font-bold ${a.inboxPct >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
            {a.inboxPct >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}{fmt(Math.abs(a.inboxPct))}%
          </span>
        ) : <span className="rounded-full bg-os-violet/15 px-2.5 py-0.5 text-[12px] font-semibold text-os-violet">ใหม่</span>}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl bg-white/[0.03] px-3 py-2">
          <p className="text-[11px] text-os-faint">งบเมื่อวาน</p>
          <p className="text-[15px] font-semibold text-os-text">{baht(a.ySpend)}</p>
        </div>
        <div className="rounded-xl bg-white/[0.03] px-3 py-2">
          <p className="text-[11px] text-os-faint">แชทเมื่อวาน</p>
          <p className="text-[15px] font-semibold text-os-text">{fmt(a.yInbox)}</p>
        </div>
        <div className="rounded-xl bg-white/[0.03] px-3 py-2">
          <p className="text-[11px] text-os-faint">ค่าแชทเมื่อวาน</p>
          <span className={`mt-0.5 inline-block rounded-md px-1.5 text-[14px] font-semibold ${cpiTone(a.yCpi)}`}>{a.yCpi == null ? (a.ySpend > 0 ? "ไม่มีแชท" : "–") : baht(a.yCpi)}</span>
        </div>
        <div className="rounded-xl bg-white/[0.03] px-3 py-2">
          <p className="text-[11px] text-os-faint">ลีดเมื่อวาน</p>
          <p className="text-[15px] font-semibold text-os-lime">{fmt(a.yLeads)}<span className="ml-1.5 text-[11px] font-normal text-os-faint">{a.yCpl != null ? `${baht(a.yCpl)}/ลีด` : ""}</span></p>
        </div>
      </div>

      <div className="mt-4"><Trend a={a} days={days} /></div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-white/[0.05] pt-3">
        {CRITERIA.map((c, i) => (
          <span key={c} className={`rounded-full px-2.5 py-0.5 text-[11px] ${a.flags[i] ? "bg-rose-400/15 font-semibold text-rose-300" : "bg-white/[0.04] text-os-faint"}`}>
            {i + 1}. {c}
          </span>
        ))}
        <span className="ml-auto text-[12px] text-os-muted">
          3 วันล่าสุด {fmt(a.fast.recent.inbox, 1)} แชท/วัน · {baht(a.fast.recent.cpi)} เทียบ 7 วันก่อน {fmt(a.fast.base.inbox, 1)} · {baht(a.fast.base.cpi)}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between text-[12px] text-os-faint">
        <span>ลีด 28 วัน {fmt(a.leads28)}{a.leads28 > 0 && ` · ${baht(a.spend28 / a.leads28)}/ลีด`}{a.inbox28 > 0 && ` · ${fmt((a.leads28 / a.inbox28) * 100)}% ของแชท`}</span>
        <span className="flex items-center gap-3">
          <Link href={`/page/${a.pageId}`} className="inline-flex items-center gap-1 text-os-lime hover:underline">รายงานแอด <ArrowUpRight size={12} /></Link>
          <Link href={`/journey?pages=${a.pageId}`} className="inline-flex items-center gap-1 text-os-lime hover:underline">เส้นทางลูกค้า <ArrowUpRight size={12} /></Link>
        </span>
      </div>
    </div>
  );
}

export default function AccountsPage() {
  const [result, setResult] = useState<{ data: AccountsData | null; error: string | null } | null>(null);
  const [status, setStatus] = useState<Status | "all">("all");
  const [group, setGroup] = useState<"all" | "nv" | "other">("all");
  const [q, setQ] = useState("");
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
    return inGroup.filter(a => (status === "all" || a.status === status) && (!s || a.pageName.toLowerCase().includes(s)));
  }, [inGroup, status, q]);

  const t = useMemo(() => {
    const ys = inGroup.reduce((s, a) => s + a.ySpend, 0), yi = inGroup.reduce((s, a) => s + a.yInbox, 0);
    const old = inGroup.filter(a => !a.isNew);
    const cur = old.reduce((s, a) => s + a.inbox28, 0), prev = old.reduce((s, a) => s + a.inboxPrev, 0);
    const n: Record<Status, number> = { red: 0, yellow: 0, green: 0, off: 0 };
    for (const a of inGroup) n[a.status]++;
    const yl = inGroup.reduce((s, a) => s + a.yLeads, 0);
    return { ys, yi, yl, cpl: yl ? ys / yl : null, cpi: yi ? ys / yi : null, in28: inGroup.reduce((s, a) => s + a.inbox28, 0), pct: prev ? (cur / prev - 1) * 100 : null, n };
  }, [inGroup]);

  const seg = (on: boolean) => `rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${on ? "bg-os-lime text-os-bg" : "text-os-muted hover:text-os-text"}`;

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-6 ring-1 ring-white/[0.06] lg:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-lime/10 blur-3xl" />
        <div className="relative">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted">
            <Gauge size={12} className="text-os-lime" /> {data ? `แอด Meta ถึง ${thDay(data.end)}` : "กำลังโหลด"}
          </p>
          <h1 className="mt-3 text-[28px] font-bold tracking-tight text-os-text">ภาพรวมบัญชี</h1>
          <p className="mt-1 max-w-2xl text-sm text-os-muted">ทุกเพจที่เรายิงแอดให้ เมื่อวานเป็นยังไง และ 28 วันล่าสุดดีขึ้นหรือแย่ลงเทียบ 28 วันก่อน</p>

          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-6">
            {[
              { k: "งบเมื่อวาน", v: baht(t.ys) },
              { k: "แชทเมื่อวาน", v: fmt(t.yi) },
              { k: "ค่าแชทเฉลี่ยเมื่อวาน", v: baht(t.cpi, 2) },
              { k: "ลีดเมื่อวาน", v: fmt(t.yl), sub: t.cpl != null ? `${baht(t.cpl)} ต่อลีด` : "" },
              { k: "แชท 28 วัน", v: fmt(t.in28), sub: t.pct != null ? `${signed(t.pct)} เทียบ 28 วันก่อน (เฉพาะเพจเดิม)` : "" },
            ].map(x => (
              <div key={x.k} className="rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06]">
                <p className="text-[12px] text-os-muted">{x.k}</p>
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
        <div className="relative lg:ml-auto lg:w-[280px]">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-os-faint" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="ค้นหาเพจ"
            className="w-full rounded-xl bg-os-card py-2.5 pl-9 pr-3 text-sm text-os-text outline-none ring-1 ring-white/[0.06] focus:ring-os-lime/50" />
        </div>
      </div>

      {result?.error && <div className="rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-rose-500/30">{result.error}</div>}
      {!result && <div className="flex items-center gap-2 text-sm text-os-muted"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {shown.map(a => <AccountCard key={a.pageId} a={a} days={data.days} canEdit={data.canEditOwners} known={people} onOwner={o => setOwnerEdits(m => ({ ...m, [a.pageId]: o }))} />)}
          {shown.length === 0 && <p className="text-sm text-os-muted">ไม่มีเพจที่ตรงกับตัวกรอง</p>}
        </div>
      )}

      <div className="flex gap-2.5 rounded-2xl bg-white/[0.02] p-4 text-[12px] leading-relaxed text-os-muted ring-1 ring-white/[0.05]">
        <Info size={14} className="mt-0.5 shrink-0 text-os-lime" />
        <div>
          <p>สถานะใช้ 3 ข้อเดียวกับรายงาน Inbox รายวัน: <b>1</b> แชท 28 วันลด 15% ขึ้นไปเทียบ 28 วันก่อน · <b>2</b> แชทต่อวันลด 2 สัปดาห์ติด · <b>3</b> ค่าแชทสัปดาห์ล่าสุดแพงกว่า 3 สัปดาห์ก่อน 30% ขึ้นไป</p>
          <p>ที่มาของตัวเลข (เหมือนกันทุกหน้า): งบ แชท และลีด มาจาก Meta · ปิดและคิว มาจากแชทใน Pancake</p>
          <p>ดูไวขึ้น: เทียบ 3 วันล่าสุดและเมื่อวานกับ 7 วันก่อนหน้า · ติดข้อ 1–3 ตั้งแต่ 2 ข้อ = วิกฤต (สร้างงานในงานวันนี้ให้เอง) · ติด 1 ข้อ หรือติดแค่ข้อ 4 = เฝ้าระวัง · ข้อที่ติดเป็นสีแดง · ค่าแชทเมื่อวาน: เขียวต่ำกว่า ฿150 เหลือง ฿150–200 แดงเกิน ฿200 · เส้นหนาในกราฟ = เฉลี่ย 7 วัน (เขียวขึ้น แดงลง)</p>
        </div>
      </div>
    </div>
  );
}
