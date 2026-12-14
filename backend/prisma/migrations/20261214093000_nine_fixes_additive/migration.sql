-- Additive migration for 9 production fixes (discount, deposit/balance, WindBanner grid/Infesto flags, batch route/snapshot, dispatch snapshot)

ALTER TABLE "Quotation" ADD COLUMN "depositAmount" REAL NOT NULL DEFAULT 0.0;
ALTER TABLE "Quotation" ADD COLUMN "depositConfirmed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Quotation" ADD COLUMN "depositConfirmedAt" DATETIME;
ALTER TABLE "Quotation" ADD COLUMN "depositConfirmedById" TEXT;
ALTER TABLE "Quotation" ADD COLUMN "depositConfirmedByName" TEXT;
ALTER TABLE "Quotation" ADD COLUMN "remainingPaid" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Quotation" ADD COLUMN "remainingPaidAt" DATETIME;
ALTER TABLE "Quotation" ADD COLUMN "remainingPaidById" TEXT;
ALTER TABLE "Quotation" ADD COLUMN "remainingPaidByName" TEXT;

ALTER TABLE "ProductionOrder" ADD COLUMN "subtotalAmount" REAL;
ALTER TABLE "ProductionOrder" ADD COLUMN "discountAmount" REAL NOT NULL DEFAULT 0.0;
ALTER TABLE "ProductionOrder" ADD COLUMN "finalValue" REAL;
ALTER TABLE "ProductionOrder" ADD COLUMN "depositAmount" REAL NOT NULL DEFAULT 0.0;
ALTER TABLE "ProductionOrder" ADD COLUMN "depositConfirmed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductionOrder" ADD COLUMN "depositConfirmedAt" DATETIME;
ALTER TABLE "ProductionOrder" ADD COLUMN "depositConfirmedById" TEXT;
ALTER TABLE "ProductionOrder" ADD COLUMN "depositConfirmedByName" TEXT;
ALTER TABLE "ProductionOrder" ADD COLUMN "remainingPaid" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ProductionOrder" ADD COLUMN "remainingPaidAt" DATETIME;
ALTER TABLE "ProductionOrder" ADD COLUMN "remainingPaidById" TEXT;
ALTER TABLE "ProductionOrder" ADD COLUMN "remainingPaidByName" TEXT;

ALTER TABLE "OpBatch" ADD COLUMN "itemsSnapshotJson" TEXT;
ALTER TABLE "OpBatch" ADD COLUMN "skipInfesto" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "DispatchManifest" ADD COLUMN "sentItemsSnapshotJson" TEXT;
ALTER TABLE "SewingReceipt" ADD COLUMN "returnedPiecesJson" TEXT;

ALTER TABLE "CatalogProduct" ADD COLUMN "requiresGenderAndGrid" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CatalogProduct" ADD COLUMN "requiresInfesto" BOOLEAN NOT NULL DEFAULT true;

-- Backfill subtotal, discount and finalValue for existing OPs from their linked Quotation (preserving null when absent vs 0 when legitimate)
UPDATE "ProductionOrder"
SET
  "discountAmount" = COALESCE((SELECT q."discountAmount" FROM "Quotation" q WHERE q."id" = "ProductionOrder"."quotationId"), 0.0),
  "finalValue" = (SELECT q."budgetAmount" FROM "Quotation" q WHERE q."id" = "ProductionOrder"."quotationId"),
  "subtotalAmount" = (SELECT q."budgetAmount" + COALESCE(q."discountAmount", 0.0) FROM "Quotation" q WHERE q."id" = "ProductionOrder"."quotationId")
WHERE "quotationId" IS NOT NULL;

-- Backfill WindBanner catalog products (no gender/grid, skips Infesto)
UPDATE "CatalogProduct"
SET "requiresGenderAndGrid" = false, "requiresInfesto" = false
WHERE UPPER("code") LIKE '%WINDBANNER%' OR UPPER("name") LIKE '%WINDBANNER%' OR UPPER("name") LIKE '%WIND BANNER%';

-- Backfill non-Infesto products: ONLY camisas, blusas, shorts e calças (incl. calção) pass through Infesto
UPDATE "CatalogProduct"
SET "requiresInfesto" = false
WHERE UPPER("code") NOT LIKE '%CAMISA%'
  AND UPPER("name") NOT LIKE '%CAMISA%'
  AND UPPER("code") NOT LIKE '%BLUSA%'
  AND UPPER("name") NOT LIKE '%BLUSA%'
  AND UPPER("code") NOT LIKE '%SHORT%'
  AND UPPER("name") NOT LIKE '%SHORT%'
  AND UPPER("code") NOT LIKE '%CALCA%'
  AND UPPER("name") NOT LIKE '%CALCA%'
  AND UPPER("name") NOT LIKE '%CALÇA%'
  AND LOWER("name") NOT LIKE '%calça%'
  AND UPPER("code") NOT LIKE '%CALCAO%'
  AND UPPER("name") NOT LIKE '%CALÇÃO%'
  AND LOWER("name") NOT LIKE '%calção%';
