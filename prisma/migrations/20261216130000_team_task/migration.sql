-- Agency OS: work handed out in meetings, so nobody forgets it afterwards.
CREATE TABLE IF NOT EXISTS "TeamTask" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "detail" TEXT NOT NULL DEFAULT '',
  "assignee" TEXT NOT NULL,
  "dueDate" TEXT NOT NULL,
  "pageId" TEXT NOT NULL DEFAULT '',
  "source" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'todo',
  "createdBy" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "doneAt" TIMESTAMP(3),
  CONSTRAINT "TeamTask_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TeamTask_status_dueDate_idx" ON "TeamTask"("status", "dueDate");
CREATE INDEX IF NOT EXISTS "TeamTask_assignee_idx" ON "TeamTask"("assignee");
ALTER TABLE "TeamTask" ENABLE ROW LEVEL SECURITY;
