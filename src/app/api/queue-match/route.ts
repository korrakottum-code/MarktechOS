import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { AuthenticationError, getPageAccessForCurrentUser } from "@/lib/server/allowed-pages";

// ── GET /api/queue-match?month=YYYY-MM ───────────────────────────────────────
// Matches queue-sheet bookings with Pancake chats through shared contact keys
// (hashed phone, then hashed Facebook name) on the clinic's own pages, and says
// for each clinic: which bookings came from a chat, whether our chat reader saw
// that chat as closed, and which chats it called closed that no sheet confirms.

export const dynamic = "force-dynamic";

export interface ClinicMatch {
  clinicKey: string; clinicName: string; pageIds: string[];
  bookings: number; withPhone: number;
  fromChatPhone: number;      // matched by phone (verified)
  fromChatNameOnly: number;   // matched by Facebook name only (probable)
  fromChatClosed: number;     // ...and the chat reader marked that chat closed
  notFromChat: number;        // no chat on the clinic's pages shares a key
  chatCloses: number;         // chats on these pages closed in the month
  chatClosesConfirmed: number;// ...that match a booking of this clinic (any month)
  chatClosesWithKeys: number; // ...that have at least one contact key (can be checked)
}

export async function GET(req: NextRequest) {
  const month = req.nextUrl.searchParams.get("month") ?? "";
  if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: "Invalid month" }, { status: 400 });
  let allowedPages: string[] | null;
  try {
    ({ allowedPages } = await getPageAccessForCurrentUser());
  } catch (err) {
    if (err instanceof AuthenticationError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw err;
  }
  if (allowedPages) return NextResponse.json({ error: "Forbidden" }, { status: 403 }); // staff only

  const [bookingRows, closeRows, keyStats] = await Promise.all([
    prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      WITH b AS (
        SELECT * FROM "QueueBooking" WHERE "yearMonth" = ${month}
      ), m AS (
        SELECT b.id,
          BOOL_OR(q.kind = 'phone') AS by_phone,
          BOOL_OR(q.kind = 'name')  AS by_name,
          BOOL_OR(EXISTS (SELECT 1 FROM "ChatEpisode" e WHERE e."convHash" = c."refId" AND e.closed)) AS closed
        FROM b
        JOIN "ContactKey" q ON q.source = 'queue' AND q."refId" = b.id
        JOIN "ContactKey" c ON c.source = 'chat' AND c.kind = q.kind AND c.hash = q.hash AND c.scope = ANY(b."pageIds")
        GROUP BY b.id
      )
      SELECT b."clinicKey", MIN(b."clinicName") AS "clinicName", MIN(b."pageIds"::text) AS "pageIds",
        COUNT(*)::int                                                   AS bookings,
        COUNT(*) FILTER (WHERE b."hasPhone")::int                       AS "withPhone",
        COUNT(m.id) FILTER (WHERE m.by_phone)::int                      AS "fromChatPhone",
        COUNT(m.id) FILTER (WHERE NOT m.by_phone AND m.by_name)::int    AS "fromChatNameOnly",
        COUNT(m.id) FILTER (WHERE m.closed)::int                        AS "fromChatClosed",
        (COUNT(*) - COUNT(m.id))::int                                   AS "notFromChat"
      FROM b LEFT JOIN m ON m.id = b.id
      GROUP BY b."clinicKey"
    `),
    prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      WITH clinics AS (
        SELECT DISTINCT "clinicKey", UNNEST("pageIds") AS page_id FROM "QueueBooking"
      ), closes AS (
        SELECT DISTINCT cl."clinicKey", e."convHash"
        FROM "ChatEpisode" e JOIN clinics cl ON cl.page_id = e."pageId"
        WHERE e.closed AND TO_CHAR(e."closedAt" AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM') = ${month}
      )
      SELECT x."clinicKey",
        COUNT(*)::int AS "chatCloses",
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "ContactKey" c JOIN "ContactKey" q
            ON q.source = 'queue' AND q.kind = c.kind AND q.hash = c.hash AND q.scope = x."clinicKey"
          WHERE c.source = 'chat' AND c."refId" = x."convHash"))::int AS "chatClosesConfirmed",
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "ContactKey" c WHERE c.source = 'chat' AND c."refId" = x."convHash"))::int AS "chatClosesWithKeys"
      FROM closes x GROUP BY x."clinicKey"
    `),
    prisma.$queryRaw<{ chats: number; pagesDone: number; pagesTotal: number }[]>(Prisma.sql`
      SELECT (SELECT COUNT(DISTINCT "refId") FROM "ContactKey" WHERE source = 'chat')::int AS chats,
             (SELECT COUNT(*) FROM "ContactBackfillState" WHERE done)::int AS "pagesDone",
             (SELECT COUNT(*) FROM "ContactBackfillState")::int AS "pagesTotal"
    `),
  ]);

  const closes = new Map(closeRows.map(r => [String(r.clinicKey), r]));
  const clinics: ClinicMatch[] = bookingRows.map(r => {
    const c = closes.get(String(r.clinicKey));
    return {
      clinicKey: String(r.clinicKey), clinicName: String(r.clinicName),
      pageIds: String(r.pageIds ?? "").replace(/[{}"]/g, "").split(",").filter(Boolean),
      bookings: Number(r.bookings), withPhone: Number(r.withPhone),
      fromChatPhone: Number(r.fromChatPhone), fromChatNameOnly: Number(r.fromChatNameOnly),
      fromChatClosed: Number(r.fromChatClosed), notFromChat: Number(r.notFromChat),
      chatCloses: Number(c?.chatCloses ?? 0), chatClosesConfirmed: Number(c?.chatClosesConfirmed ?? 0),
      chatClosesWithKeys: Number(c?.chatClosesWithKeys ?? 0),
    };
  }).sort((a, b) => b.bookings - a.bookings);

  return NextResponse.json({ month, clinics, contacts: keyStats[0] ?? null });
}
