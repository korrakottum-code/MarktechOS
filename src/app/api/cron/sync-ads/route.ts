import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { Prisma } from "@prisma/client";
import { createHash } from "crypto";
import sharp from "sharp";
import { requireSyncAuthorization } from "@/lib/server/sync-auth";

// Compute perceptual hash (dHash 16x16) from image buffer
// dHash compares adjacent pixel brightness — much better than aHash for similar-color images
async function computePHashFromBuffer(buffer: Buffer): Promise<string | null> {
  try {
    const W = 17, H = 16; // 17 wide to get 16 horizontal differences per row
    const pixels = await sharp(buffer)
      .resize(W, H, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer();
    // Compare adjacent horizontal pixels → 16*16 = 256 bits
    const bits: number[] = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W - 1; x++) {
        const idx = y * W + x;
        bits.push(pixels[idx] > pixels[idx + 1] ? 1 : 0);
      }
    }
    // Convert 256 bits to 64 hex chars
    let hex = '';
    for (let i = 0; i < bits.length; i += 4) {
      const nibble = (bits[i] << 3) | (bits[i+1] << 2) | (bits[i+2] << 1) | bits[i+3];
      hex += nibble.toString(16);
    }
    return 'phash:' + hex;
  } catch { return null; }
}

const API_VERSION = "v20.0";
const BASE = `https://graph.facebook.com/${API_VERSION}`;
const META_TIMEOUT_MS = 30_000;
const META_RETRY_ATTEMPTS = 3;
const SYNC_LEASE_MS = 6 * 60 * 1000;
const ACCOUNT_FETCH_CONCURRENCY = 8;
const HASH_CACHE_BATCH_SIZE = 500;
const DB_TRANSACTION_TIMEOUT_MS = 120_000;
const RECENT_WINDOW_DAYS = 7;
// "Suspiciously cheap": real CPI is ~฿50–300. An account with many chats but
// spend this low means Meta returned wrong delivery numbers without an error.
const SUSPICIOUS_MIN_INBOX = 20;
const SUSPICIOUS_MAX_CPI = 5;

// Allow up to 5 minutes for heavy sync (Vercel Pro)
export const maxDuration = 300;

async function allSettledWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = { status: "fulfilled", value: await worker(items[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function getTokens(): string[] {
  const tokens: string[] = [];
  const t1 = process.env.META_SYSTEM_USER_TOKEN;
  if (t1) tokens.push(t1);
  const t2 = process.env.META_SYSTEM_USER_TOKEN_2;
  if (t2) tokens.push(t2);
  const t3 = process.env.META_SYSTEM_USER_TOKEN_3;
  if (t3) tokens.push(t3);
  if (tokens.length === 0) throw new Error("META_SYSTEM_USER_TOKEN ยังไม่ได้ตั้งค่าใน .env.local");
  return tokens;
}

// Meta error codes for transient rate limits (app/user/page/custom). Meta
// returns these as HTTP 400, not 429, so a status-code-only check treats them
// as permanent failures and never retries — that's what silently dropped
// whole accounts' data during heavy sync periods.
const META_RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);

async function fetchMeta(url: string): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < META_RETRY_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(META_TIMEOUT_MS),
      });
      if (res.ok) return res;

      let errorCode: number | undefined;
      let errorMessage = `Meta HTTP ${res.status}`;
      try {
        const body = await res.clone().json();
        errorCode = body?.error?.code;
        if (body?.error?.message) errorMessage = body.error.message;
      } catch { /* non-JSON error body */ }

      const isRateLimited = res.status === 429 || (errorCode !== undefined && META_RATE_LIMIT_CODES.has(errorCode));
      if (!isRateLimited && res.status < 500) return res;
      lastError = new Error(errorMessage);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Meta request failed");
    }
    if (attempt < META_RETRY_ATTEMPTS - 1) {
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
  throw lastError ?? new Error("Meta request failed");
}

function normalizedStatus(status: unknown): "active" | "paused" | "ended" | "unknown" {
  switch (String(status || "").toUpperCase()) {
    case "ACTIVE": return "active";
    case "PAUSED": return "paused";
    case "DELETED":
    case "ARCHIVED":
    case "COMPLETED":
    case "ENDED": return "ended";
    default: return "unknown";
  }
}

function aggregateStatus(statuses: Set<string>): "active" | "paused" | "ended" | "unknown" {
  if (statuses.has("active")) return "active";
  if (statuses.has("paused")) return "paused";
  if (statuses.has("ended")) return "ended";
  return "unknown";
}

function actionValue(actions: any[], ...types: string[]): number {
  if (!Array.isArray(actions)) return 0;
  for (const type of types) {
    const found = actions.find((a: any) => a.action_type === type);
    if (found) return Math.round(parseFloat(found.value || "0"));
  }
  return 0;
}

// ── Korrakot-DB style: single API call per account ──────────────────────────
interface AccountInsight {
  accountId: string;
  accountName: string;
  adId: string;
  adName: string;
  campaignId: string;
  campaignName: string;
  spend: number;
  impressions: number;
  clicks: number;
  ctr: number;
  inbox: number;
  cpi: number;
  leads: number;
  cpl: number;
  likes: number;
  comments: number;
  shares: number;
  videoViews: number;
  date: string;
  status: "active" | "paused" | "ended" | "unknown";
}

async function fetchInsightsForAccount(
  accountId: string,
  accountName: string,
  since: string,
  until: string,
  token: string
): Promise<AccountInsight[]> {
  const timeRange = encodeURIComponent(JSON.stringify({ since, until }));
  const base = `${BASE}/act_${accountId}/insights?level=ad&time_increment=1&time_range=${timeRange}&limit=1000&access_token=${token}`;

  // Meta bug: for some accounts, asking for `actions` in the same request as
  // spend/impressions returns spend ≈ 0 with no error (inbox stays correct).
  // So delivery and actions are always requested separately, in two requests
  // other, and merged back by (ad_id, date). The two run in parallel so a
  // full-month, all-account sync still fits in the function time limit.
  const [delivery, actionRows] = await Promise.all([
    fetchAllInsightPages(`${base}&fields=${AD_IDENTITY_FIELDS},spend,impressions,clicks,ctr`, accountName),
    fetchAllInsightPages(`${base}&fields=${AD_IDENTITY_FIELDS},actions`, accountName),
  ]);
  const rowKey = (row: any) => `${row.ad_id ?? ""}|${row.date_start ?? ""}`;
  const merged = new Map<string, any>();
  for (const row of delivery) merged.set(rowKey(row), row);
  // An ad can have actions on a day with no delivery (a chat from yesterday's ad).
  for (const row of actionRows) merged.set(rowKey(row), { ...row, ...merged.get(rowKey(row)), actions: row.actions });

  const insights: AccountInsight[] = [];
  for (const row of merged.values()) {
    if (!row.ad_id) continue;
    const actions = row.actions ?? [];
    const spend = parseFloat(row.spend || "0");
    const impressions = parseInt(row.impressions || "0");
    const clicks = parseInt(row.clicks || "0");
    const ctr = parseFloat(row.ctr || "0");

    const inbox = actionValue(actions,
      "onsite_conversion.messaging_conversation_started_7d",
      "onsite_conversion.messaging_first_reply",
    );
    const leads = actionValue(actions,
      "lead", "onsite_conversion.lead_grouped",
      "offsite_conversion.fb_pixel_lead",
    );

    insights.push({
      accountId,
      accountName,
      adId: row.ad_id,
      adName: row.ad_name || "Untitled",
      campaignId: row.campaign_id,
      campaignName: row.campaign_name || "Untitled",
      spend,
      impressions,
      clicks,
      ctr,
      inbox,
      cpi: inbox > 0 ? spend / inbox : 0,
      leads,
      cpl: leads > 0 ? spend / leads : 0,
      likes: actionValue(actions, "like", "page_engagement"),
      comments: actionValue(actions, "comment"),
      shares: actionValue(actions, "post"),
      videoViews: actionValue(actions, "video_view"),
      date: row.date_start || since,
      // Insight rows do not include effective_status. This is filled from the
      // ad object during the creative lookup below.
      status: "unknown",
    });
  }

  return insights;
}

const AD_IDENTITY_FIELDS = "ad_id,ad_name,campaign_id,campaign_name";

async function fetchAllInsightPages(url: string, accountName: string): Promise<any[]> {
  const rows: any[] = [];
  let nextUrl: string | null = url;
  while (nextUrl) {
    const res = await fetchMeta(nextUrl);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = data?.error?.message ?? data?.error?.error_user_msg ?? `HTTP ${res.status}`;
      throw new Error(`${accountName}: ${detail}`);
    }
    if (data?.error) {
      throw new Error(`${accountName}: ${data.error.message ?? "Meta API error"}`);
    }
    rows.push(...(data?.data ?? []));
    nextUrl = data?.paging?.next || null;
  }
  return rows;
}

// ── Scrape page name from Facebook mobile (fallback when API fails) ─────────
async function scrapePageName(pageId: string): Promise<string | null> {
  try {
    const res = await fetch(`https://m.facebook.com/${pageId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(META_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`  ⚠️ scrape ${pageId}: HTTP ${res.status}`);
      return null;
    }
    const html = await res.text();
    // Try og:title first (more reliable), then <title>
    const match = html.match(/property="og:title"\s+content="([^"]+)"/)
      || html.match(/content="([^"]+)"\s+property="og:title"/)
      || html.match(/<title>([^<]+)<\/title>/);
    if (!match) {
      console.warn(`  ⚠️ scrape ${pageId}: no title/og:title found in response (${html.length} bytes)`);
      return null;
    }
    let name = match[1].trim()
      // Decode HTML entities: named, hex (&#xHH;), and decimal (&#DDD;)
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec)))
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#039;/g, "'");
    // Reject known Facebook login/error page titles
    const invalidNames = [
      "facebook", "log in to facebook", "log into facebook",
      "เข้าสู่ระบบ facebook", "เกิดข้อผิดพลาด", "page not found",
      "content not found", "ลงชื่อเข้าใช้ facebook",
    ];
    if (!name || invalidNames.includes(name.toLowerCase())) {
      console.warn(`  ⚠️ scrape ${pageId}: matched a login/error page title ("${name}") — likely blocked`);
      return null;
    }
    // Remove " | City" suffix only (keep the rest of the name)
    name = name.replace(/\s*\|\s*[^|]+$/, "").trim();
    // Re-check after stripping: "Log into Facebook | Facebook" → "Log into Facebook"
    if (!name || invalidNames.includes(name.toLowerCase())) {
      console.warn(`  ⚠️ scrape ${pageId}: matched a login/error page title after stripping suffix`);
      return null;
    }
    return name;
  } catch (err) {
    console.warn(`  ⚠️ scrape ${pageId}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

// ── Bulk Upsert helpers ─────────────────────────────────────────────────────
function escSql(v: any): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") return isFinite(v) ? String(v) : "0";
  return `'${String(v).replace(/'/g, "''")}'`;
}

// Postgres เก็บ query ที่ต่างกันที่จำนวนแถวใน VALUES แยกกันใน pg_stat_statements — batch 500 แถวทำให้มี
// รายการยาว ~75k ตัวอักษรสะสมกว่า 245 MB จน exporter ของ Supabase อ่านไม่ทัน (timeout ทุกนาที) และกิน
// IO/CPU ของเครื่อง micro batch เล็กลงทำให้ข้อความสั้นและมีรูปแบบต่างกันแค่ไม่กี่สิบแบบ
const UPSERT_BATCH_ROWS = 50;

async function bulkUpsertMetricDaily(rows: any[], client: Prisma.TransactionClient | typeof prisma = prisma) {
  if (rows.length === 0) return;
  const BATCH = UPSERT_BATCH_ROWS;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const values = batch.map(c =>
      `(${escSql(c.campaignId)},${escSql(c.date)},${escSql(c.clinicName)},${escSql(c.pageName)},${escSql(c.pageId)},${escSql(c.adAccountId)},${escSql(c.campaign)},${c.spend},${c.inbox},${c.leads},${c.cpl},${c.cpi},${c.impressions},${c.clicks},${c.ctr},${escSql(c.status)},NOW(),NOW())`
    ).join(",\n");

    await client.$executeRawUnsafe(`
      INSERT INTO "AdsMetricDaily" ("campaignId","date","clinicName","pageName","pageId","adAccountId","campaign","spend","inbox","leads","cpl","cpi","impressions","clicks","ctr","status","createdAt","updatedAt")
      VALUES ${values}
      ON CONFLICT ("campaignId","date") DO UPDATE SET
        "clinicName"=EXCLUDED."clinicName","pageName"=EXCLUDED."pageName","pageId"=EXCLUDED."pageId",
        "adAccountId"=EXCLUDED."adAccountId","campaign"=EXCLUDED."campaign",
        "spend"=EXCLUDED."spend","inbox"=EXCLUDED."inbox","leads"=EXCLUDED."leads",
        "cpl"=EXCLUDED."cpl","cpi"=EXCLUDED."cpi",
        "impressions"=EXCLUDED."impressions","clicks"=EXCLUDED."clicks","ctr"=EXCLUDED."ctr",
        "status"=EXCLUDED."status",
        "updatedAt"=NOW()
    `);
  }
}

async function bulkUpsertContentDaily(rows: any[], client: Prisma.TransactionClient | typeof prisma = prisma) {
  if (rows.length === 0) return;
  const BATCH = UPSERT_BATCH_ROWS;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const values = batch.map(r =>
      `(${escSql(r.adId)},${escSql(r.date)},${escSql(r.campaignId)},${escSql(r.adAccountId)},${escSql(r.pageId)},${escSql(r.adName)},${escSql(r.campaignName)},${escSql(r.thumbnailUrl || '')},${escSql(r.imageHash || '')},${escSql(r.perceptualHash || '')},${r.spend},${r.impressions},${r.clicks},${r.inbox},${r.leads},${r.cpi},${r.likes},${r.comments},${r.shares},${r.videoViews},${r.ctr},${escSql(r.status)},NOW(),NOW())`
    ).join(",\n");

    await client.$executeRawUnsafe(`
      INSERT INTO "AdsContentDaily" ("adId","date","campaignId","adAccountId","pageId","adName","campaignName","thumbnailUrl","imageHash","perceptualHash","spend","impressions","clicks","inbox","leads","cpi","likes","comments","shares","videoViews","ctr","status","createdAt","updatedAt")
      VALUES ${values}
      ON CONFLICT ("adId","date") DO UPDATE SET
        "campaignId"=EXCLUDED."campaignId","adAccountId"=EXCLUDED."adAccountId","pageId"=EXCLUDED."pageId",
        "adName"=EXCLUDED."adName","campaignName"=EXCLUDED."campaignName",
        "thumbnailUrl"=CASE WHEN EXCLUDED."thumbnailUrl" != '' THEN EXCLUDED."thumbnailUrl" ELSE "AdsContentDaily"."thumbnailUrl" END,
        "imageHash"=CASE WHEN EXCLUDED."imageHash" != '' THEN EXCLUDED."imageHash" ELSE "AdsContentDaily"."imageHash" END,
        "perceptualHash"=CASE WHEN EXCLUDED."perceptualHash" != '' THEN EXCLUDED."perceptualHash" ELSE "AdsContentDaily"."perceptualHash" END,
        "spend"=EXCLUDED."spend","impressions"=EXCLUDED."impressions","clicks"=EXCLUDED."clicks",
        "inbox"=EXCLUDED."inbox","leads"=EXCLUDED."leads","cpi"=EXCLUDED."cpi",
        "likes"=EXCLUDED."likes","comments"=EXCLUDED."comments","shares"=EXCLUDED."shares",
        "videoViews"=EXCLUDED."videoViews","ctr"=EXCLUDED."ctr","status"=EXCLUDED."status",
        "updatedAt"=NOW()
    `);
  }
}

// ── GET /api/cron/sync-ads ──────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const unauthorized = await requireSyncAuthorization(req);
  if (unauthorized) return unauthorized;

  if (req.nextUrl.searchParams.get("status") === "1") {
    const latest = await prisma.adsSyncRun.findFirst({ orderBy: { startedAt: "desc" } });
    const activeLock = await prisma.adsSyncLock.findUnique({ where: { key: "meta-ads" } });
    return NextResponse.json({
      latest,
      running: Boolean(activeLock && activeLock.lockedUntil > new Date()),
    });
  }

  const start = Date.now();
  const requestId = req.headers.get("x-vercel-id") || `local-${start}`;
  console.log(JSON.stringify({ event: "meta_ads_sync_started", requestId }));
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + SYNC_LEASE_MS);
  const lock = await prisma.$queryRaw<{ key: string }[]>(Prisma.sql`
    INSERT INTO "AdsSyncLock" ("key", "lockedUntil", "updatedAt")
    VALUES ('meta-ads', ${leaseUntil}, ${now})
    ON CONFLICT ("key") DO UPDATE
      SET "lockedUntil" = EXCLUDED."lockedUntil", "updatedAt" = EXCLUDED."updatedAt"
      WHERE "AdsSyncLock"."lockedUntil" < ${now}
    RETURNING "key"
  `);
  if (lock.length === 0) {
    return NextResponse.json({ error: "A Meta sync is already running" }, { status: 409 });
  }

  let syncRunId: string | null = null;
  let accountsTotal = 0;
  let accountsFailed = 0;

  try {
    const tokens = getTokens();
    console.log(`🔑 Using ${tokens.length} Meta token(s)`);

    const { searchParams } = req.nextUrl;
    const today = new Date();
    const toISO = (d: Date) => d.toISOString().slice(0, 10);

    // Default: the last RECENT_WINDOW_DAYS days. Meta's 7-day click attribution
    // keeps moving a day's numbers for about a week, so each day is re-fetched
    // daily until it settles.
    const windowStart = new Date(today.getTime() - (RECENT_WINDOW_DAYS - 1) * 86400000);
    const since = searchParams.get("since") || toISO(windowStart);
    const until = searchParams.get("until") || toISO(today);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || since > until) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
    }
    const rangeDays = Math.floor((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86400000) + 1;
    if (rangeDays > 31) return NextResponse.json({ error: "Sync range is limited to 31 days" }, { status: 400 });
    // A run the platform killed at the time limit never reaches its catch
    // block and would stay "running" forever. We hold the lock now, so any
    // run still marked running is dead.
    await prisma.adsSyncRun.updateMany({
      where: { status: "running" },
      data: { status: "failed", error: "Did not finish (likely hit the function time limit)", completedAt: new Date() },
    });
    const syncRun = await prisma.adsSyncRun.create({ data: { since, until, status: "running" } });
    syncRunId = syncRun.id;

    console.log(`📅 ${since} → ${until}`);

    // ── Pre-load caches from DB ─────────────────────────────────────────
    const existingMappings = await prisma.$queryRaw<{ campaignId: string; pageId: string }[]>(
      Prisma.sql`SELECT DISTINCT "campaignId", "pageId" FROM "AdsMetricDaily" WHERE "pageId" != ''`
    );
    const pgIdMap: Record<string, string> = {};
    for (const m of existingMappings) pgIdMap[m.campaignId] = m.pageId;
    console.log(`📦 Loaded ${existingMappings.length} cached campaign→pageId mappings`);

    const allPageNames = await prisma.pageNameCache.findMany();
    const pageNameMap = new Map<string, string>();
    // Clean up invalid page names that were scraped from login/error pages
    const invalidPageNames = [
      "facebook", "log in to facebook", "log into facebook",
      "เข้าสู่ระบบ facebook", "เกิดข้อผิดพลาด", "page not found",
      "content not found", "ลงชื่อเข้าใช้ facebook",
    ];
    const invalidCacheIds: string[] = [];
    for (const p of allPageNames) {
      if (invalidPageNames.includes(p.pageName.toLowerCase())) {
        invalidCacheIds.push(p.pageId);
      } else {
        pageNameMap.set(p.pageId, p.pageName);
      }
    }
    if (invalidCacheIds.length > 0) {
      await prisma.pageNameCache.deleteMany({ where: { pageId: { in: invalidCacheIds } } });
      console.log(`🧹 Cleaned ${invalidCacheIds.length} invalid page names from cache: ${invalidCacheIds.join(", ")}`);
    }
    console.log(`📦 Loaded ${pageNameMap.size} cached page names`);

    // ── Step 1: Get all ad accounts from ALL tokens ─────────────────────
    // Each token may have different ad accounts — deduplicate by account_id
    const accountTokenMap = new Map<string, { acc: any; token: string }>(); // account_id → { acc, token }

    await Promise.all(tokens.map(async (token, idx) => {
      try {
        let nextUrl: string | null =
          `${BASE}/me/adaccounts?fields=name,account_id,account_status&limit=100&access_token=${token}`;
        let count = 0;
        while (nextUrl) {
          const res = await fetchMeta(nextUrl);
          const json = await res.json();
          if (json.error) throw new Error(json.error.message ?? "Meta API error");
          for (const acc of (json.data ?? [])) {
            if (acc.account_status === 2) continue;
            if (!acc.name) {
              console.warn(`  ⚠️ Token ${idx + 1}: account ${acc.account_id} has no name field (status=${acc.account_status}) — will show as its raw ID`);
            }
            if (!accountTokenMap.has(acc.account_id)) accountTokenMap.set(acc.account_id, { acc, token });
            count++;
          }
          nextUrl = json.paging?.next ?? null;
        }
        console.log(`🔑 Token ${idx + 1}: ${count} accounts`);
      } catch (e: any) {
        throw new Error(`Token ${idx + 1} failed: ${e.message}`);
      }
    }));

    const discoveredAccountEntries = [...accountTokenMap.values()];
    if (discoveredAccountEntries.length === 0) throw new Error("No accessible ad accounts found");

    // Optional manual filter (?accounts=id1,id2) — used by the admin sync picker.
    // The scheduled cron never sends this param, so its behavior is unchanged.
    const accountsParam = searchParams.get("accounts");
    const allAccountEntries = accountsParam
      ? discoveredAccountEntries.filter(({ acc }) => accountsParam.split(",").includes(acc.account_id))
      : discoveredAccountEntries;
    if (allAccountEntries.length === 0) {
      throw new Error("No accessible ad accounts matched the requested `accounts` filter");
    }
    accountsTotal = allAccountEntries.length;

    console.log(`📋 Found ${allAccountEntries.length} unique ad accounts (from ${tokens.length} tokens)`);

    // ── Step 2: Fetch insights with bounded concurrency ────────────────
    // Avoid a burst of 60+ simultaneous requests, which increases Meta 429s.
    const results = await allSettledWithConcurrency(
      allAccountEntries,
      ACCOUNT_FETCH_CONCURRENCY,
      ({ acc, token }) =>
        fetchInsightsForAccount(acc.account_id, acc.name ?? acc.account_id, since, until, token),
    );

    const allInsights: AccountInsight[] = [];
    const accountSummary: any[] = [];
    const succeededAccountIds: string[] = [];

    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      const accId = allAccountEntries[i].acc.account_id;
      const accName = allAccountEntries[i].acc.name ?? accId;
      if (result.status === "fulfilled") {
        allInsights.push(...result.value);
        accountSummary.push({ name: accName, rows: result.value.length, status: "✅" });
        succeededAccountIds.push(accId);
      } else {
        console.warn(`❌ ${accName}: ${result.reason}`);
        accountSummary.push({ name: accName, rows: 0, status: "❌", error: String(result.reason) });
      }
    }
    const failedAccounts = accountSummary.filter(item => item.status === "❌");
    accountsFailed = failedAccounts.length;
    if (failedAccounts.length > 0 && failedAccounts.length === allAccountEntries.length) {
      throw new Error(`Sync aborted: all ${allAccountEntries.length} account(s) failed`);
    }
    if (failedAccounts.length > 0) {
      console.warn(`⚠️ ${failedAccounts.length}/${allAccountEntries.length} account(s) failed — continuing with successful ones`);
    }

    const fetchElapsed = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`⚡ Fetched ${allInsights.length} rows from ${allAccountEntries.length} accounts in ${fetchElapsed}s`);

    // ── Step 2.5: Fetch ad creative info (thumbnails + page_id) ─────────
    // Always fetch fresh image URLs (Meta CDN URLs expire in 1-2 days)
    const adCreativeMap = new Map<string, {
      thumbnailUrl: string; storyPageId: string; imageHash: string;
      perceptualHash: string;
      status: "active" | "paused" | "ended" | "unknown";
    }>();

    // All unique ad_ids, grouped by token
    const allAdIds = [...new Set(allInsights.map(r => r.adId))];
    console.log(`🖼️ Fetching creative info for ${allAdIds.length} ads (URLs expire, no cache)`);

    // Hashes do not expire with Meta CDN URLs. Reuse known values so recurring
    // syncs only download thumbnails for genuinely new ads.
    const cachedHashes = new Map<string, { imageHash: string; perceptualHash: string }>();
    for (let i = 0; i < allAdIds.length; i += HASH_CACHE_BATCH_SIZE) {
      const adIdBatch = allAdIds.slice(i, i + HASH_CACHE_BATCH_SIZE);
      const rows = await prisma.adsContentDaily.groupBy({
        by: ["adId"],
        where: {
          adId: { in: adIdBatch },
          OR: [{ imageHash: { not: "" } }, { perceptualHash: { not: "" } }],
        },
        _max: { imageHash: true, perceptualHash: true },
      });
      for (const row of rows) {
        cachedHashes.set(row.adId, {
          imageHash: row._max.imageHash || "",
          perceptualHash: row._max.perceptualHash || "",
        });
      }
    }
    console.log(`🧠 Reusing cached hashes for ${cachedHashes.size}/${allAdIds.length} ads`);

    if (allAdIds.length > 0) {
      // Group ad IDs by token (based on which account they belong to)
      const adIdToToken = new Map<string, string>();
      for (const row of allInsights) {
        if (!adIdToToken.has(row.adId)) {
          const entry = accountTokenMap.get(row.accountId);
          if (entry) adIdToToken.set(row.adId, entry.token);
        }
      }

      // Group by token
      const tokenGroups = new Map<string, string[]>();
      for (const [adId, token] of adIdToToken) {
        const group = tokenGroups.get(token) || [];
        group.push(adId);
        tokenGroups.set(token, group);
      }

      const BATCH_SIZE = 50;
      const CONCURRENCY = 10;

      for (const [token, adIds] of tokenGroups) {
        // Step A: Get creative IDs + story IDs from ads (nested fields ok)
        const adCreativeIds = new Map<string, {
          creativeId: string; storyPageId: string;
          status: "active" | "paused" | "ended" | "unknown";
        }>();
        const batches1: string[][] = [];
        for (let i = 0; i < adIds.length; i += BATCH_SIZE) batches1.push(adIds.slice(i, i + BATCH_SIZE));

        for (let c = 0; c < batches1.length; c += CONCURRENCY) {
          await Promise.allSettled(batches1.slice(c, c + CONCURRENCY).map(async (ids) => {
            try {
              const res = await fetchMeta(
                `${BASE}/?ids=${ids.join(",")}&fields=effective_status,creative{id,effective_object_story_id}&access_token=${token}`
              );
              if (!res.ok) return;
              const json = await res.json();
              for (const [adId, data] of Object.entries(json) as [string, any][]) {
                const creative = data.creative || {};
                let storyPageId = "";
                if (creative.effective_object_story_id) {
                  const parts = creative.effective_object_story_id.split("_");
                  if (parts.length >= 2 && /^\d+$/.test(parts[0])) storyPageId = parts[0];
                }
                if (creative.id) {
                  adCreativeIds.set(adId, {
                    creativeId: creative.id,
                    storyPageId,
                    status: normalizedStatus(data.effective_status),
                  });
                }
              }
            } catch { /* non-critical */ }
          }));
        }

        // Step B: Batch fetch creative objects with thumbnail_width=480 for HD images
        const creativeIdToAdIds = new Map<string, string[]>();
        for (const [adId, info] of adCreativeIds) {
          const list = creativeIdToAdIds.get(info.creativeId) || [];
          list.push(adId);
          creativeIdToAdIds.set(info.creativeId, list);
        }
        const uniqueCreativeIds = [...creativeIdToAdIds.keys()];
        const batches2: string[][] = [];
        for (let i = 0; i < uniqueCreativeIds.length; i += BATCH_SIZE) batches2.push(uniqueCreativeIds.slice(i, i + BATCH_SIZE));

        for (let c = 0; c < batches2.length; c += CONCURRENCY) {
          await Promise.allSettled(batches2.slice(c, c + CONCURRENCY).map(async (ids) => {
            try {
              const res = await fetchMeta(
                `${BASE}/?ids=${ids.join(",")}&fields=thumbnail_url,image_hash&thumbnail_width=480&thumbnail_height=480&access_token=${token}`
              );
              if (!res.ok) return;
              const json = await res.json();
              for (const [creativeId, data] of Object.entries(json) as [string, any][]) {
                const thumbUrl = (data as any).thumbnail_url || "";
                const imgHash = (data as any).image_hash || "";
                const relatedAdIds = creativeIdToAdIds.get(creativeId) || [];
                for (const adId of relatedAdIds) {
                  const info = adCreativeIds.get(adId);
                  const cached = cachedHashes.get(adId);
                  adCreativeMap.set(adId, {
                    thumbnailUrl: thumbUrl,
                    storyPageId: info?.storyPageId || "",
                    imageHash: imgHash || cached?.imageHash || "",
                    perceptualHash: cached?.perceptualHash || "",
                    status: info?.status || "unknown",
                  });
                }
              }
            } catch { /* non-critical */ }
          }));
        }
      }
    }
    console.log(`🖼️ Total creative info: ${adCreativeMap.size} ads`);

    // ── Step B2: Compute hash from thumbnail for ads missing imageHash ───
    // This covers boosted posts / video creatives where Meta API doesn't return image_hash
    const missingHashUrls = new Map<string, string[]>(); // url → adIds
    for (const [adId, info] of adCreativeMap) {
      if (!info.imageHash && info.thumbnailUrl) {
        const list = missingHashUrls.get(info.thumbnailUrl) || [];
        list.push(adId);
        missingHashUrls.set(info.thumbnailUrl, list);
      }
    }
    if (missingHashUrls.size > 0) {
      console.log(`🔍 Computing thumbnail hash for ${missingHashUrls.size} unique URLs without imageHash`);
      const urlBatches: [string, string[]][][] = [];
      const entries = [...missingHashUrls.entries()];
      for (let i = 0; i < entries.length; i += 20) urlBatches.push(entries.slice(i, i + 20));

      for (const batch of urlBatches) {
        await Promise.allSettled(batch.map(async ([url, adIds]) => {
          try {
            const res = await fetchMeta(url);
            if (!res.ok) return;
            const buffer = await res.arrayBuffer();
            const hash = "thumb:" + createHash("sha256").update(Buffer.from(buffer)).digest("hex").slice(0, 16);
            for (const adId of adIds) {
              const info = adCreativeMap.get(adId);
              if (info) info.imageHash = hash;
            }
          } catch { /* non-critical */ }
        }));
      }
      const afterCount = [...adCreativeMap.values()].filter(v => !!v.imageHash).length;
      console.log(`🔍 After thumbnail hashing: ${afterCount}/${adCreativeMap.size} ads have imageHash`);
    }

    // ── Step 2.5: Compute perceptual hash for ALL thumbnails ──────────────
    const pHashMap = new Map<string, string>(); // url → phash
    const allThumbUrls = new Map<string, string[]>(); // url → adIds
    for (const [adId, info] of adCreativeMap) {
      if (info.thumbnailUrl && !info.perceptualHash) {
        const list = allThumbUrls.get(info.thumbnailUrl) || [];
        list.push(adId);
        allThumbUrls.set(info.thumbnailUrl, list);
      }
    }
    if (allThumbUrls.size > 0) {
      console.log(`🧠 Computing perceptual hash for ${allThumbUrls.size} unique thumbnails`);
      const pEntries = [...allThumbUrls.entries()];
      for (let i = 0; i < pEntries.length; i += 20) {
        const batch = pEntries.slice(i, i + 20);
        await Promise.allSettled(batch.map(async ([url, adIds]) => {
          try {
            const res = await fetchMeta(url);
            if (!res.ok) return;
            const buffer = Buffer.from(await res.arrayBuffer());
            const ph = await computePHashFromBuffer(buffer);
            if (ph) {
              pHashMap.set(url, ph);
              for (const adId of adIds) {
                const info = adCreativeMap.get(adId);
                if (info) info.perceptualHash = ph;
              }
            }
          } catch { /* non-critical */ }
        }));
      }
      console.log(`🧠 Computed ${pHashMap.size}/${allThumbUrls.size} perceptual hashes`);
    }

    // Merge creative page_id into pgIdMap (for campaigns without adset page_id)
    for (const row of allInsights) {
      if (!pgIdMap[row.campaignId]) {
        const creative = adCreativeMap.get(row.adId);
        if (creative?.storyPageId) {
          pgIdMap[row.campaignId] = creative.storyPageId;
        }
      }
    }

    // ── Step 3: Build pageId map from adsets (only for NEW campaigns) ───
    const newCampaignIds = new Set<string>();
    for (const row of allInsights) {
      if (!pgIdMap[row.campaignId]) newCampaignIds.add(row.campaignId);
    }

    if (newCampaignIds.size > 0) {
      // Find which accounts have new campaigns
      const accountsWithNewAndToken = new Map<string, string>(); // accountId → token
      for (const row of allInsights) {
        if (newCampaignIds.has(row.campaignId) && !accountsWithNewAndToken.has(row.accountId)) {
          const entry = accountTokenMap.get(row.accountId);
          if (entry) accountsWithNewAndToken.set(row.accountId, entry.token);
        }
      }

      console.log(`🔍 ${newCampaignIds.size} new campaigns in ${accountsWithNewAndToken.size} accounts — fetching adsets`);

      await Promise.allSettled(
        [...accountsWithNewAndToken.entries()].map(async ([accId, accToken]) => {
          try {
            let nextUrl: string | null =
              `${BASE}/act_${accId}/adsets?fields=campaign_id,promoted_object{page_id}&limit=500&access_token=${accToken}`;
            while (nextUrl) {
              const res = await fetchMeta(nextUrl);
              if (!res.ok) throw new Error(`Meta HTTP ${res.status}`);
              const json = await res.json();
              if (json.error) throw new Error(json.error.message ?? "Meta API error");
              for (const adset of json.data ?? []) {
                if (adset.promoted_object?.page_id && !pgIdMap[adset.campaign_id]) {
                  pgIdMap[adset.campaign_id] = adset.promoted_object.page_id;
                }
              }
              nextUrl = json.paging?.next ?? null;
            }
          } catch (error) { console.warn(`Could not resolve adsets for ${accId}:`, error); }
        })
      );
    } else {
      console.log(`✅ All campaigns already have pageId cached — skipping adset fetch`);
    }

    // ── Step 4: Resolve page names (batch) ──────────────────────────────
    const uniquePageIds = [...new Set(Object.values(pgIdMap))];
    const unknownPageIds = uniquePageIds.filter(id => !pageNameMap.has(id));

    if (unknownPageIds.length > 0) {
      console.log(`📛 Step 4: resolving ${unknownPageIds.length} unknown page name(s) via Graph API: ${unknownPageIds.join(", ")}`);
      // Try each token to resolve page names (different tokens may have access to different pages)
      let remaining = [...unknownPageIds];
      for (let t = 0; t < tokens.length; t++) {
        if (remaining.length === 0) break;
        const token = tokens[t];
        try {
          const batchRes = await fetchMeta(
            `${BASE}/?ids=${remaining.join(",")}&fields=name&access_token=${token}`
          );
          if (batchRes.ok) {
            const batchData = await batchRes.json();
            const newCacheEntries: { pageId: string; pageName: string }[] = [];
            for (const id of remaining) {
              const info = batchData[id];
              if (info?.name) {
                pageNameMap.set(id, info.name);
                newCacheEntries.push({ pageId: id, pageName: info.name });
              } else if (info?.error) {
                console.warn(`  ⚠️ Token ${t + 1} can't read name for page ${id}: ${info.error.message ?? JSON.stringify(info.error)}`);
              } else {
                console.warn(`  ⚠️ Token ${t + 1}: page ${id} missing from response entirely — likely no access`);
              }
            }
            // Persist to DB
            if (newCacheEntries.length > 0) {
              const vals = newCacheEntries.map(e =>
                `(${escSql(e.pageId)},${escSql(e.pageName)},'api',NOW(),NOW())`
              ).join(",");
              try {
                await prisma.$executeRawUnsafe(`
                  INSERT INTO "PageNameCache" ("pageId","pageName","source","createdAt","updatedAt")
                  VALUES ${vals}
                  ON CONFLICT ("pageId") DO UPDATE SET "pageName"=EXCLUDED."pageName","updatedAt"=NOW()
                `);
              } catch (dbErr) {
                console.warn(`  ⚠️ Failed to persist ${newCacheEntries.length} resolved page name(s): ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
              }
            }
            console.log(`📛 Token ${t + 1}: resolved ${newCacheEntries.length}/${remaining.length} page names`);
            // Update remaining for next token
            remaining = remaining.filter(id => !pageNameMap.has(id));
          } else {
            const body = await batchRes.text().catch(() => "");
            console.warn(`  ⚠️ Token ${t + 1} page-name batch request failed: HTTP ${batchRes.status} ${body.slice(0, 300)}`);
          }
        } catch (err) {
          console.warn(`  ⚠️ Token ${t + 1} page-name batch request threw: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    // ── Step 4.2: Ask each ad account which pages it promotes ──────────
    // A page the token can't read directly (no page role) is still listed,
    // with its name, under the ad account that runs its ads.
    const unknownAfterApi = uniquePageIds.filter(id => !pageNameMap.has(id));
    if (unknownAfterApi.length > 0) {
      const want = new Set(unknownAfterApi);
      const accs = new Map<string, string>();
      for (const row of allInsights) {
        if (want.has(pgIdMap[row.campaignId]) && !accs.has(row.accountId)) {
          const entry = accountTokenMap.get(row.accountId);
          if (entry) accs.set(row.accountId, entry.token);
        }
      }
      const found: { pageId: string; pageName: string }[] = [];
      await Promise.allSettled([...accs.entries()].map(async ([accId, accToken]) => {
        const res = await fetchMeta(`${BASE}/act_${accId}/promote_pages?fields=id,name&limit=200&access_token=${accToken}`);
        if (!res.ok) return;
        const j = await res.json();
        for (const pg of (j?.data ?? []) as { id: string; name?: string }[]) {
          if (want.has(pg.id) && pg.name && !pageNameMap.has(pg.id)) {
            pageNameMap.set(pg.id, pg.name);
            found.push({ pageId: pg.id, pageName: pg.name });
          }
        }
      }));
      if (found.length > 0) {
        try {
          await prisma.$executeRawUnsafe(`
            INSERT INTO "PageNameCache" ("pageId","pageName","source","createdAt","updatedAt")
            VALUES ${found.map(e => `(${escSql(e.pageId)},${escSql(e.pageName)},'api',NOW(),NOW())`).join(",")}
            ON CONFLICT ("pageId") DO UPDATE SET "pageName"=EXCLUDED."pageName","updatedAt"=NOW()
          `);
        } catch (dbErr) {
          console.warn(`  ⚠️ Failed to persist promote_pages names: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
        }
      }
      console.log(`📛 promote_pages: resolved ${found.length}/${unknownAfterApi.length} page names`);
    }

    // ── Step 4.5: Scrape fallback for pages API couldn't resolve ─────────
    const stillUnknown = uniquePageIds.filter(id => !pageNameMap.has(id));
    if (stillUnknown.length > 0) {
      // Capped per sync to keep it fast — anything left over is retried next sync.
      // Raised from 5→15: a brief backlog (e.g. several new accounts added the
      // same day) used to take multiple sync cycles to fully drain.
      const toScrape = stillUnknown.slice(0, 15);
      console.log(`🔍 Scraping ${toScrape.length}/${stillUnknown.length} page names from Facebook: ${toScrape.join(", ")}`);
      const scrapeResults = await Promise.allSettled(
        toScrape.map(async (id) => {
          const name = await scrapePageName(id);
          if (name) {
            pageNameMap.set(id, name);
            // Persist to cache
            try {
              await prisma.$executeRawUnsafe(
                `INSERT INTO "PageNameCache" ("pageId","pageName","source","createdAt","updatedAt")
                 VALUES ($1,$2,'scrape',NOW(),NOW())
                 ON CONFLICT ("pageId") DO UPDATE SET "pageName"=$2,"source"='scrape',"updatedAt"=NOW()`,
                id, name
              );
            } catch (dbErr) {
              console.warn(`  ⚠️ Failed to persist scraped name for ${id}: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
            }
            return { id, name };
          }
          return null;
        })
      );
      const scraped = scrapeResults.filter(r => r.status === "fulfilled" && r.value).length;
      console.log(`📛 Scraped ${scraped}/${stillUnknown.length} page names`);
    }

    // ── Step 4.6: Ad preview fallback for deleted/restricted pages ────────
    // Pages that can't be resolved via API or scrape may be deleted/unpublished.
    // Their names can still be extracted from ad preview iframes.
    const previewUnknown = uniquePageIds.filter(id => !pageNameMap.has(id));
    if (previewUnknown.length > 0) {
      console.log(`🎬 Trying ad preview fallback for ${previewUnknown.length} pages...`);
      // Build pageId → adAccountId map from allInsights
      const pageToAccount = new Map<string, string>();
      for (const row of allInsights) {
        const pid = pgIdMap[row.campaignId];
        if (pid && !pageToAccount.has(pid)) {
          pageToAccount.set(pid, row.accountId);
        }
      }

      for (const pid of previewUnknown.slice(0, 15)) {
        const accountId = pageToAccount.get(pid);
        if (!accountId) {
          console.warn(`  ⚠️ preview fallback for ${pid}: no ad account mapped to this page in this sync's insights`);
          continue;
        }
        try {
          // Get one ad from the account
          const adsRes = await fetchMeta(
            `${BASE}/act_${accountId}/ads?fields=id&limit=1&access_token=${tokens[0]}`
          );
          if (!adsRes.ok) {
            console.warn(`  ⚠️ preview fallback for ${pid}: ads lookup HTTP ${adsRes.status}`);
            continue;
          }
          const adsData = await adsRes.json();
          const adId = adsData.data?.[0]?.id;
          if (!adId) {
            console.warn(`  ⚠️ preview fallback for ${pid}: account ${accountId} has no ads`);
            continue;
          }

          // Get ad preview iframe
          const prevRes = await fetchMeta(
            `${BASE}/${adId}/previews?ad_format=MOBILE_FEED_STANDARD&access_token=${tokens[0]}`
          );
          if (!prevRes.ok) {
            console.warn(`  ⚠️ preview fallback for ${pid}: preview request HTTP ${prevRes.status}`);
            continue;
          }
          const prevData = await prevRes.json();
          const iframeSrc = prevData.data?.[0]?.body?.match(/src="([^"]+)"/)?.[1]?.replace(/&amp;/g, "&");
          if (!iframeSrc) {
            console.warn(`  ⚠️ preview fallback for ${pid}: no iframe src in preview body`);
            continue;
          }

          // Fetch iframe content and extract page name
          const iframeRes = await fetch(iframeSrc, {
            headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
            signal: AbortSignal.timeout(META_TIMEOUT_MS),
          });
          if (!iframeRes.ok) {
            console.warn(`  ⚠️ preview fallback for ${pid}: iframe fetch HTTP ${iframeRes.status}`);
            continue;
          }
          const html = await iframeRes.text();
          const nameMatch = html.match(/<strong[^>]*class="[^"]*"[^>]*>([^<]+)<\/strong>/);
          if (!nameMatch) {
            console.warn(`  ⚠️ preview fallback for ${pid}: no name match in iframe HTML (${html.length} bytes)`);
          }
          if (nameMatch) {
            let name = nameMatch[1].trim()
              .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
              .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(parseInt(dec)))
              .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;/g, "'");
            if (name && name.length > 2) {
              pageNameMap.set(pid, name);
              try {
                await prisma.$executeRawUnsafe(
                  `INSERT INTO "PageNameCache" ("pageId","pageName","source","createdAt","updatedAt")
                   VALUES ($1,$2,'preview',NOW(),NOW())
                   ON CONFLICT ("pageId") DO UPDATE SET "pageName"=$2,"source"='preview',"updatedAt"=NOW()`,
                  pid, name
                );
              } catch (dbErr) {
                console.warn(`  ⚠️ Failed to persist preview-resolved name for ${pid}: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
              }
              console.log(`  ✅ ${pid} → ${name} (via ad preview)`);
            }
          }
        } catch (err) {
          console.warn(`  ⚠️ preview fallback for ${pid}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const previewResolved = previewUnknown.filter(id => pageNameMap.has(id)).length;
      console.log(`📛 Preview resolved ${previewResolved}/${previewUnknown.length} page names`);
    }

    // ── Step 4.9: Data-quality guards ─────────────────────────────────────
    const warnings: string[] = [];

    // Don't let a zero overwrite good numbers: an ad/day that already had spend
    // but now comes back with spend = 0 AND impressions = 0 is almost never real
    // (Meta does not revise delivery to zero) — it has come from Meta bugs. Keep
    // the stored delivery numbers; chats/leads still update normally.
    const zeroDeliveryKeys = new Set(
      allInsights.filter(r => r.spend === 0 && r.impressions === 0).map(r => `${r.adId}|${r.date}`),
    );
    if (zeroDeliveryKeys.size > 0) {
      const zeroAdIds = [...new Set([...zeroDeliveryKeys].map(k => k.split("|")[0]))];
      const previous = new Map<string, { spend: number; impressions: number; clicks: number; ctr: number }>();
      for (let i = 0; i < zeroAdIds.length; i += HASH_CACHE_BATCH_SIZE) {
        const stored = await prisma.adsContentDaily.findMany({
          where: { adId: { in: zeroAdIds.slice(i, i + HASH_CACHE_BATCH_SIZE) }, date: { gte: since, lte: until }, spend: { gt: 0 } },
          select: { adId: true, date: true, spend: true, impressions: true, clicks: true, ctr: true },
        });
        for (const s of stored) previous.set(`${s.adId}|${s.date}`, s);
      }
      const restored = new Set<string>();
      for (const row of allInsights) {
        const key = `${row.adId}|${row.date}`;
        const old = previous.get(key);
        if (!old || row.spend !== 0 || row.impressions !== 0 || restored.has(key)) continue;
        row.spend = old.spend;
        row.impressions = old.impressions;
        row.clicks = old.clicks;
        row.ctr = old.ctr;
        row.cpi = row.inbox > 0 ? row.spend / row.inbox : 0;
        row.cpl = row.leads > 0 ? row.spend / row.leads : 0;
        restored.add(key);
      }
      if (restored.size > 0) {
        const sample = [...restored].slice(0, 20).join(", ");
        warnings.push(`Kept previous spend for ${restored.size} ad-day(s) that Meta returned as spend=0, impressions=0: ${sample}`);
      }
    }

    // Flag accounts whose numbers look impossible (many chats, almost no spend).
    const byAccount = new Map<string, { name: string; spend: number; inbox: number }>();
    for (const row of allInsights) {
      const agg = byAccount.get(row.accountId) ?? { name: row.accountName, spend: 0, inbox: 0 };
      agg.spend += row.spend;
      agg.inbox += row.inbox;
      byAccount.set(row.accountId, agg);
    }
    for (const [accId, a] of byAccount) {
      if (a.inbox >= SUSPICIOUS_MIN_INBOX && a.spend < a.inbox * SUSPICIOUS_MAX_CPI) {
        warnings.push(`Suspicious delivery for ${a.name} (${accId}): inbox ${a.inbox} but spend ฿${a.spend.toFixed(2)}`);
      }
    }
    for (const w of warnings) console.warn(`⚠️ ${w}`);

    // ── Step 5: Aggregate campaign-level data from ad insights ───────────
    type CampaignKey = string;
    const campaignAgg = new Map<CampaignKey, {
      campaignId: string; date: string; campaignName: string;
      accountId: string; accountName: string;
      spend: number; impressions: number; clicks: number;
      inbox: number; leads: number;
      statuses: Set<string>;
    }>();

    for (const row of allInsights) {
      const key = `${row.campaignId}|${row.date}`;
      const existing = campaignAgg.get(key);
      if (existing) {
        existing.spend += row.spend;
        existing.impressions += row.impressions;
        existing.clicks += row.clicks;
        existing.inbox += row.inbox;
        existing.leads += row.leads;
        existing.statuses.add(adCreativeMap.get(row.adId)?.status ?? row.status);
      } else {
        campaignAgg.set(key, {
          campaignId: row.campaignId, date: row.date,
          campaignName: row.campaignName,
          accountId: row.accountId, accountName: row.accountName,
          spend: row.spend, impressions: row.impressions, clicks: row.clicks,
          inbox: row.inbox, leads: row.leads,
          statuses: new Set([adCreativeMap.get(row.adId)?.status ?? row.status]),
        });
      }
    }

    // ── Step 6: Bulk upsert campaign-level (AdsMetricDaily) ─────────────
    const campaignRows = [...campaignAgg.values()].map(c => {
      const pgId = pgIdMap[c.campaignId] ?? "";
      const pgName = pgId ? (pageNameMap.get(pgId) || c.accountName) : c.accountName;
      const cpi = c.inbox > 0 ? c.spend / c.inbox : 0;
      const cpl = c.leads > 0 ? c.spend / c.leads : 0;
      const ctr = c.impressions > 0 ? (c.clicks / c.impressions) * 100 : 0;
      return {
        campaignId: c.campaignId, date: c.date,
        clinicName: c.accountName, pageName: pgName, pageId: pgId,
        adAccountId: c.accountId, campaign: c.campaignName,
        spend: c.spend, inbox: c.inbox, leads: c.leads, cpi, cpl,
        impressions: c.impressions, clicks: c.clicks, ctr,
        status: aggregateStatus(c.statuses),
      };
    });

    // ── Step 7: Bulk upsert ad-level (AdsContentDaily) ──────────────────
    // Deduplicate by (adId, date) — merge metrics for same ad on same day
    const adRowMap = new Map<string, any>();
    for (const row of allInsights) {
      const key = `${row.adId}|${row.date}`;
      const pgId = pgIdMap[row.campaignId] ?? "";
      const creative = adCreativeMap.get(row.adId);
      const existing = adRowMap.get(key);
      if (existing) {
        existing.spend += row.spend; existing.impressions += row.impressions;
        existing.clicks += row.clicks; existing.inbox += row.inbox;
        existing.leads += row.leads; existing.likes += row.likes;
        existing.comments += row.comments; existing.shares += row.shares;
        existing.videoViews += row.videoViews;
        existing.cpi = existing.inbox > 0 ? existing.spend / existing.inbox : 0;
        existing.ctr = existing.impressions > 0 ? (existing.clicks / existing.impressions) * 100 : 0;
        if (!existing.pageId && pgId) existing.pageId = pgId;
        if (!existing.thumbnailUrl && creative?.thumbnailUrl) existing.thumbnailUrl = creative.thumbnailUrl;
        if (!existing.imageHash && creative?.imageHash) existing.imageHash = creative.imageHash;
        existing.statuses.add(creative?.status ?? row.status);
      } else {
        adRowMap.set(key, {
          adId: row.adId, date: row.date,
          campaignId: row.campaignId, adAccountId: row.accountId,
          pageId: pgId, adName: row.adName, campaignName: row.campaignName,
          thumbnailUrl: creative?.thumbnailUrl || "",
          imageHash: creative?.imageHash || "",
          perceptualHash: creative?.perceptualHash || "",
          spend: row.spend, impressions: row.impressions, clicks: row.clicks,
          inbox: row.inbox, leads: row.leads, cpi: row.cpi,
          likes: row.likes, comments: row.comments, shares: row.shares,
          videoViews: row.videoViews, ctr: row.ctr,
          status: creative?.status ?? row.status,
          statuses: new Set([creative?.status ?? row.status]),
        });
      }
    }
    const adRows = [...adRowMap.values()].map(({ statuses, ...row }) => ({
      ...row,
      status: aggregateStatus(statuses),
    }));

    // Log completeness stats — campaigns without a promoted page are normal
    // (awareness, video, engagement objectives often have no page_id).
    const campaignsWithoutPage = campaignRows.filter(row => !row.pageId).length;
    const adsWithoutPage = adRows.filter(row => !row.pageId).length;
    if (campaignsWithoutPage > 0 || adsWithoutPage > 0) {
      console.warn(`⚠️ ${campaignsWithoutPage} campaign rows and ${adsWithoutPage} ad rows have no pageId — storing as-is`);
    }

    const campaignSpend = campaignRows.reduce((total, row) => total + row.spend, 0);
    const contentSpend = adRows.reduce((total, row) => total + row.spend, 0);
    const spendDifference = Math.abs(campaignSpend - contentSpend);
    // Tolerate up to 1% rounding difference across many rows
    const spendTolerance = Math.max(1, campaignSpend * 0.01);
    if (spendDifference > spendTolerance) {
      throw new Error(
        `Completeness check failed: campaign spend ${campaignSpend.toFixed(2)} vs content spend ${contentSpend.toFixed(2)} (diff ${spendDifference.toFixed(2)} > ${spendTolerance.toFixed(2)})`,
      );
    }

    // Replace this date range atomically, but only for accounts that actually
    // fetched successfully this run — scoping the delete this way means an
    // account that fails (e.g. a rate limit) keeps its last-good data instead
    // of being wiped with nothing to replace it.
    await prisma.$transaction(async (tx) => {
      await tx.adsMetricDaily.deleteMany({ where: { date: { gte: since, lte: until }, adAccountId: { in: succeededAccountIds } } });
      await tx.adsContentDaily.deleteMany({ where: { date: { gte: since, lte: until }, adAccountId: { in: succeededAccountIds } } });
      await bulkUpsertMetricDaily(campaignRows, tx);
      await bulkUpsertContentDaily(adRows, tx);
    }, { timeout: DB_TRANSACTION_TIMEOUT_MS });
    console.log(`📝 Reconciled ${campaignRows.length} campaign rows and ${adRows.length} ad rows (atomic)`);

    // Record which account/day pairs this run fetched successfully (including
    // days an account spent nothing), so the backfill cron can find gaps.
    if (succeededAccountIds.length > 0) {
      const rangeDates: string[] = [];
      for (let t = Date.parse(`${since}T00:00:00Z`); t <= Date.parse(`${until}T00:00:00Z`); t += 86400000) {
        rangeDates.push(new Date(t).toISOString().slice(0, 10));
      }
      await prisma.$executeRaw`
        INSERT INTO "AdsSyncProgress" ("accountId", "date", "syncedAt")
        SELECT a, d, NOW() FROM unnest(${succeededAccountIds}::text[]) AS a CROSS JOIN unnest(${rangeDates}::text[]) AS d
        ON CONFLICT ("accountId", "date") DO UPDATE SET "syncedAt" = NOW()
      `;
    }

    const elapsed = ((Date.now() - start) / 1000).toFixed(1);
    const syncMetrics = {
      event: "meta_ads_sync_completed",
      requestId,
      since,
      until,
      elapsedSeconds: Number(elapsed),
      accounts: allAccountEntries.length,
      campaignRows: campaignRows.length,
      contentRows: adRows.length,
      creativeCoverage: allAdIds.length > 0 ? adCreativeMap.size / allAdIds.length : 1,
      cachedHashes: cachedHashes.size,
      campaignSpend: Number(campaignSpend.toFixed(2)),
      contentSpend: Number(contentSpend.toFixed(2)),
    };
    console.log(JSON.stringify(syncMetrics));

    await prisma.adsSyncRun.update({
      where: { id: syncRunId },
      data: {
        status: "completed",
        accountsTotal,
        accountsFailed,
        campaignRows: campaignRows.length,
        contentRows: adRows.length,
        warnings: warnings.join("\n").slice(0, 4000),
        completedAt: new Date(),
      },
    });

    const parts = [`✅ Sync ${since} → ${until} — ${allAccountEntries.length} accounts (${tokens.length} tokens), ${campaignRows.length} campaign rows, ${adRows.length} ad rows (${elapsed}s)`];
    if (accountsFailed > 0) parts.push(`⚠️ ${accountsFailed} account(s) failed`);
    if (warnings.length > 0) parts.push(`⚠️ ${warnings.length} data warning(s)`);
    return NextResponse.json({
      message: parts.join("\n"),
      results: accountSummary, since, until, metrics: syncMetrics, warnings,
    });

  } catch (err: any) {
    console.error(JSON.stringify({
      event: "meta_ads_sync_failed",
      requestId,
      elapsedSeconds: Number(((Date.now() - start) / 1000).toFixed(1)),
      accountsTotal,
      accountsFailed,
      error: String(err.message || err),
    }));
    if (syncRunId) {
      await prisma.adsSyncRun.update({
        where: { id: syncRunId },
        data: {
          status: "failed",
          accountsTotal,
          accountsFailed,
          error: String(err.message || err).slice(0, 2_000),
          completedAt: new Date(),
        },
      }).catch((updateError: unknown) => console.error("Could not record failed sync:", updateError));
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  } finally {
    await prisma.adsSyncLock.delete({ where: { key: "meta-ads" } })
      .catch((lockError: unknown) => console.error("Could not release sync lock:", lockError));
  }
}
