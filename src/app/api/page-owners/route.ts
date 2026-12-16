import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/prisma";
import { requireAdmin } from "@/lib/server/require-admin";

// ── PUT /api/page-owners ─────────────────────────────────────────────────────
// Set (or clear, with owner "") who on the team looks after a page. Admins only.
export const dynamic = "force-dynamic";

export async function PUT(req: Request) {
  const user = await requireAdmin();
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await req.json().catch(() => null) as { pageId?: unknown; owner?: unknown } | null;
  const pageId = typeof body?.pageId === "string" ? body.pageId.trim() : "";
  const owner = typeof body?.owner === "string" ? body.owner.trim().slice(0, 60) : "";
  if (!/^\d{5,25}$/.test(pageId)) return NextResponse.json({ error: "pageId ไม่ถูกต้อง" }, { status: 400 });

  if (!owner) {
    await prisma.pageOwner.deleteMany({ where: { pageId } });
    return NextResponse.json({ pageId, owner: "" });
  }
  const row = await prisma.pageOwner.upsert({
    where: { pageId },
    create: { pageId, owner, updatedBy: user.email ?? user.id },
    update: { owner, updatedBy: user.email ?? user.id },
  });
  return NextResponse.json({ pageId: row.pageId, owner: row.owner });
}
