"use client";

import { useState } from "react";
import { CalendarClock, Check, Loader2, UserRound } from "lucide-react";
import { dueBucket, dueLabel, patchTask, type DueBucket, type TeamTask } from "@/lib/agency/tasks";

const CHIP: Record<DueBucket, string> = {
  overdue: "bg-rose-400/15 text-rose-300", today: "bg-amber-400/15 text-amber-200",
  soon: "bg-sky-400/15 text-sky-200", later: "bg-white/[0.06] text-os-muted",
};

// ── One task ─────────────────────────────────────────────────────────────────
export default function TaskLine({ t, onChange }: { t: TeamTask; onChange: (t: TeamTask) => void }) {
  const [busy, setBusy] = useState(false);
  const b = dueBucket(t.dueDate);
  const done = t.status === "done";
  const run = async (data: Parameters<typeof patchTask>[1]) => {
    setBusy(true);
    try { onChange(await patchTask(t.id, data)); } catch { /* keep as is */ } finally { setBusy(false); }
  };
  return (
    <div className={`flex items-start gap-3 rounded-2xl bg-os-card px-4 py-3 ring-1 ring-white/[0.06] ${done ? "opacity-60" : ""}`}>
      <button onClick={() => run({ status: done ? "todo" : "done" })} disabled={busy}
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-2 transition ${done ? "bg-emerald-400 text-os-bg ring-emerald-400" : "text-transparent ring-white/[0.15] hover:ring-os-lime"}`}>
        {busy ? <Loader2 size={12} className="animate-spin text-os-muted" /> : <Check size={13} />}
      </button>
      <div className="min-w-0 flex-1">
        <p className={`text-[15px] font-medium ${done ? "text-os-muted line-through" : "text-os-text"}`}>{t.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px]">
          <span className="inline-flex items-center gap-1 rounded-full bg-os-violet/15 px-2 py-0.5 text-os-violet"><UserRound size={11} />{t.assignee}</span>
          {!done && <span className={`rounded-full px-2 py-0.5 ${CHIP[b]}`}>{dueLabel(t.dueDate)}</span>}
          {done && t.doneAt && <span className="text-emerald-300">เสร็จแล้ว</span>}
          {t.status === "doing" && <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-sky-200">กำลังทำ</span>}
          {t.source && <span className="text-os-faint">· {t.source}</span>}
        </div>
      </div>
      {!done && (
        <div className="flex shrink-0 items-center gap-1.5">
          <button onClick={() => run({ status: t.status === "doing" ? "todo" : "doing" })} disabled={busy}
            className={`rounded-lg px-2.5 py-1 text-[12px] ring-1 transition ${t.status === "doing" ? "bg-sky-400/15 text-sky-200 ring-sky-400/30" : "text-os-muted ring-white/[0.08] hover:text-os-text"}`}>
            กำลังทำ
          </button>
          <label className="relative cursor-pointer rounded-lg p-1.5 text-os-faint ring-1 ring-white/[0.08] hover:text-os-text" title="เลื่อนวันส่ง">
            <CalendarClock size={14} />
            <input type="date" value={t.dueDate} onChange={e => e.target.value && run({ dueDate: e.target.value })}
              className="absolute inset-0 cursor-pointer opacity-0 [color-scheme:dark]" />
          </label>
        </div>
      )}
    </div>
  );
}

