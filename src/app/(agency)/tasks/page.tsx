"use client";

import { useEffect, useMemo, useState } from "react";
import { useMyName } from "@/lib/use-my-name";
import { Check, ChevronDown, ClipboardList, Loader2, Plus, Trash2 } from "lucide-react";
import { addDays, bkkToday, dueBucket, thShort, type DueBucket, type TeamTask } from "@/lib/agency/tasks";
import TaskLine from "@/components/agency/TaskLine";

const BUCKET: Record<DueBucket, { label: string; dot: string; chip: string }> = {
  overdue: { label: "เลยกำหนด", dot: "bg-rose-400", chip: "bg-rose-400/15 text-rose-300" },
  today: { label: "ส่งวันนี้", dot: "bg-amber-400", chip: "bg-amber-400/15 text-amber-200" },
  soon: { label: "ภายใน 7 วัน", dot: "bg-sky-400", chip: "bg-sky-400/15 text-sky-200" },
  later: { label: "ทีหลัง", dot: "bg-zinc-500", chip: "bg-white/[0.06] text-os-muted" },
};
const ORDER: DueBucket[] = ["overdue", "today", "soon", "later"];

interface Draft { title: string; assignee: string; dueDate: string }

// ── Add tasks from a meeting ─────────────────────────────────────────────────
function MeetingForm({ people, onAdded }: { people: string[]; onAdded: (t: TeamTask[]) => void }) {
  const today = bkkToday();
  const blank = (): Draft => ({ title: "", assignee: "", dueDate: addDays(today, 1) });
  const [source, setSource] = useState(`ประชุม ${thShort(today)}`);
  const [rows, setRows] = useState<Draft[]>([blank(), blank(), blank()]);
  const [state, setState] = useState<{ busy: boolean; msg: string; error?: boolean }>({ busy: false, msg: "" });

  const set = (i: number, k: keyof Draft, v: string) => setRows(rs => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const filled = rows.filter(r => r.title.trim());

  const save = async () => {
    const missing = filled.findIndex(r => !r.assignee.trim() || !r.dueDate);
    if (filled.length === 0) return setState({ busy: false, msg: "ใส่อย่างน้อย 1 งาน", error: true });
    if (missing >= 0) return setState({ busy: false, msg: `งาน "${filled[missing].title}" ยังไม่มีคนรับหรือวันส่ง`, error: true });
    setState({ busy: true, msg: "" });
    try {
      const r = await fetch("/api/tasks", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tasks: filled.map(f => ({ ...f, source })) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      onAdded(j.tasks);
      setRows([blank(), blank(), blank()]);
      setState({ busy: false, msg: `บันทึก ${j.tasks.length} งานแล้ว` });
    } catch (e) {
      setState({ busy: false, msg: e instanceof Error ? e.message : String(e), error: true });
    }
  };

  const input = "w-full rounded-xl bg-os-bg/70 px-3 py-2 text-sm text-os-text outline-none ring-1 ring-white/[0.08] transition placeholder:text-os-faint focus:ring-os-lime/50";
  return (
    <div className="rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06] lg:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="flex items-center gap-2 text-base font-bold text-os-text">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-os-lime/10 text-os-lime"><Plus size={16} /></span>
          จดงานจากประชุม
        </h3>
        <input value={source} onChange={e => setSource(e.target.value)} className={`${input} max-w-[260px]`} placeholder="ชื่อประชุม" />
      </div>
      <datalist id="task-people">{people.map(p => <option key={p} value={p} />)}</datalist>
      <div className="mt-4 space-y-2">
        <div className="hidden grid-cols-[1fr_180px_160px_36px] gap-2 px-1 text-[12px] text-os-faint md:grid">
          <span>งาน</span><span>คนรับ</span><span>วันส่ง</span><span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_180px_160px_36px]">
            <input value={r.title} onChange={e => set(i, "title", e.target.value)} placeholder="เช่น ทำแอดโปรปีใหม่ให้ NV สกล" className={input} />
            <input value={r.assignee} onChange={e => set(i, "assignee", e.target.value)} list="task-people" placeholder="ชื่อคนรับ" className={input} />
            <input type="date" value={r.dueDate} onChange={e => set(i, "dueDate", e.target.value)} className={`${input} [color-scheme:dark]`} />
            <button onClick={() => setRows(rs => (rs.length > 1 ? rs.filter((_, j) => j !== i) : [blank()]))}
              className="flex items-center justify-center rounded-xl text-os-faint hover:bg-white/[0.05] hover:text-os-text"><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={() => setRows(rs => [...rs, blank()])} className="rounded-xl px-3 py-2 text-[13px] text-os-muted ring-1 ring-white/[0.08] hover:text-os-text">+ เพิ่มแถว</button>
        <button onClick={save} disabled={state.busy}
          className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-os-lime to-os-lime-strong px-4 py-2 text-sm font-bold text-os-bg disabled:opacity-50">
          {state.busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} {filled.length ? `บันทึก ${filled.length} งาน` : "บันทึกงาน"}
        </button>
        {state.msg && <span className={`text-[13px] ${state.error ? "text-rose-300" : "text-emerald-300"}`}>{state.msg}</span>}
      </div>
    </div>
  );
}

export default function TasksPage() {
  const [result, setResult] = useState<{ tasks: TeamTask[] | null; error: string | null } | null>(null);
  const [personPick, setPerson] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/tasks", { signal: ctrl.signal })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`); return j.tasks as TeamTask[]; })
      .then(tasks => setResult({ tasks, error: null }))
      .catch(e => { if (e.name !== "AbortError") setResult({ tasks: null, error: e.message }); });
    return () => ctrl.abort();
  }, []);

  const tasks = useMemo(() => result?.tasks ?? [], [result]);
  const upsert = (t: TeamTask) => setResult(r => ({ error: null, tasks: [...(r?.tasks ?? []).filter(x => x.id !== t.id), t] }));
  const people = useMemo(() => [...new Set(tasks.map(t => t.assignee))].sort(), [tasks]);
  // Open on the signed-in person's own pages and tasks when their name is in the list.
  const me = useMyName(people);
  const person = personPick ?? me ?? "all";
  const mine = useMemo(() => tasks.filter(t => person === "all" || t.assignee === person), [tasks, person]);
  const open = mine.filter(t => t.status !== "done" && t.status !== "cancelled").sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const done = mine.filter(t => t.status === "done").sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
  const count = (b: DueBucket) => open.filter(t => dueBucket(t.dueDate) === b).length;

  // Per person: how many open, how many late, so a lead can see who is behind.
  const board = useMemo(() => people.map(p => {
    const o = tasks.filter(t => t.assignee === p && (t.status === "todo" || t.status === "doing"));
    return { p, open: o.length, late: o.filter(t => dueBucket(t.dueDate) === "overdue").length };
  }).sort((a, b) => b.late - a.late || b.open - a.open), [people, tasks]);

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-os-card via-os-card to-os-panel p-6 ring-1 ring-white/[0.06] lg:p-7">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-os-violet/10 blur-3xl" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[12px] text-os-muted">
              <ClipboardList size={12} className="text-os-lime" /> จากประชุมและงานที่สั่ง
            </p>
            <h1 className="mt-3 text-[28px] font-bold tracking-tight text-os-text">งานที่มอบหมาย</h1>
            <p className="mt-1 max-w-xl text-sm text-os-muted">จดงานตอนประชุม ใส่คนรับกับวันส่ง แล้วงานจะเด้งในหน้างานวันนี้ของคนนั้นจนกว่าจะติ๊กเสร็จ</p>
          </div>
          <div className="grid grid-cols-3 gap-2 sm:flex sm:gap-3">
            {(["overdue", "today", "soon"] as DueBucket[]).map(b => (
              <div key={b} className="rounded-2xl sm:min-w-[110px] bg-white/[0.04] px-3 py-3 sm:px-4 ring-1 ring-white/[0.06]">
                <p className="flex items-center gap-1.5 text-[12px] text-os-muted"><span className={`h-1.5 w-1.5 rounded-full ${BUCKET[b].dot}`} />{BUCKET[b].label}</p>
                <p className="mt-1 text-[28px] font-bold leading-none text-os-text">{count(b)}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <MeetingForm people={people} onAdded={ts => ts.forEach(upsert)} />

      {result?.error && <div className="rounded-2xl bg-rose-500/10 p-4 text-sm text-rose-300 ring-1 ring-rose-500/30">{result.error}</div>}
      {!result && <div className="flex items-center gap-2 text-sm text-os-muted"><Loader2 size={16} className="animate-spin" /> กำลังโหลด…</div>}

      {result?.tasks && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-6">
            <div className="flex w-fit flex-wrap gap-1 rounded-2xl bg-white/[0.03] p-1 ring-1 ring-white/[0.06]">
              {["all", ...people].map(p => (
                <button key={p} onClick={() => setPerson(p)}
                  className={`rounded-xl px-3.5 py-1.5 text-[13px] transition ${person === p ? "bg-os-lime font-semibold text-os-bg" : "text-os-muted hover:text-os-text"}`}>
                  {p === "all" ? "ทุกคน" : p}
                </button>
              ))}
            </div>
            {open.length === 0 && <p className="rounded-2xl bg-os-card p-6 text-center text-sm text-os-muted ring-1 ring-white/[0.06]">ไม่มีงานค้าง</p>}
            {ORDER.map(b => {
              const list = open.filter(t => dueBucket(t.dueDate) === b);
              if (!list.length) return null;
              return (
                <section key={b}>
                  <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-os-text">
                    <span className={`h-2 w-2 rounded-full ${BUCKET[b].dot}`} />{BUCKET[b].label}<span className="font-normal text-os-faint">· {list.length} งาน</span>
                  </h2>
                  <div className="space-y-2">{list.map(t => <TaskLine key={t.id} t={t} onChange={upsert} />)}</div>
                </section>
              );
            })}
            {done.length > 0 && (
              <section>
                <button onClick={() => setShowDone(s => !s)} className="flex items-center gap-2 text-sm font-semibold text-os-muted hover:text-os-text">
                  <ChevronDown size={15} className={`transition ${showDone ? "" : "-rotate-90"}`} /> เสร็จแล้ว 14 วันล่าสุด · {done.length}
                </button>
                {showDone && <div className="mt-2.5 space-y-2">{done.map(t => <TaskLine key={t.id} t={t} onChange={upsert} />)}</div>}
              </section>
            )}
          </div>

          <aside className="h-fit rounded-[20px] bg-os-card p-5 ring-1 ring-white/[0.06]">
            <h3 className="text-sm font-semibold text-os-text">ใครค้างอะไรอยู่</h3>
            <ul className="mt-3 divide-y divide-white/[0.05]">
              {board.map(r => (
                <li key={r.p}>
                  <button onClick={() => setPerson(r.p)} className="flex w-full items-center justify-between py-2.5 text-left">
                    <span className="text-[14px] text-os-text">{r.p}</span>
                    <span className="flex gap-1.5">
                      {r.late > 0 && <span className="rounded-full bg-rose-400/15 px-2 py-0.5 text-[12px] text-rose-300">เลย {r.late}</span>}
                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[12px] text-os-muted">ค้าง {r.open}</span>
                    </span>
                  </button>
                </li>
              ))}
              {board.length === 0 && <li className="py-2 text-[13px] text-os-faint">ยังไม่มีงาน</li>}
            </ul>
          </aside>
        </div>
      )}
    </div>
  );
}
