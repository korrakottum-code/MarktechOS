import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { requireTeamMember } from "@/lib/server/require-team";

// ── /api/tasks ───────────────────────────────────────────────────────────────
// Work handed out in meetings. Any team member can read, add and tick off tasks;
// clients cannot see them.
//   GET                → open tasks + tasks finished in the last 14 days
//   POST {tasks:[…]}   → add one or many (from one meeting)
//   PATCH {id, …}      → change status / assignee / due date / title

export const dynamic = "force-dynamic";

const STATUSES = ["todo", "doing", "done", "cancelled"] as const;
type Status = (typeof STATUSES)[number];
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const who = (u: { email?: string | null; id: string }) => u.email ?? u.id;

export async function GET() {
  const user = await requireTeamMember();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const since = new Date(Date.now() - 14 * 86400_000);
  const tasks = await prisma.teamTask.findMany({
    where: { OR: [{ status: { in: ["todo", "doing"] } }, { status: "done", doneAt: { gte: since } }] },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    take: 1000,
  });
  return NextResponse.json({ tasks });
}

export async function POST(req: Request) {
  const user = await requireTeamMember();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null) as { tasks?: unknown } | null;
  const list = Array.isArray(body?.tasks) ? body.tasks.slice(0, 100) : [];
  const rows = list.map(t => {
    const o = (t ?? {}) as Record<string, unknown>;
    return {
      title: str(o.title, 300), detail: str(o.detail, 2000), assignee: str(o.assignee, 60),
      dueDate: isDate(o.dueDate) ? o.dueDate : "", pageId: /^\d{5,25}$/.test(str(o.pageId, 30)) ? str(o.pageId, 30) : "",
      source: str(o.source, 120), createdBy: who(user),
    };
  });
  const bad = rows.findIndex(r => !r.title || !r.assignee || !r.dueDate);
  if (rows.length === 0 || bad >= 0) {
    return NextResponse.json({ error: `งานแถวที่ ${bad + 1} ต้องมีชื่องาน คนรับ และวันส่ง` }, { status: 400 });
  }
  const created = await prisma.$transaction(rows.map(data => prisma.teamTask.create({ data })));
  return NextResponse.json({ tasks: created });
}

export async function PATCH(req: Request) {
  const user = await requireTeamMember();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const o = (await req.json().catch(() => null) ?? {}) as Record<string, unknown>;
  const id = str(o.id, 40);
  if (!id) return NextResponse.json({ error: "id ไม่ถูกต้อง" }, { status: 400 });
  const data: { status?: Status; doneAt?: Date | null; assignee?: string; dueDate?: string; title?: string; detail?: string } = {};
  if (typeof o.status === "string") {
    if (!STATUSES.includes(o.status as Status)) return NextResponse.json({ error: "status ไม่ถูกต้อง" }, { status: 400 });
    data.status = o.status as Status;
    data.doneAt = o.status === "done" ? new Date() : null;
  }
  if (o.assignee !== undefined) { const a = str(o.assignee, 60); if (!a) return NextResponse.json({ error: "ต้องมีคนรับ" }, { status: 400 }); data.assignee = a; }
  if (o.dueDate !== undefined) { if (!isDate(o.dueDate)) return NextResponse.json({ error: "วันส่งไม่ถูกต้อง" }, { status: 400 }); data.dueDate = o.dueDate; }
  if (o.title !== undefined) { const t = str(o.title, 300); if (!t) return NextResponse.json({ error: "ต้องมีชื่องาน" }, { status: 400 }); data.title = t; }
  if (o.detail !== undefined) data.detail = str(o.detail, 2000);
  const task = await prisma.teamTask.update({ where: { id }, data }).catch(() => null);
  if (!task) return NextResponse.json({ error: "ไม่พบงานนี้" }, { status: 404 });
  return NextResponse.json({ task });
}
