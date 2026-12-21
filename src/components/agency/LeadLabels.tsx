"use client";

// One look for "where does this lead number come from", used on every page.
//   ลีด Pancake            → a real lead count (chat from an ad + customer gave a phone)
//   แชท Meta · ไม่ใช่ลีด   → page has no Pancake; Meta's chat count shown instead
import { useState } from "react";
import {
  LEAD_WORDS, REASON_TEXT, costPerLead, leadPerChat, metaOnlyChats, rowLeadKind,
  type LeadFields, type LeadReason, type LeadSourceInfo,
} from "@/lib/lead-source";

const fmt = (n: number) => Math.round(n).toLocaleString("th-TH");
const baht = (n: number) => `฿${Math.round(n).toLocaleString("th-TH")}`;

export function PancakeChip({ short = false }: { short?: boolean }) {
  return (
    <span title={LEAD_WORDS.pancakeMeaning}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500/15 px-1.5 py-px text-[10px] font-semibold leading-4 text-emerald-300 ring-1 ring-emerald-400/30">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />{short ? "Pancake" : LEAD_WORDS.pancakeChip}
    </span>
  );
}

export function MetaChip({ short = false }: { short?: boolean }) {
  return (
    <span title={LEAD_WORDS.metaMeaning}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold leading-4 text-amber-300 ring-1 ring-amber-400/30">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />{short ? "แชท Meta" : LEAD_WORDS.metaChip}
    </span>
  );
}

/**
 * The lead cell of a table row. A row from a page without Pancake shows its
 * Meta chat count in amber with the "แชท Meta" chip, never as a lead.
 */
export function LeadCell({ row, chip = true }: { row: LeadFields; chip?: boolean }) {
  const kind = rowLeadKind(row);
  if (kind === "meta") {
    return (
      <span className="inline-flex items-center justify-end gap-1.5" title={LEAD_WORDS.metaMeaning}>
        <span className="font-semibold text-amber-300/90">{fmt(metaOnlyChats(row))}</span>
        {chip && <MetaChip short />}
      </span>
    );
  }
  if (kind === "none") return <span className="text-os-faint">—</span>;
  return (
    <span className="inline-flex items-center justify-end gap-1"
      title={kind === "mixed" ? `${LEAD_WORDS.pancakeMeaning}\nแถวนี้มีเพจที่ไม่มี Pancake ด้วย: นับลีดเฉพาะเพจที่มี Pancake` : LEAD_WORDS.pancakeMeaning}>
      <span>{fmt(row.leads)}</span>
      {kind === "mixed" && <span className="text-[10px] font-bold text-amber-300">*</span>}
    </span>
  );
}

/** ฿ per lead (Pancake pages only). Rows without Pancake show ฿ per Meta chat, labelled. */
export function CplCell({ row }: { row: LeadFields }) {
  const kind = rowLeadKind(row);
  if (kind === "meta") {
    const chats = metaOnlyChats(row);
    return chats > 0
      ? <span className="text-amber-300/90" title="เพจนี้ไม่มี Pancake: นี่คือค่าใช้จ่ายต่อแชทของ Meta ไม่ใช่ต่อลีด">{baht(row.spend / chats)}<span className="text-[10px]">/แชท</span></span>
      : <span className="text-os-faint">—</span>;
  }
  const c = costPerLead(row);
  return c == null ? <span className="text-os-faint">—</span> : <span>{baht(c)}</span>;
}

/** Leads ÷ chats on the same Pancake pages. "—" for pages without Pancake. */
export function LeadRateCell({ row }: { row: LeadFields }) {
  const v = rowLeadKind(row) === "meta" ? null : leadPerChat(row);
  return v == null ? <span className="text-os-faint">—</span> : <span>{v.toFixed(1)}%</span>;
}

interface PageRef { pageId: string; pageName: string }

/**
 * The box that explains the two sources, with how many pages use each and the
 * totals kept apart. Put it above any table or number that shows leads.
 */
export function LeadSourceNote({ sources, pages, totals, period = "", compact = false }: {
  sources: Record<string, LeadSourceInfo>;
  pages: PageRef[];
  /** Totals over the same pages, to show both numbers side by side without adding them. */
  totals?: LeadFields;
  /** Words after the totals, e.g. "เมื่อวาน". */
  period?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const seen = new Set<string>();
  const list = pages.filter(p => p.pageId && !seen.has(p.pageId) && seen.add(p.pageId));
  const pancake = list.filter(p => sources[p.pageId]?.source === "pancake");
  const meta = list.filter(p => sources[p.pageId]?.source !== "pancake");
  const byReason = new Map<LeadReason, PageRef[]>();
  for (const p of meta) {
    const r = sources[p.pageId]?.reason ?? "no_pancake";
    byReason.set(r, [...(byReason.get(r) ?? []), p]);
  }
  if (list.length === 0) return null;

  return (
    <div className={`rounded-2xl bg-white/[0.03] ring-1 ring-white/[0.07] ${compact ? "px-3 py-2.5" : "px-4 py-3"} text-[12px] leading-relaxed text-os-muted`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="font-semibold text-os-text">ลีดมาจากไหน</span>
        <span className="inline-flex items-center gap-1.5">
          <PancakeChip />
          <span><b className="text-os-text">{pancake.length}</b> เพจ{totals && <> · <b className="text-emerald-300">{fmt(totals.leads)}</b> ลีด{period}</>}</span>
        </span>
        {meta.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <MetaChip />
            <span><b className="text-os-text">{meta.length}</b> เพจ{totals && <> · <b className="text-amber-300">{fmt(metaOnlyChats(totals))}</b> แชท{period} (ไม่ใช่ลีด)</>}</span>
          </span>
        )}
        <button onClick={() => setOpen(o => !o)} className="ml-auto text-[11px] text-os-faint underline-offset-2 hover:text-os-text hover:underline">
          {open ? "ซ่อนรายชื่อเพจ" : "ดูว่าเพจไหนใช้อะไร"}
        </button>
      </div>
      <p className="mt-1.5">
        <b className="text-emerald-300">ลีด</b> = แชทจากแอดที่ลูกค้าให้เบอร์ นับจากแชทใน Pancake
        {meta.length > 0 && <> · เพจที่ไม่มี Pancake แสดง<b className="text-amber-300">จำนวนแชทจาก Meta</b>แทน (สีส้ม) ซึ่ง<b className="text-os-text">ไม่ใช่ลีด</b> และไม่ถูกบวกรวมในยอดลีดหรือค่าลีด</>}
      </p>
      {open && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <p className="mb-1 flex items-center gap-1.5"><PancakeChip short /> {REASON_TEXT.pancake}</p>
            <p className="text-[11px] text-os-faint">{pancake.map(p => p.pageName || p.pageId).join(" · ") || "ไม่มี"}</p>
          </div>
          <div className="space-y-1.5">
            {[...byReason].map(([r, ps]) => (
              <div key={r}>
                <p className="mb-0.5 flex items-center gap-1.5"><MetaChip short /> {REASON_TEXT[r]}</p>
                <p className="text-[11px] text-os-faint">{ps.map(p => p.pageName || p.pageId).join(" · ")}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A footnote for tables that may contain "*" rows. */
export function MixedRowFootnote() {
  return <p className="px-4 py-2 text-[11px] text-os-faint"><span className="font-bold text-amber-300">*</span> แถวนี้รวมเพจที่ไม่มี Pancake: ลีดและค่าลีดนับเฉพาะเพจที่มี Pancake · ตัวเลข<span className="text-amber-300">สีส้ม</span> = แชทจาก Meta ไม่ใช่ลีด</p>;
}
