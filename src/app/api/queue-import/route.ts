import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { requireAdmin } from "@/lib/server/require-admin";
import { clinicKeyOf, contactHashEnabled, saveContactKeys } from "@/lib/server/contact-hash";
import type { SheetBooking } from "@/lib/queue-sheet";

// ── POST /api/queue-import ───────────────────────────────────────────────────
// Body: { clinicName, pageIds: string[], rows: SheetBooking[] } - rows parsed in
// the browser from a clinic's queue sheet. Replaces that clinic's bookings for
// the months in the upload. Phones and Facebook names are hashed into
// ContactKey here and the raw values are dropped; they are never stored.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_ROWS = 20_000;
const GRPS = new Set(["treatment", "procedure", "deposit_no_date", "no_deposit_no_date"]);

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

  const clinicKey = clinicKeyOf(clinicName);
  const clean = rows
    .filter(r => /^\d{4}-\d{2}$/.test(String(r.yearMonth)) && GRPS.has(String(r.grp)))
    .map(r => ({
      id: `${clinicKey}|${r.tab}|${r.row}|${r.grp}`.slice(0, 200),
      clinicKey, clinicName, pageIds,
      yearMonth: String(r.yearMonth),
      apptDate: r.apptDate && /^\d{4}-\d{2}-\d{2}$/.test(r.apptDate) ? r.apptDate : null,
      slot: String(r.slot ?? "").slice(0, 40), grp: String(r.grp),
      service: String(r.service ?? "").slice(0, 40),
      price: Number.isFinite(r.price) ? Math.round(Number(r.price)) : null,
      deposit: Number.isFinite(r.deposit) ? Math.round(Number(r.deposit)) : null,
      customer: ["new", "returning"].includes(String(r.customer)) ? String(r.customer) : "",
      visit: ["came", "postponed", "no_show"].includes(String(r.visit)) ? String(r.visit) : "",
      admin: String(r.admin ?? "").slice(0, 20),
      hasPhone: !!String(r.phone ?? "").trim(), hasName: !!String(r.fbName ?? "").trim(),
      phone: String(r.phone ?? ""), fbName: String(r.fbName ?? ""),
    }));
  const months = [...new Set(clean.map(r => r.yearMonth))];

  // Replace this clinic's bookings for the uploaded months.
  const old = await prisma.queueBooking.findMany({ where: { clinicKey, yearMonth: { in: months } }, select: { id: true } });
  if (old.length) {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM "ContactKey" WHERE source = 'queue' AND "refId" IN (${Prisma.join(old.map(o => o.id))})`);
    await prisma.queueBooking.deleteMany({ where: { id: { in: old.map(o => o.id) } } });
  }
  // Money from the sheet goes to SaleRecord as source "queue_sheet", so real bills or POS can sit beside it later.
  if (old.length) await prisma.saleRecord.deleteMany({ where: { source: "queue_sheet", refId: { in: old.map(o => o.id) } } });
  const seen = new Set<string>();
  const unique = clean.filter(r => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  for (let i = 0; i < unique.length; i += 1000) {
    await prisma.queueBooking.createMany({
      data: unique.slice(i, i + 1000).map(({ phone: _p, fbName: _n, ...r }) => r), // eslint-disable-line @typescript-eslint/no-unused-vars
    });
  }
  const sales = unique.flatMap(r => {
    const date = r.apptDate ?? `${r.yearMonth}-01`;
    return ([["deposit", r.deposit], ["price", r.price]] as const)
      .filter(([, v]) => v != null && v > 0)
      .map(([kind, amount]) => ({ id: `queue_sheet|${kind}|${r.id}`.slice(0, 240), source: "queue_sheet", kind, clinicKey, refId: r.id, date, amount: amount!, service: r.service }));
  });
  for (let i = 0; i < sales.length; i += 1000) await prisma.saleRecord.createMany({ data: sales.slice(i, i + 1000), skipDuplicates: true });
  let keys = 0;
  for (const r of unique) {
    const at = Date.parse(`${r.apptDate ?? `${r.yearMonth}-01`}T12:00:00+07:00`);
    keys += await saveContactKeys("queue", r.id, clinicKey, [
      { kind: "phone", value: r.phone, at }, { kind: "name", value: r.fbName, at },
    ]);
  }
  return NextResponse.json({ clinicKey, months, bookings: unique.length, sales: sales.length, keys, replaced: old.length });
}
