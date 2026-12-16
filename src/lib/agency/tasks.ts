// Shared helpers for meeting tasks (client side).
export type TaskStatus = "todo" | "doing" | "done" | "cancelled";
export interface TeamTask {
  id: string; title: string; detail: string; assignee: string; dueDate: string;
  pageId: string; source: string; status: TaskStatus; createdBy: string;
  createdAt: string; doneAt: string | null;
}

export const bkkToday = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const TH_DAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
export const thShort = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  return `${TH_DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]}`;
};

export type DueBucket = "overdue" | "today" | "soon" | "later";
export function dueBucket(due: string, today = bkkToday()): DueBucket {
  const d = daysBetween(today, due);
  return d < 0 ? "overdue" : d === 0 ? "today" : d <= 7 ? "soon" : "later";
}
export function dueLabel(due: string, today = bkkToday()) {
  const d = daysBetween(today, due);
  if (d < 0) return `เลยกำหนด ${-d} วัน`;
  if (d === 0) return "ส่งวันนี้";
  if (d === 1) return "ส่งพรุ่งนี้";
  return `ส่ง ${thShort(due)}`;
}

export async function patchTask(id: string, data: Partial<Pick<TeamTask, "status" | "assignee" | "dueDate" | "title" | "detail">>) {
  const r = await fetch("/api/tasks", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...data }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j.task as TeamTask;
}
