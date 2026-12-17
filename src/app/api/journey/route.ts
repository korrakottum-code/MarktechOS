import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { AuthenticationError, getPageAccessForCurrentUser } from "@/lib/server/allowed-pages";

// ── GET /api/journey?since=&until=&pages=a,b&owner=&source=ad|organic&ad= ──────
// Customer journeys across every page, from Pancake chat episodes (ChatEpisode).
// One customer = one Pancake conversation (convHash) on one page. A customer is
// counted in the range when their FIRST episode starts in it; what happened
// afterwards (returns, closes) is counted up to today, even past `until`.
// owner: only pages that person looks after. source / ad: how the FIRST chat
// started (from any ad, on their own, or from one ad).

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface JourneyStats {
  customers: number;
  fromAd: number;
  adFirstClosed: number;      // came from an ad, closed in the first chat
  noAdFirstClosed: number;    // came on their own, closed in the first chat
  repeatAfterClose: number;   // closed in the first chat, then came back again
  returned: number;           // not closed in the first chat, came back later
  closedLater: number;        // ...and closed in a later chat
  gone: number;               // one chat, never closed
  goneWithPhone: number;      // ...but gave a phone number (lead left pending)
  closed: number;             // closed at any point
  queues: number;
  phone: number;
  // time from first message to first close
  t15m: number; t1h: number; t6h: number; t1d: number; t3d: number; t7d: number; tMore: number;
  // number of chats (touches) per customer, and how many of them closed
  touches1: number; touches2: number; touches3: number;
  closed1: number; closed2: number; closed3: number;
  medianHoursToClose: number | null;
}

const KEYS = [
  "customers", "fromAd", "adFirstClosed", "noAdFirstClosed", "repeatAfterClose", "returned", "closedLater",
  "gone", "goneWithPhone", "closed", "queues", "phone", "t15m", "t1h", "t6h", "t1d", "t3d", "t7d", "tMore",
  "touches1", "touches2", "touches3", "closed1", "closed2", "closed3",
] as const;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const since = sp.get("since") ?? "";
  const until = sp.get("until") ?? "";
  if (!DATE_RE.test(since) || !DATE_RE.test(until) || since > until) {
    return NextResponse.json({ error: "Invalid since/until" }, { status: 400 });
  }
  const requested = (sp.get("pages") ?? "").split(",").filter(Boolean);
  const owner = (sp.get("owner") ?? "").trim();
  const source = sp.get("source") ?? "";
  const ad = sp.get("ad") ?? "";

  let allowedPages: string[] | null;
  try {
    ({ allowedPages } = await getPageAccessForCurrentUser());
  } catch (err) {
    if (err instanceof AuthenticationError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw err;
  }
  let pageFilter = requested.length
    ? (allowedPages ? requested.filter(p => allowedPages!.includes(p)) : requested)
    : allowedPages;
  if (pageFilter && pageFilter.length === 0) {
    return NextResponse.json({ error: "No accessible pages" }, { status: 403 });
  }

  // People who look after pages this user can see, for the owner menu.
  const ownerRows = await prisma.pageOwner.findMany({
    where: { owner: { not: "" }, ...(allowedPages ? { pageId: { in: allowedPages } } : {}) },
  });
  const owners = [...new Set(ownerRows.map(r => r.owner))].sort((a, b) => a.localeCompare(b, "th"));
  if (owner) {
    const mine = ownerRows.filter(r => r.owner === owner).map(r => r.pageId);
    pageFilter = pageFilter ? pageFilter.filter(p => mine.includes(p)) : mine;
  }
  const pageSql = pageFilter
    ? Prisma.sql`WHERE "pageId" IN (${pageFilter.length ? Prisma.join(pageFilter) : Prisma.sql`NULL`})`
    : Prisma.empty;
  const firstSql = ad
    ? Prisma.sql`AND (ARRAY_AGG("adId" ORDER BY "startedAt"))[1] = ${ad}`
    : source === "ad" ? Prisma.sql`AND (ARRAY_AGG("adId" <> '' ORDER BY "startedAt"))[1]`
    : source === "organic" ? Prisma.sql`AND NOT (ARRAY_AGG("adId" <> '' ORDER BY "startedAt"))[1]`
    : Prisma.empty;

  // One row per customer, limited to customers whose first chat is in the range.
  const customersCte = Prisma.sql`
    WITH c AS (
      SELECT
        "convHash",
        MIN("pageId")                                             AS page_id,
        COUNT(*)::int                                             AS touches,
        MIN("startedAt")                                          AS first_at,
        MIN("date")                                               AS first_date,
        (ARRAY_AGG("adId" <> '' ORDER BY "startedAt"))[1]         AS first_from_ad,
        (ARRAY_AGG(closed ORDER BY "startedAt"))[1]               AS first_closed,
        (ARRAY_AGG(hour ORDER BY "startedAt"))[1]                 AS first_hour,
        BOOL_OR(closed)                                           AS any_closed,
        MIN("closedAt")                                           AS first_close_at,
        BOOL_OR("phoneGiven")                                     AS phone,
        SUM(queues)::int                                          AS queues
      FROM "ChatEpisode"
      ${pageSql}
      GROUP BY "convHash"
      HAVING MIN("date") BETWEEN ${since} AND ${until} ${firstSql}
    ), d AS (
      SELECT *, GREATEST(EXTRACT(EPOCH FROM (first_close_at - first_at)) / 3600, 0) AS h FROM c
    )`;

  // Ads that started a first chat in the range (ignores the source/ad choice), for the ad menu.
  const adsPromise = prisma.$queryRaw<{ adId: string; adTitle: string; customers: number }[]>(Prisma.sql`
    WITH f AS (
      SELECT (ARRAY_AGG("adId" ORDER BY "startedAt"))[1] AS ad_id, (ARRAY_AGG("adTitle" ORDER BY "startedAt"))[1] AS ad_title
      FROM "ChatEpisode" ${pageSql}
      GROUP BY "convHash" HAVING MIN("date") BETWEEN ${since} AND ${until}
    )
    SELECT ad_id AS "adId", MAX(ad_title) AS "adTitle", COUNT(*)::int AS customers
    FROM f WHERE ad_id <> '' GROUP BY ad_id ORDER BY customers DESC LIMIT 200
  `);

  const [byPageRows, hourRows, syncStates, adRows] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      ${customersCte}
      SELECT
        page_id                                                            AS "pageId",
        COUNT(*)::int                                                      AS customers,
        COUNT(*) FILTER (WHERE first_from_ad)::int                         AS "fromAd",
        COUNT(*) FILTER (WHERE first_from_ad AND first_closed)::int        AS "adFirstClosed",
        COUNT(*) FILTER (WHERE NOT first_from_ad AND first_closed)::int    AS "noAdFirstClosed",
        COUNT(*) FILTER (WHERE first_closed AND touches > 1)::int          AS "repeatAfterClose",
        COUNT(*) FILTER (WHERE NOT first_closed AND touches > 1)::int      AS returned,
        COUNT(*) FILTER (WHERE NOT first_closed AND any_closed)::int       AS "closedLater",
        COUNT(*) FILTER (WHERE touches = 1 AND NOT any_closed)::int        AS gone,
        COUNT(*) FILTER (WHERE touches = 1 AND NOT any_closed AND phone)::int AS "goneWithPhone",
        COUNT(*) FILTER (WHERE any_closed)::int                            AS closed,
        COALESCE(SUM(queues), 0)::int                                      AS queues,
        COUNT(*) FILTER (WHERE phone)::int                                 AS phone,
        COUNT(*) FILTER (WHERE any_closed AND h < 0.25)::int               AS t15m,
        COUNT(*) FILTER (WHERE any_closed AND h >= 0.25 AND h < 1)::int    AS t1h,
        COUNT(*) FILTER (WHERE any_closed AND h >= 1 AND h < 6)::int       AS t6h,
        COUNT(*) FILTER (WHERE any_closed AND h >= 6 AND h < 24)::int      AS t1d,
        COUNT(*) FILTER (WHERE any_closed AND h >= 24 AND h < 72)::int     AS t3d,
        COUNT(*) FILTER (WHERE any_closed AND h >= 72 AND h < 168)::int    AS t7d,
        COUNT(*) FILTER (WHERE any_closed AND h >= 168)::int               AS "tMore",
        COUNT(*) FILTER (WHERE touches = 1)::int                           AS touches1,
        COUNT(*) FILTER (WHERE touches = 2)::int                           AS touches2,
        COUNT(*) FILTER (WHERE touches >= 3)::int                          AS touches3,
        COUNT(*) FILTER (WHERE touches = 1 AND any_closed)::int            AS closed1,
        COUNT(*) FILTER (WHERE touches = 2 AND any_closed)::int            AS closed2,
        COUNT(*) FILTER (WHERE touches >= 3 AND any_closed)::int           AS closed3,
        PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY h) FILTER (WHERE any_closed) AS "medianHoursToClose"
      FROM d
      GROUP BY page_id
    `),
    prisma.$queryRaw<{ hour: number; customers: number; closed: number }[]>(Prisma.sql`
      ${customersCte}
      SELECT first_hour AS hour, COUNT(*)::int AS customers, COUNT(*) FILTER (WHERE any_closed)::int AS closed
      FROM d GROUP BY first_hour ORDER BY first_hour
    `),
    prisma.chatSyncState.findMany(pageFilter ? { where: { pageId: { in: pageFilter } } } : undefined),
    adsPromise,
  ]);

  // The overall median can't be built from per-page medians, so compute it directly.
  const [overallMedian] = await prisma.$queryRaw<{ m: number | null }[]>(Prisma.sql`
    ${customersCte}
    SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY h) FILTER (WHERE any_closed) AS m FROM d
  `);

  const pageIds = byPageRows.map(r => String(r.pageId));
  const names = pageIds.length
    ? await prisma.pageNameCache.findMany({ where: { pageId: { in: pageIds } } })
    : [];
  const nameOf = new Map(names.map(n => [n.pageId, n.pageName]));

  const toStats = (r: Record<string, unknown>): JourneyStats => {
    const s = { medianHoursToClose: r.medianHoursToClose == null ? null : Number(r.medianHoursToClose) } as JourneyStats;
    for (const k of KEYS) s[k] = Number(r[k] ?? 0);
    return s;
  };

  const byPage = byPageRows
    .map(r => ({ pageId: String(r.pageId), pageName: nameOf.get(String(r.pageId)) || String(r.pageId), ...toStats(r) }))
    .sort((a, b) => b.customers - a.customers);

  const overall = toStats({});
  for (const p of byPage) for (const k of KEYS) overall[k] += p[k];
  overall.medianHoursToClose = overallMedian?.m == null ? null : Number(overallMedian.m);

  const lastRun = syncStates.reduce<Date | null>((a, s) => (s.lastRunAt && (!a || s.lastRunAt > a) ? s.lastRunAt : a), null);
  const errors = Array.from(new Set(syncStates.map(s => s.lastError).filter(Boolean)));

  return NextResponse.json({
    range: { since, until },
    overall,
    byPage,
    owners,
    ads: adRows.map(a => ({ adId: a.adId, adTitle: a.adTitle || a.adId, customers: Number(a.customers) })),
    hours: hourRows.map(h => ({ hour: Number(h.hour), customers: Number(h.customers), closed: Number(h.closed) })),
    sync: {
      lastRunAt: lastRun?.toISOString() ?? null,
      stale: !lastRun || Date.now() - lastRun.getTime() > 24 * 3600_000,
      errors,
    },
  });
}
