import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { AuthenticationError, getPageAccessForCurrentUser } from "@/lib/server/allowed-pages";
import { diagnose, fastChecks, FLAG_LABELS, type FunnelDay } from "@/lib/page-status";

// ── GET /api/actions ─────────────────────────────────────────────────────────
// "What the team must do today, and by when." Every task comes from a fixed
// rule over data we already sync (Meta ads, Pancake chats, sync health), never
// from an AI guess, so each one shows the numbers that triggered it.
// Yesterday (Bangkok) is the last full ads day; the 7 days before it are the baseline.

export const dynamic = "force-dynamic";

export type ActionArea = "ads" | "chat" | "data" | "routine";
export type ActionLevel = "urgent" | "today" | "routine";
// Team positions (confirmed by Tum 2026-12-16): AM (advises every team), AE, Project Manager, Ad Opt, Graphic.
// Plus the clinic's own chat admins and our tech side for sync problems.
export type ActionWho = "am" | "ae" | "pm" | "adOpt" | "graphic" | "clinicAdmin" | "tech";

export interface ActionItem {
  id: string;
  level: ActionLevel;
  area: ActionArea;
  who: ActionWho;
  due: string;          // Thai text, e.g. "ก่อน 12:00 วันนี้"
  pageId: string;
  pageName: string;
  owner: string;        // team member who looks after the page ("" if unknown)
  title: string;
  evidence: string;     // the numbers behind the rule
  todo: string[];       // concrete steps
}

// Thresholds from the Agency OS plan (section 0). Tune after two weeks of real use.
const RULES = {
  cpiSpikeRatio: 1.5,     // cost per chat vs 7-day average
  cpiSpikeMinSpend: 1000, // baht spent yesterday
  inboxDropRatio: 0.6,    // chats yesterday below 60% of the 7-day average…
  inboxDropMinAvg: 10,    // …when the average is at least 10 a day
  noSpendMinAvg: 300,     // page normally spends ≥300 baht a day but spent nothing
  metaWideMinPages: 5,    // this many spikes on one day = probably a Meta-side issue
  closeDropRatio: 0.7,    // close rate last 7 days below 70% of the 28 days before
  closeDropMinChats: 30,
  chatSyncStaleMin: 60,
  adsSyncStaleHours: 26,
};

const bkkDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => bkkDate(new Date(Date.parse(`${ymd}T00:00:00+07:00`) + n * 86400_000));
const baht = (n: number) => `${Math.round(n).toLocaleString("en-US")} บาท`;
const pct = (n: number) => `${Math.round(n * 100)}%`;

export async function GET() {
  let allowedPages: string[] | null;
  try {
    ({ allowedPages } = await getPageAccessForCurrentUser());
  } catch (err) {
    if (err instanceof AuthenticationError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw err;
  }
  if (allowedPages && allowedPages.length === 0) {
    return NextResponse.json({ error: "No accessible pages" }, { status: 403 });
  }
  const pageAnd = allowedPages ? Prisma.sql`AND "pageId" IN (${Prisma.join(allowedPages)})` : Prisma.empty;

  const now = new Date();
  const today = bkkDate(now);
  const day = addDays(today, -1);
  const base0 = addDays(day, -7);
  const base1 = addDays(day, -1);
  const chat7 = addDays(today, -7);
  const chat35 = addDays(today, -35);

  const fast0 = addDays(day, -9);
  // Yesterday counts as synced only when a full run (not a one-account manual
  // sync) covering it finished after the day ended in Bangkok.
  const dayEnd = new Date(`${today}T00:00:00+07:00`);
  const [adsRows0, chatRows, syncStates, lastAdsRun, names, owners, dailyRows0, ySync] = await Promise.all([
    prisma.$queryRaw<{ pageId: string; pageName: string; s0: number; i0: number; s7: number; i7: number }[]>(Prisma.sql`
      SELECT "pageId", MAX("pageName") AS "pageName",
        COALESCE(SUM(spend) FILTER (WHERE date = ${day}), 0)::float          AS s0,
        COALESCE(SUM(inbox) FILTER (WHERE date = ${day}), 0)::float          AS i0,
        COALESCE(SUM(spend) FILTER (WHERE date BETWEEN ${base0} AND ${base1}), 0)::float / 7 AS s7,
        COALESCE(SUM(inbox) FILTER (WHERE date BETWEEN ${base0} AND ${base1}), 0)::float / 7 AS i7
      FROM "AdsMetricDaily"
      WHERE date BETWEEN ${base0} AND ${day} AND "pageId" <> '' ${pageAnd}
      GROUP BY "pageId"
    `),
    prisma.$queryRaw<{ pageId: string; n7: number; c7: number; n28: number; c28: number; phoneOpen: number }[]>(Prisma.sql`
      SELECT "pageId",
        COUNT(*) FILTER (WHERE date >= ${chat7} AND date < ${today})::float              AS n7,
        COUNT(*) FILTER (WHERE date >= ${chat7} AND date < ${today} AND closed)::float   AS c7,
        COUNT(*) FILTER (WHERE date < ${chat7})::float                                    AS n28,
        COUNT(*) FILTER (WHERE date < ${chat7} AND closed)::float                         AS c28,
        COUNT(*) FILTER (WHERE date >= ${chat7} AND "phoneGiven" AND NOT closed
                           AND "lastActivityAt" < NOW() - INTERVAL '3 hours')::float      AS "phoneOpen"
      FROM "ChatEpisode"
      WHERE date >= ${chat35} ${pageAnd}
      GROUP BY "pageId"
    `),
    prisma.chatSyncState.findMany(allowedPages ? { where: { pageId: { in: allowedPages } } } : undefined),
    prisma.adsSyncRun.findFirst({ where: { status: "completed", accountsTotal: { gte: 10 } }, orderBy: { completedAt: "desc" } }),
    prisma.pageNameCache.findMany(),
    prisma.pageOwner.findMany(allowedPages ? { where: { pageId: { in: allowedPages } } } : undefined),
    prisma.$queryRaw<{ pageId: string; date: string; spend: number; inbox: number; impressions: number; clicks: number }[]>(Prisma.sql`
      SELECT "pageId", date, SUM(spend)::float AS spend, SUM(inbox)::float AS inbox,
        SUM(impressions)::float AS impressions, SUM(clicks)::float AS clicks
      FROM "AdsMetricDaily"
      WHERE date BETWEEN ${fast0} AND ${day} AND "pageId" <> '' ${pageAnd}
      GROUP BY "pageId", date
    `),
    prisma.adsSyncRun.findFirst({ where: { status: "completed", accountsTotal: { gte: 10 }, since: { lte: day }, until: { gte: day }, completedAt: { gte: dayEnd } } }),
  ]);
  // Without yesterday's numbers every page looks like it stopped: skip the ads
  // rules and raise one data task instead.
  const ySynced = !!ySync;
  const adsRows = ySynced ? adsRows0 : [];
  const dailyRows = ySynced ? dailyRows0 : [];
  const ownerOf = new Map(owners.map(o => [o.pageId, o.owner]));

  const nameOf = new Map(names.map(n => [n.pageId, n.pageName]));
  for (const r of adsRows0) if (r.pageName && !nameOf.has(r.pageId)) nameOf.set(r.pageId, r.pageName);
  const pageName = (id: string) => nameOf.get(id) || id;
  const items: Omit<ActionItem, "owner">[] = [];

  // ── Ads health ──────────────────────────────────────────────────────────────
  const spikes = adsRows.filter(r =>
    r.i0 > 0 && r.i7 > 0 && r.s0 >= RULES.cpiSpikeMinSpend && r.s0 / r.i0 > RULES.cpiSpikeRatio * (r.s7 / r.i7));
  const metaWide = spikes.length >= RULES.metaWideMinPages;
  if (metaWide) {
    items.push({
      id: `meta-wide-${day}`, level: "urgent", area: "ads", who: "adOpt", due: "ก่อน 11:00 วันนี้",
      pageId: "", pageName: `${spikes.length} เพจพร้อมกัน`,
      title: "ค่าแชทพุ่งหลายเพจในวันเดียว น่าจะเป็นที่ Meta ไม่ใช่เพจใดเพจหนึ่ง",
      // The pages are listed here with their numbers instead of one more task each.
      evidence: spikes.map(r => `${pageName(r.pageId)} ${baht(r.s0 / r.i0)}/แชท (ปกติ ${baht(r.s7 / r.i7)})`).join(" · "),
      todo: [
        "อย่าเพิ่งปิดหรือปรับแอดทีละเพจ ดูต่ออีก 1 วันก่อน",
        "เช็กว่า CPM ขึ้นพร้อมกันทุกบัญชีไหม และ Meta มีประกาศปัญหาหรือเปล่า",
        "แจ้งลูกค้าที่ได้รับผลกระทบว่าเรากำลังดูอยู่",
      ],
    });
  }
  for (const r of metaWide ? [] : spikes) {
    const cpi0 = r.s0 / r.i0, cpi7 = r.s7 / r.i7;
    items.push({
      id: `cpi-${r.pageId}-${day}`, level: metaWide ? "today" : "urgent", area: "ads", who: "adOpt",
      due: metaWide ? "ภายในวันนี้" : "ก่อน 12:00 วันนี้",
      pageId: r.pageId, pageName: pageName(r.pageId),
      title: "ค่าแชทแพงผิดปกติ",
      evidence: `เมื่อวาน ${baht(cpi0)}/แชท (ใช้ ${baht(r.s0)} ได้ ${r.i0} แชท) เทียบเฉลี่ย 7 วัน ${baht(cpi7)}/แชท สูงขึ้น ${pct(cpi0 / cpi7 - 1)}`,
      todo: [
        "ดูว่าแอดตัวไหนกินงบแต่แชทน้อย แล้วลดงบหรือปิดตัวนั้น",
        "เช็ก CPM กับ CTR ว่าแพงเพราะคนเห็นแพง หรือเพราะคนไม่กด",
        "แจ้งลูกค้าก่อนที่เขาจะเห็นเอง พร้อมบอกว่ากำลังแก้อะไร",
      ],
    });
  }
  for (const r of adsRows) {
    if (r.s0 === 0 && r.s7 >= RULES.noSpendMinAvg) {
      items.push({
        id: `nospend-${r.pageId}-${day}`, level: "urgent", area: "ads", who: "adOpt", due: "ก่อน 11:00 วันนี้",
        pageId: r.pageId, pageName: pageName(r.pageId),
        title: "แอดไม่วิ่งเลยเมื่อวาน",
        evidence: `ใช้เงิน 0 บาท ปกติเฉลี่ยวันละ ${baht(r.s7)}`,
        todo: ["เช็กบัตรหรือยอดเงินในบัญชีโฆษณา", "เช็กว่าแอดโดนปฏิเสธหรือโดนปิด", "เช็กว่างบหมดหรือแคมเปญหมดอายุ"],
      });
    } else if (r.i7 >= RULES.inboxDropMinAvg && r.i0 < RULES.inboxDropRatio * r.i7 && !spikes.includes(r)) {
      items.push({
        id: `inbox-${r.pageId}-${day}`, level: "today", area: "ads", who: "adOpt", due: "ภายในวันนี้",
        pageId: r.pageId, pageName: pageName(r.pageId),
        title: "แชทเข้าน้อยลงมาก",
        evidence: `เมื่อวาน ${r.i0} แชท เทียบเฉลี่ย 7 วัน ${r.i7.toFixed(1)} แชท (ลดลง ${pct(1 - r.i0 / r.i7)})`,
        todo: ["เช็กว่าแอดตัวหลักถูกปิดหรือหมดงบไหม", "ดูว่าใช้เงินน้อยลง หรือใช้เท่าเดิมแต่ได้แชทน้อยลง"],
      });
    }
  }

  // ── Red pages (same rules as ภาพรวมบัญชี): last 3 days and yesterday vs the 7 days before.
  // Only when no ads task above already covers the page, so the team gets one task per page.
  const tenDays = Array.from({ length: 10 }, (_, i) => addDays(fast0, i));
  const daily = new Map<string, Map<string, FunnelDay>>();
  for (const r of dailyRows) {
    if (!daily.has(r.pageId)) daily.set(r.pageId, new Map());
    daily.get(r.pageId)!.set(r.date, { spend: r.spend, inbox: r.inbox, impressions: r.impressions, clicks: r.clicks });
  }
  const covered = new Set([...items.filter(i => i.area === "ads").map(i => i.pageId), ...(metaWide ? spikes.map(r => r.pageId) : [])]);
  for (const [pageId, m] of daily) {
    if (covered.has(pageId)) continue;
    const series = tenDays.map(d => m.get(d) ?? { spend: 0, inbox: 0, impressions: 0, clicks: 0 });
    const f = fastChecks(series);
    if (f.flags.filter(Boolean).length < 2) continue;
    const why = [
      f.flags[0] && `แชท 3 วันล่าสุดเฉลี่ย ${f.recent.inbox.toFixed(1)}/วัน จาก ${f.base.inbox.toFixed(1)}/วัน`,
      f.flags[1] && `ค่าแชท 3 วันล่าสุด ${f.recent.cpi == null ? "ไม่มีแชท" : baht(f.recent.cpi)} จาก ${f.base.cpi == null ? "–" : baht(f.base.cpi)}`,
      f.flags[2] && `เมื่อวาน ${f.y.inbox} แชท ใช้ ${baht(f.y.spend)}`,
    ].filter(Boolean).join(" · ");
    const causes = diagnose(series);
    const causeText = causes.length
      ? ` · สาเหตุหลัก: ${causes.slice(0, 2).map(c => `${c.label} ${Math.round(Math.abs(c.change) * 100)}%`).join(", ")}`
      : "";
    items.push({
      id: `red-${pageId}-${day}`, level: "urgent", area: "ads", who: "adOpt", due: "ก่อน 12:00 วันนี้",
      pageId, pageName: pageName(pageId),
      // Say what is wrong, not which colour the page is.
      title: FLAG_LABELS.slice(0, 3).filter((_, i) => f.flags[i]).join(" และ "),
      evidence: why + causeText,
      todo: [
        ...causes.slice(0, 2).map(c => c.fix),
        "เปิดรายงานแอดของเพจนี้ ดูว่าแอดตัวไหนแชทลดหรือแพงขึ้น แล้วปรับหรือปิดวันนี้",
        "ถ้าแอดปกติแต่แชทยังลด ให้ AE เช็กกับแอดมินคลินิกว่ามีอะไรเปลี่ยนไหม",
        "แจ้งลูกค้าว่าเห็นแล้วและกำลังแก้อะไร",
      ],
    });
  }

  // ── Chat health ─────────────────────────────────────────────────────────────
  for (const r of chatRows) {
    if (r.phoneOpen > 0) {
      items.push({
        id: `phone-${r.pageId}-${today}`, level: "today", area: "chat", who: "clinicAdmin", due: "ก่อน 17:00 วันนี้",
        pageId: r.pageId, pageName: pageName(r.pageId),
        title: `ลูกค้าให้เบอร์แล้วแต่ยังไม่ได้คิว ${r.phoneOpen} คน`,
        evidence: `แชทใน 7 วันที่ลูกค้าให้เบอร์ แต่ยังไม่ปิดการขาย และเงียบมาเกิน 3 ชั่วโมง`,
        todo: ["โทรหรือทักกลับทุกคนวันนี้", "ถามเรื่องวันเวลาที่สะดวก แล้วลงคิวให้เลย"],
      });
    }
    const rate7 = r.n7 ? r.c7 / r.n7 : 0, rate28 = r.n28 ? r.c28 / r.n28 : 0;
    if (r.n7 >= RULES.closeDropMinChats && r.n28 >= RULES.closeDropMinChats && rate28 > 0 && rate7 < RULES.closeDropRatio * rate28) {
      items.push({
        id: `close-${r.pageId}-${today}`, level: "today", area: "chat", who: "ae", due: "ภายในวันนี้",
        pageId: r.pageId, pageName: pageName(r.pageId),
        title: "อัตราปิดการขายในแชทตก",
        evidence: `7 วันล่าสุดปิดได้ ${pct(rate7)} (${r.c7}/${r.n7} แชท) เทียบ 28 วันก่อนหน้า ${pct(rate28)}`,
        todo: ["สุ่มอ่านแชทที่ไม่ปิด 10 แชท ดูว่าลูกค้าติดเรื่องอะไร", "คุยกับแอดมินของเพจนี้ หรือปรับโปรที่ใช้ในแอด"],
      });
    }
  }

  // ── Data health (the rules above are only as good as the sync) ─────────────
  const lastChatRun = syncStates.reduce<Date | null>((a, s) => (s.lastRunAt && (!a || s.lastRunAt > a) ? s.lastRunAt : a), null);
  if (!lastChatRun || now.getTime() - lastChatRun.getTime() > RULES.chatSyncStaleMin * 60_000) {
    items.push({
      id: `chatsync-${today}`, level: "urgent", area: "data", who: "tech", due: "ทันที",
      pageId: "", pageName: "ทุกเพจ", title: "ข้อมูลแชทไม่อัปเดต",
      evidence: lastChatRun ? `ดึงแชทครั้งล่าสุด ${lastChatRun.toISOString()}` : "ยังไม่เคยดึงแชท",
      todo: ["เช็ก cron sync-chats และ token ของ Pancake"],
    });
  }
  // Pages without the admin service have no Pancake package on purpose; Pancake
  // answers "subscription expired" for them. They use Meta's chat counts instead.
  const noPackage = (e: string | null) => !!e && /หมดอายุ|expired/i.test(e);
  for (const s of syncStates.filter(s => s.lastError && !noPackage(s.lastError))) {
    items.push({
      id: `chaterr-${s.pageId}`, level: "today", area: "data", who: "tech", due: "ภายในวันนี้",
      pageId: s.pageId, pageName: pageName(s.pageId), title: "ดึงแชทของเพจนี้ไม่ได้",
      evidence: s.lastError.slice(0, 160),
      todo: ["ต่ออายุหรือขอ token ของเพจนี้ใน Pancake ใหม่"],
    });
  }
  // ── Data quality: numbers that can't be right, and pages we can't see chats for ──
  const synced = new Set(syncStates.filter(s => !s.lastError).map(s => s.pageId));
  const chatsOf = new Map(chatRows.map(r => [r.pageId, r.n7]));
  for (const [pageId, m] of daily) {
    const last7 = tenDays.slice(3).map(d => m.get(d) ?? { spend: 0, inbox: 0, impressions: 0, clicks: 0 });
    const metaChats = last7.reduce((a, d) => a + d.inbox, 0);
    const odd = last7.some(d => (d.spend > 0 && d.impressions === 0) || d.clicks > d.impressions || d.inbox > d.clicks * 5 + 50);
    if (odd) {
      items.push({
        id: `dq-odd-${pageId}-${day}`, level: "today", area: "data", who: "tech", due: "ภายในวันนี้",
        pageId, pageName: pageName(pageId), title: "ตัวเลขแอดของเพจนี้ผิดปกติ",
        evidence: "มีวันที่ใช้เงินแต่ไม่มีคนเห็น หรือคลิกมากกว่าคนเห็น หรือแชทมากกว่าคลิกเกินจริง",
        todo: ["เทียบกับ Ads Manager วันเดียวกัน", "ถ้าไม่ตรงให้ sync แอดช่วงนั้นใหม่"],
      });
    }
    if (synced.has(pageId) && metaChats >= 50) {
      const pancake = chatsOf.get(pageId) ?? 0;
      if (pancake < metaChats * 0.5) {
        items.push({
          id: `dq-gap-${pageId}-${day}`, level: "today", area: "data", who: "tech", due: "ภายในวันนี้",
          pageId, pageName: pageName(pageId), title: "แชทใน Pancake น้อยกว่าที่ Meta นับมาก",
          evidence: `7 วัน Meta นับ ${metaChats} แชท แต่ดึงจาก Pancake ได้ ${pancake} แชท`,
          todo: ["เช็กว่าการดึงแชทของเพจนี้ค้างหรือ token หมดอายุ", "เช็กว่าเพจเชื่อมกับ Pancake ครบทุกช่องทาง"],
        });
      }
    }
  }

  if (!ySynced) {
    items.push({
      id: `adsyday-${day}`, level: "urgent", area: "data", who: "tech", due: "ทันที",
      pageId: "", pageName: "ทุกบัญชี", title: "ยังไม่ได้ดึงแอดของเมื่อวานให้ครบ งานเรื่องแอดวันนี้จึงยังไม่ขึ้น",
      evidence: `ยังไม่มีรอบดึงแอดทุกบัญชีที่ครอบวันที่ ${day} หลังจบวัน`,
      todo: ["เช็ก token ของ Meta", "กด Sync ในหน้าตั้งค่า หรือรอรอบดึงถัดไป"],
    });
  }
  const adsDone = lastAdsRun?.completedAt ?? null;
  if (!adsDone || now.getTime() - adsDone.getTime() > RULES.adsSyncStaleHours * 3600_000) {
    items.push({
      id: `adssync-${today}`, level: "urgent", area: "data", who: "tech", due: "ทันที",
      pageId: "", pageName: "ทุกบัญชี", title: "ข้อมูลแอดไม่อัปเดต ตัวเลขด้านบนอาจผิด",
      evidence: adsDone ? `ดึงแอดสำเร็จครั้งล่าสุด ${adsDone.toISOString()}` : "ยังไม่มีรอบที่ดึงสำเร็จ",
      todo: ["เช็ก token ของ Meta และ cron sync-ads"],
    });
  }

  // ── Routine (SOP from the plan), by Bangkok weekday and day of month ────────
  const bkk = new Date(now.getTime() + 7 * 3600_000);
  const weekday = bkk.getUTCDay(); // 0 = Sunday
  const dom = bkk.getUTCDate();
  const routine: Omit<ActionItem, "id" | "level" | "area" | "pageId" | "pageName" | "owner">[] = [
    { who: "pm", due: "09:00", title: "ดูงานด่วนและบัญชีเสี่ยงของวันนี้", evidence: "ทุกวัน", todo: ["ดูว่างานสีแดงมีคนรับแล้วทุกงาน", "ตัดสินใจเรื่องที่ทีมรออยู่"] },
    { who: "ae", due: "09:30", title: "เคลียร์งานด่วนของบัญชีที่ดูแล", evidence: "ทุกวัน", todo: ["ทำงานสีแดงให้หมดก่อนเที่ยง", "แจ้งลูกค้าก่อนถ้ามีปัญหาที่เขาจะเห็น"] },
    { who: "clinicAdmin", due: "17:00", title: "ตามลูกค้าที่ให้เบอร์แล้วยังไม่ได้คิว", evidence: "ทุกวัน", todo: ["ไล่ตามรายการในหัวข้อแชทด้านบน"] },
  ];
  if (weekday === 1) routine.push({ who: "ae", due: "ก่อน 15:00", title: "ส่งสรุปผลรายสัปดาห์ให้ลูกค้าทุกเจ้า", evidence: "ทุกวันจันทร์", todo: ["ตัวเลข สิ่งที่ทำไป สิ่งที่จะทำต่อ", "เติม 1–2 บรรทัดที่เฉพาะของเจ้านั้น"] });
  if (dom <= 5) routine.push({ who: "am", due: "ภายในวันที่ 3", title: "ให้คำแนะนำทีมก่อนประชุมรายเดือน", evidence: "ต้นเดือน", todo: ["ดูเพจที่สถานะแดง/เหลืองในหน้าภาพรวมบัญชี", "บอก AE และ Ad Opt ว่าเดือนนี้ควรปรับอะไรของแต่ละเจ้า"] });
  if (weekday === 1) routine.push({ who: "graphic", due: "ภายในวันอังคาร", title: "ทำชิ้นงานใหม่ให้เพจที่แชทลดหรือค่าแชทแพง", evidence: "ทุกวันจันทร์", todo: ["ดูเพจสีแดง/เหลืองในหน้าภาพรวมบัญชี", "คุยกับ Ad Opt ว่าแอดตัวไหนล้า แล้วทำชิ้นใหม่แทน"] });
  if (dom <= 5) routine.push({ who: "ae", due: "ภายในวันที่ 5", title: "นัดประชุมทบทวนรายเดือนกับลูกค้า", evidence: "ต้นเดือน", todo: ["เทียบเดือนต่อเดือน", "เตรียมข้อเสนอเชิงรุก 1 เรื่องต่อเจ้า"] });
  if (dom >= 25) routine.push({ who: "clinicAdmin", due: "ก่อนสิ้นเดือน", title: "เตรียมชีตลงคิวเดือนหน้า (คลินิกที่ยังใช้ชีต)", evidence: "ปลายเดือน", todo: ["ใช้แม่แบบเดิม ห้ามเปลี่ยนหัวคอลัมน์", "ลงสีช่องทุกคิว: เขียว มา, เหลือง เลื่อน, แดง ไม่มา"] });
  routine.forEach((r, i) => items.push({ ...r, id: `routine-${i}-${today}`, level: "routine", area: "routine", pageId: "", pageName: "" }));

  const order: Record<ActionLevel, number> = { urgent: 0, today: 1, routine: 2 };
  items.sort((a, b) => order[a.level] - order[b.level]);

  return NextResponse.json({
    today, adsDay: day,
    counts: {
      urgent: items.filter(i => i.level === "urgent").length,
      today: items.filter(i => i.level === "today").length,
      routine: items.filter(i => i.level === "routine").length,
    },
    items: items.map((i): ActionItem => ({ ...i, owner: ownerOf.get(i.pageId) ?? "" })),
    rules: RULES,
  });
}
