"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Eye, EyeOff, Layers, Search } from "lucide-react";
import { useAuthSession } from "@/lib/use-auth-session";
import { isClientRole } from "@/lib/auth/permissions";
import { useExcludedPages } from "@/lib/use-excluded-pages";

interface PageItem { pageId: string; pageName: string }

/**
 * Chooses which Facebook pages a report shows. The choice lives in the
 * `pages` URL param, so it survives reloads and can be shared as a link.
 * Replaces the page list that used to sit in the old sidebar.
 */
export default function PagePicker() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuthSession();
  const { toggleExclude, isExcluded } = useExcludedPages();
  const [pages, setPages] = useState<PageItem[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const urlPages = searchParams.get("pages") ?? "";
  // Clicks update this local copy at once; the URL follows. Reading the
  // selection only from the URL lost ticks when several boxes were clicked
  // before the URL had caught up, so boxes and report stopped matching.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(urlPages ? urlPages.split(",") : []));
  const lastWritten = useRef(urlPages);
  useEffect(() => {
    if (urlPages !== lastWritten.current) {
      lastWritten.current = urlPages;
      setSelected(new Set(urlPages ? urlPages.split(",") : []));
    }
  }, [urlPages]);
  const isClient = user ? isClientRole(user.role) : false;

  useEffect(() => {
    fetch("/api/pages").then(r => (r.ok ? r.json() : { pages: [] })).then(d => setPages(d.pages ?? [])).catch(() => {});
  }, []);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function apply(next: Set<string>) {
    setSelected(next);
    const value = [...next].join(",");
    lastWritten.current = value;
    const params = new URLSearchParams(window.location.search);
    if (next.size > 0) params.set("pages", value);
    else params.delete("pages");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // A client with a single page sees it straight away.
  useEffect(() => {
    if (isClient && pages.length === 1 && selected.size === 0) apply(new Set([pages[0].pageId]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClient, pages, selected.size]);

  if (isClient && pages.length <= 1) return null;

  const q = query.trim().toLowerCase();
  const visible = pages.filter(p => !isExcluded(p.pageId) && p.pageName.toLowerCase().includes(q));
  const hidden = pages.filter(p => isExcluded(p.pageId) && p.pageName.toLowerCase().includes(q));
  const allOn = visible.length > 0 && visible.every(p => selected.has(p.pageId));

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    apply(next);
  };
  const toggleAll = () => {
    const next = new Set(selected);
    visible.forEach(p => (allOn ? next.delete(p.pageId) : next.add(p.pageId)));
    apply(next);
  };

  const label = selected.size === 0 ? "ทุกเพจ" : selected.size === 1
    ? pages.find(p => selected.has(p.pageId))?.pageName ?? "1 เพจ"
    : `${selected.size} เพจ`;

  return (
    <div ref={boxRef} className="relative">
      <button onClick={() => setOpen(o => !o)}
        className="flex max-w-[320px] items-center gap-2 rounded-xl bg-os-card px-3.5 py-2 text-[14px] font-medium text-os-text ring-1 ring-white/[0.08] transition hover:ring-white/[0.16]">
        <Layers size={15} className="shrink-0 text-os-lime" />
        <span className="truncate">{label}</span>
        <ChevronDown size={15} className={`shrink-0 text-os-muted transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-2 w-[min(360px,calc(100vw-2rem))] rounded-2xl bg-os-raised p-3 shadow-2xl shadow-black/60 ring-1 ring-white/[0.08]">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-os-muted" />
            <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="ค้นหาเพจ"
              className="w-full rounded-xl bg-os-bg/70 py-2 pl-9 pr-3 text-[14px] text-os-text outline-none ring-1 ring-white/[0.08] focus:ring-os-lime/50" />
          </div>
          <div className="mt-2 flex items-center justify-between px-1 text-[12px]">
            <button onClick={toggleAll} className="text-os-lime hover:brightness-110">{allOn ? "ไม่เลือกที่เห็น" : "เลือกทั้งหมดที่เห็น"}</button>
            {selected.size > 0 && <button onClick={() => apply(new Set())} className="text-os-muted hover:text-os-text">ล้าง ({selected.size})</button>}
          </div>
          <ul className="mt-1 max-h-[46vh] overflow-y-auto">
            {visible.map(p => {
              const on = selected.has(p.pageId);
              return (
                <li key={p.pageId} className="group flex items-center gap-1 rounded-lg hover:bg-white/[0.04]">
                  <button onClick={() => toggle(p.pageId)} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2 text-left">
                    <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] ring-1 ${on ? "bg-os-lime ring-os-lime text-os-bg" : "ring-white/20 text-transparent"}`}>
                      <Check size={12} strokeWidth={3} />
                    </span>
                    <span className={`truncate text-[13px] ${on ? "text-os-text" : "text-os-muted"}`} title={p.pageName}>{p.pageName}</span>
                  </button>
                  {!isClient && (
                    <button onClick={() => toggleExclude(p.pageId)} title="ซ่อนเพจนี้จากรายการ"
                      className="mr-1 rounded-md p-1.5 text-os-faint opacity-0 transition hover:text-os-text group-hover:opacity-100">
                      <EyeOff size={14} />
                    </button>
                  )}
                </li>
              );
            })}
            {visible.length === 0 && <li className="px-2 py-3 text-[13px] text-os-muted">ไม่พบเพจ</li>}
          </ul>
          {hidden.length > 0 && (
            <div className="mt-2 border-t border-white/[0.06] pt-2">
              <button onClick={() => setShowHidden(s => !s)} className="px-1 text-[12px] text-os-muted hover:text-os-text">
                เพจที่ซ่อนไว้ ({hidden.length}) {showHidden ? "▴" : "▾"}
              </button>
              {showHidden && (
                <ul className="mt-1 max-h-40 overflow-y-auto">
                  {hidden.map(p => (
                    <li key={p.pageId} className="flex items-center gap-2 px-2 py-1.5">
                      <span className="min-w-0 flex-1 truncate text-[13px] text-os-faint">{p.pageName}</span>
                      <button onClick={() => toggleExclude(p.pageId)} title="แสดงเพจนี้" className="rounded-md p-1 text-os-muted hover:text-os-text"><Eye size={14} /></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
