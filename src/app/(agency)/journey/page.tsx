"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, Info, Loader2, Route } from "lucide-react";
import { ResponsiveContainer, Sankey, Tooltip } from "recharts";
import PagePicker from "@/components/agency/PagePicker";
import { useMyName } from "@/lib/use-my-name";

// ── Types (mirror /api/journey) ──────────────────────────────────────────────
interface Stats {
  customers: number; fromAd: number; adFirstClosed: number; noAdFirstClosed: number;
  repeatAfterClose: number; returned: number; closedLater: number; gone: number; goneWithPhone: number;
  closed: number; queues: number; phone: number;
  t15m: number; t1h: number; t6h: number; t1d: number; t3d: number; t7d: number; tMore: number;
  touches1: number; touches2: number; touches3: number; closed1: number; closed2: number; closed3: number;
  medianHoursToClose: number | null;
}
interface PageRow extends Stats { pageId: string; pageName: string }
interface JourneyData {
  range: { since: string; until: string };
  overall: Stats;
  byPage: PageRow[];
  hours: { hour: number; customers: number; closed: number }[];
  owners: string[];
  ads: { adId: string; adTitle: string; customers: number }[];
  sync: { lastRunAt: string | null; stale: boolean; errors: string[] };
}

// ── Formatting ───────────────────────────────────────────────────────────────
const num = (n: number) => (Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—");
const div = (a: number, b: number) => (b > 0 ? a / b : NaN);
const pct = (n: number) => (Number.isFinite(n) ? `${(n * 100).toFixed(n < 0.1 ? 1 : 0)}%` : "—");
const hours = (h: number | null) =>
  h == null ? "—" : h < 1 ? `${Math.round(h * 60)} นาที` : h < 48 ? `${h.toFixed(1)} ชม.` : `${(h / 24).toFixed(1)} วัน`;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ── Flow (Sankey) ────────────────────────────────────────────────────────────
// The props recharts passes to a custom Sankey node.
interface NodeProps {
  x: number; y: number; width: number; height: number;
  payload: { name: string; value: number; depth: number; tone?: string };
}
const NODE_COLORS: Record<string, string> = {
  start: "#38bdf8", good: "#34d399", mid: "#fbbf24", bad: "#fb7185", neutral: "#94a3b8",
};

function buildFlow(s: Stats) {
  const steps: { name: string; tone: keyof typeof NODE_COLORS }[] = [
    { name: "ทักจากแอด", tone: "start" },          // 0
    { name: "ทักเอง (ไม่มีแอด)", tone: "start" },   // 1
    { name: "ปิดในแชทแรก", tone: "good" },          // 2
    { name: "ไม่ปิดในแชทแรก", tone: "mid" },        // 3
    { name: "กลับมาทักอีกหลังปิด", tone: "good" },  // 4
    { name: "ยังไม่กลับมา", tone: "neutral" },       // 5
    { name: "กลับมาทักอีก", tone: "mid" },          // 6
    { name: "เงียบหาย", tone: "bad" },              // 7
    { name: "ปิดได้ภายหลัง", tone: "good" },         // 8
    { name: "ยังไม่ปิด", tone: "bad" },             // 9
  ];
  const firstClosed = s.adFirstClosed + s.noAdFirstClosed;
  const raw = [
    [0, 2, s.adFirstClosed],
    [0, 3, s.fromAd - s.adFirstClosed],
    [1, 2, s.noAdFirstClosed],
    [1, 3, s.customers - s.fromAd - s.noAdFirstClosed],
    [2, 4, s.repeatAfterClose],
    [2, 5, firstClosed - s.repeatAfterClose],
    [3, 6, s.returned],
    [3, 7, s.gone],
    [6, 8, s.closedLater],
    [6, 9, s.returned - s.closedLater],
  ].filter(([, , v]) => v > 0);
  // Keep only nodes that carry flow, and renumber them.
  const used = Array.from(new Set(raw.flatMap(([a, b]) => [a, b]))).sort((a, b) => a - b);
  const idx = new Map(used.map((n, i) => [n, i]));
  return {
    nodes: used.map(n => ({ name: steps[n].name, tone: steps[n].tone })),
    links: raw.map(([a, b, v]) => ({ source: idx.get(a)!, target: idx.get(b)!, value: v })),
  };
}

function FlowNode(props: NodeProps & { total: number }) {
  const { x, y, width, height, payload, total } = props;
  const tone = payload.tone ?? "neutral";
  const value = Number(payload.value);
  // First column: label to the right of the bar; later columns: to the left.
  const labelLeft = payload.depth > 0;
  return (
    <g>
      <rect x={x} y={y} width={width} height={Math.max(height, 1)} fill={NODE_COLORS[tone] ?? NODE_COLORS.neutral} rx={2} />
      <text
        x={labelLeft ? x - 8 : x + width + 8}
        y={y + height / 2}
        textAnchor={labelLeft ? "end" : "start"}
        dominantBaseline="middle"
        className="fill-os-text"
        style={{ fontSize: 13 }}
      >
        {payload.name} · {num(value)} ({pct(div(value, total))})
      </text>
    </g>
  );
}

function JourneyFlow({ s }: { s: Stats }) {
  const data = useMemo(() => buildFlow(s), [s]);
  if (data.links.length === 0) return <p className="text-sm text-os-muted">ยังไม่มีข้อมูลในช่วงนี้</p>;
  return (
    <div className="-mx-2 overflow-x-auto px-2">
    <div className="h-[380px] min-w-[640px]">
      <ResponsiveContainer width="100%" height="100%">
        <Sankey
          data={data}
          nodeWidth={10}
          nodePadding={28}
          sort={false}
          margin={{ top: 10, right: 10, bottom: 10, left: 10 }}
          link={{ stroke: "#64748b", strokeOpacity: 0.25 }}
          node={(p: NodeProps) => <FlowNode {...p} total={s.customers} />}
        >
          <Tooltip formatter={(v: unknown) => num(Number(v))} />
        </Sankey>
      </ResponsiveContainer>
    </div>
    </div>
  );
}

// ── Small building blocks ────────────────────────────────────────────────────
function Card({ title, children, note }: { title: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="bg-os-card border border-white/[0.06] rounded-2xl p-5">
      <h3 className="text-base font-bold text-os-text">{title}</h3>
      {note && <p className="text-[13px] text-os-muted mt-1">{note}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}

function Bars({ rows }: { rows: { label: string; value: number; sub?: string }[] }) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return (
    <div className="space-y-2">
      {rows.map(r => (
        <div key={r.label} className="grid grid-cols-[120px_1fr_auto] items-center gap-3 text-sm">
          <span className="text-os-muted">{r.label}</span>
          <div className="h-2.5 rounded-full bg-os-raised overflow-hidden">
            <div className="h-full rounded-full bg-os-lime" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <span className="text-os-text whitespace-nowrap text-right min-w-[110px]">
            {num(r.value)}{r.sub && <span className="text-os-muted"> · {r.sub}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

type SortKey = "name" | "customers" | "closeRate" | "returnRate" | "laterShare" | "goneRate" | "median";
const PAGE_COLS: { key: SortKey; label: string; get: (r: PageRow) => number; fmt: (n: number) => string; hint: string }[] = [
  { key: "customers", label: "ลูกค้า", get: r => r.customers, fmt: num, hint: "ห้องแชทที่ทักครั้งแรกในช่วงนี้" },
  { key: "closeRate", label: "%ปิด", get: r => div(r.closed, r.customers), fmt: pct, hint: "ปิดได้ไม่ว่าจะแชทไหน" },
  { key: "goneRate", label: "%เงียบหาย", get: r => div(r.gone, r.customers), fmt: pct, hint: "ทักครั้งเดียว ไม่ปิด ไม่กลับมา" },
  { key: "returnRate", label: "%กลับมาทักอีก", get: r => div(r.returned, r.customers - r.adFirstClosed - r.noAdFirstClosed), fmt: pct, hint: "ของคนที่ไม่ปิดในแชทแรก" },
  { key: "laterShare", label: "ปิดภายหลัง / ปิดทั้งหมด", get: r => div(r.closedLater, r.closed), fmt: pct, hint: "สัดส่วนการปิดที่มาจากการกลับมาทักอีก" },
  { key: "median", label: "เวลากลางถึงปิด", get: r => r.medianHoursToClose ?? NaN, fmt: n => hours(Number.isFinite(n) ? n : null), hint: "จากข้อความแรกถึงปิด" },
];

function PageTable({ rows }: { rows: PageRow[] }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "customers", dir: -1 });
  const sorted = useMemo(() => {
    const col = PAGE_COLS.find(c => c.key === sort.key);
    return [...rows].sort((x, y) => {
      if (!col) return x.pageName.localeCompare(y.pageName, "th") * sort.dir;
      const a = col.get(x), b = col.get(y);
      const fa = Number.isFinite(a), fb = Number.isFinite(b);
      if (!fa || !fb) return fa === fb ? 0 : fa ? -1 : 1;
      return (a - b) * sort.dir;
    });
  }, [rows, sort]);
  const toggle = (key: SortKey) => setSort(s => (s.key === key ? { key, dir: s.dir === -1 ? 1 : -1 } : { key, dir: key === "name" ? 1 : -1 }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === -1 ? " ↓" : " ↑") : "");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-white/[0.06]">
            <th onClick={() => toggle("name")} className="px-3 py-2.5 text-[13px] font-bold text-os-muted min-w-[180px] cursor-pointer select-none hover:text-os-text">เพจ{arrow("name")}</th>
            {PAGE_COLS.map(c => (
              <th key={c.key} title={c.hint} onClick={() => toggle(c.key)}
                className={`px-3 py-2.5 text-[13px] font-bold text-right whitespace-nowrap cursor-pointer select-none hover:text-os-text ${sort.key === c.key ? "text-os-lime" : "text-os-muted"}`}>
                {c.label}{arrow(c.key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map(r => (
            <tr key={r.pageId} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
              <td className="px-3 py-2.5 text-sm font-semibold text-os-text max-w-[260px] truncate" title={r.pageName}>{r.pageName}</td>
              {PAGE_COLS.map(c => <td key={c.key} className="px-3 py-2.5 text-sm text-right whitespace-nowrap">{c.fmt(c.get(r))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


// ── Date presets ────────────────────────────────────────────────────────────
type PresetKey = "7d" | "30d" | "thisMonth" | "lastMonth";
const PRESETS: { key: PresetKey; label: string }[] = [
  { key: "7d", label: "7 วัน" }, { key: "30d", label: "30 วัน" },
  { key: "thisMonth", label: "เดือนนี้" }, { key: "lastMonth", label: "ตั้งแต่เดือนก่อน" },
];
function presetRange(k: PresetKey): { start: Date; end: Date } {
  const end = new Date();
  const y = end.getFullYear(), m = end.getMonth();
  if (k === "7d") return { start: new Date(end.getTime() - 6 * 86400_000), end };
  if (k === "30d") return { start: new Date(end.getTime() - 29 * 86400_000), end };
  if (k === "thisMonth") return { start: new Date(y, m, 1), end };
  return { start: new Date(y, m - 1, 1), end };
}

type SourceKey = "all" | "ad" | "organic";
const SOURCES: { key: SourceKey; label: string }[] = [
  { key: "all", label: "ทุกแชท" }, { key: "ad", label: "มาจากแอด" }, { key: "organic", label: "ทักเอง" },
];
const SELECT_CLS = "w-fit rounded-xl bg-os-card px-3 py-2.5 text-[13px] text-os-text outline-none ring-1 ring-white/[0.06] focus:ring-os-lime/50";

// ── Page ─────────────────────────────────────────────────────────────────────
function JourneyContent() {
  const searchParams = useSearchParams();
  const pages = searchParams.get("pages") ?? "";
  const [preset, setPreset] = useState<PresetKey>("lastMonth");
  const range = useMemo(() => presetRange(preset), [preset]);
  const [result, setResult] = useState<{ key: string; data: JourneyData | null; error: string | null } | null>(null);

  const [ownerPick, setOwner] = useState<string | null>(null);
  const [source, setSource] = useState<SourceKey>("all");
  const [ad, setAd] = useState("");
  const [owners, setOwners] = useState<string[]>([]);
  // Open on the signed-in person's own pages when they look after any.
  const me = useMyName(owners);
  const owner = ownerPick ?? me ?? "";

  const since = iso(range.start), until = iso(range.end);
  const qs = new URLSearchParams({ since, until });
  if (pages) qs.set("pages", pages);
  if (owner) qs.set("owner", owner);
  if (ad) qs.set("ad", ad);
  else if (source !== "all") qs.set("source", source);
  const key = qs.toString();
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/journey?${key}`, { signal: ctrl.signal })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j; })
      .then((data: JourneyData) => { setResult({ key, data, error: null }); setOwners(data.owners ?? []); })
      .catch(e => { if (e.name !== "AbortError") setResult(prev => ({ key, data: prev?.data ?? null, error: e.message })); });
    return () => ctrl.abort();
  }, [key]);
  // Keep showing the last result (dimmed) while a new range loads.
  const data = result?.data ?? null;
  const loading = result?.key !== key;
  const error = result?.key === key ? result.error : null;

  const s = data?.overall;
  const lastRun = data?.sync.lastRunAt ? new Date(data.sync.lastRunAt) : null;
  const stale = !!data?.sync.stale;
  const firstClosed = s ? s.adFirstClosed + s.noAdFirstClosed : 0;

  const kpis = s ? [
    { label: "ลูกค้าใหม่ (ห้องแชท)", value: num(s.customers), sub: `${pct(div(s.fromAd, s.customers))} มาจากแอด` },
    { label: "ปิดได้", value: pct(div(s.closed, s.customers)), sub: `${num(s.closed)} คน · ${num(s.queues)} คิว` },
    { label: "ปิดในแชทแรก", value: pct(div(firstClosed, s.closed)), sub: "ของคนที่ปิดได้ทั้งหมด" },
    { label: "เงียบหายหลังแชทแรก", value: pct(div(s.gone, s.customers)), sub: `${num(s.goneWithPhone)} คนให้เบอร์ไว้แล้ว` },
    { label: "เวลากลางถึงปิด", value: hours(s.medianHoursToClose), sub: "จากข้อความแรก" },
  ] : [];

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-6 ring-1 ring-white/[0.06] lg:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-violet/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted">
              <Route size={12} className="text-os-lime" /> {pages ? "เฉพาะเพจที่เลือก" : "ทุกเพจ"}
              {owner && ` · ${owner} ดูแล`}
              {ad ? " · แอดที่เลือก" : source === "ad" ? " · มาจากแอด" : source === "organic" ? " · ทักเอง" : ""}
            </p>
            <h1 className="mt-3 text-[28px] font-bold tracking-tight text-os-text">เส้นทางลูกค้า</h1>
            <p className="mt-1 max-w-xl text-sm text-os-muted">
              ลูกค้าที่ทักครั้งแรกในช่วงที่เลือก เริ่มจากอะไร ไปต่อยังไง และจบยังไง (นับผลจนถึงวันนี้)
            </p>
          </div>
          <div className="flex w-fit flex-wrap gap-1 rounded-2xl bg-white/[0.03] p-1 ring-1 ring-white/[0.06]">
            {PRESETS.map(p => (
              <button key={p.key} onClick={() => setPreset(p.key)}
                className={`rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${preset === p.key ? "bg-os-lime text-os-bg" : "text-os-muted hover:text-os-text"}`}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PagePicker />
        {owners.length > 0 && (
          <select value={owner} onChange={e => setOwner(e.target.value)} className={SELECT_CLS}>
            <option value="">ผู้ดูแล: ทุกคน</option>
            {owners.map(p => <option key={p} value={p}>ผู้ดูแล: {p}</option>)}
          </select>
        )}
        <div className="flex gap-1 rounded-xl bg-white/[0.03] p-1 ring-1 ring-white/[0.06]">
          {SOURCES.map(o => (
            <button key={o.key} onClick={() => { setSource(o.key); if (o.key !== "ad") setAd(""); }}
              className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${source === o.key ? "bg-os-lime text-os-bg" : "text-os-muted hover:text-os-text"}`}>
              {o.label}
            </button>
          ))}
        </div>
        {source === "ad" && (
          <select value={ad} onChange={e => setAd(e.target.value)} className={`${SELECT_CLS} max-w-[360px] truncate`}>
            <option value="">ทุกแอด</option>
            {ad && !data?.ads.some(a => a.adId === ad) && <option value={ad}>{ad}</option>}
            {(data?.ads ?? []).map(a => <option key={a.adId} value={a.adId}>{a.adTitle} ({num(a.customers)} คน)</option>)}
          </select>
        )}
      </div>

      {error && <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-base text-rose-300">{error}</div>}
      {loading && !data && <div className="flex items-center gap-2 text-os-muted text-base"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && s && (
        <div className={`space-y-6 ${loading ? "opacity-60 transition-opacity" : ""}`}>
          {(stale || data.sync.errors.length > 0) && (
            <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-sm text-amber-200 flex gap-2">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              <span>
                {lastRun && stale && `แชทจาก Pancake อัปเดตล่าสุด ${lastRun.toLocaleDateString("th-TH", { day: "numeric", month: "short" })} ลูกค้าที่ทักหลังจากนั้นยังไม่ถูกนับ `}
                {data.sync.errors.length > 0 && `· ดึง Pancake มีปัญหา: ${data.sync.errors.join(" / ")}`}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {kpis.map(k => (
              <div key={k.label} className="rounded-2xl border border-white/[0.06] bg-os-card px-4 py-3">
                <p className="text-[13px] text-os-muted font-medium">{k.label}</p>
                <p className="mt-1 text-[26px] font-bold leading-tight text-os-text">{k.value}</p>
                <p className="text-[13px] text-os-muted">{k.sub}</p>
              </div>
            ))}
          </div>

          <Card title="ลูกค้าเดินทางยังไง" note="กลับมาทักอีก = ทักใหม่หลังเงียบไปเกิน 7 วัน หรือกดแอดอีกครั้งหลังผ่านไปเกิน 1 วัน">
            <JourneyFlow s={s} />
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card title="ใช้เวลานานแค่ไหนกว่าจะปิด" note="จากข้อความแรกถึงตอนปิด">
              <Bars rows={[
                { label: "ภายใน 15 นาที", value: s.t15m },
                { label: "15–60 นาที", value: s.t1h },
                { label: "1–6 ชม.", value: s.t6h },
                { label: "6–24 ชม.", value: s.t1d },
                { label: "1–3 วัน", value: s.t3d },
                { label: "3–7 วัน", value: s.t7d },
                { label: "เกิน 7 วัน", value: s.tMore },
              ].map(r => ({ ...r, sub: pct(div(r.value, s.closed)) }))} />
            </Card>
            <Card title="ทักกี่รอบ แล้วปิดได้เท่าไหร่" note="รอบ = จำนวนครั้งที่ลูกค้ากลับมาทัก">
              <Bars rows={[
                { label: "ทัก 1 รอบ", value: s.touches1, sub: `ปิด ${pct(div(s.closed1, s.touches1))}` },
                { label: "ทัก 2 รอบ", value: s.touches2, sub: `ปิด ${pct(div(s.closed2, s.touches2))}` },
                { label: "ทัก 3 รอบขึ้นไป", value: s.touches3, sub: `ปิด ${pct(div(s.closed3, s.touches3))}` },
              ]} />
            </Card>
            <Card title="ทักกี่โมง แล้วปิดได้เท่าไหร่" note="เวลาที่ทักครั้งแรก (เวลาไทย)">
              <div className="flex items-end gap-[3px] h-[150px]">
                {Array.from({ length: 24 }, (_, h) => {
                  const row = data.hours.find(x => x.hour === h);
                  const rate = row ? div(row.closed, row.customers) : NaN;
                  const max = Math.max(0.01, ...data.hours.map(x => div(x.closed, x.customers)).filter(Number.isFinite));
                  return (
                    <div key={h} className="flex-1 flex flex-col items-center justify-end h-full"
                      title={`${h}:00 · ${num(row?.customers ?? 0)} คน · ปิด ${pct(rate)}`}>
                      <div className="w-full rounded-t bg-emerald-400/80" style={{ height: `${Number.isFinite(rate) ? (rate / max) * 100 : 0}%` }} />
                      {h % 3 === 0 && <span className="text-[10px] text-os-muted mt-1">{h}</span>}
                    </div>
                  );
                })}
              </div>
              <p className="text-[13px] text-os-muted mt-2">ความสูง = %ปิด ชี้ที่แท่งเพื่อดูจำนวนคน</p>
            </Card>
          </div>

          <div className="bg-os-card border border-white/[0.06] rounded-2xl overflow-hidden">
            <div className="p-5 pb-3">
              <h3 className="text-base font-bold text-os-text">แยกตามเพจ</h3>
              <p className="text-[13px] text-os-muted mt-1">กดหัวคอลัมน์เพื่อเรียง · ชี้ที่หัวคอลัมน์เพื่อดูความหมาย</p>
            </div>
            <PageTable rows={data.byPage} />
          </div>

          <div className="text-[13px] text-os-muted space-y-1 flex gap-2">
            <Info size={14} className="shrink-0 mt-0.5" />
            <div>
              <p>• ลูกค้า 1 คน = ห้องแชท 1 ห้องในเพจ 1 เพจ คนเดียวทักหลายเพจจะนับแยกกัน</p>
              <p>• &quot;ปิด&quot; อ่านจากข้อความในแชท (สรุปคิว, โอนมัดจำ, ยืนยันคิว) ยังไม่ได้เทียบกับคิวและบิลจริงของคลินิก</p>
              <p>• เก็บเฉพาะผลลัพธ์ ไม่เก็บชื่อ เบอร์ หรือข้อความของลูกค้า</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function JourneyPage() {
  return (
    <Suspense fallback={<div className="text-os-muted text-base">Loading...</div>}>
      <JourneyContent />
    </Suspense>
  );
}
