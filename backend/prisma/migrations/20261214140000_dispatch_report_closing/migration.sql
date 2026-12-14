-- CreateTable
CREATE TABLE IF NOT EXISTS "DispatchReportClosing" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reportType" TEXT NOT NULL DEFAULT 'OFICINAS_DESPACHE',
    "periodStartAt" DATETIME,
    "closedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT NOT NULL,
    "closedByName" TEXT NOT NULL,
    "totalManifests" INTEGER NOT NULL DEFAULT 0,
    "totalPieces" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "snapshotJson" TEXT NOT NULL
);
