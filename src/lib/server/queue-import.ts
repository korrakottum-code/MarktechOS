import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { clinicKeyOf, saveContactKeys } from "@/lib/server/contact-hash";
import type { SheetBooking } from "@/lib/queue-sheet";

// Shared by the manual upload (/api/queue-import) and the Google Sheets push
// (/api/queue-import/push). Replaces the clinic's bookings for the months in
// `rows`; phones and Facebook names become ContactKey hashes and are dropped.
const GRPS = new Set(["treatment", "procedure", "deposit_no_date", "no_deposit_no_date"]);

export async function importBookings(clinicName: string, pageIds: string[], rows: SheetBooking[]) {
  const clinicKey = clinicKeyOf(clinicName);
  const clean = rows
    .filter(r => /^\d{4}-\d{2}$/.test(String(r.yearMonth)) && GRPS.has(String(r.grp)))
    .map(r => ({
      // NV files reuse the same tab names ("1T", "1M") every month, so the month must be part of the id.
      id: `${clinicKey}|${r.yearMonth}|${r.tab}|${r.row}|${r.grp}`.slice(0, 200),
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
  return { clinicKey, months, bookings: unique.length, sales: sales.length, keys, replaced: old.length };
}
