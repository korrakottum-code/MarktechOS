-- Agency OS: money from any source (queue sheet today, bills or POS later).
CREATE TABLE IF NOT EXISTS "SaleRecord" (
  "id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "clinicKey" TEXT NOT NULL,
  "refId" TEXT NOT NULL DEFAULT '',
  "date" TEXT NOT NULL,
  "amount" INTEGER NOT NULL,
  "service" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaleRecord_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SaleRecord_clinicKey_date_idx" ON "SaleRecord"("clinicKey", "date");
CREATE INDEX IF NOT EXISTS "SaleRecord_source_clinicKey_idx" ON "SaleRecord"("source", "clinicKey");
ALTER TABLE "SaleRecord" ENABLE ROW LEVEL SECURITY;
