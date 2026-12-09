-- AlterTable: Campos de aceite comercial e data de entrega acordada na Pré-Venda (aditivo)
ALTER TABLE "Quotation" ADD COLUMN "commercialTermsAccepted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Quotation" ADD COLUMN "commercialTermsAcceptedAt" DATETIME;
ALTER TABLE "Quotation" ADD COLUMN "commercialTermsAcceptedBy" TEXT;
ALTER TABLE "Quotation" ADD COLUMN "commercialTermsNotes" TEXT;

-- CreateTable: Modelagens negociadas na Pré-Venda simplificada
CREATE TABLE "QuotationModelRequirement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quotationId" TEXT NOT NULL,
    "sequenceOrder" INTEGER NOT NULL DEFAULT 1,
    "catalogProductId" TEXT,
    "productModel" TEXT NOT NULL,
    "isCustomModel" BOOLEAN NOT NULL DEFAULT false,
    "customModelName" TEXT,
    "negotiatedQuantity" INTEGER NOT NULL,
    "unitPrice" REAL NOT NULL DEFAULT 0.0,
    "subtotal" REAL NOT NULL DEFAULT 0.0,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "QuotationModelRequirement_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable: Múltiplas artes por ficha
CREATE TABLE "QuotationArtwork" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quotationId" TEXT NOT NULL,
    "sequenceOrder" INTEGER NOT NULL DEFAULT 1,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "colorHint" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "currentVersionNumber" INTEGER NOT NULL DEFAULT 1,
    "approvedVersionNumber" INTEGER,
    "approvedVersionId" TEXT,
    "approvedAt" DATETIME,
    "approvedBy" TEXT,
    "approvalNotes" TEXT,
    "revisionNotes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "QuotationArtwork_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuotationArtwork_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable: Histórico de versões de cada arte
CREATE TABLE "QuotationArtworkVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "artworkId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "changeNotes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "designerId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuotationArtworkVersion_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "QuotationArtwork" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuotationArtworkVersion_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable: Arquivos (prévias e arquivos de produção) vinculados a cada versão da arte
CREATE TABLE "QuotationArtworkFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "artworkVersionId" TEXT NOT NULL,
    "fileRole" TEXT NOT NULL DEFAULT 'PREVIEW',
    "viewLabel" TEXT,
    "fileName" TEXT NOT NULL,
    "originalName" TEXT,
    "fileExtension" TEXT NOT NULL,
    "fileSize" INTEGER,
    "fileUrl" TEXT NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "QuotationArtworkFile_artworkVersionId_fkey" FOREIGN KEY ("artworkVersionId") REFERENCES "QuotationArtworkVersion" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuotationArtworkFile_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable: Grupos de produção (Modelagem + Cor + Arte Aprovada)
CREATE TABLE "QuotationProductionGroup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "quotationId" TEXT NOT NULL,
    "sequenceOrder" INTEGER NOT NULL DEFAULT 1,
    "modelRequirementId" TEXT,
    "catalogProductId" TEXT,
    "productModel" TEXT NOT NULL,
    "isCustomModel" BOOLEAN NOT NULL DEFAULT false,
    "customModelName" TEXT,
    "colorName" TEXT NOT NULL,
    "artworkId" TEXT,
    "artworkVersionId" TEXT,
    "artworkCodeSnapshot" TEXT,
    "artworkNameSnapshot" TEXT,
    "artworkVersionSnapshot" INTEGER,
    "fabricType" TEXT,
    "isCustomFabric" BOOLEAN NOT NULL DEFAULT false,
    "customFabricName" TEXT,
    "collarType" TEXT,
    "isCustomCollar" BOOLEAN NOT NULL DEFAULT false,
    "customCollarName" TEXT,
    "printPosition" TEXT,
    "optionals" TEXT,
    "observations" TEXT,
    "unitPrice" REAL NOT NULL DEFAULT 0.0,
    "totalQuantity" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "QuotationProductionGroup_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "QuotationProductionGroup_modelRequirementId_fkey" FOREIGN KEY ("modelRequirementId") REFERENCES "QuotationModelRequirement" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "QuotationProductionGroup_artworkId_fkey" FOREIGN KEY ("artworkId") REFERENCES "QuotationArtwork" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- AlterTable: Vínculos opcionais aditivos de cor, arte e grupo nos itens do pedido (preserva 100% dos registros legados)
ALTER TABLE "QuotationItem" ADD COLUMN "productionGroupId" TEXT REFERENCES "QuotationProductionGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "QuotationItem" ADD COLUMN "colorName" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN "artworkId" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN "artworkVersionId" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN "artworkCode" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN "artworkName" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN "artworkVersionNumber" INTEGER;
ALTER TABLE "QuotationItem" ADD COLUMN "printPosition" TEXT;
ALTER TABLE "QuotationItem" ADD COLUMN "groupObservations" TEXT;

-- CreateIndex
CREATE INDEX "QuotationModelRequirement_quotationId_idx" ON "QuotationModelRequirement"("quotationId");
CREATE INDEX "QuotationArtwork_quotationId_idx" ON "QuotationArtwork"("quotationId");
CREATE INDEX "QuotationArtworkVersion_artworkId_idx" ON "QuotationArtworkVersion"("artworkId");
CREATE INDEX "QuotationArtworkFile_artworkVersionId_idx" ON "QuotationArtworkFile"("artworkVersionId");
CREATE INDEX "QuotationProductionGroup_quotationId_idx" ON "QuotationProductionGroup"("quotationId");
CREATE INDEX "QuotationProductionGroup_modelRequirementId_idx" ON "QuotationProductionGroup"("modelRequirementId");
CREATE INDEX "QuotationProductionGroup_artworkId_idx" ON "QuotationProductionGroup"("artworkId");
CREATE INDEX "QuotationItem_productionGroupId_idx" ON "QuotationItem"("productionGroupId");
