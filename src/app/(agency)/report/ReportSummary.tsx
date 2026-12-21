"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { thRange } from "@/lib/thai-date";
import { ArrowDownRight, ArrowUpRight, Ban, Trophy } from "lucide-react";
import type { AdsMetric } from "@/lib/app-data-types";
import { LeadCell, PancakeChip } from "@/components/agency/LeadLabels";

// ── The part of the ad report people actually read ──────────────────────────
// One row of numbers, each compared with the period just before, then every
// page with what changed, then the ads to push and the ads to cut. Everything
// else (campaigns, services, all creatives) sits behind "ดูละเอียด".

interface Creative { adName: string; thumbnailUrl: string; spend: number; inbox: number; leads: number; cpi: number; pageNames?: string[] }
interface Totals { spend: number; inbox: number; leads: number; leadSpend: number; leadInbox: number }
const zero = (): Totals => ({ spend: 0, inbox: 0, leads: 0, leadSpend: 0, leadInbox: 0 });

const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const baht = (n: number | null) => (n == null || !isFinite(n) ? "–" : `฿${fmt(n)}`);
const per = (a: number, b: number) => (b > 0 ? a / b : null);
const change = (now: number | null, before: number | null) => (now != null && before ? (now / before - 1) * 100 : null);
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000) + 1;

const addRow = (t: Totals, r: AdsMetric) => {
  t.spend += r.spend; t.inbox += r.inbox; t.leads += r.leads;
  t.leadSpend += r.leadSpend ?? 0; t.leadInbox += r.leadInbox ?? 0;
};
const sum = (rows: AdsMetric[]): Totals => { const t = zero(); rows.forEach(r => addRow(t, r)); return t; };

function Delta({ v, goodUp }: { v: number | null; goodUp: boolean }) {
  if (v == null || Math.abs(v) < 0.5) return <span className="text-[12px] text-os-faint">เท่าเดิม</span>;
  const good = goodUp ? v > 0 : v < 0;
  const Icon = v > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[12px] font-semibold ${good ? "text-emerald-300" : "text-rose-300"}`}>
      <Icon size={13} />{fmt(Math.abs(v))}%
    </span>
  );
}

export default function ReportSummary({ current, creatives, since, until, pagesParam, excluded, onOpenDetail }: {
  current: AdsMetric[]; creatives: Creative[]; since: string; until: string; pagesParam: string;
  excluded: Set<string>; onOpenDetail: () => void;
}) {
  // Previous period of the same length, right before this one.
  const len = daysBetween(since, until);
  const prevSince = addDays(since, -len), prevUntil = addDays(since, -1);
  const [prevState, setPrevState] = useState<{ key: string; rows: AdsMetric[] } | null>(null);
  const prevKey = `${prevSince}|${prevUntil}|${pagesParam}`;
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/ads-data?since=${prevSince}&until=${prevUntil}${pagesParam ? `&pages=${encodeURIComponent(pagesParam)}` : ""}`, { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(j => setPrevState({ key: prevKey, rows: (j?.adsMetrics ?? []) as AdsMetric[] }))
      .catch(() => {});
    return () => ctrl.abort();
  }, [prevKey, prevSince, prevUntil, pagesParam]);
  const prev = useMemo(() => (prevState?.key === prevKey ? prevState.rows.filter(r => !excluded.has(r.pageId) && (!pagesParam || pagesParam.split(",").includes(r.pageId))) : null), [prevState, prevKey, excluded]);

  const now = useMemo(() => sum(current), [current]);
  const before = useMemo(() => (prev ? sum(prev) : null), [prev]);

  const pages = useMemo(() => {
    const by = new Map<string, { pageId: string; name: string; now: Totals; before: Totals }>();
    const add = (r: AdsMetric, k: "now" | "before") => {
      let p = by.get(r.pageId);
      if (!p) { p = { pageId: r.pageId, name: r.pageName || r.clinic, now: zero(), before: zero() }; by.set(r.pageId, p); }
      addRow(p[k], r);
    };
    current.forEach(r => add(r, "now"));
    prev?.forEach(r => add(r, "before"));
    return [...by.values()]
      .filter(p => p.now.spend > 0 || p.before.spend > 0)
      .map(p => {
        const cpi = per(p.now.spend, p.now.inbox), cpiB = per(p.before.spend, p.before.inbox);
        const chatCh = change(p.now.inbox, p.before.inbox), cpiCh = change(cpi, cpiB);
        // Worse = fewer chats or dearer chats; used for the order and the dot.
        const worse = (chatCh != null && chatCh <= -20 ? 1 : 0) + (cpiCh != null && cpiCh >= 25 ? 1 : 0) + (p.now.spend > 0 && p.now.inbox === 0 ? 2 : 0);
        return { ...p, cpi, chatCh, cpiCh, worse };
      })
      .sort((a, b) => b.worse - a.worse || b.now.spend - a.now.spend);
  }, [current, prev]);

  const withInbox = creatives.filter(c => c.thumbnailUrl && c.inbox > 0);
  const best = [...withInbox].sort((a, b) => b.inbox - a.inbox).slice(0, 4);
  const avgCpi = per(now.spend, now.inbox);
  const cut = creatives
    .filter(c => c.spend >= 1000 && (c.inbox === 0 || (avgCpi != null && c.cpi >= avgCpi * 1.5)))
    .sort((a, b) => b.spend - a.spend).slice(0, 4);

  const cpiNow = per(now.spend, now.inbox), cpiBefore = before ? per(before.spend, before.inbox) : null;
  // Leads only compare fairly on pages counted from Pancake in both periods.
  const isLead = (t: Totals) => t.leadSpend > 0 || t.leads > 0;
  const both = pages.filter(p => isLead(p.now) && isLead(p.before));
  const leadNowBoth = both.reduce((s, p) => s + p.now.leads, 0), leadBeforeBoth = both.reduce((s, p) => s + p.before.leads, 0);
  const cplNowBoth = per(both.reduce((s, p) => s + p.now.leadSpend, 0), leadNowBoth);
  const cplBeforeBoth = per(both.reduce((s, p) => s + p.before.leadSpend, 0), leadBeforeBoth);
  const cplNow = per(now.leadSpend, now.leads);
  const kpis = [
    { label: "ใช้เงิน", value: baht(now.spend), d: change(now.spend, before?.spend ?? null), goodUp: true, neutral: true },
    { label: "แชทเข้า", value: fmt(now.inbox), d: change(now.inbox, before?.inbox ?? null), goodUp: true },
    { label: "ค่าแชท", value: baht(cpiNow), d: change(cpiNow, cpiBefore), goodUp: false },
    { label: "ลีด", lead: true, value: fmt(now.leads), d: before ? change(leadNowBoth, leadBeforeBoth) : null, goodUp: true },
    { label: "ค่าลีด", lead: true, value: baht(cplNow), d: before ? change(cplNowBoth, cplBeforeBoth) : null, goodUp: false },
  ];
  const card = "rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06]";

  return (
    <div className="space-y-6">
      {/* Numbers vs the period before */}
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-5 ring-1 ring-white/[0.06] sm:p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-lime/10 blur-3xl" />
        <p className="relative text-[12px] text-os-muted">ตัวเลขเล็กใต้แต่ละช่อง = เปลี่ยนไปเท่าไหร่ เทียบกับ {len} วันก่อนหน้า ({thRange(prevSince, prevUntil)}) · สีเขียว = ดีขึ้น สีแดง = แย่ลง · ลีดและค่าลีดนับเฉพาะเพจที่มี Pancake และเทียบเฉพาะเพจที่นับจาก Pancake ทั้งสองช่วง</p>
        <div className="relative mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {kpis.map(k => (
            <div key={k.label} className={card}>
              <p className="flex items-center gap-1.5 text-[12px] text-os-muted">{k.label}{"lead" in k && <PancakeChip short />}</p>
              <p className="mt-1 whitespace-nowrap text-[22px] font-bold tracking-tight text-os-text">{k.value}</p>
              <div className="mt-0.5 h-4">{before ? (k.neutral ? <span className="text-[12px] text-os-faint">{k.d == null ? "–" : `${k.d >= 0 ? "+" : ""}${fmt(k.d)}%`}</span> : <Delta v={k.d} goodUp={k.goodUp} />) : <span className="text-[12px] text-os-faint">กำลังเทียบ…</span>}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Every page, worst first */}
      <section className="overflow-hidden rounded-[20px] bg-os-card ring-1 ring-white/[0.06]">
        <div className="flex items-center justify-between px-5 py-4">
          <h2 className="text-[15px] font-semibold text-os-text">แต่ละเพจ</h2>
          <p className="text-[12px] text-os-faint">เพจที่แชทลดหรือค่าแชทแพงขึ้นอยู่บนสุด</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-[13px]">
            <thead>
              <tr className="border-y border-white/[0.06] text-[12px] text-os-faint">
                <th className="px-5 py-2 text-left font-medium">เพจ</th>
                <th className="hidden sm:table-cell px-3 py-2 text-right font-medium">ใช้เงิน</th>
                <th className="px-3 py-2 text-right font-medium">แชท</th>
                <th className="px-3 py-2 text-right font-medium">แชทเปลี่ยน</th>
                <th className="px-3 py-2 text-right font-medium">ค่าแชท</th>
                <th className="px-3 py-2 text-right font-medium">ค่าแชทเปลี่ยน</th>
                <th className="hidden sm:table-cell px-5 py-2 text-right font-medium">ลีด <span className="font-normal text-emerald-300">Pancake</span> / <span className="font-normal text-amber-300">แชท Meta</span></th>
              </tr>
            </thead>
            <tbody>
              {pages.map(p => (
                <tr key={p.pageId} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                  <td className="max-w-[150px] px-4 sm:max-w-[320px] sm:px-5 py-2.5">
                    <Link href={`/page/${p.pageId}`} className="flex items-center gap-2 text-os-text hover:text-os-lime">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${p.worse >= 2 ? "bg-rose-400" : p.worse === 1 ? "bg-amber-400" : "bg-emerald-400"}`} />
                      <span className="truncate">{p.name}</span>
                    </Link>
                  </td>
                  <td className="hidden sm:table-cell px-3 py-2.5 text-right text-os-muted">{baht(p.now.spend)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-os-text">{fmt(p.now.inbox)}</td>
                  <td className="px-3 py-2.5 text-right">{prev ? <Delta v={p.chatCh} goodUp /> : null}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-os-text">{p.now.inbox ? baht(p.cpi) : p.now.spend ? <span className="text-rose-300">ไม่มีแชท</span> : "–"}</td>
                  <td className="px-3 py-2.5 text-right">{prev ? <Delta v={p.cpiCh} goodUp={false} /> : null}</td>
                  <td className="hidden sm:table-cell px-5 py-2.5 text-right text-os-muted"><LeadCell row={p.now} /></td>
                </tr>
              ))}
              {pages.length === 0 && <tr><td colSpan={7} className="px-5 py-8 text-center text-os-muted">ไม่มีแอดวิ่งในช่วงนี้</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {/* Ads to push and ads to cut */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06]">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-os-text"><Trophy size={15} className="text-os-lime" /> แอดที่ได้แชทมากสุด</h2>
          <p className="mt-0.5 text-[12px] text-os-faint">ควรเพิ่มงบหรือทำแบบคล้ายกัน · ชื่อเพจอยู่ใต้ชื่อแอด</p>
          <AdGrid items={best} empty="ยังไม่มีแอดที่ได้แชท" />
        </section>
        <section className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06]">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-os-text"><Ban size={15} className="text-rose-300" /> แอดที่ควรปิดหรือแก้</h2>
          <p className="mt-0.5 text-[12px] text-os-faint">ใช้เงินตั้งแต่ ฿1,000 แต่ค่าแชทแพงกว่าเฉลี่ย 1.5 เท่า{avgCpi ? ` (เฉลี่ย ${baht(avgCpi)})` : ""} หรือไม่มีแชท</p>
          <AdGrid items={cut} empty="ไม่มีแอดที่ต้องปิด" bad />
        </section>
      </div>

      <div className="flex justify-center">
        <button onClick={onOpenDetail} className="rounded-xl px-4 py-2 text-[13px] text-os-muted ring-1 ring-white/[0.08] transition hover:text-os-text hover:ring-white/[0.16]">
          ดูละเอียด: แคมเปญ บริการ และแอดทั้งหมด
        </button>
      </div>
    </div>
  );
}

function AdGrid({ items, empty, bad }: { items: Creative[]; empty: string; bad?: boolean }) {
  if (items.length === 0) return <p className="mt-4 text-[13px] text-os-muted">{empty}</p>;
  return (
    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map((c, i) => (
        <div key={c.adName + i} className="overflow-hidden rounded-xl bg-os-bg ring-1 ring-white/[0.06]">
          <div className="relative aspect-[4/5] bg-black">
            {c.thumbnailUrl
              ? <img src={c.thumbnailUrl} alt={c.adName} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
              : <div className="absolute inset-0 grid place-items-center text-[11px] text-os-faint">ไม่มีภาพ</div>}
          </div>
          <div className="px-2.5 py-2">
            <p className="truncate text-[12px] font-semibold text-os-text" title={c.adName}>{c.adName}</p>
            {!!c.pageNames?.length && <p className="truncate text-[11px] text-os-faint" title={c.pageNames.join(", ")}>{c.pageNames.join(", ")}</p>}
            <p className="mt-0.5 text-[11px] text-os-muted">{fmt(c.inbox)} แชท · <span className={bad ? "text-rose-300" : "text-os-lime"}>{c.inbox ? baht(c.cpi) : "ไม่มีแชท"}</span></p>
            <p className="text-[11px] text-os-faint">ใช้ {baht(c.spend)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
