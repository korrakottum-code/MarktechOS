-- Who on our team looks after each Facebook page (account owner).
CREATE TABLE IF NOT EXISTS "PageOwner" (
  "pageId" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "updatedBy" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PageOwner_pkey" PRIMARY KEY ("pageId")
);
CREATE INDEX IF NOT EXISTS "PageOwner_owner_idx" ON "PageOwner"("owner");
ALTER TABLE "PageOwner" ENABLE ROW LEVEL SECURITY;
