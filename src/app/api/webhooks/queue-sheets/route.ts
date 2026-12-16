import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { contactHashEnabled } from "@/lib/server/contact-hash";
import { importBookings } from "@/lib/server/queue-import";
import { readQueueSheet } from "@/lib/queue-sheet";
import { monthFromTitle, presetForFile } from "@/lib/queue-presets";

// ── POST /api/webhooks/queue-sheets ──────────────────────────────────────────────────────────────────────────────────────
// Called by a Google Apps Script that runs in Tum's Google account every 30
// minutes. It sends each queue sheet that changed since its last run as .xlsx:
//   headers: x-push-secret: <QUEUE_PUSH_SECRET>
//   body:    { title, xlsxBase64 }
// The sheet title says which clinic it is (src/lib/queue-presets.ts); titles we
// don't know are skipped, so other clinics' sheets are never imported. NV sheets
// are one file per month, so the month comes from the title ("ธ.ค 69").

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function secretOk(req: NextRequest) {
  const want = process.env.QUEUE_PUSH_SECRET ?? "";
  const got = req.headers.get("x-push-secret") ?? "";
  if (want.length < 24 || got.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function POST(req: NextRequest) {
  if (!secretOk(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!contactHashEnabled()) return NextResponse.json({ error: "CONTACT_HASH_SECRET is not set" }, { status: 503 });

  const body = await req.json().catch(() => null) as { title?: string; xlsxBase64?: string } | null;
  const title = String(body?.title ?? "").trim();
  if (!title || !body?.xlsxBase64) return NextResponse.json({ error: "title and xlsxBase64 are required" }, { status: 400 });

  const preset = presetForFile(title);
  if (!preset) return NextResponse.json({ skipped: "unknown clinic", title });
  if (preset.pageIds.length === 0) return NextResponse.json({ skipped: "clinic has no pages yet", title, clinic: preset.name });

  const buf = Buffer.from(body.xlsxBase64, "base64");
  const month = monthFromTitle(title) ?? undefined;
  try {
    const { layout, rows } = await readQueueSheet(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, { month });
    if (rows.length === 0) return NextResponse.json({ skipped: "no bookings found", title, clinic: preset.name, layout });
    const result = await importBookings(preset.name, preset.pageIds, rows);
    return NextResponse.json({ title, clinic: preset.name, layout, ...result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e), title, clinic: preset.name }, { status: 422 });
  }
}
