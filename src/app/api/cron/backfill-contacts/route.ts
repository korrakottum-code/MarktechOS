import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { requireSyncAuthorization } from "@/lib/server/sync-auth";
import { backfillPageContacts, chatSyncPages } from "@/lib/server/chat-sync";
import { contactHashEnabled } from "@/lib/server/contact-hash";

// One-time catch-up: reads contact keys (hashed phone / name) from chats that
// were synced before contact capture existed, so older chats can be matched with
// queue-sheet bookings. Each page stops for good once it reaches CHAT_FLOOR.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const BUDGET_MS = 250_000;
const LEASE_MS = 5.5 * 60_000;
const LOCK_KEY = "pancake-contacts-backfill";

export async function GET(req: NextRequest) {
  const unauthorized = await requireSyncAuthorization(req);
  if (unauthorized) return unauthorized;
  if (!contactHashEnabled()) return NextResponse.json({ error: "CONTACT_HASH_SECRET is not set" }, { status: 503 });
  const token = process.env.PANCAKE_ACCESS_TOKEN;
  if (!token) return NextResponse.json({ error: "PANCAKE_ACCESS_TOKEN is not set" }, { status: 503 });

  const start = Date.now();
  const now = new Date();
  const lock = await prisma.$queryRaw<{ key: string }[]>(Prisma.sql`
    INSERT INTO "AdsSyncLock" ("key", "lockedUntil", "updatedAt")
    VALUES (${LOCK_KEY}, ${new Date(start + LEASE_MS)}, ${now})
    ON CONFLICT ("key") DO UPDATE
      SET "lockedUntil" = EXCLUDED."lockedUntil", "updatedAt" = EXCLUDED."updatedAt"
      WHERE "AdsSyncLock"."lockedUntil" < ${now}
    RETURNING "key"
  `);
  if (lock.length === 0) return NextResponse.json({ error: "A contact backfill is already running" }, { status: 409 });

  try {
    const deadline = start + BUDGET_MS;
    const pages = await chatSyncPages(token);
    const states = await prisma.contactBackfillState.findMany();
    const done = new Set(states.filter(s => s.done).map(s => s.pageId));
    const results = [];
    for (const page of pages.filter(p => !done.has(p.id))) {
      if (Date.now() > deadline - 20_000) break;
      results.push(await backfillPageContacts(page, token, deadline));
    }
    const summary = {
      event: "pancake_contact_backfill",
      pagesLeft: pages.filter(p => !done.has(p.id)).length - results.filter(r => r.done).length,
      conversations: results.reduce((a, r) => a + r.conversations, 0),
      contacts: results.reduce((a, r) => a + r.contacts, 0),
      errors: results.filter(r => r.error).map(r => `${r.pageId}: ${r.error}`),
      ms: Date.now() - start,
    };
    console.log(JSON.stringify(summary));
    return NextResponse.json({ ...summary, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ event: "pancake_contact_backfill_failed", message }));
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    await prisma.adsSyncLock.delete({ where: { key: LOCK_KEY } }).catch(() => {});
  }
}
