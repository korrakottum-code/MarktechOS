"use client";

import { useState, useMemo, useCallback, useEffect, useRef, Suspense, Fragment } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { AdsMetric } from "@/lib/app-data-types";
import {
  DollarSign, Users, MessageCircle, Target,
  Activity, Search, RefreshCw, ChevronUp, ChevronDown,
  ChevronLeft, ChevronRight, Zap, AlertCircle, Calendar,
  Image, Filter, X, ZoomIn, Play, Trophy, TrendingDown, MousePointerClick, Award, BarChart3, ArrowRight, Eye, MessageSquare, Download
} from "lucide-react";
import { useAuthSession } from "@/lib/use-auth-session";
import { isClientRole } from "@/lib/auth/permissions";
import ReportSummary from "./ReportSummary";
import { useExcludedPages } from "@/lib/use-excluded-pages";
import ReportSetGallery from "./ReportSetGallery";
import PagePicker from "@/components/agency/PagePicker";
import { thRange } from "@/lib/thai-date";
import type { LeadSourceInfo } from "@/lib/lead-source";
import { rowLeadKind, sumLeadFields } from "@/lib/lead-source";
import { LeadCell, CplCell, LeadRateCell, LeadSourceNote, MixedRowFootnote, PancakeChip } from "@/components/agency/LeadLabels";

// ── Helpers ───────────────────────────────────────────────────────────────────
function toISO(d: Date) { 
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function daysAgo(n: number) { return toISO(new Date(Date.now() - n * 864e5)); }
function firstOfMonth() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

// ── Lightweight data hook with auto-refresh ──────────────────────────────────
interface AdsDataMeta {
  dailyRowCount: number;
  dataAvailable: { from: string; to: string };
  lastSyncedAt: string | null;
}

const AUTO_REFRESH_MS = 5 * 60 * 1000;  // 5 minutes
const STALE_THRESHOLD_MS = 60 * 60 * 1000;  // 1 hour

interface GlobalAdItem {
  adName: string; thumbnailUrl: string; mediaType: string;
  spend: number; impressions: number; clicks: number; inbox: number;
  leads: number; leadSpend: number; leadInbox: number; cpi: number; cpl: number; ctr: number;
  adCount: number; pageCount: number; convRate: number;
  adNames?: string[]; pageNames?: string[];
  pageBreakdown?: { pageId: string; pageName: string; spend: number; inbox: number; leads: number; leadSpend: number; leadInbox: number; cpi: number; thumbnailUrl?: string; }[];
}

interface AdsDataPayload {
  metrics: AdsMetric[];
  meta: AdsDataMeta;
  globalAdContent: GlobalAdItem[];
  globalAdByContent: GlobalAdItem[];
  leadSources: Record<string, LeadSourceInfo>;
}

// Module-level cache keyed by `since|until` so switching back to a previously
// loaded range (e.g. date presets) renders instantly without a refetch.
// Sync / manual refresh force a fresh fetch and overwrite the cache.
const adsDataCache = new Map<string, AdsDataPayload>();
const CACHE_TTL_MS = 5 * 60 * 1000;
const adsDataCacheTime = new Map<string, number>();

function useAdsData(since: string, until: string, pages: string) {
  const [metrics, setMetrics] = useState<AdsMetric[]>([]);
  const [meta, setMeta] = useState<AdsDataMeta | null>(null);
  const [globalAdContent, setGlobalAdContent] = useState<GlobalAdItem[]>([]);
  const [globalAdByContent, setGlobalAdByContent] = useState<GlobalAdItem[]>([]);
  const [leadSources, setLeadSources] = useState<Record<string, LeadSourceInfo>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);

  const applyPayload = useCallback((p: AdsDataPayload) => {
    setMetrics(p.metrics);
    setGlobalAdContent(p.globalAdContent);
    setGlobalAdByContent(p.globalAdByContent);
    setLeadSources(p.leadSources);
    setMeta(p.meta);
    setError(null);
  }, []);

  const load = useCallback(async (s: string, u: string, p: string, opts: { silent?: boolean; force?: boolean } = {}) => {
    const { silent = false, force = false } = opts;
    const key = `${s}|${u}|${p}`;

    // Serve from cache when fresh (skipped on force = sync/manual refresh)
    if (!force) {
      const cached = adsDataCache.get(key);
      const ts = adsDataCacheTime.get(key) ?? 0;
      if (cached && Date.now() - ts < CACHE_TTL_MS) {
        applyPayload(cached);
        setLoading(false);
        return;
      }
    }

    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const version = ++requestVersion.current;

    try {
      if (!silent) setLoading(true);
      const url = `/api/ads-data?since=${s}&until=${u}${p ? `&pages=${encodeURIComponent(p)}` : ""}`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(json.error);
      const payload: AdsDataPayload = {
        metrics: json.adsMetrics ?? [],
        globalAdContent: json.globalAdContent ?? [],
        globalAdByContent: json.globalAdByContent ?? [],
        leadSources: json.leadSources ?? {},
        meta: {
          dailyRowCount: json.dailyRowCount ?? 0,
          dataAvailable: json.dataAvailable ?? { from: '', to: '' },
          lastSyncedAt: json.lastSyncedAt ?? null,
        },
      };
      if (version === requestVersion.current) {
        adsDataCache.set(key, payload);
        adsDataCacheTime.set(key, Date.now());
        applyPayload(payload);
      }
    } catch (e: any) {
      if (e.name !== "AbortError" && version === requestVersion.current) setError(e.message);
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    load(since, until, pages);
    return () => activeRequest.current?.abort();
  }, [since, until, pages, load]);

  useEffect(() => {
    const interval = setInterval(() => load(since, until, pages, { silent: true, force: true }), AUTO_REFRESH_MS);
    return () => clearInterval(interval);
  }, [since, until, pages, load]);

  const reload = useCallback(() => load(since, until, pages, { force: true }), [load, since, until, pages]);

  const isStale = useMemo(() => {
    if (!meta?.lastSyncedAt) return true;
    return Date.now() - new Date(meta.lastSyncedAt).getTime() > STALE_THRESHOLD_MS;
  }, [meta?.lastSyncedAt]);

  return { metrics, meta, globalAdContent, globalAdByContent, leadSources, loading, error, reload, isStale };
}

// ─── Format helpers ────────────────────────────────────────────────────────────
function thb(n: number) {
  return `฿${n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function num(n: number) {
  return n.toLocaleString("th-TH");
}
function pct(n: number) { return `${n.toFixed(1)}%`; }

// ─── Per-page aggregation ─────────────────────────────────────────────────────
interface PageRow {
  pageName:       string;
  pageId:         string;
  adAccountId:    string;
  spend:          number;
  inbox:          number;
  cpi:            number;
  leads:          number;
  leadSpend:      number;
  leadInbox:      number;
  cpl:            number;
  leadInboxRatio: number;
  activeCnt:      number;
  pausedCnt:      number;
  totalCampaigns: number;
}

function groupByPage(metrics: AdsMetric[]): PageRow[] {
  const map = new Map<string, {
    pageId: string; pageName: string; adAccountId: string;
    spend: number; inbox: number; leads: number; leadSpend: number; leadInbox: number;
    active: number; paused: number; count: number;
    impressions: number; clicks: number;
  }>();

  for (const m of metrics) {
    // Names are labels, not identifiers: two different Facebook pages can
    // legitimately share a name, so pageId is the aggregation key.
    const key = m.pageId || m.pageName || m.clinic;
    const e = map.get(key) ?? { pageId: "", pageName: "", adAccountId: "", spend: 0, inbox: 0, leads: 0, leadSpend: 0, leadInbox: 0, active: 0, paused: 0, count: 0, impressions: 0, clicks: 0 };
    map.set(key, {
      pageId:      m.pageId      || e.pageId,
      pageName:    m.pageName    || e.pageName || m.clinic,
      adAccountId: m.adAccountId || e.adAccountId,
      spend:  e.spend  + m.spend,
      inbox:  e.inbox  + m.inbox,
      leads:  e.leads  + m.leads,
      leadSpend: e.leadSpend + (m.leadSpend ?? 0),
      leadInbox: e.leadInbox + (m.leadInbox ?? 0),
      active: e.active + (m.status === "active" ? 1 : 0),
      paused: e.paused + (m.status === "paused" ? 1 : 0),
      count:  e.count  + 1,
      impressions: e.impressions + (m.impressions || 0),
      clicks: e.clicks + (m.clicks || 0),
    });
  }

  return [...map.values()].map((d) => ({
    pageName:       d.pageName,
    pageId:         d.pageId,
    adAccountId:    d.adAccountId,
    spend:          d.spend,
    inbox:          d.inbox,
    cpi:            d.inbox > 0 ? d.spend / d.inbox : 0,
    leads:          d.leads,
    leadSpend:      d.leadSpend,
    leadInbox:      d.leadInbox,
    cpl:            d.leads > 0 ? d.leadSpend / d.leads : 0,
    leadInboxRatio: d.leadInbox > 0 ? (d.leads / d.leadInbox) * 100 : 0,
    activeCnt:      d.active,
    pausedCnt:      d.paused,
    totalCampaigns: d.count,
    impressions:    d.impressions,
    clicks:         d.clicks,
  }));
}

type SortKey = keyof Pick<PageRow, "spend" | "inbox" | "cpi" | "leads" | "cpl" | "leadInboxRatio">;
type SortDir = "asc" | "desc";

// ─── Status badge ─────────────────────────────────────────────────────────────
function StatusBadge({ p }: { p: PageRow }) {
  if (p.activeCnt > 0 && p.pausedCnt === 0)
    return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-os-lime/15 text-os-lime border border-os-lime/25 font-bold whitespace-nowrap"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />Active</span>;
  if (p.activeCnt > 0)
    return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-blue-500/15 text-os-text border border-blue-500/25 font-bold whitespace-nowrap">{p.activeCnt}A · {p.pausedCnt}P</span>;
  if (p.pausedCnt > 0)
    return <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/25 font-bold whitespace-nowrap"><span className="w-1.5 h-1.5 rounded-full bg-amber-400" />Paused</span>;
  return <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-500/10 text-gray-400 border border-gray-500/20 font-bold">Ended</span>;
}
// ─── Relative time helper ────────────────────────────────────────────────────
function timeAgo(iso: string | null): string {
  if (!iso) return "ยังไม่เคยดึง";
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "เมื่อกี้";
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ชม. ที่แล้ว`;
  const days = Math.floor(hrs / 24);
  return `${days} วันที่แล้ว`;
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function FacebookAdsDashboardPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-[50vh]"><div className="text-os-muted">Loading...</div></div>}>
      <FacebookAdsDashboardGate />
    </Suspense>
  );
}

// Team members (everyone except role "client") land on a report-set picker
// instead of an immediate all-pages fetch — picking a set (or "all") sets the
// `pages` URL param, which is what actually gates the dashboard below.
// Clients keep going straight to their (already page-restricted) dashboard.
function FacebookAdsDashboardGate() {
  const searchParams = useSearchParams();
  const { user: authUser, loading: authLoading } = useAuthSession();
  const urlPages = searchParams.get("pages");

  if (authLoading) {
    return <div className="flex items-center justify-center min-h-[50vh]"><div className="text-os-muted">Loading...</div></div>;
  }

  // authUser can resolve to null here even for a real, logged-in client —
  // this route only renders because proxy.ts already confirmed a session
  // server-side, so a null client-side result is a transient hiccup, not
  // "not a client." Fail safe to the normal dashboard rather than guessing
  // "team member" and showing a client a picker they'll immediately get a
  // Forbidden error from — the dashboard's own data fetch independently
  // re-checks page access server-side regardless of what renders here.
  if (!authUser) {
    return <FacebookAdsDashboard />;
  }

  const isClient = isClientRole(authUser.role);
  if (!isClient && !urlPages) {
    const canManage = authUser.role === "admin" || authUser.role === "ceo";
    return <ReportSetGallery canManage={canManage} />;
  }

  return <FacebookAdsDashboard />;
}

function FacebookAdsDashboard() {
  const searchParams = useSearchParams();
  // Date range state — default to yesterday, restore from URL if navigating back
  const [since, setSince] = useState(() => searchParams.get("since") || daysAgo(7));
  const [until, setUntil] = useState(() => searchParams.get("until") || daysAgo(1));
  // The active report set (comma-separated pageIds) — narrows the /api/ads-data
  // query itself, not just what's rendered, once a set/all is picked.
  const urlPages = searchParams.get("pages") ?? "";

  // The custom date inputs below write here on every keystroke/click so the
  // field stays responsive, but only commit into since/until (which trigger
  // the actual fetch) once the user is actually done — otherwise every
  // intermediate onChange while picking a date (native pickers fire onChange
  // per field — e.g. just switching the month — not only on a full pick)
  // fired its own full refetch.
  const [sinceDraft, setSinceDraft] = useState(since);
  const [untilDraft, setUntilDraft] = useState(until);
  useEffect(() => setSinceDraft(since), [since]);
  useEffect(() => setUntilDraft(until), [until]);
  const dateCommitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitDateRangeNow = useCallback((nextSince: string, nextUntil: string) => {
    if (dateCommitRef.current) { clearTimeout(dateCommitRef.current); dateCommitRef.current = null; }
    if (nextSince === since && nextUntil === until) return;
    setSince(nextSince);
    setUntil(nextUntil);
    const params = new URLSearchParams(searchParams.toString());
    params.set("since", nextSince);
    params.set("until", nextUntil);
    window.history.pushState(null, "", `/report?${params.toString()}`);
  }, [searchParams, since, until]);
  // Fallback for keyboard-only edits that never blur the field (e.g. typing
  // straight through) — blur is the primary trigger since a calendar-picker
  // pick can pause well past any reasonably short debounce window.
  const commitDateRange = useCallback((nextSince: string, nextUntil: string) => {
    if (dateCommitRef.current) clearTimeout(dateCommitRef.current);
    dateCommitRef.current = setTimeout(() => commitDateRangeNow(nextSince, nextUntil), 1500);
  }, [commitDateRangeNow]);
  useEffect(() => () => { if (dateCommitRef.current) clearTimeout(dateCommitRef.current); }, []);

  const { metrics: _rawAll, meta, globalAdContent: _globalAdContentAll, globalAdByContent: _globalAdByContentAll, leadSources, loading, error, reload, isStale } = useAdsData(since, until, urlPages);

  // ── Auth: check if current user is a client (hide sync, admin features) ────
  const { user: authUser } = useAuthSession();
  const isClient = authUser ? isClientRole(authUser.role) : false;

  // ── Exclude filter: remove hidden pages from all data sources ─────────────
  const { excludedPages } = useExcludedPages();

  const dayOld = !!meta?.lastSyncedAt && Date.now() - new Date(meta.lastSyncedAt).getTime() > 26 * 3600_000;
  const raw = useMemo(() => {
    if (excludedPages.size === 0) return _rawAll;
    return _rawAll.filter(m => !excludedPages.has(m.pageId));
  }, [_rawAll, excludedPages]);

  // Historical pageId → adAccountId(s) mapping (all-time, not scoped to the
  // current date range) — needed because a brand-new page/set with zero rows
  // in the currently viewed range would otherwise leave the Sync button with
  // no idea which account to target, exactly when a sync is most wanted.
  const [pageAccountsMap, setPageAccountsMap] = useState<Map<string, string[]>>(new Map());
  useEffect(() => {
    fetch("/api/pages")
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!data?.pages) return;
        const map = new Map<string, string[]>();
        for (const p of data.pages) {
          if (Array.isArray(p.adAccountIds)) map.set(p.pageId, p.adAccountIds);
        }
        setPageAccountsMap(map);
      })
      .catch(() => { /* non-critical — falls back to loaded-rows-only below */ });
  }, []);

  // Ad accounts behind the current report set — union of whatever's already
  // loaded (covers "viewing everything") and the historical mapping for the
  // selected pageIds (covers a page with no rows in the current date range).
  // Lets the manual Sync button below re-sync just this report set's
  // accounts instead of every account in the agency.
  const scopedAccountIds = useMemo(() => {
    const ids = new Set(raw.map(m => m.adAccountId).filter(Boolean));
    for (const pid of (urlPages ? urlPages.split(",") : [])) {
      for (const accId of pageAccountsMap.get(pid) ?? []) ids.add(accId);
    }
    return [...ids];
  }, [raw, urlPages, pageAccountsMap]);

  // Helper to filter pageBreakdown from global ad items and recalculate metrics
  const filterExcludedFromGlobal = useCallback((items: GlobalAdItem[]): GlobalAdItem[] => {
    if (excludedPages.size === 0) return items;
    return items.map(svc => {
      if (!svc.pageBreakdown) return svc;
      const filteredPB = svc.pageBreakdown.filter(pb => !excludedPages.has(pb.pageId));
      if (filteredPB.length === 0) return null;
      const totalInbox = filteredPB.reduce((s, p) => s + p.inbox, 0);
      const totalSpend = filteredPB.reduce((s, p) => s + p.spend, 0);
      return {
        ...svc,
        pageBreakdown: filteredPB,
        spend: totalSpend,
        inbox: totalInbox,
        leads: filteredPB.reduce((s, p) => s + p.leads, 0),
        leadSpend: filteredPB.reduce((s, p) => s + (p.leadSpend ?? 0), 0),
        leadInbox: filteredPB.reduce((s, p) => s + (p.leadInbox ?? 0), 0),
        impressions: filteredPB.reduce((s: number, p: any) => s + (p.impressions || 0), 0),
        clicks: filteredPB.reduce((s: number, p: any) => s + (p.clicks || 0), 0),
        cpi: totalInbox > 0 ? totalSpend / totalInbox : 0,
        pageCount: filteredPB.length,
      };
    }).filter(Boolean) as GlobalAdItem[];
  }, [excludedPages]);

  const _globalAdContent = useMemo(() => filterExcludedFromGlobal(_globalAdContentAll), [_globalAdContentAll, filterExcludedFromGlobal]);
  const _globalAdByContent = useMemo(() => filterExcludedFromGlobal(_globalAdByContentAll), [_globalAdByContentAll, filterExcludedFromGlobal]);

  const [search, setSearch]   = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("spend");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  // ── Apply search filter to global content ────────────────────────────────────
  const baseGlobalAdContent = useMemo(() => {
    if (!search) return _globalAdContent;
    return _globalAdContent.map(svc => {
      if (!svc.pageBreakdown) return svc;
      const filteredPB = svc.pageBreakdown.filter((pb: any) => 
        pb.pageName.toLowerCase().includes(search.toLowerCase()) || (pb.adAccountId || "").includes(search)
      );
      if (filteredPB.length === 0) return null;
      return {
        ...svc,
        pageBreakdown: filteredPB,
        spend: filteredPB.reduce((s: number, p: any) => s + p.spend, 0),
        inbox: filteredPB.reduce((s: number, p: any) => s + p.inbox, 0),
        leads: filteredPB.reduce((s: number, p: any) => s + p.leads, 0),
                leadSpend: filteredPB.reduce((s: number, p: any) => s + (p.leadSpend ?? 0), 0),
                leadInbox: filteredPB.reduce((s: number, p: any) => s + (p.leadInbox ?? 0), 0),
        impressions: filteredPB.reduce((s: number, p: any) => s + p.impressions, 0),
        clicks: filteredPB.reduce((s: number, p: any) => s + p.clicks, 0),
        cpi: filteredPB.reduce((s: number, p: any) => s + p.inbox, 0) > 0 ? filteredPB.reduce((s: number, p: any) => s + p.spend, 0) / filteredPB.reduce((s: number, p: any) => s + p.inbox, 0) : 0,
        pageCount: filteredPB.length
      };
    }).filter(Boolean) as GlobalAdItem[];
  }, [_globalAdContent, search]);

  const baseGlobalAdByContent = useMemo(() => {
    if (!search) return _globalAdByContent;
    return _globalAdByContent.map(svc => {
      if (!svc.pageBreakdown) return svc;
      const filteredPB = svc.pageBreakdown.filter((pb: any) => 
        pb.pageName.toLowerCase().includes(search.toLowerCase()) || (pb.adAccountId || "").includes(search)
      );
      if (filteredPB.length === 0) return null;
      return {
        ...svc,
        pageBreakdown: filteredPB,
        spend: filteredPB.reduce((s: number, p: any) => s + p.spend, 0),
        inbox: filteredPB.reduce((s: number, p: any) => s + p.inbox, 0),
        leads: filteredPB.reduce((s: number, p: any) => s + p.leads, 0),
                leadSpend: filteredPB.reduce((s: number, p: any) => s + (p.leadSpend ?? 0), 0),
                leadInbox: filteredPB.reduce((s: number, p: any) => s + (p.leadInbox ?? 0), 0),
        impressions: filteredPB.reduce((s: number, p: any) => s + (p.impressions || 0), 0),
        clicks: filteredPB.reduce((s: number, p: any) => s + (p.clicks || 0), 0),
        cpi: filteredPB.reduce((s: number, p: any) => s + p.inbox, 0) > 0 ? filteredPB.reduce((s: number, p: any) => s + p.spend, 0) / filteredPB.reduce((s: number, p: any) => s + p.inbox, 0) : 0,
        pageCount: filteredPB.length
      };
    }).filter(Boolean) as GlobalAdItem[];
  }, [_globalAdByContent, search]);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [showExtraCols, setShowExtraCols] = useState(false);
  const [serviceFilter, setServiceFilter] = useState<string | null>(null);
  const selectedPages = useMemo(() => new Set(urlPages ? urlPages.split(",") : []), [urlPages]);

  const [expandedServices, setExpandedServices] = useState<Set<string>>(new Set());
  const [lightbox, setLightbox] = useState<{ url: string; name: string; spend: number; inbox: number; cpi: number; mediaType?: string; pageNames?: string[] } | null>(null);
  const [view, setView] = useState<'overview' | 'infographic' | 'pages' | 'campaign' | 'service' | 'content'>('overview');
  const [creativeTab, setCreativeTab] = useState<'inbox'|'leads'>('inbox');
  const [svcSort, setSvcSort] = useState<{ key: keyof GlobalAdItem; dir: 'asc' | 'desc' }>({ key: 'inbox', dir: 'desc' });
  const [isExporting, setIsExporting] = useState(false);
  const [contentZoom, setContentZoom] = useState<'x1' | 'x1.5' | 'x2'>('x1.5');

  // ── Unique service names for cross filter ────────────────────────────────
  const serviceNames = useMemo(() => {
    const names = [...new Set(baseGlobalAdContent.map(a => a.adName))].filter(Boolean);
    return names.sort((a, b) => {
      const sa = baseGlobalAdContent.find(c => c.adName === a)?.spend ?? 0;
      const sb = baseGlobalAdContent.find(c => c.adName === b)?.spend ?? 0;
      return sb - sa;
    });
  }, [baseGlobalAdContent]);

  const allUniquePages = useMemo(() => {
    return Array.from(new Map(raw.flatMap(a => a.pageId ? [[a.pageId, { id: a.pageId, name: a.pageName || a.pageId }]] : [])).values())
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [raw]);

  // ── Apply serviceFilter to global content ────────────────────────────────────
  const globalAdContent = useMemo(() => {
    let filtered = baseGlobalAdContent;
    if (serviceFilter) filtered = filtered.filter(s => s.adName === serviceFilter);
    if (selectedPages.size > 0) {
        filtered = filtered.map(svc => {
            if (!svc.pageBreakdown) return null;
            const pbFiltered = svc.pageBreakdown.filter(pb => selectedPages.has(pb.pageId));
            if (pbFiltered.length === 0) return null;
            return {
                ...svc,
                thumbnailUrl: pbFiltered.find((p: any) => p.thumbnailUrl)?.thumbnailUrl || "",
                pageBreakdown: pbFiltered,
                spend: pbFiltered.reduce((s: number, p: any) => s + p.spend, 0),
                inbox: pbFiltered.reduce((s: number, p: any) => s + p.inbox, 0),
                leads: pbFiltered.reduce((s: number, p: any) => s + p.leads, 0),
                leadSpend: pbFiltered.reduce((s: number, p: any) => s + (p.leadSpend ?? 0), 0),
                leadInbox: pbFiltered.reduce((s: number, p: any) => s + (p.leadInbox ?? 0), 0),
                impressions: pbFiltered.reduce((s: number, p: any) => s + (p.impressions || 0), 0),
                clicks: pbFiltered.reduce((s: number, p: any) => s + (p.clicks || 0), 0),
                cpi: pbFiltered.reduce((s: number, p: any) => s + p.inbox, 0) > 0 ? pbFiltered.reduce((s: number, p: any) => s + p.spend, 0) / pbFiltered.reduce((s: number, p: any) => s + p.inbox, 0) : 0,
                pageCount: pbFiltered.length
            };
        }).filter(Boolean) as GlobalAdItem[];
    }
    return filtered;
  }, [baseGlobalAdContent, serviceFilter, selectedPages]);

  const globalAdByContent = useMemo(() => {
    let filtered = baseGlobalAdByContent;
    if (serviceFilter) filtered = filtered.filter(ad => ad.adNames?.includes(serviceFilter));
    if (selectedPages.size > 0) {
        filtered = filtered.map(ad => {
            if (!ad.pageBreakdown) return null;
            const pbFiltered = ad.pageBreakdown.filter(pb => selectedPages.has(pb.pageId));
            if (pbFiltered.length === 0) return null;
            return {
                ...ad,
                thumbnailUrl: pbFiltered.find((p: any) => p.thumbnailUrl)?.thumbnailUrl || "",
                pageBreakdown: pbFiltered,
                spend: pbFiltered.reduce((s: number, p: any) => s + p.spend, 0),
                inbox: pbFiltered.reduce((s: number, p: any) => s + p.inbox, 0),
                leads: pbFiltered.reduce((s: number, p: any) => s + p.leads, 0),
                leadSpend: pbFiltered.reduce((s: number, p: any) => s + (p.leadSpend ?? 0), 0),
                leadInbox: pbFiltered.reduce((s: number, p: any) => s + (p.leadInbox ?? 0), 0),
                impressions: pbFiltered.reduce((s: number, p: any) => s + (p.impressions || 0), 0),
                clicks: pbFiltered.reduce((s: number, p: any) => s + (p.clicks || 0), 0),
                cpi: pbFiltered.reduce((s: number, p: any) => s + p.inbox, 0) > 0 ? pbFiltered.reduce((s: number, p: any) => s + p.spend, 0) / pbFiltered.reduce((s: number, p: any) => s + p.inbox, 0) : 0,
                pageCount: pbFiltered.length
            };
        }).filter(Boolean) as GlobalAdItem[];
    }
    return filtered;
  }, [baseGlobalAdByContent, serviceFilter, selectedPages]);

  // ── Group content by service → top 3 each ───────────────────────────────
  const contentByService = useMemo(() => {
    const groups = new Map<string, GlobalAdItem[]>();
    for (const item of globalAdByContent) {
      const names = item.adNames ?? [item.adName];
      for (const name of names) {
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name)!.push(item);
      }
    }
    // Sort each group by svcSort
    for (const [, items] of groups) {
      items.sort((a, b) => {
        const av = (a[svcSort.key] as number) ?? 0;
        const bv = (b[svcSort.key] as number) ?? 0;
        return svcSort.dir === 'desc' ? bv - av : av - bv;
      });
    }
    return groups;
  }, [globalAdByContent, svcSort]);

  // ── Aggregate & filter ───────────────────────────────────────────────────────
  const pages = useMemo(() => {
    let basePages: PageRow[] = [];
    if (serviceFilter) {
      const svc = globalAdContent.find(s => s.adName === serviceFilter);
      if (svc && svc.pageBreakdown) {
        basePages = svc.pageBreakdown.map((pb: any) => ({
          pageName: pb.pageName,
          pageId: pb.pageId,
          adAccountId: pb.adAccountId,
          spend: pb.spend,
          inbox: pb.inbox,
          leads: pb.leads,
          leadSpend: pb.leadSpend ?? 0,
          leadInbox: pb.leadInbox ?? 0,
          cpi: pb.inbox > 0 ? pb.spend / pb.inbox : 0,
          cpl: pb.leads > 0 ? (pb.leadSpend ?? 0) / pb.leads : 0,
          leadInboxRatio: pb.leadInbox > 0 ? (pb.leads / pb.leadInbox) * 100 : 0,
          activeCnt: pb.active || 0,
          pausedCnt: pb.paused || 0,
          totalCampaigns: (pb.active || 0) + (pb.paused || 0),
          impressions: pb.impressions || 0,
          clicks: pb.clicks || 0
        } as PageRow));
      }
    } else {
      basePages = groupByPage(raw);
      basePages = basePages.filter(p => search === "" || p.pageName.toLowerCase().includes(search.toLowerCase()) || p.adAccountId.includes(search));
    }
    if (selectedPages.size > 0) {
        basePages = basePages.filter(p => selectedPages.has(p.pageId));
    }
    return basePages.sort((a, b) => {
      const av = a[sortKey] as number;
      const bv = b[sortKey] as number;
      return sortDir === "desc" ? bv - av : av - bv;
    });
  }, [raw, globalAdContent, search, serviceFilter, selectedPages, sortKey, sortDir]);

  // ── Per-campaign table (one row per Facebook campaign) ────────────────────────
  const campaigns = useMemo(() => {
    let rows = raw.map(m => ({
      id: m.id,
      campaign: m.campaign || "Untitled",
      pageId: m.pageId,
      pageName: m.pageName || m.clinic,
      adAccountId: m.adAccountId,
      status: m.status,
      spend: m.spend,
      inbox: m.inbox,
      cpi: m.cpi,
      leads: m.leads,
      leadSpend: m.leadSpend ?? 0,
      leadInbox: m.leadInbox ?? 0,
      cpl: m.cpl,
      leadInboxRatio: m.leadInbox > 0 ? (m.leads / m.leadInbox) * 100 : 0,
    }));
    if (search) {
      const q = search.toLowerCase();
      rows = rows.filter(c =>
        c.campaign.toLowerCase().includes(q) ||
        c.pageName.toLowerCase().includes(q) ||
        c.adAccountId.includes(search)
      );
    }
    if (selectedPages.size > 0) {
      rows = rows.filter(c => selectedPages.has(c.pageId));
    }
    return rows.sort((a, b) => {
      const av = a[sortKey as keyof typeof a] as number ?? 0;
      const bv = b[sortKey as keyof typeof b] as number ?? 0;
      return sortDir === "desc" ? bv - av : av - bv;
    });
  }, [raw, search, selectedPages, sortKey, sortDir]);

  const campaignKpis = useMemo(() => {
    const totalSpend = campaigns.reduce((s, c) => s + c.spend, 0);
    const totalInbox = campaigns.reduce((s, c) => s + c.inbox, 0);
    const totalLeads = campaigns.reduce((s, c) => s + c.leads, 0);
    const leadSpend = campaigns.reduce((s, c) => s + c.leadSpend, 0);
    const leadInbox = campaigns.reduce((s, c) => s + c.leadInbox, 0);
    return {
      totalSpend, totalInbox, totalLeads, leadSpend, leadInbox,
      avgCPI: totalInbox > 0 ? totalSpend / totalInbox : 0,
      avgCPL: totalLeads > 0 ? leadSpend / totalLeads : 0,
      ratio: leadInbox > 0 ? (totalLeads / leadInbox) * 100 : 0,
    };
  }, [campaigns]);

  const kpis = useMemo(() => {
    // When filters are active, derive from the filtered pages array
    if (serviceFilter || selectedPages.size > 0) {
      const totalSpend = pages.reduce((s, p) => s + p.spend, 0);
      const totalInbox = pages.reduce((s, p) => s + p.inbox, 0);
      const totalLeads = pages.reduce((s, p) => s + p.leads, 0);
      const leadSpend = pages.reduce((s, p) => s + p.leadSpend, 0);
      const leadInbox = pages.reduce((s, p) => s + p.leadInbox, 0);
      const totalImpressions = pages.reduce((s, p) => s + ((p as any).impressions || 0), 0);
      const totalClicks = pages.reduce((s, p) => s + ((p as any).clicks || 0), 0);
      const active = pages.reduce((s, p) => s + p.activeCnt, 0);
      return {
        totalSpend, totalInbox, totalLeads, totalImpressions, totalClicks, leadSpend, leadInbox,
        avgCPI: totalInbox > 0 ? totalSpend / totalInbox : 0,
        avgCPL: totalLeads > 0 ? leadSpend / totalLeads : 0,
        ratio:  leadInbox > 0 ? (totalLeads / leadInbox) * 100 : 0,
        ctr:    totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0,
        active,
      };
    }

    // Base case: derive from globalAdContent (same source as Top/Bottom/Top5 sections)
    // This ensures overview KPIs match the service breakdown sections
    const src = globalAdContent.length > 0 ? globalAdContent : [];
    const totalSpend = src.reduce((s, a) => s + a.spend, 0);
    const totalInbox = src.reduce((s, a) => s + a.inbox, 0);
    const totalLeads = src.reduce((s, a) => s + a.leads, 0);
    const leadSpend = src.reduce((s, a) => s + (a.leadSpend ?? 0), 0);
    const leadInbox = src.reduce((s, a) => s + (a.leadInbox ?? 0), 0);
    const totalImpressions = src.reduce((s, a) => s + a.impressions, 0);
    const totalClicks = src.reduce((s, a) => s + a.clicks, 0);

    // Active count still from raw campaigns (globalAdContent doesn't track this)
    const filteredRaw = raw.filter(m => search === "" || (m.pageName || m.clinic || "").toLowerCase().includes(search.toLowerCase()) || (m.adAccountId || "").includes(search));
    const active = filteredRaw.filter(m => m.status === "active").length;

    return {
      totalSpend, totalInbox, totalLeads, totalImpressions, totalClicks, leadSpend, leadInbox,
      avgCPI: totalInbox > 0 ? totalSpend / totalInbox : 0,
      avgCPL: totalLeads > 0 ? leadSpend / totalLeads : 0,
      ratio:  leadInbox > 0 ? (totalLeads / leadInbox) * 100 : 0,
      ctr:    totalImpressions > 0 ? (totalClicks / totalImpressions) * 100 : 0,
      active,
    };
  }, [pages, raw, globalAdContent, search, serviceFilter, selectedPages]);

  const sourceOf = useCallback((pageId: string) => leadSources[pageId]?.source ?? "meta", [leadSources]);

  // Pages behind the numbers on screen, for the "where leads come from" box.
  const leadNotePages = useMemo(() => {
    const rows = selectedPages.size ? raw.filter(m => selectedPages.has(m.pageId)) : raw;
    return rows.filter(m => m.spend > 0 || m.inbox > 0).map(m => ({ pageId: m.pageId, pageName: m.pageName || m.clinic }));
  }, [raw, selectedPages]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortKey(key); setSortDir("desc"); }
  }

  // ── Sync handler (fire + poll for completion) ─────────────────────────────
  const syncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const handleSync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    setSyncMsg("🔄 กำลังดึงตัวเลขล่าสุดจาก Meta…");

    // Capture the current lastSyncedAt before sync
    const beforeSync = meta?.lastSyncedAt ?? null;
    let done = false;

    const finish = (msg: string) => {
      if (done) return;
      done = true;
      if (syncIntervalRef.current) { clearInterval(syncIntervalRef.current); syncIntervalRef.current = null; }
      setSyncMsg(msg);
      setSyncing(false);
      syncingRef.current = false;
      reload();
      setTimeout(() => setSyncMsg(null), 8000);
    };

    // Fire the sync request (don't await — proxy may drop long connections).
    // Scoped to the accounts behind the currently viewed report set, not
    // every account in the agency — matches the picker's date/account scope
    // instead of silently re-pulling everything.
    const accountsQuery = scopedAccountIds.length > 0 ? `&accounts=${scopedAccountIds.join(",")}` : "";
    fetch(`/api/cron/sync-ads?since=${since}&until=${until}&t=${Date.now()}${accountsQuery}`, { cache: 'no-store' })
      .then(async (res) => {
        if (done) return;
        try {
          const json = await res.json();
          if (!res.ok || json.error) {
            finish(`⚠️ ${json.error || "ดึงข้อมูลไม่สำเร็จ"}`);
          } else {
            finish(`✅ ${json.message ?? "ดึงข้อมูลเสร็จแล้ว"}`);
          }
        } catch {
          // Response wasn't JSON — polling will handle it
        }
      })
      .catch(() => {
        // Network error / proxy timeout — polling will detect completion
      });

    // Poll /api/ads-data every 5s to detect when lastSyncedAt changes
    let pollCount = 0;
    syncIntervalRef.current = setInterval(async () => {
      if (done) { if (syncIntervalRef.current) clearInterval(syncIntervalRef.current); return; }
      pollCount++;
      try {
        const res = await fetch(`/api/ads-data?since=${since}&until=${until}&t=${Date.now()}`, { cache: "no-store" });
        const data = await res.json();
        const newSyncedAt = data?.lastSyncedAt ?? null;

        if (newSyncedAt && newSyncedAt !== beforeSync) {
          finish("✅ ดึงข้อมูลเสร็จแล้ว");
          return;
        }
      } catch { /* keep trying */ }

      if (!done) setSyncMsg(`🔄 Syncing... (${pollCount * 5}s)`);

      if (pollCount >= 60) {
        if (done) return;
        done = true;
        if (syncIntervalRef.current) { clearInterval(syncIntervalRef.current); syncIntervalRef.current = null; }
        setSyncMsg("⏱ ดึงนานเกิน 5 นาที — ลองโหลดหน้าใหม่");
        setSyncing(false);
        syncingRef.current = false;
        setTimeout(() => setSyncMsg(null), 10000);
      }
    }, 5000);

  }, [since, until, reload, meta?.lastSyncedAt, scopedAccountIds]);

  // ── Stale data: show banner instead of auto-syncing ─────────────────────────
  // (auto-sync removed — the heavy Meta API sync should be user-initiated)
  // ── Loading / Error ──────────────────────────────────────────────────────────
  if (loading) return (
    <div className="flex flex-col items-center justify-center h-64 gap-4">
      <div className="relative w-14 h-14">
        <div className="absolute inset-0 border-2 border-os-lime/20 rounded-full" />
        <div className="absolute inset-0 border-2 border-os-lime border-t-transparent rounded-full animate-spin" />
      </div>
      <p className="text-sm text-os-muted animate-pulse">กำลังโหลดข้อมูล...</p>
    </div>
  );

  if (error) return (
    <div className="flex items-center justify-center h-64">
      <div className="flex items-center gap-3 px-6 py-4 bg-red-500/10 border border-red-500/20 rounded-2xl">
        <AlertCircle size={20} className="text-red-400" />
        <p className="text-sm text-red-400">{error}</p>
      </div>
    </div>
  );

  const handleExportPDFs = async () => {
    setIsExporting(true);
    const originalView = view;
    let originalScroll = 0;
    
    try {
      // Keep the heavy PDF/canvas libraries out of the dashboard's initial JS.
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import("html2canvas-pro"),
        import("jspdf"),
      ]);
      const container = document.getElementById("export-container");
      if (!container) throw new Error("ไม่พบ Container");

      originalScroll = window.scrollY;
      window.scrollTo(0, 0);
      document.body.classList.add('exporting-pdf');

      // Capture a view: html2canvas-pro renders by painting computed styles to canvas
      // scale:2 = retina sharpness, supports oklab/oklch colors, respects CSS Grid
      const captureView = async () => {
        await new Promise(r => setTimeout(r, 1500));
        const canvas = await html2canvas(container, {
          backgroundColor: '#0a0a0c',
          scale: 2,
          useCORS: true,
          allowTaint: true,
          logging: false,
          ignoreElements: (el: Element) => {
            if (el.classList?.contains('no-export')) return true;
            if (el.tagName === 'IMG') {
              const img = el as HTMLImageElement;
              if (!img.complete || img.naturalHeight === 0) return true;
            }
            return false;
          }
        });
        // Convert to JPEG data URL
        const imgData = canvas.toDataURL('image/jpeg', 0.95);
        // PDF page = actual DOM size (not 2x), image stretches to fill = sharp at 100%
        const pageW = container.scrollWidth;
        const pageH = container.scrollHeight;
        return { imgData, pageW, pageH };
      };

      // Page 1: the client-facing infographic
      setView('infographic');
      const p1 = await captureView();
      
      const finalPdf = new jsPDF({
        orientation: p1.pageW > p1.pageH ? "l" : "p",
        unit: "px",
        format: [p1.pageW, p1.pageH]
      });
      finalPdf.addImage(p1.imgData, "JPEG", 0, 0, p1.pageW, p1.pageH);
      
      // Page 2: Content
      setView('content');
      const p2 = await captureView();
      
      finalPdf.addPage([p2.pageW, p2.pageH], p2.pageW > p2.pageH ? "l" : "p");
      finalPdf.addImage(p2.imgData, "JPEG", 0, 0, p2.pageW, p2.pageH);
      
      // Build filename: PageName_1-31May2026.pdf
      const pageIdToNameMap = new Map<string, string>();
      for (const m of raw) {
        if (m.pageId && m.pageName) {
          pageIdToNameMap.set(m.pageId, m.pageName);
        }
      }

      let pagePart = 'AllPages';
      if (selectedPages.size > 0) {
        const names = [...selectedPages].map(id => pageIdToNameMap.get(id) || id);
        pagePart = names.join('_');
      }

      // Clean up filename characters (keep Thai characters, letters, numbers, spaces, underscores, dashes)
      pagePart = pagePart.replace(/[^a-zA-Z0-9ก-๙_\- ]/g, '').substring(0, 80);

      const fmt = (d: string) => {
        const dt = new Date(d + 'T00:00:00');
        return `${dt.getDate()}${dt.toLocaleString('en', { month: 'short' })}${dt.getFullYear().toString().slice(-2)}`;
      };
      const periodPart = `${fmt(since)}-${fmt(until)}`;
      finalPdf.save(`${pagePart}_${periodPart}.pdf`);
    } catch (err: any) {
      console.error("Export failed", err);
      alert("เกิดข้อผิดพลาดในการโหลด PDF: " + (err.message || err.name || String(err)));
    } finally {
      document.body.classList.remove('exporting-pdf');
      setView(originalView);
      setIsExporting(false);
      window.scrollTo(0, originalScroll);
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <div className="relative z-0 space-y-6 max-w-[1400px] mx-auto pb-12">
      {/* ── Header & Date Filters ── */}
      <div className="relative z-[9999] flex flex-col lg:flex-row lg:items-end justify-between gap-4 animate-fade-in">
        <div className="space-y-1">
          <div className="flex items-center gap-2 mb-2">
            <span className={`text-[10px] px-2.5 py-1 rounded-full border font-medium ${
              isStale
                ? 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                : 'bg-os-lime/10 border-os-lime/20 text-os-lime'
            }`}>
              {syncing ? '🔄 กำลังดึงข้อมูลแอด…' : `ดึงข้อมูลแอดล่าสุด ${timeAgo(meta?.lastSyncedAt ?? null)}`}
            </span>
          </div>
          <h1 className="text-[28px] font-bold text-os-text tracking-tight flex items-center gap-2">
            รายงานแอด
          </h1>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <PagePicker />
            <p className="text-os-muted text-sm">{thRange(since, until)} · มีแอดวิ่ง {pages.length} เพจ · {raw.length} แคมเปญ{kpis.active ? ` (ยังเปิดอยู่ ${kpis.active})` : ""}</p>
          </div>
        </div>

        {/* Filters Group (Floating Island style) */}
        <div className="relative z-50 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 bg-os-card backdrop-blur-xl p-1.5 rounded-2xl ring-1 ring-white/[0.06]">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 px-3 py-1.5 bg-white/[0.02] rounded-xl flex-1 sm:flex-none">
              <Calendar size={14} className="text-os-lime shrink-0" />
              <input
                type="date" value={sinceDraft} onChange={e => {
                  const val = e.target.value;
                  setSinceDraft(val);
                  commitDateRange(val, untilDraft);
                }}
                onBlur={() => commitDateRangeNow(sinceDraft, untilDraft)}
                disabled={syncing}
                className={`bg-transparent text-xs font-medium text-os-text focus:outline-none w-full sm:w-28 ${syncing ? 'opacity-40 cursor-not-allowed' : ''}`}
              />
              <span className="text-os-muted text-xs">→</span>
              <input
                type="date" value={untilDraft} onChange={e => {
                  const val = e.target.value;
                  setUntilDraft(val);
                  commitDateRange(sinceDraft, val);
                }}
                onBlur={() => commitDateRangeNow(sinceDraft, untilDraft)}
                disabled={syncing}
                className={`bg-transparent text-xs font-medium text-os-text focus:outline-none w-full sm:w-28 ${syncing ? 'opacity-40 cursor-not-allowed' : ''}`}
              />
            </div>

            {/* Sync & Export Buttons moved here for mobile top-level wrapping */}
            <div className="flex gap-2 shrink-0 sm:hidden">
              {!isClient && (
              <button onClick={handleSync} disabled={syncing}
                title={`ดึงตัวเลขล่าสุดจาก Meta (${scopedAccountIds.length} บัญชี)`}
                className="flex items-center gap-2 px-3 py-1.5 bg-os-lime text-os-bg rounded-xl text-xs font-bold hover:brightness-110 transition-all disabled:opacity-60">
                <RefreshCw size={12} className={syncing ? "animate-spin" : ""} />
              </button>
              )}
              <button
                onClick={handleExportPDFs} disabled={isExporting}
                className="flex items-center gap-2 px-3 py-1.5 bg-os-violet text-os-bg rounded-xl text-xs font-bold hover:brightness-110 transition-all disabled:opacity-60">
                <Download size={12} />
              </button>
            </div>
          </div>

          <div className="w-px h-6 bg-white/10 mx-1 hidden sm:block" />

          {/* Scrollable preset dates */}
          <div className="flex gap-1 overflow-x-auto scrollbar-hide shrink-0 pb-1 sm:pb-0 px-1 sm:px-0 max-w-[85vw] sm:max-w-none">
            {[
              { label: "เมื่อวาน",   s: daysAgo(1), u: daysAgo(1) },
              { label: "7 วัน",      s: daysAgo(7), u: daysAgo(1) },
              { label: "14 วัน",     s: daysAgo(14), u: daysAgo(1) },
              { label: "30 วัน",     s: daysAgo(30), u: daysAgo(1) },
              { label: "เดือนนี้",   s: toISO(firstOfMonth()), u: new Date().getDate() === 1 ? toISO(new Date()) : daysAgo(1) },
              { label: "เดือนที่แล้ว", s: (() => { const d = new Date(); return toISO(new Date(d.getFullYear(), d.getMonth()-1, 1)); })(), u: (() => { const d = new Date(); return toISO(new Date(d.getFullYear(), d.getMonth(), 0)); })() },
            ].map(p => (
              <button key={p.label} disabled={syncing} onClick={() => {
                setSince(p.s);
                setUntil(p.u);
                const params = new URLSearchParams(searchParams.toString());
                params.set("since", p.s);
                params.set("until", p.u);
                window.history.pushState(null, "", `/report?${params.toString()}`);
              }}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap transition-all shrink-0 ${
                  since === p.s && until === p.u
                    ? "bg-os-lime/20 text-os-lime"
                    : "text-os-muted hover:text-os-text hover:bg-white/5"
                }`}>
                {p.label}
              </button>
            ))}
          </div>

          <div className="hidden sm:flex items-center ml-1">
            {!isClient && (
            <button onClick={handleSync} disabled={syncing}
              title={`ดึงตัวเลขล่าสุดจาก Meta (${scopedAccountIds.length} บัญชี) — ดึงเฉพาะบัญชีที่อยู่ในชุดที่กำลังดูอยู่`}
              className="flex items-center gap-2 px-4 py-1.5 bg-os-lime text-os-bg rounded-xl text-sm font-bold hover:brightness-110 transition-all disabled:opacity-60">
              <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />
              {syncing ? "กำลังดึง…" : "ดึงข้อมูลใหม่"}
            </button>
            )}

            <button
              onClick={handleExportPDFs} disabled={isExporting}
              className={`flex items-center gap-2 px-4 py-1.5 bg-os-violet text-os-bg rounded-xl text-sm font-bold hover:brightness-110 transition-all disabled:opacity-60 ${!isClient ? 'ml-2' : ''}`}>
              <Download size={14} />
              {isExporting ? "กำลังทำ PDF…" : "ดาวน์โหลด PDF"}
            </button>
          </div>
        </div>
      </div>

      <div id="export-container" className="w-full p-1 sm:p-2 bg-os-bg rounded-[20px]">
      {syncMsg && (
        <div className={`mb-6 px-4 py-3 rounded-2xl text-sm font-medium animate-fade-in ${
          syncMsg.startsWith("⚠️") || syncMsg.startsWith("❌") || syncMsg.startsWith("⏱")
            ? "bg-amber-500/10 border border-amber-500/20 text-amber-400"
            : "bg-os-lime/10 border border-os-lime/20 text-os-lime"
        }`}>
          {syncMsg}
        </div>
      )}

      {/* Stale data banner — hidden for client users */}
      {dayOld && !syncing && !syncMsg && !isClient && (
        <div className="mb-6 flex items-center gap-3 px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 animate-fade-in">
          <AlertCircle size={16} className="text-amber-400 shrink-0" />
          <p className="text-sm text-amber-400 flex-1 font-medium">
            ข้อมูลไม่ได้อัปเดตมา {timeAgo(meta?.lastSyncedAt ?? null)} — กด Sync เพื่ออัปเดตชุดนี้จาก Meta ({scopedAccountIds.length} บัญชี)
          </p>
          <button onClick={handleSync}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 rounded-xl text-xs font-bold text-amber-300 transition-colors">
            <RefreshCw size={12} />
            Sync ตอนนี้
          </button>
        </div>
      )}

      {/* ── KPI hero (detail views only; the summary has its own) ── */}
      {view !== 'overview' && view !== 'infographic' && (
      <div className="relative mb-6 overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-5 ring-1 ring-white/[0.06] sm:p-6">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-lime/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-os-violet/10 blur-3xl" />
        <div className="relative grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "ใช้เงินไป", sub: "Spent", value: thb(kpis.totalSpend), icon: DollarSign, accent: false },
            { label: "แชทเข้า", sub: "Inbox", value: num(kpis.totalInbox), icon: MessageCircle, accent: false },
            { label: "ต้นทุนต่อแชท", sub: "CPI", value: thb(kpis.avgCPI), icon: Target, accent: false },
            { label: "ลีด", sub: "Pancake", value: num(kpis.totalLeads), icon: Users, accent: true },
            { label: "ต้นทุนต่อลีด", sub: "Pancake", value: kpis.totalLeads > 0 ? thb(kpis.avgCPL) : "—", icon: Target, accent: false },
            { label: "ลีดต่อแชท", sub: "Pancake", value: kpis.leadInbox > 0 ? pct(kpis.ratio) : "—", icon: Activity, accent: true },
          ].map((k, i) => {
            const Icon = k.icon;
            return (
              <div key={i} className="rounded-2xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06]">
                <div className="flex items-center gap-1.5 text-[12px] text-os-muted">
                  <Icon size={13} className={k.accent ? "text-os-lime" : "text-os-faint"} />
                  <span className="truncate">{k.label}</span>
                  <span className="ml-auto text-[10px] text-os-faint">{k.sub}</span>
                </div>
                <p className={`mt-1.5 whitespace-nowrap text-[20px] font-bold tracking-tight sm:text-[22px] lg:text-[18px] xl:text-[21px] 2xl:text-[24px] ${k.accent ? "text-os-lime" : "text-os-text"}`}>{k.value}</p>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* ── Where leads come from (every view) ── */}
      <div className="mb-6">
        <LeadSourceNote sources={leadSources} pages={leadNotePages}
          totals={{ spend: kpis.totalSpend, inbox: kpis.totalInbox, leads: kpis.totalLeads, leadSpend: kpis.leadSpend, leadInbox: kpis.leadInbox }} />
      </div>

      {/* ── Main Content Area ── */}
      {view === 'overview' ? (
        <ReportSummary current={selectedPages.size ? raw.filter(m => selectedPages.has(m.pageId)) : raw} creatives={_globalAdByContent} since={since} until={until}
          pagesParam={urlPages} excluded={excludedPages} onOpenDetail={() => setView('pages')} />
      ) : (
      <div className="bg-os-card backdrop-blur-xl ring-1 ring-white/[0.06] rounded-[20px] overflow-hidden animate-fade-in shrink-0" style={{ animationDelay: '300ms' }}>
        
        {/* Header Control Bar */}
        <div className="p-4 sm:p-5 border-b border-white/[0.06] bg-white/[0.02] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          
          {/* Segmented Control Tabs */}
          <div className="flex p-1 bg-white/[0.02] rounded-2xl ring-1 ring-white/[0.06] overflow-x-auto scrollbar-hide w-full sm:w-auto">
            {([
              ['overview', '← กลับหน้าสรุป'],
              ['pages',   `แต่ละเพจ (${pages.length})`],
              ['campaign', `แคมเปญ (${campaigns.length})`],
              ['service', `บริการ (${serviceNames.length})`],
              ['content', `แอดทั้งหมด (${globalAdByContent.length})`],
              ['infographic', 'หน้าสรุปส่งลูกค้า'],
            ] as [typeof view, string][]).map(([key, label]) => (
              <button key={key} onClick={() => setView(key)}
                className={`px-4 py-3 sm:py-2 rounded-xl text-[13px] sm:text-xs font-bold transition-all whitespace-nowrap ${
                  view === key
                    ? "bg-os-lime text-os-bg"
                    : "text-os-muted hover:text-os-text hover:bg-white/5"
                }`}>
                {label}
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="relative shrink-0 w-full sm:w-auto">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-os-muted/60" />
            <input type="text" placeholder="ค้นหาเพจ, บริการ..." value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full sm:w-64 pl-10 pr-4 py-2.5 bg-white/[0.02] ring-1 ring-white/[0.06] rounded-2xl text-xs text-os-text placeholder:text-os-muted/40 focus:outline-none focus:border-os-lime/50 focus:ring-1 focus:ring-os-lime/20 transition-all" />
          </div>
        </div>

        {/* Sub-filters (Service pills) */}
        {serviceNames.length > 0 && (view === 'service' || view === 'pages') && (
          <div className="px-5 py-3 border-b border-white/[0.06] bg-os-card flex items-center gap-2 overflow-x-auto scrollbar-hide">
            <Filter size={14} className="text-os-text shrink-0 mr-1" />
            <button onClick={() => setServiceFilter(null)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all whitespace-nowrap border ${
                !serviceFilter
                  ? "bg-os-violet/20 border-os-violet/40 text-os-violet"
                  : "bg-white/[0.02] border-white/[0.06] text-os-muted hover:text-os-text hover:bg-white/10"
              }`}>
              ทั้งหมด
            </button>
            <div className="w-px h-4 bg-white/10 mx-1 shrink-0" />
            {serviceNames.map(name => {
              const svc = globalAdContent.find(a => a.adName === name);
              return (
                <button key={name}
                  onClick={() => setServiceFilter(serviceFilter === name ? null : name)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all whitespace-nowrap border flex items-center gap-1.5 ${
                    serviceFilter === name
                      ? "bg-os-violet/20 border-os-violet/40 text-os-violet"
                      : "bg-white/[0.02] border-white/[0.06] text-os-muted hover:text-os-text hover:bg-white/10"
                  }`}>
                  {name}
                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-medium ${serviceFilter === name ? "bg-os-violet/20" : "bg-white/5"}`}>
                    {thb(svc?.spend ?? 0)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

      {/* ── Infographic for clients / PDF (Compact Layout) ── */}
      {view === 'infographic' && (
        <div className="space-y-4">
          
          {/* Row 1: Header & KPIs */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            <div className="lg:col-span-1 bg-gradient-to-br from-os-card to-os-panel rounded-2xl p-5 ring-1 ring-white/[0.06] flex flex-col justify-center relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-os-lime/10 blur-2xl rounded-full translate-x-1/3 -translate-y-1/3" />
              <div className="relative z-10">
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-os-lime/10 border border-os-lime/20 text-os-lime text-[9px] font-bold uppercase tracking-wider mb-2">
                  <BarChart3 size={10} /> Overview
                </div>
                <h2 className="text-xl font-bold text-os-text tracking-tight mb-3">ผลการดำเนินงาน</h2>
                <div className="space-y-2">
                  <div>
                    <p className="text-[9px] text-os-muted font-bold uppercase mb-0.5">ยอดใช้จ่ายรวม (Spent)</p>
                    <p className="text-xl font-bold text-os-text leading-none">{thb(kpis.totalSpend)}</p>
                  </div>
                  <div>
                    <p className="text-[9px] text-os-muted font-bold uppercase mb-0.5 flex items-center gap-1.5">ยอดลีดรวม <PancakeChip short /></p>
                    <p className="text-xl font-bold text-os-lime leading-none">{num(kpis.totalLeads)} <span className="text-xs font-medium">คน</span></p>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { title: "ต้นทุนต่อแชท (CPI)", value: thb(kpis.avgCPI), icon: MessageCircle, color: "text-os-text", bg: "bg-white/[0.04]", border: "border-white/[0.06]" },
                { title: "ต้นทุนต่อลีด (Pancake)", value: kpis.totalLeads > 0 ? thb(kpis.avgCPL) : "—", icon: Users, color: "text-os-text", bg: "bg-white/[0.04]", border: "border-white/[0.06]" },
                { title: "การเข้าถึง (Imp.)", value: num(kpis.totalImpressions), icon: Eye, color: "text-os-text", bg: "bg-white/[0.04]", border: "border-white/[0.06]" },
                { title: "จำนวนแชท (Inbox)", value: num(kpis.totalInbox), icon: MessageSquare, color: "text-os-text", bg: "bg-os-violet/10", border: "border-os-violet/30" },
              ].map((stat, i) => (
                <div key={i} className={`rounded-2xl bg-os-card ring-1 ring-white/[0.06] p-5 flex flex-col items-center justify-center text-center relative overflow-hidden`}>
                  <div className={`absolute -top-4 -right-4 w-16 h-16 rounded-full ${stat.bg} blur-xl`} />
                  <stat.icon size={24} className={`${stat.color} mb-3 relative z-10`} />
                  <p className={`text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight ${stat.color} relative z-10 mb-1`}>{stat.value}</p>
                  <p className="text-[10px] font-bold text-os-muted uppercase relative z-10">{stat.title}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Row 2: Horizontal Funnel & Versus Block */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Horizontal Funnel */}
            <div className="lg:col-span-8 bg-os-card ring-1 ring-white/[0.06] rounded-2xl overflow-hidden flex flex-col">
              <div className="bg-white/[0.02] border-b border-white/[0.06] p-3 flex items-center justify-center gap-2">
                <Filter size={14} className="text-os-lime" />
                <h3 className="text-[11px] font-bold text-os-text uppercase tracking-wider">ประสิทธิภาพแต่ละขั้นตอน (Funnel)</h3>
              </div>
              <div className="p-4 flex-1 flex items-center justify-center bg-gradient-to-b from-os-card to-os-panel">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-2 w-full relative">
                  <div className="hidden lg:block absolute top-6 left-[10%] right-[10%] h-0 border-t-2 border-dashed border-white/10 z-0" />
                  {[
                    { step: 1, label: "Impressions", value: num(kpis.totalImpressions), drop: null, color: "text-os-text", bg: "bg-sky-500" },
                    { step: 2, label: "Clicks", value: num(kpis.totalClicks), drop: kpis.totalImpressions ? pct(kpis.totalClicks/kpis.totalImpressions*100) : "0%", color: "text-os-text", bg: "bg-blue-500" },
                    { step: 3, label: "Inbox", value: num(kpis.totalInbox), drop: kpis.totalClicks ? pct(kpis.totalInbox/kpis.totalClicks*100) : "0%", color: "text-os-text", bg: "bg-purple-500" },
                    { step: 4, label: "ลีด (Pancake)", value: num(kpis.totalLeads), drop: kpis.leadInbox ? `${pct(kpis.ratio)} ของแชทเพจ Pancake` : "—", color: "text-os-lime", bg: "bg-emerald-500" },
                  ].map((s, i) => (
                    <div key={s.step} className="relative flex flex-col items-center text-center group">
                      <div className={`w-12 h-12 rounded-2xl bg-os-bg ring-1 ring-white/[0.08] flex flex-col items-center justify-center mb-3 relative z-10 transition-transform group-hover:scale-110`}>
                        <span className={`text-xl font-bold ${s.color}`}>{s.step}</span>
                      </div>
                      <p className="text-[10px] font-bold text-os-muted mb-1 leading-tight h-6 flex items-end">{s.label}</p>
                      <p className={`text-base font-bold ${s.color} mb-2`}>{s.value}</p>
                      
                      {s.drop && (
                        <div className="mt-auto px-2 py-0.5 rounded-md bg-white/[0.06] text-os-muted font-bold text-[10px]">
                          {s.drop}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Versus Block */}
            <div className="lg:col-span-4 bg-os-card ring-1 ring-white/[0.06] rounded-2xl overflow-hidden flex flex-col">
              <div className="bg-white/[0.02] border-b border-white/[0.06] p-3 flex items-center justify-center gap-2">
                <Activity size={14} className="text-os-lime" />
                <h3 className="text-[11px] font-bold text-os-text uppercase tracking-wider">{serviceFilter ? 'Top vs Bottom Ads (CPI)' : 'Top vs Bottom Services (CPI)'}</h3>
              </div>
              <div className="p-4 flex-1 flex flex-col justify-center relative">
                <div className="absolute left-1/2 top-12 bottom-8 w-px bg-white/10 -translate-x-1/2" />
                <div className="absolute left-1/2 top-1/2 w-8 h-8 bg-os-bg ring-1 ring-white/[0.08] rounded-full flex items-center justify-center -translate-x-1/2 -translate-y-1/2 text-os-text text-[10px] font-bold italic z-10">VS</div>
                
                {(() => {
                  const dataSrc = serviceFilter ? globalAdByContent : globalAdContent;
                  // Treat CPI 0 (0 inbox) as Infinity so it doesn't show up as 'Best'
                  const sortedData = [...dataSrc]
                    .filter(s => s.inbox > 0) // Only compare services that actually have inbox
                    .sort((a, b) => a.cpi - b.cpi);
                    
                  // If nothing has inbox, fallback to default unsorted data
                  const safeSorted = sortedData.length > 0 ? sortedData : [...dataSrc];
                  
                  const validSvcs = safeSorted.filter(s => s.inbox > 5 && s.spend > 1000);
                  let best = validSvcs[0] || safeSorted[0];
                  let worst = validSvcs[validSvcs.length - 1] || safeSorted[safeSorted.length - 1];
                  
                  if (best && worst && best.adName === worst.adName) {
                    const diffWorst = [...safeSorted].reverse().find(s => s.adName !== best.adName);
                    if (diffWorst) {
                      worst = diffWorst;
                    } else {
                      return <div className="text-center text-os-muted text-[10px] py-4 w-full h-full flex items-center justify-center">เปรียบเทียบไม่ได้</div>;
                    }
                  }
                  
                  if (!best || !worst) return <div className="text-center text-os-muted text-[10px] py-4 w-full h-full flex items-center justify-center">ไม่มีข้อมูลพอเปรียบเทียบ</div>;

                  return (
                    <div className="flex justify-between items-center gap-4">
                      {/* Best */}
                      <div className="flex-1 text-center">
                        <div className="inline-block px-2 py-0.5 bg-os-lime/20 text-os-lime text-[9px] font-bold rounded-md mb-2">ถูกที่สุด</div>
                        <div 
                          onClick={() => best.thumbnailUrl && setLightbox({ url: best.thumbnailUrl, name: best.adName, spend: best.spend, inbox: best.inbox, cpi: best.cpi, mediaType: best.mediaType })}
                          className={`w-12 h-12 mx-auto bg-os-bg rounded-xl border border-os-lime/30 flex items-center justify-center mb-2 overflow-hidden relative group ${best.thumbnailUrl ? 'cursor-pointer hover:border-os-lime/50 hover:scale-105' : ''} transition-transform`}
                        >
                          {best.thumbnailUrl ? (
                            <>
                              <img src={best.thumbnailUrl} alt="" className="absolute inset-0 w-full h-full object-cover blur-sm opacity-40 scale-125" />
                              <img src={best.thumbnailUrl} alt={best.adName} loading={isExporting ? "eager" : "lazy"} className="absolute inset-0 w-full h-full object-contain z-10 drop-" />
                            </>
                          ) : (
                            <Image size={16} className="text-os-lime opacity-50" />
                          )}
                        </div>
                        <p className="text-[10px] font-bold text-os-text truncate max-w-[120px] mx-auto mb-1" title={best.adName}>{best.adName}</p>
                        <p className="text-base font-bold text-os-lime leading-none">{thb(best.cpi)}</p>
                      </div>
                      
                      {/* Worst */}
                      <div className="flex-1 text-center">
                        <div className="inline-block px-2 py-0.5 bg-rose-500/15 text-rose-300 text-[9px] font-bold rounded-md mb-2">แพงที่สุด</div>
                        <div 
                          onClick={() => worst.thumbnailUrl && setLightbox({ url: worst.thumbnailUrl, name: worst.adName, spend: worst.spend, inbox: worst.inbox, cpi: worst.cpi, mediaType: worst.mediaType })}
                          className={`w-12 h-12 mx-auto bg-os-bg rounded-xl border border-white/[0.06] flex items-center justify-center mb-2 overflow-hidden relative group ${worst.thumbnailUrl ? 'cursor-pointer hover:border-rose-500/50 hover:scale-105' : ''} transition-transform`}
                        >
                          {worst.thumbnailUrl ? (
                            <>
                              <img src={worst.thumbnailUrl} alt="" className="absolute inset-0 w-full h-full object-cover blur-sm opacity-40 scale-125" />
                              <img src={worst.thumbnailUrl} alt={worst.adName} loading={isExporting ? "eager" : "lazy"} className="absolute inset-0 w-full h-full object-contain z-10 drop-" />
                            </>
                          ) : (
                            <Image size={16} className="text-os-text opacity-50" />
                          )}
                        </div>
                        <p className="text-[10px] font-bold text-os-text truncate max-w-[120px] mx-auto mb-1" title={worst.adName}>{worst.adName}</p>
                        <p className="text-base font-bold text-rose-300 leading-none">{thb(worst.cpi)}</p>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Row 3: Winning Creatives (Tabs) & Summary Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            
            {/* Winning Creatives (Top 4) */}
            <div className="lg:col-span-7 bg-os-card ring-1 ring-white/[0.06] rounded-2xl overflow-hidden flex flex-col">
              <div className="bg-white/[0.02] border-b border-white/[0.06] p-3 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Award size={14} className="text-os-lime" />
                  <div className="flex bg-os-bg rounded-lg p-0.5 ring-1 ring-white/[0.06]">
                    <button 
                      onClick={() => setCreativeTab('inbox')}
                      className={`px-3 py-1 text-[10px] font-bold rounded-md transition-all ${creativeTab === 'inbox' ? 'bg-os-violet/20 text-os-text' : 'text-os-muted hover:text-os-text'}`}
                    >
                      TOP 4 INBOX
                    </button>
                    <button 
                      onClick={() => setCreativeTab('leads')}
                      className={`px-3 py-1 text-[10px] font-bold rounded-md transition-all ${creativeTab === 'leads' ? 'bg-os-lime/20 text-os-lime' : 'text-os-muted hover:text-os-text'}`}
                    >
                      TOP 4 ลีด (Pancake)
                    </button>
                  </div>
                </div>
                <button onClick={() => setView('content')} className="text-[9px] text-os-lime hover:underline">ดูโฆษณาทั้งหมด</button>
              </div>
              
              <div className="p-4 flex-1 bg-gradient-to-b from-os-card to-os-panel flex flex-col justify-center">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[...globalAdByContent]
                    .filter(ad => ad.thumbnailUrl)
                    .sort((a,b) => creativeTab === 'inbox' ? b.inbox - a.inbox : b.leads - a.leads)
                    .reduce((acc, ad) => {
                      // Deduplicate by thumbnail URL to avoid showing same image twice
                      if (!acc.find(x => x.thumbnailUrl === ad.thumbnailUrl)) acc.push(ad);
                      return acc;
                    }, [] as typeof globalAdByContent)
                    .slice(0, 4)
                    .map((ad, i) => (
                      <div 
                        key={ad.adName+i} 
                        onClick={() => ad.thumbnailUrl && setLightbox({ url: ad.thumbnailUrl, name: ad.adName, spend: ad.spend, inbox: ad.inbox, cpi: ad.cpi, mediaType: ad.mediaType, pageNames: ad.pageNames })}
                        className="group relative rounded-xl overflow-hidden ring-1 ring-white/[0.08] bg-black aspect-[4/5] flex flex-col justify-end cursor-pointer hover:border-white/20 hover:scale-[1.02] transition-all"
                      >
                        <img src={ad.thumbnailUrl} alt="" className="absolute inset-0 w-full h-full object-cover blur-xl opacity-40 scale-125 pointer-events-none" />
                        <img src={ad.thumbnailUrl} alt={ad.adName} loading={isExporting ? "eager" : "lazy"} className="absolute inset-0 w-full h-full object-contain opacity-90 group-hover:scale-105 group-hover:opacity-100 transition-all duration-500" />
                        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent pointer-events-none" />
                        
                        <div className={`absolute top-2 left-2 text-os-bg text-[9px] font-bold px-2 py-0.5 rounded ${creativeTab === 'inbox' ? 'bg-os-violet' : 'bg-os-lime'}`}>
                          #{i+1}
                        </div>

                        <div className="relative z-10 p-2 w-full">
                          <p className="text-[10px] font-bold text-os-text mb-1.5 truncate drop-">{ad.adName}</p>
                          <div className="bg-black/60 backdrop-blur-sm rounded-lg p-1.5 ring-1 ring-white/[0.08] flex justify-between items-end">
                            <div>
                              <p className="text-[8px] text-os-muted font-bold uppercase mb-0.5">{creativeTab === 'inbox' ? 'Inbox' : 'ลีด Pancake'}</p>
                              <p className={`text-[11px] font-bold leading-none ${creativeTab === 'inbox' ? 'text-os-text' : 'text-os-lime'}`}>{creativeTab === 'inbox' ? ad.inbox : <LeadCell row={ad} chip={false} />}</p>
                            </div>
                            <div className="text-right">
                              <p className="text-[8px] text-os-muted font-bold uppercase mb-0.5">{creativeTab === 'inbox' ? 'CPI' : '฿/ลีด'}</p>
                              <p className={`text-[11px] font-bold leading-none ${creativeTab === 'inbox' ? 'text-os-text' : 'text-os-text'}`}>{creativeTab === 'inbox' ? thb(ad.cpi) : <CplCell row={ad} />}</p>
                            </div>
                          </div>
                        </div>
                      </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Summary Data Table */}
            <div className="lg:col-span-5 bg-os-card ring-1 ring-white/[0.06] rounded-2xl overflow-hidden flex flex-col">
              <div className="bg-white/[0.02] border-b border-white/[0.06] p-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BarChart3 size={14} className="text-os-text" />
                  <h3 className="text-[11px] font-bold text-os-text uppercase tracking-wider">
                    {serviceFilter ? `คลินิกยอดฮิต (Top 5)` : `บริการยอดฮิต (Top 5)`}
                  </h3>
                </div>
                <button onClick={() => setView(serviceFilter ? 'pages' : 'service')} className="text-[9px] text-os-lime hover:underline">
                  ดูทั้งหมด
                </button>
              </div>
              <div className="overflow-x-auto flex-1 bg-os-card flex flex-col justify-start">
                <table className="w-full text-sm">
                  <thead className="bg-white/[0.02]">
                    <tr className="border-b border-white/10">
                      <th className="px-3 py-2 text-left text-[10px] font-bold text-os-muted uppercase">{serviceFilter ? 'Clinic' : 'Service'}</th>
                      <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase">Spend</th>
                      <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase">CPI</th>
                      <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase">Inbox</th>
                      <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase">ลีด</th>
                      <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase">ลีด/แชท</th>
                    </tr>
                  </thead>
                  <tbody>
                    {serviceFilter ? (
                      [...pages].slice(0, 5).map((p, i) => (
                        <tr key={p.pageId} className="border-b border-white/[0.06] hover:bg-white/5 transition-colors">
                          <td className="px-3 py-2.5 text-[11px] font-semibold text-os-text truncate max-w-[220px]" title={p.pageName}>{p.pageName}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-text">{thb(p.spend)}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] text-os-text">{thb(p.cpi)}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-text">{num(p.inbox)}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-text"><LeadCell row={p} /></td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-lime"><LeadRateCell row={p} /></td>
                        </tr>
                      ))
                    ) : (
                      [...globalAdContent].sort((a,b) => b.inbox - a.inbox).slice(0, 5).map((svc, i) => (
                        <tr key={svc.adName} className="border-b border-white/[0.06] hover:bg-white/5 transition-colors">
                          <td className="px-3 py-2.5 text-[11px] font-semibold text-os-text truncate max-w-[220px]" title={svc.adName}>{svc.adName}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-text">{thb(svc.spend)}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] text-os-text">{thb(svc.cpi)}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-text">{num(svc.inbox)}</td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-text"><LeadCell row={svc} /></td>
                          <td className="px-2 py-2.5 text-right text-[11px] font-bold text-os-lime"><LeadRateCell row={svc} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ── Page Table ── */}
      {view === 'pages' && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.02]">
              <tr className="border-b border-white/10">
                <th className="px-1 sm:px-3 py-2 text-left text-[10px] font-bold text-os-muted uppercase tracking-wider max-w-[100px] sm:max-w-[200px]">
                  <div className="flex items-center gap-1">
                    ชื่อเพจ
                    <button onClick={() => setShowExtraCols(!showExtraCols)}
                      className="ml-1 p-0.5 rounded hover:bg-os-raised text-os-muted/50 hover:text-os-lime transition-colors"
                      title={showExtraCols ? 'ซ่อน Account ID / Status / Cmp.' : 'แสดง Account ID / Status / Cmp.'}>
                      {showExtraCols ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
                    </button>
                  </div>
                </th>
                {showExtraCols && <th className="px-2 py-2 text-left text-[10px] font-bold text-os-muted uppercase tracking-wider">Ad Account ID</th>}
                {showExtraCols && <th className="px-2 py-2 text-center text-[10px] font-bold text-os-muted uppercase tracking-wider">Status</th>}
                {showExtraCols && <th className="px-2 py-2 text-center text-[10px] font-bold text-os-muted uppercase tracking-wider">Cmp.</th>}
                {([
                  ["spend",          "Spend"],
                  ["inbox",          "Inbox"],
                  ["cpi",            "CPI"],
                  ["leads",          "ลีด"],
                  ["cpl",            "฿/ลีด"],
                  ["leadInboxRatio", "ลีด/แชท"],
                ] as [SortKey, string][]).map(([key, label]) => (
                  <th key={key} onClick={() => toggleSort(key)}
                    className="px-1 sm:px-2 py-2 text-[9px] sm:text-[10px] font-bold text-os-muted uppercase tracking-wider text-right cursor-pointer hover:text-os-lime select-none transition-colors whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1">
                      {label}
                      {sortKey === key
                        ? sortDir === "desc" ? <ChevronDown size={11} className="text-os-lime" /> : <ChevronUp size={11} className="text-os-lime" />
                        : <ChevronDown size={11} className="opacity-15" />}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {pages.length === 0 ? (
                <tr>
                  <td colSpan={showExtraCols ? 10 : 7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-3 text-os-muted">
                      <Zap size={28} className="opacity-20" />
                      <p className="text-sm">ยังไม่มีข้อมูล — เลือกช่วงวันที่แล้วกด &quot;ดึงข้อมูลใหม่&quot;</p>
                    </div>
                  </td>
                </tr>
              ) : pages.map((p, i) => {
                const avgSpend = kpis.totalSpend / pages.length;
                const avgInbox = kpis.totalInbox / pages.length;
                const leadRows = pages.filter(x => x.leadSpend > 0 || x.leads > 0).length || 1;
                const avgLeads = kpis.totalLeads / leadRows;
                const noPancake = rowLeadKind(p) === "meta";

                const spendGood = p.spend > 0 && p.spend < avgSpend * 0.85;
                const spendBad  = p.spend > avgSpend * 1.15;
                const inboxGood = p.inbox > avgInbox * 1.15;
                const inboxBad  = p.inbox > 0 && p.inbox < avgInbox * 0.85;
                const cpiGood   = p.cpi > 0 && p.cpi < kpis.avgCPI * 0.85;
                const cpiBad    = p.cpi > kpis.avgCPI * 1.15;
                const leadGood  = p.leads > avgLeads * 1.15;
                const leadBad   = p.leads > 0 && p.leads < avgLeads * 0.85;
                const cplGood   = p.cpl > 0 && p.cpl < kpis.avgCPL * 0.85;
                const cplBad    = p.cpl > kpis.avgCPL * 1.15;
                const ratioGood = p.leadInboxRatio > kpis.ratio * 1.15;
                const ratioBad  = p.leadInboxRatio > 0 && p.leadInboxRatio < kpis.ratio * 0.85;

                const good = "text-os-lime font-bold";
                const bad  = "text-red-400 font-bold ring-1 ring-red-500/40 rounded px-1.5 py-0.5 bg-red-500/10";
                const base = "text-os-text/80 font-medium";

                return (
                <tr key={p.pageId || p.pageName}
                  className="border-b border-border/30 hover:bg-os-raised transition-colors animate-fade-in"
                  style={{ animationDelay: `${Math.min(i * 20, 400)}ms` }}>
                  <td className="px-1 sm:px-2 py-2">
                    <Link href={`/page/${p.pageId}?since=${since}&until=${until}`} className="group/link flex items-center gap-1">
                      <p className="font-semibold text-os-text text-[10px] sm:text-[11px] leading-tight truncate max-w-[140px] sm:max-w-[300px] group-hover/link:text-os-lime transition-colors" title={p.pageName}>{p.pageName}</p>
                      <ChevronRight size={10} className="text-os-muted/30 group-hover/link:text-os-lime transition-colors shrink-0" />
                    </Link>
                  </td>
                  {showExtraCols && <td className="px-1 sm:px-2 py-2">
                    <span className="text-[9px] sm:text-[10px] font-mono text-os-muted/70 bg-os-raised px-1.5 py-0.5 rounded">{p.adAccountId || '—'}</span>
                  </td>}
                  {showExtraCols && <td className="px-1 sm:px-2 py-2 text-center"><StatusBadge p={p} /></td>}
                  {showExtraCols && <td className="px-1 sm:px-2 py-2 text-center text-os-muted text-[10px] sm:text-[11px]">{p.totalCampaigns}</td>}
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={spendGood ? good : spendBad ? bad : base}>{thb(p.spend)}</span>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={inboxGood ? good : inboxBad ? bad : base}>{num(p.inbox)}</span>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={cpiGood ? good : cpiBad ? bad : base}>{thb(p.cpi)}</span>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    {noPancake ? <LeadCell row={p} /> : <span className={leadGood ? good : leadBad ? bad : base}>{p.leads}</span>}
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    {noPancake ? <CplCell row={p} /> : <span className={cplGood ? good : cplBad ? bad : base}>{p.leads > 0 ? thb(p.cpl) : "—"}</span>}
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={p.leadInbox > 0 ? (ratioGood ? good : ratioBad ? bad : base) : "text-os-muted/30"}>
                      {p.leadInbox > 0 ? pct(p.leadInboxRatio) : "—"}
                    </span>
                  </td>
                </tr>
                );
              })}
            </tbody>

            {pages.length > 0 && (
              <tfoot>
                <tr className="border-t border-white/10 bg-white/[0.02]">
                  <td className="px-4 py-4 text-xs font-bold text-os-muted uppercase" colSpan={showExtraCols ? 4 : 1}>
                    รวม {pages.length} เพจ
                  </td>
                  <td className="px-3 py-4 text-right font-bold text-os-lime text-sm">{thb(kpis.totalSpend)}</td>
                  <td className="px-3 py-4 text-right font-bold text-os-text text-sm">{num(kpis.totalInbox)}</td>
                  <td className="px-3 py-4 text-right font-medium text-os-text/80 text-[11px]">avg {thb(kpis.avgCPI)}</td>
                  <td className="px-3 py-4 text-right font-bold text-os-text text-sm">
                    <div>{num(kpis.totalLeads)} <span className="text-[10px] font-medium text-emerald-300">ลีด</span></div>
                    {kpis.totalInbox - kpis.leadInbox > 0 && <div className="mt-0.5 text-[10px] font-medium text-amber-300 whitespace-nowrap">แยก: แชท Meta {num(kpis.totalInbox - kpis.leadInbox)} (ไม่ใช่ลีด)</div>}
                  </td>
                  <td className="px-3 py-4 text-right font-medium text-os-text/80 text-[11px]">{kpis.totalLeads > 0 ? `avg ${thb(kpis.avgCPL)}` : "—"}</td>
                  <td className="px-3 py-4 text-right font-bold">
                    <span className={`px-2 py-1 rounded-lg text-xs ${kpis.ratio >= 20 ? "bg-os-lime/10 text-os-lime" : kpis.ratio >= 10 ? "bg-amber-500/10 text-amber-400" : "bg-red-500/10 text-red-400"}`}>
                      {kpis.leadInbox > 0 ? pct(kpis.ratio) : "—"}
                    </span>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* ── Per-campaign table ── */}
      {view === 'campaign' && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.02]">
              <tr className="border-b border-white/10">
                <th className="px-1 sm:px-3 py-2 text-left text-[10px] font-bold text-os-muted uppercase tracking-wider max-w-[140px] sm:max-w-[260px]">Campaign</th>
                {([
                  ["spend",          "Spend"],
                  ["inbox",          "Inbox"],
                  ["cpi",            "CPI"],
                  ["leads",          "ลีด"],
                  ["cpl",            "฿/ลีด"],
                  ["leadInboxRatio", "ลีด/แชท"],
                ] as [SortKey, string][]).map(([key, label]) => (
                  <th key={key} onClick={() => toggleSort(key)}
                    className="px-1 sm:px-2 py-2 text-[9px] sm:text-[10px] font-bold text-os-muted uppercase tracking-wider text-right cursor-pointer hover:text-os-lime select-none transition-colors whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1">
                      {label}
                      {sortKey === key
                        ? sortDir === "desc" ? <ChevronDown size={11} className="text-os-lime" /> : <ChevronUp size={11} className="text-os-lime" />
                        : <ChevronDown size={11} className="opacity-15" />}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {campaigns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center">
                    <div className="flex flex-col items-center gap-3 text-os-muted">
                      <Zap size={28} className="opacity-20" />
                      <p className="text-sm">{search ? `ไม่พบแคมเปญที่ตรงกับ "${search}"` : "ยังไม่มีข้อมูล — เลือกช่วงวันที่แล้วกด \"ดึงข้อมูลใหม่\""}</p>
                    </div>
                  </td>
                </tr>
              ) : campaigns.map((c, i) => {
                const avgSpend = campaignKpis.totalSpend / campaigns.length;
                const avgInbox = campaignKpis.totalInbox / campaigns.length;
                const leadRows = campaigns.filter(x => x.leadSpend > 0 || x.leads > 0).length || 1;
                const avgLeads = campaignKpis.totalLeads / leadRows;
                const noPancake = rowLeadKind(c) === "meta";

                const spendGood = c.spend > 0 && c.spend < avgSpend * 0.85;
                const spendBad  = c.spend > avgSpend * 1.15;
                const inboxGood = c.inbox > avgInbox * 1.15;
                const inboxBad  = c.inbox > 0 && c.inbox < avgInbox * 0.85;
                const cpiGood   = c.cpi > 0 && c.cpi < campaignKpis.avgCPI * 0.85;
                const cpiBad    = c.cpi > campaignKpis.avgCPI * 1.15;
                const leadGood  = c.leads > avgLeads * 1.15;
                const leadBad   = c.leads > 0 && c.leads < avgLeads * 0.85;
                const cplGood   = c.cpl > 0 && c.cpl < campaignKpis.avgCPL * 0.85;
                const cplBad    = c.cpl > campaignKpis.avgCPL * 1.15;
                const ratioGood = c.leadInboxRatio > campaignKpis.ratio * 1.15;
                const ratioBad  = c.leadInboxRatio > 0 && c.leadInboxRatio < campaignKpis.ratio * 0.85;

                const good = "text-os-lime font-bold";
                const bad  = "text-red-400 font-bold ring-1 ring-red-500/40 rounded px-1.5 py-0.5 bg-red-500/10";
                const base = "text-os-text/80 font-medium";

                const statusDot = c.status === "active" ? "bg-emerald-400 animate-pulse" : c.status === "paused" ? "bg-amber-400" : "bg-gray-500";

                return (
                <tr key={c.id}
                  className="border-b border-border/30 hover:bg-os-raised transition-colors animate-fade-in"
                  style={{ animationDelay: `${Math.min(i * 20, 400)}ms` }}>
                  <td className="px-1 sm:px-2 py-2">
                    <div className="flex items-start gap-1.5">
                      <span className={`mt-1 w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`} title={c.status} />
                      <div className="min-w-0">
                        <p className="font-semibold text-os-text text-[10px] sm:text-[11px] leading-tight truncate max-w-[140px] sm:max-w-[240px]" title={c.campaign}>{c.campaign}</p>
                        <p className="text-[9px] text-os-muted/60 truncate max-w-[140px] sm:max-w-[240px]" title={c.pageName}>{c.pageName}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={spendGood ? good : spendBad ? bad : base}>{thb(c.spend)}</span>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={inboxGood ? good : inboxBad ? bad : base}>{num(c.inbox)}</span>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={cpiGood ? good : cpiBad ? bad : base}>{thb(c.cpi)}</span>
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    {noPancake ? <LeadCell row={c} /> : <span className={leadGood ? good : leadBad ? bad : base}>{c.leads}</span>}
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    {noPancake ? <CplCell row={c} /> : <span className={cplGood ? good : cplBad ? bad : base}>{c.leads > 0 ? thb(c.cpl) : "—"}</span>}
                  </td>
                  <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                    <span className={c.leadInbox > 0 ? (ratioGood ? good : ratioBad ? bad : base) : "text-os-muted/30"}>
                      {c.leadInbox > 0 ? pct(c.leadInboxRatio) : "—"}
                    </span>
                  </td>
                </tr>
                );
              })}
            </tbody>

            {campaigns.length > 0 && (
              <tfoot>
                <tr className="border-t border-white/10 bg-white/[0.02]">
                  <td className="px-4 py-4 text-xs font-bold text-os-muted uppercase">
                    รวม {campaigns.length} campaign
                  </td>
                  <td className="px-3 py-4 text-right font-bold text-os-lime text-sm">{thb(campaignKpis.totalSpend)}</td>
                  <td className="px-3 py-4 text-right font-bold text-os-text text-sm">{num(campaignKpis.totalInbox)}</td>
                  <td className="px-3 py-4 text-right font-medium text-os-text/80 text-[11px]">avg {thb(campaignKpis.avgCPI)}</td>
                  <td className="px-3 py-4 text-right font-bold text-os-text text-sm">
                    <div>{num(campaignKpis.totalLeads)} <span className="text-[10px] font-medium text-emerald-300">ลีด</span></div>
                    {campaignKpis.totalInbox - campaignKpis.leadInbox > 0 && <div className="mt-0.5 text-[10px] font-medium text-amber-300 whitespace-nowrap">แยก: แชท Meta {num(campaignKpis.totalInbox - campaignKpis.leadInbox)} (ไม่ใช่ลีด)</div>}
                  </td>
                  <td className="px-3 py-4 text-right font-medium text-os-text/80 text-[11px]">{campaignKpis.totalLeads > 0 ? `avg ${thb(campaignKpis.avgCPL)}` : "—"}</td>
                  <td className="px-3 py-4 text-right font-bold">
                    <span className={`px-2 py-1 rounded-lg text-xs ${campaignKpis.ratio >= 20 ? "bg-os-lime/10 text-os-lime" : campaignKpis.ratio >= 10 ? "bg-amber-500/10 text-amber-400" : "bg-red-500/10 text-red-400"}`}>
                      {campaignKpis.leadInbox > 0 ? pct(campaignKpis.ratio) : "—"}
                    </span>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}

      {/* ── Performance by Service ── */}
      {view === 'service' && globalAdContent.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.02]">
              <tr className="border-b border-white/10">
                  <th className="px-1 sm:px-3 py-2 text-left text-[10px] font-bold text-os-muted uppercase tracking-wider max-w-[100px] sm:max-w-[200px]">Service</th>
                  {([
                    ['spend', 'Spend'], ['inbox', 'Inbox'], ['cpi', 'CPI'],
                    ['leads', 'ลีด'], ['cpl', '฿/ลีด'], ['convRate', 'ลีด/แชท'],
                  ] as [keyof GlobalAdItem, string][]).map(([k, label]) => (
                    <th key={k}
                      onClick={() => setSvcSort(prev => ({ key: k, dir: prev.key === k && prev.dir === 'desc' ? 'asc' : 'desc' }))}
                      className="px-1 sm:px-2 py-2 text-[9px] sm:text-[10px] font-bold text-os-muted uppercase tracking-wider text-right whitespace-nowrap cursor-pointer hover:text-os-lime select-none transition-colors">
                      <div className="flex items-center justify-end gap-0.5">
                        {label}
                        {svcSort.key === k
                          ? (svcSort.dir === 'desc' ? <ChevronDown size={10} className="text-os-lime" /> : <ChevronUp size={10} className="text-os-lime" />)
                          : <ChevronDown size={10} className="opacity-15" />}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const sorted = [...globalAdContent]
                    .filter(a => !serviceFilter || a.adName === serviceFilter)
                    .sort((a, b) => {
                      const av = (a[svcSort.key] as number) ?? 0;
                      const bv = (b[svcSort.key] as number) ?? 0;
                      return svcSort.dir === 'desc' ? bv - av : av - bv;
                    });
                  const avgSpend = sorted.reduce((s, a) => s + a.spend, 0) / (sorted.length || 1);
                  const avgInbox = sorted.reduce((s, a) => s + a.inbox, 0) / (sorted.length || 1);
                  const lt = sumLeadFields(sorted);
                  const avgLeads = lt.leads / (sorted.filter(a => a.leads > 0 || a.leadSpend > 0).length || 1);
                  const overallCPI = sorted.reduce((s, a) => s + a.inbox, 0) > 0 ? sorted.reduce((s, a) => s + a.spend, 0) / sorted.reduce((s, a) => s + a.inbox, 0) : 0;
                  const overallCPL = lt.leads > 0 ? lt.leadSpend / lt.leads : 0;
                  const overallRatio = lt.leadInbox > 0 ? (lt.leads / lt.leadInbox) * 100 : 0;

                  const good = "text-os-lime font-bold";
                  const bad  = "text-red-400 font-bold ring-1 ring-red-500/40 rounded px-1.5 py-0.5 bg-red-500/10";
                  const base = "text-os-text/80 font-medium";

                  return sorted.map((svc, i) => {
                    const spendGood = svc.spend > 0 && svc.spend < avgSpend * 0.85;
                    const spendBad  = svc.spend > avgSpend * 1.15;
                    const inboxGood = svc.inbox > avgInbox * 1.15;
                    const inboxBad  = svc.inbox > 0 && svc.inbox < avgInbox * 0.85;
                    const cpiGood   = svc.cpi > 0 && svc.cpi < overallCPI * 0.85;
                    const cpiBad    = svc.cpi > overallCPI * 1.15;
                    const leadGood  = svc.leads > avgLeads * 1.15;
                    const leadBad   = svc.leads > 0 && svc.leads < avgLeads * 0.85;
                    const svcCpl    = svc.leads > 0 ? svc.leadSpend / svc.leads : 0;
                    const cplGood   = svcCpl > 0 && svcCpl < overallCPL * 0.85;
                    const cplBad    = svcCpl > overallCPL * 1.15;
                    const ratioVal  = svc.leadInbox > 0 ? (svc.leads / svc.leadInbox) * 100 : 0;
                    const noPancake = rowLeadKind(svc) === "meta";
                    const mixed = rowLeadKind(svc) === "mixed";
                    const ratioGood = ratioVal > overallRatio * 1.15;
                    const ratioBad  = ratioVal > 0 && ratioVal < overallRatio * 0.85;

                    return (
                    <tr key={svc.adName + i} className="border-b border-white/[0.06] hover:bg-white/5 transition-colors group">
                      <td className="px-1 sm:px-2 py-2">
                        <p className="font-semibold text-os-text text-[10px] sm:text-[11px] truncate max-w-[140px] sm:max-w-[280px] group-hover:text-os-lime transition-colors" title={svc.adName}>{svc.adName}</p>
                      </td>
                      <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]"><span className={spendGood ? good : spendBad ? bad : base}>{thb(svc.spend)}</span></td>
                      <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]"><span className={inboxGood ? good : inboxBad ? bad : base}>{num(svc.inbox)}</span></td>
                      <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]"><span className={cpiGood ? good : cpiBad ? bad : base}>{thb(svc.cpi)}</span></td>
                      <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">{noPancake ? <LeadCell row={svc} /> : <span className={leadGood ? good : leadBad ? bad : base}>{svc.leads || "—"}{mixed && <span className="text-[10px] font-bold text-amber-300">*</span>}</span>}</td>
                      <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">{noPancake ? <CplCell row={svc} /> : <span className={cplGood ? good : cplBad ? bad : base}>{svc.leads > 0 ? thb(svcCpl) : "—"}</span>}</td>
                      <td className="px-1 sm:px-2 py-2 text-right whitespace-nowrap text-[10px] sm:text-[11px]">
                        <span className={svc.leadInbox > 0 ? (ratioGood ? good : ratioBad ? bad : base) : "text-os-muted/30"}>
                          {svc.leadInbox > 0 ? pct(ratioVal) : "—"}
                        </span>
                      </td>
                    </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
            <MixedRowFootnote />
          </div>
      )}

      {/* ── Performance by Content (grouped by service, Top 3 each) ── */}
      {view === 'content' && globalAdByContent.length > 0 && (
          <div className="overflow-x-auto">
            <div className="flex items-center gap-4 justify-end px-4 py-2 border-b border-white/[0.06] bg-white/[0.02]">
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-os-muted">Zoom:</span>
                <div className="flex bg-os-bg rounded ring-1 ring-white/[0.06] p-0.5">
                  {(['x1', 'x1.5', 'x2'] as const).map(z => (
                    <button key={z} onClick={() => setContentZoom(z)} className={`px-2 py-0.5 text-[10px] rounded transition-all ${contentZoom === z ? 'bg-white/10 text-os-text font-bold' : 'text-os-muted hover:text-os-text'}`}>{z}</button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-[9px] text-os-muted mr-1">Sort Content:</span>
                {(['spend', 'inbox', 'cpi', 'leads'] as const).map(k => (
                  <button key={k}
                    onClick={() => setSvcSort(prev => ({ key: k, dir: prev.key === k && prev.dir === 'desc' ? 'asc' : 'desc' }))}
                    className={`px-2 py-1 rounded text-[10px] font-medium transition-all ${
                      svcSort.key === k
                        ? 'bg-os-lime/20 text-os-lime'
                        : 'text-os-muted hover:text-os-text hover:bg-white/5'
                    }`}>
                    {k === 'spend' ? 'Spent' : k === 'inbox' ? 'Inbox' : k === 'cpi' ? 'CPI' : 'ลีด'}
                    {svcSort.key === k && (svcSort.dir === 'desc' ? ' ↓' : ' ↑')}
                  </button>
                ))}
              </div>
            </div>
            
            <table className="w-full text-sm">
              <thead className="bg-white/[0.02]">
                <tr className="border-b border-white/10">
                    <th className="px-4 py-2 w-14"></th>
                    <th className="px-2 py-2 text-left text-[10px] font-bold text-os-muted uppercase tracking-wider min-w-[140px]">Content</th>
                    <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase tracking-wider">Spent</th>
                    <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase tracking-wider">Inbox</th>
                    <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase tracking-wider">CPI</th>
                    <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase tracking-wider">ลีด</th>
                    <th className="px-2 py-2 text-right text-[10px] font-bold text-os-muted uppercase tracking-wider">ลีด/แชท</th>
                  </tr>
                </thead>
                <tbody>
          {(serviceFilter ? [serviceFilter] : serviceNames)
            .filter(svcName => {
              if (!search) return true;
              const q = search.toLowerCase();
              const items = contentByService.get(svcName) ?? [];
              return svcName.toLowerCase().includes(q) || items.some(ad => (ad.pageNames ?? []).some(p => p.toLowerCase().includes(q)));
            })
            .map(svcName => {
            let items = contentByService.get(svcName) ?? [];
            if (search) {
              const q = search.toLowerCase();
              if (!svcName.toLowerCase().includes(q)) {
                items = items.filter(ad => (ad.pageNames ?? []).some(p => p.toLowerCase().includes(q)));
              }
            }
            if (items.length === 0) return null;
            const isExpanded = expandedServices.has(svcName);
            const displayItems = isExpanded ? items : items.slice(0, 3);
            const svcTotal = items.reduce((s, a) => s + a.spend, 0);
            const svcInbox = items.reduce((s, a) => s + a.inbox, 0);

            return (
              <Fragment key={svcName}>
                {/* Service group header row */}
                <tr className="bg-white/[0.02] border-b border-white/[0.06]">
                  <td colSpan={7} className="px-4 py-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-os-text px-2 py-0.5 rounded-md bg-os-violet/15 border border-os-violet/20">{svcName}</span>
                        <span className="text-[10px] text-os-muted">{items.length} contents · <span className="text-os-lime">{thb(svcTotal)}</span> · <span className="text-os-text">{num(svcInbox)}</span> ib</span>
                      </div>
                      {items.length > 3 && (
                        <button
                          onClick={() => {
                            const next = new Set(expandedServices);
                            isExpanded ? next.delete(svcName) : next.add(svcName);
                            setExpandedServices(next);
                          }}
                          className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 text-[10px] text-os-muted hover:text-os-text transition-colors flex items-center gap-0.5">
                          {isExpanded ? (<><ChevronUp size={11} /> ซ่อน</>) : (<><ChevronDown size={11} /> ดูทั้งหมด ({items.length})</>)}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {/* Content data rows */}
                {(() => {
                  const zc = {
                    'x1': {
                      imgC: 'w-12 h-12 rounded-xl', tdW: 'w-14 px-4 py-2',
                      tag: 'text-[9px] px-1.5 py-0.5 rounded-md', tagT: 'text-[10px]',
                      bdT: 'text-[10px]', bdW: [280, 45, 28, 55, 28], bdG: '6px',
                      mT: 'text-sm', cT: 'text-xs', cTag: 'text-[10px] px-2 py-1 rounded-md', ic: 14
                    },
                    'x1.5': {
                      imgC: 'w-16 h-16 rounded-xl', tdW: 'w-20 px-4 py-2',
                      tag: 'text-[11px] px-2 py-0.5 rounded-md', tagT: 'text-[12px]',
                      bdT: 'text-[12px]', bdW: [340, 60, 36, 70, 36], bdG: '8px',
                      mT: 'text-base', cT: 'text-sm', cTag: 'text-[12px] px-2 py-1 rounded-md', ic: 18
                    },
                    'x2': {
                      imgC: 'w-24 h-24 rounded-2xl', tdW: 'w-28 px-4 py-2',
                      tag: 'text-[14px] px-2 py-1 rounded-lg', tagT: 'text-[16px]',
                      bdT: 'text-[16px]', bdW: [450, 80, 50, 100, 50], bdG: '12px',
                      mT: 'text-xl', cT: 'text-lg', cTag: 'text-[16px] px-3 py-1.5 rounded-lg', ic: 24
                    }
                  }[contentZoom];
                  
                  return displayItems.map((ad, i) => (
                    <tr key={`${svcName}-${i}`} className="border-b border-white/[0.06] hover:bg-white/5 transition-colors group/row">
                      <td className={zc.tdW}>
                        <div
                          onClick={() => ad.thumbnailUrl && setLightbox({ url: ad.thumbnailUrl, name: ad.adName, spend: ad.spend, inbox: ad.inbox, cpi: ad.cpi, mediaType: ad.mediaType, pageNames: ad.pageNames })}
                          className={`${zc.imgC} bg-white/[0.02] ring-1 ring-white/[0.06] overflow-hidden flex items-center justify-center group/thumb relative ${
                            ad.thumbnailUrl ? "cursor-pointer hover:border-os-lime/50 hover:shadow-os-lime/20" : ""
                          }`}>
                          {ad.thumbnailUrl ? (
                            <>
                              <img src={ad.thumbnailUrl} alt="" loading={isExporting ? "eager" : "lazy"} decoding="async" className="w-full h-full object-cover peer"
                                onError={(e) => {
                                  e.currentTarget.style.display = "none";
                                  const fb = e.currentTarget.parentElement?.querySelector('[data-fallback]');
                                  if (fb) (fb as HTMLElement).style.display = "flex";
                                }} />
                              <div data-fallback style={{ display: "none" }} className="absolute inset-0 items-center justify-center">
                                <Image size={zc.ic} className="text-os-muted/40" />
                              </div>
                              <div className="absolute inset-0 bg-black/0 group-hover/thumb:bg-black/40 transition-all flex items-center justify-center">
                                <ZoomIn size={zc.ic} className="text-os-text opacity-0 group-hover/thumb:opacity-100 transition-opacity drop-" />
                              </div>
                              {ad.mediaType === "video" && (
                                <div className="absolute bottom-1 right-1 bg-black/70 backdrop-blur-sm rounded px-1 py-0.5">
                                  <Play size={zc.ic === 14 ? 8 : zc.ic === 18 ? 10 : 12} className="text-os-text fill-white" />
                                </div>
                              )}
                            </>
                          ) : (
                            <Image size={zc.ic} className="text-os-muted/20" />
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-3">
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center gap-2">
                            {ad.mediaType && (
                              <span className={`${zc.tag} font-bold ${
                                ad.mediaType === "video" ? "bg-cyan-500/15 text-os-text" : "bg-indigo-500/15 text-os-text"
                              }`}>{ad.mediaType === "video" ? "VDO" : "IMG"}</span>
                            )}
                            <span className={`${zc.tagT} px-2 py-1 rounded-lg bg-white/5 text-os-muted`}>{ad.adCount} ads</span>
                            {(ad.pageBreakdown ?? []).length > 1 && (
                              <span className={`${zc.tag} bg-os-lime/10 text-os-lime border border-os-lime/20`}>{ad.pageBreakdown!.length} เพจ</span>
                            )}
                          </div>
                          {/* Per-page breakdown */}
                          {(ad.pageBreakdown ?? []).map((pg, pi) => (
                            <div key={pi} className={`${zc.bdT} flex items-center bg-white/[0.02] px-3 py-2 rounded-lg w-fit ring-1 ring-white/[0.06]`} style={{ gap: zc.bdG }}>
                              <span className="text-os-muted/80 font-medium whitespace-normal break-words" style={{ width: zc.bdW[0], flexShrink: 0 }} title={pg.pageName}>{pg.pageName}</span>
                              <span className="text-os-text/90 font-bold tabular-nums" style={{ width: zc.bdW[1], textAlign: "right", flexShrink: 0 }}>{thb(pg.spend)}</span>
                              <span className="text-os-text/90 font-bold tabular-nums" style={{ width: zc.bdW[2], textAlign: "right", flexShrink: 0 }}>{num(pg.inbox)}<span className="text-[0.75em] ml-1 opacity-60">ib</span></span>
                              <span className="text-os-text/80 font-medium tabular-nums" style={{ width: zc.bdW[3], textAlign: "right", flexShrink: 0 }}><span className="text-[0.75em] opacity-60 mr-1">CPI</span>{pg.inbox > 0 ? thb(pg.spend / pg.inbox) : "—"}</span>
                              <span className="text-os-text/90 font-bold tabular-nums" style={{ width: zc.bdW[4], textAlign: "right", flexShrink: 0 }}>{sourceOf(pg.pageId) === "pancake" ? <>{pg.leads}<span className="text-[0.75em] ml-1 opacity-60">ลีด</span></> : <span className="text-amber-300/90" title="เพจนี้ไม่มี Pancake: ไม่มีตัวเลขลีด">ไม่มีลีด</span>}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className={`px-3 py-3 text-right font-bold text-os-text whitespace-nowrap ${zc.mT}`}>{thb(ad.spend)}</td>
                      <td className={`px-3 py-3 text-right font-bold text-os-text whitespace-nowrap ${zc.mT}`}>{ad.inbox}</td>
                      <td className={`px-3 py-3 text-right font-medium text-os-text/80 whitespace-nowrap ${zc.cT}`}>{thb(ad.cpi)}</td>
                      <td className={`px-3 py-3 text-right font-bold text-os-text whitespace-nowrap ${zc.mT}`}><LeadCell row={ad} /></td>
                      <td className={`px-3 py-3 text-right whitespace-nowrap ${zc.cT}`}>
                        {ad.leadInbox > 0 && rowLeadKind(ad) !== "meta" ? (
                          <span className={`${zc.cTag} bg-os-lime/10 text-os-lime font-bold border border-os-lime/20`}>{pct((ad.leads / ad.leadInbox) * 100)}</span>
                        ) : <span className="text-os-muted/30">—</span>}
                      </td>
                    </tr>
                  ));
                })()}
              </Fragment>
            );
          })}
              </tbody>
            </table>
            <MixedRowFootnote />
          </div>
      )}

      </div>
      )}
      </div>{/* End Main Content Area */}

      {/* ── Lightbox Modal ── */}
      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={() => setLightbox(null)}>
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" />
          <div className="relative z-10 max-w-3xl w-full mx-4 animate-fade-in" onClick={e => e.stopPropagation()}>
            <button onClick={() => setLightbox(null)}
              className="absolute -top-12 right-0 flex items-center gap-1.5 text-os-muted hover:text-os-text transition-colors text-sm">
              <X size={16} /> ปิด
            </button>
            <div className="rounded-2xl overflow-hidden border border-border/30 shadow-black/50">
              <img src={lightbox.url} alt={lightbox.name} className="w-full h-auto max-h-[80vh] object-contain bg-os-bg" />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3 px-1">
              {lightbox.mediaType && (
                <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                  lightbox.mediaType === "video"
                    ? "bg-os-violet/20 text-os-violet border border-os-violet/30"
                    : "bg-blue-500/20 text-blue-300 border border-white/[0.06]"
                }`}>
                  {lightbox.mediaType === "video" ? "🎬 Video" : "📷 Image"}
                </span>
              )}
              <p className="text-sm font-semibold text-os-text truncate flex-1" title={lightbox.name}>{lightbox.name}</p>
              <span className="text-xs text-os-lime font-bold">{thb(lightbox.spend)}</span>
              <span className="text-xs text-os-text">Inbox: {lightbox.inbox}</span>
              <span className="text-xs text-os-muted">CPI: {thb(lightbox.cpi)}</span>
              {(lightbox.pageNames ?? []).length > 0 && (
                <span className="text-xs text-os-muted">เพจ: {(lightbox.pageNames ?? []).join(", ")}</span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
