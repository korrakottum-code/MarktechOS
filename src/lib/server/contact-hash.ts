// Turns a phone number or a Facebook name into a keyed hash, so a chat and a
// queue-sheet row for the same customer can be matched without storing the
// phone or name itself. The key (CONTACT_HASH_SECRET) lives only in the server
// environment: without it nothing is hashed or stored.
import { createHmac } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";

export type ContactKind = "phone" | "name";

const PHONE_RE = /(?:\+?66|0)[\s-]?[1-9](?:[\s-]?\d){7,8}(?!\d)/g;

/** Thai phone → "0XXXXXXXXX", or null when it is not a phone number. */
export function normalizePhone(raw: string): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("66") && (d.length === 11 || d.length === 10)) d = `0${d.slice(2)}`;
  if (d.length === 9 && /^[689]/.test(d)) d = `0${d}`; // leading 0 lost in a number cell
  return /^0[1-9]\d{7,8}$/.test(d) ? d : null;
}

/** All phone numbers written in a piece of text. */
export function extractPhones(text: string): string[] {
  const out = new Set<string>();
  for (const m of String(text ?? "").matchAll(PHONE_RE)) {
    const p = normalizePhone(m[0]);
    if (p) out.add(p);
  }
  return [...out];
}

/** Facebook display name → letters and digits only, lower case; null when too short to mean anything. */
export function normalizeName(raw: string): string | null {
  const s = String(raw ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return s.length >= 4 ? s : null;
}

export function contactHashEnabled(): boolean {
  return !!process.env.CONTACT_HASH_SECRET;
}

export function hashContact(kind: ContactKind, value: string): string | null {
  const secret = process.env.CONTACT_HASH_SECRET;
  if (!secret) return null;
  const norm = kind === "phone" ? normalizePhone(value) : normalizeName(value);
  if (!norm) return null;
  return createHmac("sha256", secret).update(`${kind}:${norm}`).digest("hex").slice(0, 40);
}

export type ContactSource = "chat" | "queue" | "pos";

/**
 * Hashes the given contacts and stores them as ContactKey rows for one source
 * record. Raw values are dropped here. Returns how many keys were stored.
 */
export async function saveContactKeys(
  source: ContactSource, refId: string, scope: string,
  items: { kind: ContactKind; value: string; at: number }[],
): Promise<number> {
  const rows = new Map<string, { kind: ContactKind; hash: string; first: number; last: number }>();
  for (const it of items) {
    if (!Number.isFinite(it.at)) continue;
    const hash = hashContact(it.kind, it.value);
    if (!hash) continue;
    const k = `${it.kind}|${hash}`;
    const r = rows.get(k);
    if (r) { r.first = Math.min(r.first, it.at); r.last = Math.max(r.last, it.at); }
    else rows.set(k, { kind: it.kind, hash, first: it.at, last: it.at });
  }
  if (rows.size === 0) return 0;
  const values = [...rows.values()].map(r =>
    Prisma.sql`(${source}, ${refId}, ${r.kind}, ${r.hash}, ${scope}, ${new Date(r.first)}, ${new Date(r.last)})`);
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "ContactKey" (source, "refId", kind, hash, scope, "firstAt", "lastAt")
    VALUES ${Prisma.join(values)}
    ON CONFLICT (source, "refId", kind, hash) DO UPDATE SET
      "firstAt" = LEAST("ContactKey"."firstAt", EXCLUDED."firstAt"),
      "lastAt"  = GREATEST("ContactKey"."lastAt", EXCLUDED."lastAt")
  `);
  return rows.size;
}

/** Stable key for a clinic name ("NV Clinic อุบล" → "nv-clinic-อุบล"). */
export const clinicKeyOf = (name: string) =>
  name.normalize("NFKC").toLowerCase().trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
