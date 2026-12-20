"use client";

import { useEffect, useMemo, useState } from "react";
import { useMyName } from "@/lib/use-my-name";
import Link from "next/link";
import TaskLine from "@/components/agency/TaskLine";
import { dueBucket, type TeamTask } from "@/lib/agency/tasks";
import { thDate } from "@/lib/thai-date";
import {
  AlertOctagon, ArrowUpRight, CalendarClock, Check, ChevronDown, Clock, Loader2,
  Megaphone, MessageCircle, Server, Sparkles,
} from "lucide-react";

// ── Types (mirror /api/actions) ──────────────────────────────────────────────
type Level = "urgent" | "today" | "routine";
type Area = "ads" | "chat" | "data" | "routine";
type Who = "am" | "ae" | "pm" | "adOpt" | "graphic" | "clinicAdmin" | "tech";
interface ActionItem {
  id: string; level: Level; area: Area; who: Who; due: string;
  pageId: string; pageName: string; owner?: string; title: string; evidence: string; todo: string[];
}
interface ActionsData {
  today: string; adsDay: string;
  counts: Record<Level, number>;
  items: ActionItem[];
}

const WHO_LABEL: Record<Who, string> = {
  am: "ผู้ดูแลลูกค้า (AM)", ae: "ดูแลบัญชี (AE)", pm: "หัวหน้าโปรเจกต์", adOpt: "คนยิงแอด", graphic: "กราฟิก",
  clinicAdmin: "แอดมินคลินิก", tech: "ทีมระบบ",
};
const WHO_ORDER: Who[] = ["am", "ae", "pm", "adOpt", "graphic", "clinicAdmin", "tech"];

const LEVEL_STYLE: Record<Level, { label: string; note: string; dot: string; bar: string; text: string; soft: string }> = {
  urgent: { label: "ด่วน", note: "ก่อนเที่ยง", dot: "bg-rose-400", bar: "bg-rose-400", text: "text-rose-300", soft: "bg-rose-400/10" },
  today: { label: "วันนี้", note: "ก่อนเลิกงาน", dot: "bg-amber-400", bar: "bg-amber-400", text: "text-amber-200", soft: "bg-amber-400/10" },
  routine: { label: "งานประจำ", note: "ตามรอบ", dot: "bg-sky-400", bar: "bg-sky-400", text: "text-sky-200", soft: "bg-sky-400/10" },
};
const AREA: Record<Area, { icon: typeof Megaphone; label: string }> = {
  ads: { icon: Megaphone, label: "แอด" },
  chat: { icon: MessageCircle, label: "แชท" },
  data: { icon: Server, label: "ข้อมูล" },
  routine: { icon: CalendarClock, label: "งานประจำ" },
};

const doneKey = (day: string) => `actions-done-${day}`;
const TH_DAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const thaiDate = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  return `วัน${TH_DAYS[d.getUTCDay()]}ที่ ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`;
};

// ── Progress ring ────────────────────────────────────────────────────────────
function Ring({ done, total }: { done: number; total: number }) {
  const r = 26, c = 2 * Math.PI * r, p = total ? done / total : 0;
  return (
    <div className="relative h-16 w-16 shrink-0">
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="currentColor" strokeWidth="6" className="text-white/[0.06]" />
        <circle cx="32" cy="32" r={r} fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${c * p} ${c}`} className="text-emerald-400 transition-all duration-500" />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="text-base font-bold text-os-text">{done}</span>
        <span className="text-[10px] text-os-muted">/{total}</span>
      </div>
    </div>
  );
}

// ── One task row ─────────────────────────────────────────────────────────────
function TaskRow({ item, done, onToggle }: { item: ActionItem; done: boolean; onToggle: () => void }) {
  const [open, setOpen] = useState(false);
  const L = LEVEL_STYLE[item.level];
  const Icon = AREA[item.area].icon;
  return (
    <div className={`group relative overflow-hidden rounded-2xl bg-white/[0.025] ring-1 ring-white/[0.06] transition hover:bg-white/[0.04] hover:ring-white/[0.1] ${done ? "opacity-45" : ""}`}>
      <span className={`absolute left-0 top-0 h-full w-[3px] ${L.bar}`} />
      <div className="flex items-start gap-3 py-3.5 pl-4 pr-3 sm:gap-3.5 sm:pl-5 sm:pr-4">
        <button onClick={onToggle} aria-label={done ? "ยกเลิกว่าเสร็จแล้ว" : "ทำเสร็จแล้ว"}
          className={`mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border transition ${
            done ? "border-emerald-400 bg-emerald-400 text-os-bg" : "border-white/20 text-transparent hover:border-emerald-400/70 hover:text-emerald-400/70"}`}>
          <Check size={13} strokeWidth={3} />
        </button>

        <div className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:flex ${L.soft}`}>
          <Icon size={17} className={L.text} />
        </div>

        <button onClick={() => setOpen(o => !o)} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <p className={`text-[15px] font-semibold text-os-text ${done ? "line-through decoration-white/40" : ""}`}>{item.title}</p>
            {item.pageName && <span className="truncate text-[13px] text-os-muted max-w-[340px]" title={item.pageName}>· {item.pageName}</span>}
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-os-muted">{item.evidence}</p>
          <div className="mt-2 flex flex-wrap gap-1.5 sm:hidden">
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${L.soft} ${L.text}`}>
              <Clock size={11} /> {item.due}
            </span>
            <span className="rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[12px] text-os-muted">{WHO_LABEL[item.who]}{item.owner ? ` · ${item.owner}` : ""}</span>
          </div>
        </button>

        <div className="hidden shrink-0 flex-col items-end gap-1.5 sm:flex">
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${L.soft} ${L.text}`}>
            <Clock size={11} /> {item.due}
          </span>
          <span className="rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[12px] text-os-muted">{WHO_LABEL[item.who]}{item.owner ? ` · ${item.owner}` : ""}</span>
        </div>

        <button onClick={() => setOpen(o => !o)} aria-label="ดูขั้นตอน"
          className="mt-1 shrink-0 rounded-lg p-1 text-os-muted transition hover:bg-white/[0.06] hover:text-os-text">
          <ChevronDown size={16} className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open && (
        <div className="mx-4 mb-4 rounded-xl sm:mx-5 sm:ml-[76px] bg-os-bg/70 px-4 py-3 ring-1 ring-white/[0.05]">
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-os-muted">ต้องทำ</p>
          <ol className="space-y-1.5">
            {item.todo.map((t, i) => (
              <li key={t} className="flex gap-2.5 text-[13px] text-os-text">
                <span className="mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-white/[0.07] text-[11px] text-os-muted">{i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
          {item.pageId && (
            <Link href={`/journey?pages=${item.pageId}`} className="mt-3 inline-flex items-center gap-1 text-[12px] text-os-lime hover:text-os-lime">
              ดูแชทและลูกค้าของเพจนี้ <ArrowUpRight size={12} />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

// Tasks of the same kind (same title once numbers are left out) sit in one card,
// so 20 pages with "ลูกค้าให้เบอร์แล้วแต่ยังไม่ได้คิว" read as one job, not 20.
function groupTasks(list: ActionItem[]) {
  const groups: { key: string; title: string; items: ActionItem[] }[] = [];
  const byKey = new Map<string, { key: string; title: string; items: ActionItem[] }>();
  for (const i of list) {
    const key = i.title.replace(/[\d,]+/g, "#");
    let g = byKey.get(key);
    if (!g) { g = { key, title: i.title.replace(/\s*[\d,]+\s*คน$/, ""), items: [] }; byKey.set(key, g); groups.push(g); }
    g.items.push(i);
  }
  return groups;
}

function TaskGroup({ title, items, done, onToggle }: { title: string; items: ActionItem[]; done: Record<string, boolean>; onToggle: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const left = items.filter(i => !done[i.id]).length;
  const people = items.reduce((n, i) => n + (Number(i.title.match(/([\d,]+)\s*คน$/)?.[1]?.replace(/,/g, "")) || 0), 0);
  const L = LEVEL_STYLE[items[0].level];
  return (
    <div className="overflow-hidden rounded-2xl bg-white/[0.025] ring-1 ring-white/[0.06]">
      <button onClick={() => setOpen(o => !o)} className="relative flex w-full items-start gap-3 py-3.5 pl-4 pr-3 text-left hover:bg-white/[0.03] sm:pl-5 sm:pr-4">
        <span className={`absolute left-0 top-0 h-full w-[3px] ${L.bar}`} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-os-text">{title} <span className="font-normal text-os-muted">· {items.length} เพจ{people ? ` · รวม ${people} คน` : ""}</span></p>
          {items.every(i => i.evidence === items[0].evidence)
            ? <p className="mt-1 text-[13px] text-os-muted">{items[0].evidence}</p>
            : <p className="mt-1 truncate text-[13px] text-os-muted">{items.map(i => i.pageName).join(" · ")}</p>}
          <p className="mt-1 text-[12px] text-os-faint">เหลือ {left} จาก {items.length} เพจ · กดเพื่อดูทีละเพจ</p>
        </div>
        <span className={`hidden shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium sm:inline-flex ${L.soft} ${L.text}`}><Clock size={11} /> {items[0].due}</span>
        <ChevronDown size={16} className={`mt-1 shrink-0 text-os-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="space-y-2 px-3 pb-3">{items.map(i => <TaskRow key={i.id} item={i} done={!!done[i.id]} onToggle={() => onToggle(i.id)} />)}</div>}
    </div>
  );
}

export default function ActionsPage() {
  const [result, setResult] = useState<{ data: ActionsData | null; error: string | null } | null>(null);
  const [who, setWho] = useState<Who | "all">("all");
  const [personPick, setPerson] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [assigned, setAssigned] = useState<TeamTask[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/tasks", { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : { tasks: [] }))
      .then(j => setAssigned(j.tasks ?? []))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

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

  const all = useMemo(() => data?.items ?? [], [data]);
  const people = useMemo(() => [...new Set([...all.map(i => i.owner), ...assigned.map(t => t.assignee)].filter((o): o is string => !!o))].sort(), [all, assigned]);
  // Open on the signed-in person's own pages and tasks when their name is in the list.
  const me = useMyName(people);
  const person = personPick ?? me ?? "all";
  // Meeting tasks that need attention today: late, due today, or being worked on.
  const assignedNow = useMemo(() => assigned
    .filter(t => (t.status === "todo" || t.status === "doing") && (person === "all" || t.assignee === person))
    .filter(t => t.status === "doing" || ["overdue", "today"].includes(dueBucket(t.dueDate)))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate)), [assigned, person]);
  const updateAssigned = (t: TeamTask) => setAssigned(list => list.map(x => (x.id === t.id ? t : x)));
  const items = useMemo(() => all.filter(i =>
    (who === "all" || i.who === who) && (person === "all" || i.level === "routine" || i.owner === person)), [all, who, person]);
  const tasks = items.filter(i => i.level !== "routine");
  const routine = items.filter(i => i.level === "routine");
  // Count only the tasks in the lists, so "done of total" matches ด่วน + วันนี้.
  const doneCount = tasks.filter(i => done[i.id]).length;
  const whoCounts = useMemo(() => {
    const c: Partial<Record<Who, number>> = {};
    for (const i of all) if (i.level !== "routine" && !done[i.id]) c[i.who] = (c[i.who] ?? 0) + 1;
    return c;
  }, [all, done]);
  const topPages = useMemo(() => {
    const m = new Map<string, { name: string; n: number; urgent: number }>();
    for (const i of all) {
      if (!i.pageId || done[i.id]) continue;
      const e = m.get(i.pageId) ?? { name: i.pageName, n: 0, urgent: 0 };
      e.n++; if (i.level === "urgent") e.urgent++;
      m.set(i.pageId, e);
    }
    return [...m.values()].sort((a, b) => b.urgent - a.urgent || b.n - a.n).slice(0, 6);
  }, [all, done]);

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-6 ring-1 ring-white/[0.06] lg:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-lime/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted">
              <Sparkles size={12} className="text-os-lime" /> {data ? thaiDate(data.today) : "กำลังโหลด"}
            </p>
            <h1 className="mt-3 text-[28px] font-bold tracking-tight text-os-text">งานวันนี้</h1>
            <p className="mt-1 max-w-xl text-sm text-os-muted">
              ระบบเช็กทุกบัญชีให้ตอนเช้า แล้วบอกว่าใครต้องทำอะไร ภายในกี่โมง
              {data && <> · ตัวเลขแอดของ {thDate(data.adsDay)} เทียบเฉลี่ย 7 วันก่อนหน้า</>}
            </p>
          </div>
          {data && (
            <div className="flex flex-wrap items-center gap-3">
              {(["urgent", "today"] as Level[]).map(l => (
                <div key={l} className="min-w-[104px] flex-1 rounded-2xl sm:flex-none sm:min-w-[118px] bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.06]">
                  <p className="flex items-center gap-1.5 text-[12px] text-os-muted">
                    <span className={`h-1.5 w-1.5 rounded-full ${LEVEL_STYLE[l].dot}`} /> {LEVEL_STYLE[l].label}
                  </p>
                  <p className="mt-1 text-[28px] font-bold leading-none text-os-text">
                    {all.filter(i => i.level === l && !done[i.id]).length}
                  </p>
                  <p className="mt-1 text-[11px] text-os-muted">{LEVEL_STYLE[l].note}</p>
                </div>
              ))}
              <div className="flex items-center gap-3 rounded-2xl bg-white/[0.04] py-2 pl-2 pr-4 ring-1 ring-white/[0.06]">
                <Ring done={doneCount} total={tasks.length} />
                <div>
                  <p className="text-[12px] text-os-muted">ทำเสร็จ {doneCount} จาก {tasks.length} งาน</p>
                  <p className="text-sm font-semibold text-os-text">{tasks.length ? Math.round((doneCount / tasks.length) * 100) : 0}%</p>
                  <p className="mt-0.5 max-w-[150px] text-[11px] leading-snug text-os-faint">ติ๊กจำไว้ในเครื่องนี้เท่านั้น คนอื่นไม่เห็น</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {result?.error && <div className="rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-rose-500/30">{result.error}</div>}
      {!result && <div className="flex items-center gap-2 text-sm text-os-muted"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {data && (
        <>
          {/* Role switcher */}
          <div className="flex w-fit flex-wrap gap-1 rounded-2xl bg-white/[0.03] p-1 ring-1 ring-white/[0.06]">
            {(["all", ...WHO_ORDER] as const).map(w => {
              const on = who === w;
              const n = w === "all" ? undefined : whoCounts[w];
              return (
                <button key={w} onClick={() => setWho(w)}
                  className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[13px] transition ${
                    on ? "bg-os-lime font-semibold text-os-bg shadow-sm" : "text-os-muted hover:bg-white/[0.05] hover:text-os-text"}`}>
                  {w === "all" ? "ทุกตำแหน่ง" : WHO_LABEL[w]}
                  {n ? <span className={`rounded-full px-1.5 text-[11px] ${on ? "bg-os-bg/15" : "bg-white/[0.08]"}`}>{n}</span> : null}
                </button>
              );
            })}
          </div>

          {people.length > 0 && (
            <div className="-mt-2 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[12px] text-os-faint">ผู้ดูแลเพจ</span>
              {["all", ...people].map(p => (
                <button key={p} onClick={() => setPerson(p)}
                  className={`rounded-full px-3 py-1 text-[12px] ring-1 transition ${person === p ? "bg-os-violet/20 text-os-text ring-os-violet/50" : "text-os-muted ring-white/[0.08] hover:text-os-text"}`}>
                  {p === "all" ? "ทุกคน" : p}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
            {/* Tasks */}
            <div className="space-y-6">
              {assignedNow.length > 0 && (
                <section>
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-os-text">
                      <span className="h-2 w-2 rounded-full bg-os-violet" /> งานที่รับมอบหมาย
                      <span className="font-normal text-os-faint">เลยกำหนด ครบวันนี้ หรือกำลังทำ · {assignedNow.length} งาน</span>
                    </h2>
                    <Link href="/tasks" className="text-[12px] text-os-lime hover:underline">ดูทั้งหมด</Link>
                  </div>
                  <div className="space-y-2">{assignedNow.map(t => <TaskLine key={t.id} t={t} onChange={updateAssigned} />)}</div>
                </section>
              )}
              {(["urgent", "today"] as Level[]).map(l => {
                const list = tasks.filter(i => i.level === l);
                if (!list.length) return null;
                return (
                  <section key={l} className="space-y-2.5">
                    <div className="flex items-baseline gap-2 px-1">
                      <span className={`h-2 w-2 rounded-full ${LEVEL_STYLE[l].dot}`} />
                      <h2 className="text-sm font-semibold text-os-text">{LEVEL_STYLE[l].label}</h2>
                      <span className="text-[12px] text-os-muted">{LEVEL_STYLE[l].note} · {list.length} งาน</span>
                    </div>
                    {groupTasks(list).map(g => g.items.length >= 3
                      ? <TaskGroup key={g.key} title={g.title} items={g.items} done={done} onToggle={toggle} />
                      : g.items.map(i => <TaskRow key={i.id} item={i} done={!!done[i.id]} onToggle={() => toggle(i.id)} />))}
                  </section>
                );
              })}
              {tasks.length === 0 && (
                <div className="flex flex-col items-center gap-2 rounded-[20px] bg-white/[0.02] py-14 ring-1 ring-white/[0.06]">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-400/10"><Check className="text-emerald-400" /></div>
                  <p className="text-sm text-os-text">ไม่มีงานค้างสำหรับตำแหน่งนี้</p>
                </div>
              )}
            </div>

            {/* Side: today's schedule + pages to watch */}
            <aside className="space-y-4">
              <div className="rounded-[20px] bg-white/[0.025] p-5 ring-1 ring-white/[0.06]">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-os-text"><CalendarClock size={15} className="text-sky-300" /> ตารางวันนี้</h3>
                <ol className="relative mt-4 space-y-4 border-l border-white/[0.08] pl-5">
                  {routine.map(r => (
                    <li key={r.id} className="relative">
                      <button onClick={() => toggle(r.id)} aria-label="ทำเสร็จแล้ว"
                        className={`absolute -left-[27px] top-0.5 h-3.5 w-3.5 rounded-full ring-4 ring-os-card ${done[r.id] ? "bg-emerald-400" : "bg-sky-400"}`} />
                      <p className="text-[12px] font-semibold text-sky-200">{r.due} <span className="font-normal text-os-muted">· {WHO_LABEL[r.who]}</span></p>
                      <p className={`mt-0.5 text-[13px] text-os-text ${done[r.id] ? "line-through opacity-50" : ""}`}>{r.title}</p>
                      <p className="mt-0.5 text-[12px] text-os-muted">{r.todo.join(" · ")}</p>
                    </li>
                  ))}
                  {routine.length === 0 && <li className="text-[13px] text-os-muted">ไม่มีงานประจำของตำแหน่งนี้วันนี้</li>}
                </ol>
              </div>

              {topPages.length > 0 && (
                <div className="rounded-[20px] bg-white/[0.025] p-5 ring-1 ring-white/[0.06]">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-os-text"><AlertOctagon size={15} className="text-rose-300" /> เพจที่ต้องจับตา</h3>
                  <ul className="mt-3 divide-y divide-white/[0.05]">
                    {topPages.map(p => (
                      <li key={p.name} className="flex items-center justify-between gap-3 py-2.5">
                        <span className="truncate text-[13px] text-os-text" title={p.name}>{p.name}</span>
                        <span className="flex shrink-0 items-center gap-1">
                          {p.urgent > 0 && <span className="rounded-full bg-rose-400/10 px-2 py-0.5 text-[11px] text-rose-300">ด่วน {p.urgent}</span>}
                          {p.n - p.urgent > 0 && <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-200">วันนี้ {p.n - p.urgent}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="px-2 text-[11px] leading-relaxed text-os-muted/70">
                ทุกงานมาจากกฎที่ตั้งไว้ ไม่ได้ให้ AI เดา · งานของเพจไหนขึ้นชื่อผู้ดูแลเพจนั้น · ติ๊กเสร็จของงานในหน้านี้จำไว้ในเครื่องนี้และเริ่มใหม่ทุกวัน ส่วนงานที่มอบหมายบันทึกในระบบ ทุกคนเห็น
              </p>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
