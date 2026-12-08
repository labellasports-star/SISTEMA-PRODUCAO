import dotenv from "dotenv";
import path from "path";
import fs from "fs";

// Respeita o ambiente ativo sem forçar troca automática para produção
const prodEnvPath = path.resolve(process.cwd(), ".env.production");
if (process.env.NODE_ENV === "production" && fs.existsSync(prodEnvPath)) {
  dotenv.config({ path: prodEnvPath, override: true });
} else {
  dotenv.config();
}

import { createFullSystemBackup, ensureDirectoryExists } from "../src/utils/backup.js";
import {
  DEFAULT_DRIVE_BACKUP_DIR,
  DEFAULT_DRIVE_FOLDER_ID,
  ensureOrLoadEncryptionKey,
  packAndEncryptBackupDir,
  uploadEncryptedBackupToGoogleDrive,
} from "../src/utils/encryptedDriveBackup.js";

interface PendingDriveEntry {
  backupId: string;
  localEncryptedPath: string;
  localMetaPath: string;
  encryptedSha256: string;
  createdAt: string;
  attempts: number;
  lastError: string;
}

const BASE_DIR = fs.existsSync(path.resolve(process.cwd(), "prisma"))
  ? process.cwd()
  : path.resolve(process.cwd(), "backend");
const BACKUP_ROOT = path.resolve(BASE_DIR, "backups");
const ENCRYPTED_STAGING_DIR = path.join(BACKUP_ROOT, "encrypted");
const PENDING_QUEUE_PATH = path.join(BACKUP_ROOT, "drive-sync-pending.json");
const HISTORY_LOG_PATH = path.join(BACKUP_ROOT, "backup-history.log");

function loadPendingQueue(): PendingDriveEntry[] {
  try {
    if (fs.existsSync(PENDING_QUEUE_PATH)) {
      return JSON.parse(fs.readFileSync(PENDING_QUEUE_PATH, "utf-8"));
    }
  } catch {}
  return [];
}

function savePendingQueue(items: PendingDriveEntry[]): void {
  ensureDirectoryExists(BACKUP_ROOT);
  fs.writeFileSync(PENDING_QUEUE_PATH, JSON.stringify(items, null, 2), "utf-8");
}

function appendHistory(entry: Record<string, any>): void {
  ensureDirectoryExists(BACKUP_ROOT);
  fs.appendFileSync(HISTORY_LOG_PATH, JSON.stringify(entry) + "\n", "utf-8");
}

async function main() {
  const startedAt = Date.now();
  const winAccount = `${process.env.USERDOMAIN || ""}\\${process.env.USERNAME || ""}`;
  console.log("====================================================================");
  console.log("=== BACKUP COMPLETO CRIPTOGRAFADO + SYNC GOOGLE DRIVE (PCP) ===");
  console.log(`Data/Hora: ${new Date().toISOString()} | Conta Windows: ${winAccount}`);
  console.log("====================================================================");

  // 1. Carrega ou gera chave AES-256-GCM separada (fora do repo, fora da pasta de backups e fora do Drive)
  const keyInfo = ensureOrLoadEncryptionKey();
  console.log(`[Chave] Caminho separado: ${keyInfo.keyPath} (fingerprint=${keyInfo.keyFingerprintSha256}, nova=${keyInfo.createdNew})`);
  console.log(`[Chave] Permissões: ${keyInfo.aclDetail}`);

  // 2. Gera backup local versionado consistente (SQLite VACUUM INTO + references + artwork + avatars)
  const localBackup = await createFullSystemBackup({
    requestedBy: process.env.BACKUP_REQUESTED_BY || `SCHEDULED_DRIVE_BACKUP (${winAccount})`,
  });

  const { backupId, backupPath, manifest } = localBackup;
  console.log(`[Local] Backup versionado concluído: ${backupId}`);
  console.log(`[Local] Arquivos: ${manifest.totalFiles} | Categorias: ${manifest.categories.join(", ")} | Tamanho: ${(manifest.totalSizeBytes / 1024 / 1024).toFixed(2)} MB`);
  console.log(`[Local] SQLite integrity_check: ${manifest.database?.integrityCheck} | OPs=${manifest.database?.recordsCount.orders} | Lotes=${manifest.database?.recordsCount.batches}`);

  // 3. Empacota (.tar.gz) e criptografa com AES-256-GCM
  ensureDirectoryExists(ENCRYPTED_STAGING_DIR);
  const encFileName = `${backupId}.tar.gz.enc`;
  const metaFileName = `${backupId}.meta.json`;
  const localEncryptedPath = path.join(ENCRYPTED_STAGING_DIR, encFileName);
  const localMetaPath = path.join(ENCRYPTED_STAGING_DIR, metaFileName);

  const encResult = await packAndEncryptBackupDir({
    backupDir: backupPath,
    outEncryptedPath: localEncryptedPath,
    key: keyInfo.key,
  });

  const metaPayload = {
    version: "1.0",
    backupId,
    createdAt: manifest.createdAt,
    system: "PCP Industrial - Labella Sports",
    algorithm: "AES-256-GCM",
    formatMagic: "PCPBKP01",
    keyFingerprintSha256: keyInfo.keyFingerprintSha256,
    encryptedFileName: encFileName,
    archiveSizeBytes: encResult.archiveSizeBytes,
    encryptedSizeBytes: encResult.encryptedSizeBytes,
    encryptedSha256: encResult.encryptedSha256,
    totalFiles: manifest.totalFiles,
    categories: manifest.categories,
    databaseIntegrity: manifest.database?.integrityCheck || "unknown",
    recordsCount: manifest.database?.recordsCount || null,
    windowsAccount: winAccount,
    expectedDriveFolderId: process.env.DRIVE_BACKUP_FOLDER_ID || DEFAULT_DRIVE_FOLDER_ID,
  };
  fs.writeFileSync(localMetaPath, JSON.stringify(metaPayload, null, 2), "utf-8");

  console.log(
    `[Cripto] Arquivo criptografado pronto: ${encFileName} (${(encResult.encryptedSizeBytes / 1024 / 1024).toFixed(2)} MB | SHA-256=${encResult.encryptedSha256})`
  );

  // 4. Tenta reenviar pendências anteriores antes/junto do envio atual
  const driveDir = process.env.DRIVE_BACKUP_DIR || DEFAULT_DRIVE_BACKUP_DIR;
  const expectedFolderId = process.env.DRIVE_BACKUP_FOLDER_ID || DEFAULT_DRIVE_FOLDER_ID;
  const pending = loadPendingQueue();
  const remainingPending: PendingDriveEntry[] = [];

  for (const item of pending) {
    if (!fs.existsSync(item.localEncryptedPath) || !fs.existsSync(item.localMetaPath)) {
      continue;
    }
    console.log(`[Retry] Tentando reenviar backup pendente '${item.backupId}' para o Google Drive...`);
    const retryRes = await uploadEncryptedBackupToGoogleDrive({
      localEncryptedPath: item.localEncryptedPath,
      localMetaPath: item.localMetaPath,
      expectedSha256: item.encryptedSha256,
      driveDir,
      expectedFolderId,
    });
    if (retryRes.verifiedOnDrive) {
      console.log(`[Retry] ✔ Reenvio confirmado no Drive: ${retryRes.remoteFileName} (DriveID=${retryRes.remoteDriveFileId})`);
      appendHistory({
        timestamp: new Date().toISOString(),
        backupId: item.backupId,
        type: "DRIVE_SYNC_RETRY",
        status: "SUCCESS",
        remoteFileName: retryRes.remoteFileName,
        remoteDriveFileId: retryRes.remoteDriveFileId,
        windowsAccount: winAccount,
      });
    } else {
      remainingPending.push({
        ...item,
        attempts: item.attempts + 1,
        lastError: retryRes.error || "Falha desconhecida no reenvio",
      });
    }
  }

  // 5. Envia e verifica o backup criptografado atual no Google Drive
  console.log(`[Drive] Enviando '${encFileName}' para '${driveDir}' (Pasta esperada ID=${expectedFolderId})...`);
  const syncRes = await uploadEncryptedBackupToGoogleDrive({
    localEncryptedPath,
    localMetaPath,
    expectedSha256: encResult.encryptedSha256,
    driveDir,
    expectedFolderId,
  });

  // Mantém apenas os 2 pacotes .enc locais mais recentes (os diretórios versionados já têm retenção própria)
  try {
    const localEncs = fs
      .readdirSync(ENCRYPTED_STAGING_DIR)
      .filter((f) => f.endsWith(".tar.gz.enc"))
      .map((f) => ({ name: f, full: path.join(ENCRYPTED_STAGING_DIR, f), mtime: fs.statSync(path.join(ENCRYPTED_STAGING_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    const pendingPaths = new Set(remainingPending.map((p) => path.resolve(p.localEncryptedPath)));
    if (!syncRes.verifiedOnDrive) pendingPaths.add(path.resolve(localEncryptedPath));
    for (const old of localEncs.slice(2)) {
      if (!pendingPaths.has(path.resolve(old.full))) {
        try {
          fs.rmSync(old.full, { force: true });
          const oldMeta = old.full.replace(/\.tar\.gz\.enc$/, ".meta.json");
          if (fs.existsSync(oldMeta)) fs.rmSync(oldMeta, { force: true });
        } catch {}
      }
    }
  } catch {}

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);

  if (syncRes.verifiedOnDrive) {
    savePendingQueue(remainingPending);
    appendHistory({
      timestamp: new Date().toISOString(),
      backupId,
      type: "DRIVE_SYNC",
      status: "SUCCESS",
      driveFolderId: syncRes.driveFolderId,
      remoteFileName: syncRes.remoteFileName,
      remoteDriveFileId: syncRes.remoteDriveFileId,
      encryptedSizeBytes: syncRes.remoteSizeBytes,
      encryptedSha256: encResult.encryptedSha256,
      elapsedSeconds: Number(elapsedSec),
      windowsAccount: winAccount,
    });
    console.log("====================================================================");
    console.log(`✔ SUCESSO COMPLETO (${elapsedSec}s)`);
    console.log(`  Backup Local:     ${backupPath}`);
    console.log(`  Arquivo no Drive: ${syncRes.remoteFilePath}`);
    console.log(`  Drive Folder ID:  ${syncRes.driveFolderId}`);
    console.log(`  Drive File ID:    ${syncRes.remoteDriveFileId}`);
    console.log(`  SHA-256 (.enc):   ${encResult.encryptedSha256}`);
    console.log("====================================================================");
    process.exit(0);
  } else {
    // Falha no envio ao Drive: preserva integralmente a cópia local e enfileira para nova tentativa
    remainingPending.push({
      backupId,
      localEncryptedPath,
      localMetaPath,
      encryptedSha256: encResult.encryptedSha256,
      createdAt: manifest.createdAt,
      attempts: 1,
      lastError: syncRes.error || "Não foi possível confirmar arquivo no Google Drive.",
    });
    savePendingQueue(remainingPending);
    appendHistory({
      timestamp: new Date().toISOString(),
      backupId,
      type: "DRIVE_SYNC",
      status: "FAILED_PENDING_RETRY",
      localBackupPreserved: true,
      localBackupPath: backupPath,
      error: syncRes.error,
      elapsedSeconds: Number(elapsedSec),
      windowsAccount: winAccount,
    });
    console.error("====================================================================");
    console.error(`⚠️ BACKUP LOCAL PRESERVADO, MAS FALHOU O ENVIO/VERIFICAÇÃO NO DRIVE (${elapsedSec}s)`);
    console.error(`  Motivo: ${syncRes.error}`);
    console.error(`  Cópia local mantida em: ${backupPath}`);
    console.error(`  Fila de reenvio gravada em: ${PENDING_QUEUE_PATH}`);
    console.error("====================================================================");
    process.exit(2);
  }
}

main().catch((err) => {
  console.error("❌ Erro fatal na rotina de backup:", err);
  process.exit(1);
});
