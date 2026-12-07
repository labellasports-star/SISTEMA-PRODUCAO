-- AlterTable: Preferência de tema por conta de usuário (DARK | LIGHT)
ALTER TABLE "User" ADD COLUMN "themePreference" TEXT NOT NULL DEFAULT 'DARK';

-- AlterTable: Números anteriores de lote preservados para compatibilidade com QR codes antigos
ALTER TABLE "OpBatch" ADD COLUMN "legacyBatchNumbers" TEXT;
