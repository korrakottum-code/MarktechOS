import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/server/require-admin";
import { contactHashEnabled } from "@/lib/server/contact-hash";
import { importBookings } from "@/lib/server/queue-import";
import type { SheetBooking } from "@/lib/queue-sheet";

// ── POST /api/queue-import ───────────────────────────────────────────────────
// Body: { clinicName, pageIds: string[], rows: SheetBooking[] } - rows parsed in
// the browser from a clinic's queue sheet. Replaces that clinic's bookings for
// the months in the upload. Phones and Facebook names are hashed into
// ContactKey here and the raw values are dropped; they are never stored.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_ROWS = 20_000;

export async function POST(req: NextRequest) {
  const user = await requireAdmin();
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!contactHashEnabled()) return NextResponse.json({ error: "CONTACT_HASH_SECRET is not set" }, { status: 503 });

  const body = await req.json().catch(() => null) as { clinicName?: string; pageIds?: string[]; rows?: SheetBooking[] } | null;
  const clinicName = String(body?.clinicName ?? "").trim();
  const pageIds = Array.isArray(body?.pageIds) ? body!.pageIds.map(String).filter(Boolean) : [];
  const rows = Array.isArray(body?.rows) ? body!.rows : [];
  if (!clinicName) return NextResponse.json({ error: "ต้องระบุชื่อคลินิก" }, { status: 400 });
  if (pageIds.length === 0) return NextResponse.json({ error: "ต้องเลือกเพจของคลินิกนี้อย่างน้อย 1 เพจ" }, { status: 400 });
  if (rows.length === 0 || rows.length > MAX_ROWS) return NextResponse.json({ error: "ไม่พบคิวในไฟล์ หรือคิวเยอะเกินไป" }, { status: 400 });

  return NextResponse.json(await importBookings(clinicName, pageIds, rows));
}
