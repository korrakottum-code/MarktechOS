"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarClock, CheckCircle2, Circle, ListChecks, Loader2, MessageCircle, Megaphone, Server } from "lucide-react";

// ── Types (mirror /api/actions) ──────────────────────────────────────────────
type Level = "urgent" | "today" | "routine";
type Area = "ads" | "chat" | "data" | "routine";
type Who = "owner" | "accountOwner" | "ads" | "chatLead" | "chatAdmin" | "tech";
interface ActionItem {
  id: string; level: Level; area: Area; who: Who; due: string;
  pageId: string; pageName: string; title: string; evidence: string; todo: string[];
}
interface ActionsData {
  today: string; adsDay: string;
  counts: Record<Level, number>;
  items: ActionItem[];
}

const WHO_LABEL: Record<Who, string> = {
  owner: "เจ้าของ", accountOwner: "ผู้ดูแลลูกค้า", ads: "คนยิงแอด",
  chatLead: "หัวหน้าแอดมิน", chatAdmin: "แอดมิน", tech: "ทีมระบบ",
};
const LEVEL: Record<Level, { label: string; note: string; tone: string }> = {
  urgent: { label: "ด่วน", note: "ทำก่อนเที่ยง", tone: "border-rose-500/40 bg-rose-500/10 text-rose-300" },
  today: { label: "วันนี้", note: "ให้เสร็จก่อนเลิกงาน", tone: "border-amber-500/40 bg-amber-500/10 text-amber-200" },
  routine: { label: "งานประจำ", note: "ทำตามรอบ", tone: "border-sky-500/40 bg-sky-500/10 text-sky-200" },
};
const AREA_ICON: Record<Area, typeof Megaphone> = {
  ads: Megaphone, chat: MessageCircle, data: Server, routine: CalendarClock,
};

// Ticks are kept per browser and per day, so a fresh list shows every morning.
const doneKey = (day: string) => `actions-done-${day}`;

function ActionCard({ item, done, onToggle }: { item: ActionItem; done: boolean; onToggle: () => void }) {
  const Icon = AREA_ICON[item.area];
  return (
    <div className={`rounded-2xl border border-border bg-navy-900 p-4 ${done ? "opacity-50" : ""}`}>
      <div className="flex items-start gap-3">
        <button onClick={onToggle} className="mt-0.5 shrink-0 text-foreground-muted hover:text-gold-400" aria-label={done ? "ยกเลิกว่าเสร็จแล้ว" : "ทำเสร็จแล้ว"}>
          {done ? <CheckCircle2 size={20} className="text-emerald-400" /> : <Circle size={20} />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Icon size={15} className="text-gold-400 shrink-0" />
            <p className={`text-base font-bold text-foreground ${done ? "line-through" : ""}`}>{item.title}</p>
          </div>
          {item.pageName && (
            <p className="text-sm text-foreground mt-0.5 truncate" title={item.pageName}>
              {item.pageId ? <Link href={`/journey?pages=${item.pageId}`} className="hover:text-gold-400">{item.pageName}</Link> : item.pageName}
            </p>
          )}
          <p className="text-[13px] text-foreground-muted mt-1">{item.evidence}</p>
          <ul className="mt-2 space-y-0.5">
            {item.todo.map(t => <li key={t} className="text-sm text-foreground">• {t}</li>)}
          </ul>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold text-gold-400 whitespace-nowrap">{item.due}</p>
          <p className="text-[13px] text-foreground-muted whitespace-nowrap">{WHO_LABEL[item.who]}</p>
        </div>
      </div>
    </div>
  );
}

export default function ActionsPage() {
  const [result, setResult] = useState<{ data: ActionsData | null; error: string | null } | null>(null);
  const [who, setWho] = useState<Who | "all">("all");
  const [done, setDone] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/actions", { signal: ctrl.signal })
      .then(async r => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j as ActionsData;
      })
      .then(data => {
        let saved: Record<string, boolean> = {};
        try { saved = JSON.parse(localStorage.getItem(doneKey(data.today)) || "{}"); } catch { /* ignore */ }
        setDone(saved);
        setResult({ data, error: null });
      })
      .catch(e => { if (e.name !== "AbortError") setResult({ data: null, error: e.message }); });
    return () => ctrl.abort();
  }, []);

  const data = result?.data ?? null;
  const toggle = (id: string) => {
    if (!data) return;
    const next = { ...done, [id]: !done[id] };
    setDone(next);
    try { localStorage.setItem(doneKey(data.today), JSON.stringify(next)); } catch { /* ignore */ }
  };

  const items = useMemo(() => (data?.items ?? []).filter(i => who === "all" || i.who === who), [data, who]);
  const whoCounts = useMemo(() => {
    const c: Partial<Record<Who, number>> = {};
    for (const i of data?.items ?? []) if (i.level !== "routine") c[i.who] = (c[i.who] ?? 0) + 1;
    return c;
  }, [data]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground flex items-center gap-2"><ListChecks size={20} className="text-gold-400" /> งานวันนี้</h1>
        <p className="text-sm text-foreground-muted mt-1">
          ระบบเช็กทุกบัญชีให้ทุกเช้า แล้วบอกว่าใครต้องทำอะไร ภายในกี่โมง
          {data && <> · ตัวเลขแอดของวันที่ {data.adsDay} เทียบกับ 7 วันก่อนหน้า</>}
        </p>
      </div>

      {result?.error && <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/10 text-base text-rose-300">{result.error}</div>}
      {!result && <div className="flex items-center gap-2 text-foreground-muted text-base"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && (
        <>
          <div className="grid grid-cols-3 gap-3">
            {(["urgent", "today", "routine"] as Level[]).map(l => (
              <div key={l} className={`rounded-2xl border px-4 py-3 ${LEVEL[l].tone}`}>
                <p className="text-[13px] font-medium">{LEVEL[l].label} · {LEVEL[l].note}</p>
                <p className="text-2xl font-bold leading-tight">{data.counts[l]}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {(["all", "owner", "accountOwner", "ads", "chatLead", "chatAdmin", "tech"] as const).map(w => (
              <button key={w} onClick={() => setWho(w)}
                className={`px-3 py-1.5 rounded-full border text-sm ${who === w ? "border-gold-400 text-gold-400 bg-gold-400/10" : "border-border text-foreground-muted hover:text-foreground"}`}>
                {w === "all" ? "ทุกคน" : WHO_LABEL[w]}{w !== "all" && whoCounts[w] ? ` (${whoCounts[w]})` : ""}
              </button>
            ))}
          </div>

          {(["urgent", "today", "routine"] as Level[]).map(l => {
            const list = items.filter(i => i.level === l);
            if (!list.length) return null;
            return (
              <section key={l} className="space-y-2">
                <h2 className="text-base font-bold text-foreground">{LEVEL[l].label} <span className="text-foreground-muted font-normal text-sm">· {LEVEL[l].note}</span></h2>
                {list.map(i => <ActionCard key={i.id} item={i} done={!!done[i.id]} onToggle={() => toggle(i.id)} />)}
              </section>
            );
          })}

          {items.length === 0 && <p className="text-base text-foreground-muted">ไม่มีงานค้างสำหรับคนกลุ่มนี้</p>}

          <div className="p-3 rounded-xl border border-border bg-navy-900 text-[13px] text-foreground-muted flex gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <div>
              <p>• ทุกงานมาจากกฎที่ตั้งไว้ ไม่ได้ให้ AI เดา และแสดงตัวเลขที่ทำให้งานนั้นขึ้นมา</p>
              <p>• ยังไม่ได้ผูกผู้ดูแลรายบัญชี จึงแบ่งงานตามตำแหน่งไปก่อน</p>
              <p>• ติ๊กว่าเสร็จจะจำไว้เฉพาะในเครื่องนี้ และเริ่มใหม่ทุกวัน</p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
