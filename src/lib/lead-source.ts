// Where each page's lead number comes from. Shared by every page that shows
// leads, so the words and the rule are the same everywhere.
//
// ลีด (lead) = a chat that came from one of our ads in which the customer gave a
// phone number, read from Pancake. Pages that are not read from Pancake have no
// lead number: they show Meta's chat count instead, labelled as chats, and are
// never added into a lead total.

export type LeadSource = "pancake" | "meta";

/** Why a page uses the source it does. */
export type LeadReason =
  | "pancake"          // read from Pancake, caught up for the range
  | "no_pancake"       // the page is not in our Pancake account
  | "pancake_behind"   // in Pancake, but reading stopped or is behind (e.g. the subscription expired)
  | "before_pancake";  // the range starts before Pancake reading began

export interface LeadSourceInfo {
  source: LeadSource;
  reason: LeadReason;
}

/** Pancake chats are read from this day on. Keep in step with CHAT_FLOOR in lib/server/chat-sync.ts. */
export const PANCAKE_FROM = "2026-10-01";

export const LEAD_WORDS = {
  pancakeChip: "ลีด Pancake",
  metaChip: "แชท Meta · ไม่ใช่ลีด",
  pancakeMeaning: "ลีด = แชทจากแอดที่ลูกค้าให้เบอร์ (นับจากแชทใน Pancake)",
  metaMeaning: "เพจนี้ไม่มีลีดจาก Pancake ตัวเลขนี้คือจำนวนแชทจากแอดที่ Meta นับ (คนทักมา ไม่รู้ว่าให้เบอร์หรือยัง) จึงไม่รวมในยอดลีด",
  totalsNote: "ยอดลีดรวมและค่าลีดนับเฉพาะเพจที่มี Pancake",
} as const;

export const REASON_TEXT: Record<LeadReason, string> = {
  pancake: "นับลีดจาก Pancake",
  no_pancake: "เพจนี้ไม่ได้ต่อ Pancake",
  pancake_behind: "Pancake ของเพจนี้ดึงไม่ครบช่วงนี้ (เช่น บัญชี Pancake หมดอายุ)",
  before_pancake: "ช่วงวันที่เริ่มก่อน 1 ต.ค. 69 ซึ่งยังไม่มีแชทจาก Pancake",
};

/**
 * Fields every lead-bearing row carries. `leads`, `leadSpend` and `leadInbox`
 * only count pages whose leads come from Pancake, so ฿/lead and lead % are
 * worked out from the same pages as the leads.
 */
export interface LeadFields {
  spend: number;
  inbox: number;
  leads: number;
  leadSpend: number;
  leadInbox: number;
}

export type RowLeadKind = "pancake" | "meta" | "mixed" | "none";

/** Whether a row's numbers come from Pancake pages, non-Pancake pages, or both. */
export function rowLeadKind(r: LeadFields): RowLeadKind {
  const pancake = r.leadSpend > 0 || r.leadInbox > 0 || r.leads > 0;
  const meta = r.spend - r.leadSpend > 0.005 || r.inbox - r.leadInbox > 0;
  if (pancake && meta) return "mixed";
  if (pancake) return "pancake";
  if (meta) return "meta";
  return "none";
}

/** ฿ per lead, from Pancake pages only. null when there is nothing to divide. */
export function costPerLead(r: Pick<LeadFields, "leads" | "leadSpend">): number | null {
  return r.leads > 0 ? r.leadSpend / r.leads : null;
}

/** Leads as a % of chats on the same (Pancake) pages. null when not applicable. */
export function leadPerChat(r: Pick<LeadFields, "leads" | "leadInbox">): number | null {
  return r.leadInbox > 0 ? (r.leads / r.leadInbox) * 100 : null;
}

/** Chats on pages without Pancake leads (shown instead of leads, never added to them). */
export function metaOnlyChats(r: Pick<LeadFields, "inbox" | "leadInbox">): number {
  return Math.max(0, r.inbox - r.leadInbox);
}

export function sumLeadFields<T extends LeadFields>(rows: T[]): LeadFields {
  const t: LeadFields = { spend: 0, inbox: 0, leads: 0, leadSpend: 0, leadInbox: 0 };
  for (const r of rows) {
    t.spend += r.spend; t.inbox += r.inbox; t.leads += r.leads;
    t.leadSpend += r.leadSpend ?? 0; t.leadInbox += r.leadInbox ?? 0;
  }
  return t;
}
