// Leads, read from Pancake. See lib/lead-source.ts for the rule and the words.
//
// A Pancake lead is a chat episode (ChatEpisode) that
//   - started from one of our ads (its ad ran in the same date range in our Meta data), and
//   - in which the customer gave a phone number (phoneGiven, page's own numbers excluded).
// It is counted on the day the chat started.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { PANCAKE_FROM, type LeadSourceInfo } from "@/lib/lead-source";

const HOUR = 3600_000;

/**
 * Which pages get their leads from Pancake for a date range. A page counts as
 * Pancake only when its chats were read up to the end of the range; otherwise
 * the whole range falls back to Meta's chat count (never a mix of both).
 */
export async function leadSourcesFor(pageIds: string[], since: string, until: string): Promise<Map<string, LeadSourceInfo>> {
  const out = new Map<string, LeadSourceInfo>();
  const ids = [...new Set(pageIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const states = await prisma.chatSyncState.findMany({ where: { pageId: { in: ids } } });
  const stateOf = new Map(states.map(s => [s.pageId, s]));
  const threshold = Math.min(Date.parse(`${until}T23:59:59+07:00`), Date.now() - HOUR);
  for (const id of ids) {
    const s = stateOf.get(id);
    if (!s) { out.set(id, { source: "meta", reason: "no_pancake" }); continue; }
    if (since < PANCAKE_FROM) { out.set(id, { source: "meta", reason: "before_pancake" }); continue; }
    const cursor = s.cursor.getTime();
    const ranRecently = !s.lastError && (s.lastRunAt?.getTime() ?? 0) >= threshold && cursor >= threshold - 24 * HOUR;
    const caughtUp = cursor >= threshold || ranRecently;
    out.set(id, caughtUp ? { source: "pancake", reason: "pancake" } : { source: "meta", reason: "pancake_behind" });
  }
  return out;
}

export interface PancakeLeadRow { pageId: string; adId: string; campaignId: string; date: string; leads: number }

/** Pancake leads per page / ad / day for the given (Pancake) pages. */
export async function pancakeLeads(pageIds: string[], since: string, until: string): Promise<PancakeLeadRow[]> {
  if (pageIds.length === 0) return [];
  const rows = await prisma.$queryRaw<{ pageId: string; adId: string; campaignId: string; date: string; leads: number }[]>(Prisma.sql`
    SELECT e."pageId", e."adId", a."campaignId", e.date, COUNT(*)::int AS leads
    FROM "ChatEpisode" e
    JOIN LATERAL (
      SELECT "campaignId" FROM "AdsContentDaily"
      WHERE "adId" = e."adId" AND date BETWEEN ${since} AND ${until}
      LIMIT 1
    ) a ON TRUE
    WHERE e."phoneGiven" AND e."adId" <> ''
      AND e.date BETWEEN ${since} AND ${until}
      AND e."pageId" IN (${Prisma.join(pageIds)})
    GROUP BY 1, 2, 3, 4
  `);
  return rows.map(r => ({ ...r, leads: Number(r.leads) }));
}

/** Sources plus lead rows for the Pancake pages among `pageIds`. */
export async function loadLeads(pageIds: string[], since: string, until: string) {
  const sources = await leadSourcesFor(pageIds, since, until);
  const pancakePages = [...sources].filter(([, v]) => v.source === "pancake").map(([k]) => k);
  const rows = await pancakeLeads(pancakePages, since, until);
  return { sources, rows, isPancake: (pageId: string) => sources.get(pageId)?.source === "pancake" };
}

/** Plain object for JSON responses. */
export function sourcesJson(sources: Map<string, LeadSourceInfo>): Record<string, LeadSourceInfo> {
  return Object.fromEntries(sources);
}
