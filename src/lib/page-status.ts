// ── Page status rules (shared by /api/accounts and /api/actions) ─────────────
// Tum wants problems seen fast and fixed fast, so status reacts to the last few
// days instead of 28-day windows. The baseline is the 7 days before the last 3.
//   1) chats/day over the last 3 days ≥20% below the baseline
//   2) cost per chat over the last 3 days ≥25% above the baseline
//   3) yesterday alone looks bad: chats ≥40% below the baseline, cost per chat
//      ≥50% above it, or money spent with no chats at all
// 2–3 checks = red, 1 check = yellow. The 28-day trend (chats down ≥15% vs the
// 28 days before) is kept as a slow signal: alone it only makes a page yellow.

export const STATUS_RULES = {
  chatDrop3d: 0.2,
  cpiRise3d: 0.25,
  chatDropY: 0.4,
  cpiRiseY: 0.5,
  minBaseChats: 2,   // chats/day in the baseline before chat checks apply
  slowDrop28d: 15,
};

export interface DayVal { inbox: number; spend: number }
export interface FastCheck {
  flags: [boolean, boolean, boolean];
  base: { inbox: number; spend: number; cpi: number | null };   // per day, 7-day baseline
  recent: { inbox: number; spend: number; cpi: number | null }; // per day, last 3 days
  y: { inbox: number; spend: number; cpi: number | null };
}

/** `days` is oldest → newest and ends yesterday; needs at least 10 days. */
export function fastChecks(days: DayVal[]): FastCheck {
  const n = days.length;
  const avg = (from: number, to: number) => {
    const s = days.slice(from, to);
    const inbox = s.reduce((a, d) => a + d.inbox, 0) / s.length;
    const spend = s.reduce((a, d) => a + d.spend, 0) / s.length;
    return { inbox, spend, cpi: inbox > 0 ? spend / inbox : null };
  };
  const base = avg(n - 10, n - 3), recent = avg(n - 3, n);
  const yd = days[n - 1];
  const y = { inbox: yd.inbox, spend: yd.spend, cpi: yd.inbox > 0 ? yd.spend / yd.inbox : null };
  const R = STATUS_RULES;
  const enough = base.inbox >= R.minBaseChats;
  const flags: [boolean, boolean, boolean] = [
    enough && recent.inbox <= base.inbox * (1 - R.chatDrop3d),
    base.cpi != null && (recent.cpi == null ? recent.spend > base.spend * 0.5 : recent.cpi >= base.cpi * (1 + R.cpiRise3d)),
    enough && y.spend > 0 && (y.inbox <= base.inbox * (1 - R.chatDropY) || y.cpi == null || (base.cpi != null && y.cpi >= base.cpi * (1 + R.cpiRiseY))),
  ];
  return { flags, base, recent, y };
}

export type PageStatus = "red" | "yellow" | "green" | "off";
export function statusOf(flags: boolean[], slow: boolean, spent28: number): PageStatus {
  if (spent28 === 0) return "off";
  const n = flags.filter(Boolean).length;
  return n >= 2 ? "red" : n === 1 || slow ? "yellow" : "green";
}

// ── Why did chats drop? ──────────────────────────────────────────────────────
// Chats = spend ÷ CPM × 1000 × CTR × chats per click. Comparing the last 3 days
// with the 7 days before splits a drop into those four parts, so the task says
// which lever moved instead of only "chats are down". Numbers only, no AI guess.
export interface FunnelDay { spend: number; impressions: number; clicks: number; inbox: number }
export interface Cause { key: "spend" | "cpm" | "ctr" | "conv"; label: string; change: number; fix: string }

export function diagnose(days: FunnelDay[]): Cause[] {
  const n = days.length;
  const tot = (from: number, to: number) => days.slice(from, to).reduce(
    (a, d) => ({ spend: a.spend + d.spend, impressions: a.impressions + d.impressions, clicks: a.clicks + d.clicks, inbox: a.inbox + d.inbox }),
    { spend: 0, impressions: 0, clicks: 0, inbox: 0 });
  const b = tot(n - 10, n - 3), r = tot(n - 3, n);
  if (b.impressions === 0 || b.clicks === 0 || r.impressions === 0) return [];
  const perDay = (x: number, d: number) => x / d;
  const parts: Cause[] = [
    { key: "spend", label: "ใช้เงินต่อวันลดลง", change: perDay(r.spend, 3) / perDay(b.spend, 7) - 1,
      fix: "เช็กงบ บัตร หรือแอดที่ถูกปิด/ถูกปฏิเสธ" },
    { key: "cpm", label: "ค่าการมองเห็น (CPM) แพงขึ้น", change: (b.spend / b.impressions) / (r.spend / r.impressions) - 1,
      fix: "กลุ่มเป้าหมายแคบหรือแข่งสูง ลองขยายกลุ่มหรือเปลี่ยนตำแหน่งแสดงผล" },
    { key: "ctr", label: "คนกดแอดน้อยลง (CTR)", change: (r.clicks / r.impressions) / (b.clicks / b.impressions) - 1,
      fix: "ครีเอทีฟล้า ให้ Graphic ทำชิ้นใหม่ หรือสลับแอดตัวที่เคยดี" },
    { key: "conv", label: "กดแล้วทักน้อยลง", change: r.clicks > 0 && b.inbox > 0 ? (r.inbox / r.clicks) / (b.inbox / b.clicks) - 1 : 0,
      fix: "เช็กข้อความต้อนรับ/คำถามอัตโนมัติ และโปรในแอดว่ายังตรงกับที่ลูกค้าเห็น" },
  ];
  // Worst first; only parts that fell by at least 10% count as a cause.
  return parts.filter(p => p.change <= -0.1).sort((a, b) => a.change - b.change);
}

// Short names for the four checks, in the same order as Account.flags
// (3 fast checks, then the slow 28-day one). Every page uses these words so
// the same problem reads the same everywhere.
export const FLAG_LABELS = ["แชท 3 วันลด", "ค่าแชท 3 วันแพงขึ้น", "เมื่อวานแชทน้อยหรือแพง", "แชท 28 วันลด"] as const;
