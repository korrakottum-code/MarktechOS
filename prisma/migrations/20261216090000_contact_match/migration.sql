-- Contact keys (keyed hashes only): the join between chats, queues and later POS bills.
CREATE TABLE IF NOT EXISTS "ContactKey" (
  "source" TEXT NOT NULL,
  "refId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "firstAt" TIMESTAMP(3) NOT NULL,
  "lastAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ContactKey_pkey" PRIMARY KEY ("source", "refId", "kind", "hash")
);
CREATE INDEX IF NOT EXISTS "ContactKey_hash_idx" ON "ContactKey"("hash");
CREATE INDEX IF NOT EXISTS "ContactKey_source_scope_idx" ON "ContactKey"("source", "scope");

CREATE TABLE IF NOT EXISTS "ContactBackfillState" (
  "pageId" TEXT NOT NULL,
  "cursor" TIMESTAMP(3) NOT NULL,
  "done" BOOLEAN NOT NULL DEFAULT false,
  "convs" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContactBackfillState_pkey" PRIMARY KEY ("pageId")
);

CREATE TABLE IF NOT EXISTS "QueueBooking" (
  "id" TEXT NOT NULL,
  "clinicKey" TEXT NOT NULL,
  "clinicName" TEXT NOT NULL,
  "pageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "yearMonth" TEXT NOT NULL,
  "apptDate" TEXT,
  "slot" TEXT NOT NULL DEFAULT '',
  "grp" TEXT NOT NULL,
  "service" TEXT NOT NULL DEFAULT '',
  "price" INTEGER,
  "deposit" INTEGER,
  "customer" TEXT NOT NULL DEFAULT '',
  "visit" TEXT NOT NULL DEFAULT '',
  "admin" TEXT NOT NULL DEFAULT '',
  "hasPhone" BOOLEAN NOT NULL DEFAULT false,
  "hasName" BOOLEAN NOT NULL DEFAULT false,
  "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QueueBooking_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "QueueBooking_clinicKey_yearMonth_idx" ON "QueueBooking"("clinicKey", "yearMonth");

ALTER TABLE "ContactKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactBackfillState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "QueueBooking" ENABLE ROW LEVEL SECURITY;
