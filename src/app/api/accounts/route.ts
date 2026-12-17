import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { AuthenticationError, getPageAccessForCurrentUser } from "@/lib/server/allowed-pages";
import { requireAdmin } from "@/lib/server/require-admin";
import { fastChecks, statusOf, STATUS_RULES, type FastCheck } from "@/lib/page-status";

// ── GET /api/accounts ────────────────────────────────────────────────────────
// Health of every page we run ads for: yesterday's spend / chats / cost per chat,
// and the last 28 days against the 28 before. Status rules live in
// src/lib/page-status.ts (last 3 days and yesterday vs the 7 days before;
// the 28-day trend is a slow signal that alone only makes a page yellow).

export const dynamic = "force-dynamic";

const bkkDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => bkkDate(new Date(Date.parse(`${ymd}T00:00:00+07:00`) + n * 86400_000));

export type AccountStatus = "red" | "yellow" | "green" | "off";
export interface AccountRow {
  pageId: string; pageName: string; owner: string;
  status: AccountStatus; flags: [boolean, boolean, boolean, boolean]; isNew: boolean;
  fast: FastCheck;                     // numbers behind flags 1–3
  ySpend: number; yInbox: number; yCpi: number | null;
  inbox28: number; inboxPrev: number; inboxPct: number | null;
  spend28: number; leads28: number; leadsPrev: number;
  yLeads: number; yCpl: number | null;
  leadSrc: "pancake" | "meta";         // 28-day leads: Pancake ad chats where the customer gave a phone or booked (when the page syncs), else Meta. Yesterday is always Meta.
  weeks: number[];                     // chats per day, 4 weeks oldest → newest
  cpiPrev: number | null; cpiLast: number | null; cpiPct: number | null;
  daily: { inbox: number; spend: number }[]; // 28 days, oldest → newest
}

export async function GET() {
  let allowedPages: string[] | null;
  try {
    ({ allowedPages } = await getPageAccessForCurrentUser());
  } catch (err) {
    if (err instanceof AuthenticationError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw err;
  }
  if (allowedPages && allowedPages.length === 0) return NextResponse.json({ error: "No accessible pages" }, { status: 403 });
  const pageAnd = allowedPages ? Prisma.sql`AND "pageId" IN (${Prisma.join(allowedPages)})` : Prisma.empty;

  const end = addDays(bkkDate(new Date()), -1);   // yesterday = last full day
  const start = addDays(end, -27);
  const prevStart = addDays(end, -55);
  const days = Array.from({ length: 28 }, (_, i) => addDays(start, i));

  const [rows, names, owners, admin, pcRows, syncStates] = await Promise.all([
    prisma.$queryRaw<{ pageId: string; pageName: string; date: string; spend: number; inbox: number; leads: number }[]>(Prisma.sql`
      SELECT "pageId", MAX("pageName") AS "pageName", date,
        SUM(spend)::float AS spend, SUM(inbox)::float AS inbox, SUM(leads)::float AS leads
      FROM "AdsMetricDaily"
      WHERE date BETWEEN ${prevStart} AND ${end} AND "pageId" <> '' ${pageAnd}
      GROUP BY "pageId", date
    `),
    prisma.pageNameCache.findMany(),
    prisma.pageOwner.findMany(),
    requireAdmin(),
    prisma.$queryRaw<{ pageId: string; date: string; leads: number }[]>(Prisma.sql`
      SELECT "pageId", date, COUNT(*) FILTER (WHERE "phoneGiven" OR closed)::float AS leads
      FROM "ChatEpisode"
      WHERE date BETWEEN ${prevStart} AND ${end} AND "adId" <> '' ${pageAnd}
      GROUP BY "pageId", date
    `),
    prisma.chatSyncState.findMany({ select: { pageId: true, lastError: true } }),
  ]);
  // Pancake leads only for pages whose chats are pulled without error.
  const pcOk = new Set(syncStates.filter(s => !s.lastError).map(s => s.pageId));
  const pcLeads = new Map<string, Map<string, number>>();
  for (const r of pcRows) {
    if (!pcOk.has(r.pageId)) continue;
    if (!pcLeads.has(r.pageId)) pcLeads.set(r.pageId, new Map());
    pcLeads.get(r.pageId)!.set(r.date, r.leads);
  }
  const ownerOf = new Map(owners.map(o => [o.pageId, o.owner]));

  const nameOf = new Map(names.map(n => [n.pageId, n.pageName]));
  const byPage = new Map<string, { name: string; cur: Map<string, { spend: number; inbox: number; leads: number }>; prevInbox: number; prevLeads: number }>();
  for (const r of rows) {
    let p = byPage.get(r.pageId);
    if (!p) { p = { name: nameOf.get(r.pageId) || r.pageName || r.pageId, cur: new Map(), prevInbox: 0, prevLeads: 0 }; byPage.set(r.pageId, p); }
    if (r.date >= start) p.cur.set(r.date, { spend: r.spend, inbox: r.inbox, leads: r.leads });
    else { p.prevInbox += r.inbox; p.prevLeads += r.leads; }
  }

  const accounts: AccountRow[] = [];
  for (const [pageId, p] of byPage) {
    const daily = days.map(d => ({ inbox: p.cur.get(d)?.inbox ?? 0, spend: p.cur.get(d)?.spend ?? 0 }));
    const sum = (a: number, b: number, k: "inbox" | "spend") => daily.slice(a, b).reduce((s, x) => s + x[k], 0);
    const inbox28 = sum(0, 28, "inbox"), spend28 = sum(0, 28, "spend");
    if (spend28 === 0 && p.prevInbox === 0) continue;
    const pc = pcLeads.get(pageId);
    const leadSrc: "pancake" | "meta" = pc ? "pancake" : "meta";
    const leadOn = (d: string) => (pc ? pc.get(d) ?? 0 : p.cur.get(d)?.leads ?? 0);
    const leads28 = days.reduce((s, d) => s + leadOn(d), 0);
    const leadsPrev = pc ? [...pc].filter(([d]) => d < start).reduce((s, [, n]) => s + n, 0) : p.prevLeads;
    // Yesterday from Meta: a Pancake chat often gives its phone a day or two
    // later, so yesterday's Pancake count is still growing in the morning.
    const yLeads = p.cur.get(end)?.leads ?? 0;
    const weeks = [0, 1, 2, 3].map(w => sum(w * 7, w * 7 + 7, "inbox") / 7);
    const i3 = sum(0, 21, "inbox"), s3 = sum(0, 21, "spend");
    const i1 = sum(21, 28, "inbox"), s1 = sum(21, 28, "spend");
    const cpiPrev = i3 > 0 ? s3 / i3 : null, cpiLast = i1 > 0 ? s1 / i1 : null;
    const cpiPct = cpiPrev && cpiLast ? (cpiLast / cpiPrev - 1) * 100 : null;
    const isNew = p.prevInbox === 0;
    const inboxPct = isNew ? null : (inbox28 / p.prevInbox - 1) * 100;
    const fast = fastChecks(daily);
    const slow = inboxPct != null && inboxPct <= -STATUS_RULES.slowDrop28d;
    const flags: [boolean, boolean, boolean, boolean] = [...fast.flags, slow];
    const y = daily[27];
    accounts.push({
      pageId, pageName: p.name, owner: ownerOf.get(pageId) ?? "",
      status: statusOf(fast.flags, slow, spend28),
      flags, fast, isNew,
      ySpend: y.spend, yInbox: y.inbox, yCpi: y.inbox > 0 ? y.spend / y.inbox : null,
      inbox28, inboxPrev: p.prevInbox, inboxPct, spend28, leads28, leadsPrev,
      yLeads, yCpl: yLeads > 0 ? y.spend / yLeads : null, leadSrc,
      weeks, cpiPrev, cpiLast, cpiPct, daily,
    });
  }
  const order: Record<AccountStatus, number> = { red: 0, yellow: 1, green: 2, off: 3 };
  accounts.sort((a, b) => order[a.status] - order[b.status] || (a.inboxPct ?? 999) - (b.inboxPct ?? 999));

  return NextResponse.json({ end, start, prevStart, days, accounts, canEditOwners: !!admin });
}
