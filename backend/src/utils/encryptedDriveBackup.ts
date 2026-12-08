import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFileSync } from "child_process";
import { pipeline } from "stream/promises";
import { PrismaClient } from "@prisma/client";
import {
  BackupManifest,
  calculateFileSha256Stream,
  ensureDirectoryExists,
} from "./backup.js";

export const ENCRYPTED_MAGIC = Buffer.from("PCPBKP01", "ascii"); // 8 bytes
export const GCM_IV_LENGTH = 12;
export const GCM_TAG_LENGTH = 16;
export const DEFAULT_DRIVE_FOLDER_ID = "1WBqaKUttQiDU8cl9DVjOPW4iasnTNdkY";
export const DEFAULT_DRIVE_BACKUP_DIR = "H:\\Meu Drive\\Backup Sistema";

export function getDefaultKeyFilePath(): string {
  const fromEnv = process.env.BACKUP_ENCRYPTION_KEY_PATH || process.env.BACKUP_KEY_PATH;
  if (fromEnv && fromEnv.trim()) {
    return path.resolve(fromEnv.trim());
  }
  const userProfile = process.env.USERPROFILE || process.env.HOME || "C:\\Users\\label";
  return path.join(userProfile, ".pcp-secrets", "backup-encryption.key");
}

export function applyStrictWindowsAcl(targetPath: string): { applied: boolean; detail: string } {
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(targetPath, 0o600);
      return { applied: true, detail: "chmod 600" };
    } catch (err: any) {
      return { applied: false, detail: err.message };
    }
  }
  try {
    const isDir = fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
    const perm = isDir ? "(OI)(CI)(F)" : "(F)";
    const userDomain = process.env.USERDOMAIN || "";
    const userName = process.env.USERNAME || "";
    const account = userDomain && userName ? `${userDomain}\\${userName}` : userName;
    // Usa SIDs universais independentes do idioma do Windows:
    // *S-1-5-18 = NT AUTHORITY\SYSTEM | *S-1-5-32-544 = BUILTIN\Administrators (Administradores em pt-BR)
    const grants: string[] = [
      "/inheritance:r",
      "/grant:r",
      `*S-1-5-18:${perm}`,
      "/grant:r",
      `*S-1-5-32-544:${perm}`,
    ];
    if (account) {
      grants.push("/grant:r", `${account}:${perm}`);
    }
    execFileSync("icacls.exe", [targetPath, ...grants], { stdio: "pipe" });
    return { applied: true, detail: `ACL restrita a ${account}, SYSTEM (*S-1-5-18) e Administrators (*S-1-5-32-544)` };
  } catch (err: any) {
    return { applied: false, detail: err.message };
  }
}

export function ensureOrLoadEncryptionKey(keyFilePath = getDefaultKeyFilePath()): {
  key: Buffer;
  keyPath: string;
  keyFingerprintSha256: string;
  createdNew: boolean;
  aclDetail: string;
} {
  const dir = path.dirname(keyFilePath);
  ensureDirectoryExists(dir);
  let createdNew = false;

  if (!fs.existsSync(keyFilePath)) {
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(keyFilePath, generated + "\n", { encoding: "utf-8", mode: 0o600 });
    createdNew = true;
  }

  const aclDir = applyStrictWindowsAcl(dir);
  const aclFile = applyStrictWindowsAcl(keyFilePath);

  const rawHex = fs.readFileSync(keyFilePath, "utf-8").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(rawHex)) {
    throw new Error(
      `Chave de criptografia inválida em '${keyFilePath}': esperados 64 caracteres hexadecimais (256 bits).`
    );
  }

  const key = Buffer.from(rawHex, "hex");
  const keyFingerprintSha256 = crypto.createHash("sha256").update(key).digest("hex").slice(0, 16);
  return {
    key,
    keyPath: keyFilePath,
    keyFingerprintSha256,
    createdNew,
    aclDetail: `${aclDir.detail}; file=${aclFile.applied}`,
  };
}

export function readGoogleDriveItemId(targetPath: string): string | null {
  try {
    const raw = fs.readFileSync(`${targetPath}:user.drive.id`, "utf-8").trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function isCloudSyncedDriveId(driveId: string | null): boolean {
  if (!driveId) return false;
  const trimmed = driveId.trim();
  // Google DriveFS usa prefixo 'local-' enquanto o upload ainda está pendente na fila local;
  // somente após o upload concluir na nuvem o DriveFS substitui pelo ID remoto do Google Drive.
  return trimmed.length >= 16 && !trimmed.toLowerCase().startsWith("local-");
}

export async function packAndEncryptBackupDir(params: {
  backupDir: string;
  outEncryptedPath: string;
  key: Buffer;
}): Promise<{
  encryptedPath: string;
  archiveSizeBytes: number;
  encryptedSizeBytes: number;
  encryptedSha256: string;
  ivHex: string;
}> {
  const { backupDir, outEncryptedPath, key } = params;
  if (key.length !== 32) {
    throw new Error("A chave AES-256-GCM deve possuir exatamente 32 bytes.");
  }

  const tempTarPath = `${outEncryptedPath}.tmp.tar.gz`;
  const tempEncPath = `${outEncryptedPath}.tmp.enc`;

  try {
    ensureDirectoryExists(path.dirname(outEncryptedPath));

    // Empacota com tar nativo do Windows (suporta caminhos longos e arquivos grandes > 1 GB sem limite de ZIP 2GB)
    const tarExe =
      process.platform === "win32" && fs.existsSync("C:\\Windows\\System32\\tar.exe")
        ? "C:\\Windows\\System32\\tar.exe"
        : "tar";

    const parentDir = path.dirname(backupDir);
    const folderName = path.basename(backupDir);
    execFileSync(tarExe, ["-czf", tempTarPath, "-C", parentDir, folderName], {
      stdio: "pipe",
      maxBuffer: 16 * 1024 * 1024,
    });

    const archiveSizeBytes = fs.statSync(tempTarPath).size;
    const iv = crypto.randomBytes(GCM_IV_LENGTH);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

    await new Promise<void>((resolve, reject) => {
      const input = fs.createReadStream(tempTarPath, { highWaterMark: 4 * 1024 * 1024 });
      const output = fs.createWriteStream(tempEncPath, { highWaterMark: 4 * 1024 * 1024 });

      output.on("error", reject);
      input.on("error", reject);
      cipher.on("error", reject);

      // Cabeçalho: magic (8B) + IV (12B)
      output.write(ENCRYPTED_MAGIC);
      output.write(iv);

      input.pipe(cipher, { end: false });
      cipher.pipe(output, { end: false });

      input.on("end", () => {
        cipher.end();
      });

      cipher.on("end", () => {
        const authTag = cipher.getAuthTag();
        output.write(authTag);
        output.end();
      });

      output.on("finish", () => resolve());
    });

    if (fs.existsSync(outEncryptedPath)) {
      fs.rmSync(outEncryptedPath, { force: true });
    }
    fs.renameSync(tempEncPath, outEncryptedPath);

    const encryptedSizeBytes = fs.statSync(outEncryptedPath).size;
    const encryptedSha256 = await calculateFileSha256Stream(outEncryptedPath);

    return {
      encryptedPath: outEncryptedPath,
      archiveSizeBytes,
      encryptedSizeBytes,
      encryptedSha256,
      ivHex: iv.toString("hex"),
    };
  } finally {
    if (fs.existsSync(tempTarPath)) {
      try {
        fs.rmSync(tempTarPath, { force: true });
      } catch {}
    }
    if (fs.existsSync(tempEncPath)) {
      try {
        fs.rmSync(tempEncPath, { force: true });
      } catch {}
    }
  }
}

export async function decryptAndExtractBackupFile(params: {
  encryptedPath: string;
  key: Buffer;
  targetExtractDir: string;
}): Promise<{
  extractedRootDir: string;
  decryptedTarSizeBytes: number;
}> {
  const { encryptedPath, key, targetExtractDir } = params;
  if (key.length !== 32) {
    throw new Error("A chave AES-256-GCM deve possuir exatamente 32 bytes.");
  }
  const stat = fs.statSync(encryptedPath);
  const minSize = ENCRYPTED_MAGIC.length + GCM_IV_LENGTH + GCM_TAG_LENGTH + 1;
  if (stat.size < minSize) {
    throw new Error("Arquivo criptografado corrompido ou truncado (tamanho insuficiente).");
  }

  // Ler header (magic + IV) e trailer (AuthTag GCM)
  const fd = fs.openSync(encryptedPath, "r");
  const headerBuf = Buffer.alloc(ENCRYPTED_MAGIC.length + GCM_IV_LENGTH);
  const tagBuf = Buffer.alloc(GCM_TAG_LENGTH);
  try {
    fs.readSync(fd, headerBuf, 0, headerBuf.length, 0);
    fs.readSync(fd, tagBuf, 0, tagBuf.length, stat.size - GCM_TAG_LENGTH);
  } finally {
    fs.closeSync(fd);
  }

  const magic = headerBuf.subarray(0, ENCRYPTED_MAGIC.length);
  if (!magic.equals(ENCRYPTED_MAGIC)) {
    throw new Error("Assinatura de formato inválida: arquivo não é um backup criptografado PCPBKP01.");
  }
  const iv = headerBuf.subarray(ENCRYPTED_MAGIC.length, ENCRYPTED_MAGIC.length + GCM_IV_LENGTH);

  ensureDirectoryExists(targetExtractDir);
  const tempTarPath = path.join(targetExtractDir, `.decrypted_${Date.now()}.tar.gz`);

  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tagBuf);

    const ciphertextStart = ENCRYPTED_MAGIC.length + GCM_IV_LENGTH;
    const ciphertextEnd = stat.size - GCM_TAG_LENGTH - 1;

    await pipeline(
      fs.createReadStream(encryptedPath, {
        start: ciphertextStart,
        end: ciphertextEnd,
        highWaterMark: 4 * 1024 * 1024,
      }),
      decipher,
      fs.createWriteStream(tempTarPath, { highWaterMark: 4 * 1024 * 1024 })
    );

    const decryptedTarSizeBytes = fs.statSync(tempTarPath).size;
    const tarExe =
      process.platform === "win32" && fs.existsSync("C:\\Windows\\System32\\tar.exe")
        ? "C:\\Windows\\System32\\tar.exe"
        : "tar";

    execFileSync(tarExe, ["-xzf", tempTarPath, "-C", targetExtractDir], {
      stdio: "pipe",
      maxBuffer: 16 * 1024 * 1024,
    });

    // Descobre a pasta raiz extraída contendo manifest.json
    const dirs = fs.readdirSync(targetExtractDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    const extractedDir = dirs.find((d) =>
      fs.existsSync(path.join(targetExtractDir, d.name, "manifest.json"))
    );
    if (!extractedDir) {
      throw new Error("manifest.json não encontrado após extração do backup.");
    }

    return {
      extractedRootDir: path.join(targetExtractDir, extractedDir.name),
      decryptedTarSizeBytes,
    };
  } finally {
    if (fs.existsSync(tempTarPath)) {
      try {
        fs.rmSync(tempTarPath, { force: true });
      } catch {}
    }
  }
}

export interface DriveSyncResult {
  uploaded: boolean;
  verifiedOnDrive: boolean;
  driveFolderPath: string;
  driveFolderId: string | null;
  remoteFileName: string;
  remoteFilePath: string;
  remoteDriveFileId: string | null;
  remoteSizeBytes: number;
  remoteSha256Match: boolean;
  error?: string;
}

export async function uploadEncryptedBackupToGoogleDrive(params: {
  localEncryptedPath: string;
  localMetaPath: string;
  expectedSha256: string;
  driveDir?: string;
  expectedFolderId?: string;
  waitCloudSyncTimeoutMs?: number;
  retentionCount?: number;
}): Promise<DriveSyncResult> {
  const driveDir = params.driveDir || process.env.DRIVE_BACKUP_DIR || DEFAULT_DRIVE_BACKUP_DIR;
  const expectedFolderId =
    params.expectedFolderId ?? process.env.DRIVE_BACKUP_FOLDER_ID ?? DEFAULT_DRIVE_FOLDER_ID;
  const waitMs = params.waitCloudSyncTimeoutMs ?? 600_000; // até 10 min para upload de arquivos grandes (~850 MB+) na nuvem
  const retentionCount =
    params.retentionCount ?? (Number(process.env.DRIVE_BACKUP_RETENTION_COUNT) || 14);

  const remoteFileName = path.basename(params.localEncryptedPath);
  const remoteMetaName = path.basename(params.localMetaPath);
  const remoteFilePath = path.join(driveDir, remoteFileName);
  const remoteMetaPath = path.join(driveDir, remoteMetaName);
  const remoteTmpPath = path.join(driveDir, `.uploading_${remoteFileName}.tmp`);

  if (!fs.existsSync(driveDir)) {
    return {
      uploaded: false,
      verifiedOnDrive: false,
      driveFolderPath: driveDir,
      driveFolderId: null,
      remoteFileName,
      remoteFilePath,
      remoteDriveFileId: null,
      remoteSizeBytes: 0,
      remoteSha256Match: false,
      error: `Pasta montada do Google Drive não encontrada ou indisponível: ${driveDir}`,
    };
  }

  const actualFolderId = readGoogleDriveItemId(driveDir);
  if (expectedFolderId && actualFolderId && actualFolderId !== expectedFolderId) {
    return {
      uploaded: false,
      verifiedOnDrive: false,
      driveFolderPath: driveDir,
      driveFolderId: actualFolderId,
      remoteFileName,
      remoteFilePath,
      remoteDriveFileId: null,
      remoteSizeBytes: 0,
      remoteSha256Match: false,
      error: `Pasta do Drive divergente: encontrado ID '${actualFolderId}', esperado '${expectedFolderId}'.`,
    };
  }

  try {
    // Escrita atômica via stream para evitar arquivo parcial em caso de queda
    await pipeline(
      fs.createReadStream(params.localEncryptedPath, { highWaterMark: 4 * 1024 * 1024 }),
      fs.createWriteStream(remoteTmpPath, { highWaterMark: 4 * 1024 * 1024 })
    );
    if (fs.existsSync(remoteFilePath)) {
      fs.rmSync(remoteFilePath, { force: true });
    }
    fs.renameSync(remoteTmpPath, remoteFilePath);
    fs.copyFileSync(params.localMetaPath, remoteMetaPath);

    const localSize = fs.statSync(params.localEncryptedPath).size;
    const remoteSizeBytes = fs.statSync(remoteFilePath).size;
    const remoteSha256 = await calculateFileSha256Stream(remoteFilePath);
    const remoteSha256Match = remoteSizeBytes === localSize && remoteSha256 === params.expectedSha256;

    if (!remoteSha256Match) {
      return {
        uploaded: false,
        verifiedOnDrive: false,
        driveFolderPath: driveDir,
        driveFolderId: actualFolderId,
        remoteFileName,
        remoteFilePath,
        remoteDriveFileId: null,
        remoteSizeBytes,
        remoteSha256Match: false,
        error: `Checksum/tamanho divergente no arquivo gravado no Drive (local=${localSize}, drive=${remoteSizeBytes}).`,
      };
    }

    // Aguarda confirmação REAL de sincronização na nuvem pelo Google Drive for Desktop
    // (ID remoto do Google Drive sem prefixo 'local-') antes de registrar sucesso!
    let remoteDriveFileId = readGoogleDriveItemId(remoteFilePath);
    const deadline = Date.now() + waitMs;
    while (!isCloudSyncedDriveId(remoteDriveFileId) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5000));
      remoteDriveFileId = readGoogleDriveItemId(remoteFilePath);
    }
    const cloudSynced = isCloudSyncedDriveId(remoteDriveFileId);

    // Política de retenção no Google Drive (mantém os N backups criptografados mais recentes)
    try {
      const encFiles = fs
        .readdirSync(driveDir)
        .filter((f) => f.endsWith(".tar.gz.enc"))
        .map((f) => ({
          name: f,
          full: path.join(driveDir, f),
          mtime: fs.statSync(path.join(driveDir, f)).mtimeMs,
        }))
        .sort((a, b) => b.mtime - a.mtime);

      for (const old of encFiles.slice(retentionCount)) {
        try {
          fs.rmSync(old.full, { force: true });
          const oldMeta = old.full.replace(/\.tar\.gz\.enc$/, ".meta.json");
          if (fs.existsSync(oldMeta)) fs.rmSync(oldMeta, { force: true });
        } catch {}
      }
    } catch {}

    return {
      uploaded: true,
      verifiedOnDrive: Boolean(cloudSynced && remoteSha256Match),
      driveFolderPath: driveDir,
      driveFolderId: actualFolderId,
      remoteFileName,
      remoteFilePath,
      remoteDriveFileId,
      remoteSizeBytes,
      remoteSha256Match,
      error: cloudSynced
        ? undefined
        : `Arquivo gravado na pasta local sincronizada (ID temporário '${remoteDriveFileId || "none"}'), mas a sincronização na nuvem do Google Drive não foi confirmada dentro do tempo limite.`,
    };
  } catch (err: any) {
    if (fs.existsSync(remoteTmpPath)) {
      try {
        fs.rmSync(remoteTmpPath, { force: true });
      } catch {}
    }
    return {
      uploaded: false,
      verifiedOnDrive: false,
      driveFolderPath: driveDir,
      driveFolderId: actualFolderId,
      remoteFileName,
      remoteFilePath,
      remoteDriveFileId: null,
      remoteSizeBytes: 0,
      remoteSha256Match: false,
      error: err.message,
    };
  }
}

export interface FileOpenVerification {
  category: string;
  relativePath: string;
  sizeBytes: number;
  readable: boolean;
  detectedFormat: string;
}

function detectFileHeaderFormat(filePath: string): { readable: boolean; detectedFormat: string; sizeBytes: number } {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.alloc(Math.min(16, stat.size));
  try {
    fs.readSync(fd, buf, 0, buf.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const hex = buf.toString("hex").toUpperCase();
  const ascii = buf.toString("ascii");
  let detectedFormat = "BINARY/OK";
  if (hex.startsWith("89504E470D0A1A0A")) detectedFormat = "PNG";
  else if (hex.startsWith("FFD8FF")) detectedFormat = "JPEG";
  else if (ascii.startsWith("%PDF-")) detectedFormat = "PDF";
  else if (ascii.startsWith("8BPS")) detectedFormat = "PSD";
  else if (ascii.startsWith("RIFF") || hex.startsWith("504B0304")) detectedFormat = "CDR/ZIP";
  else if (hex.startsWith("49492A00") || hex.startsWith("4D4D002A")) detectedFormat = "TIFF";
  else if (ascii.startsWith("<?xml") || ascii.startsWith("<")) detectedFormat = "XML/TEXT";
  return { readable: true, detectedFormat, sizeBytes: stat.size };
}

export async function verifyRestoredBackupContents(extractedBackupDir: string): Promise<{
  manifest: BackupManifest;
  verifiedFilesCount: number;
  categoryCounts: Record<string, number>;
  databaseIntegrity: string;
  recordsCount: {
    users: number;
    customers: number;
    quotations: number;
    orders: number;
    batches: number;
    movements: number;
    auditLogs: number;
    attachments: number;
    artworkVersions: number;
  };
  openedSamples: FileOpenVerification[];
}> {
  const manifestPath = path.join(extractedBackupDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`manifest.json ausente em ${extractedBackupDir}`);
  }
  const manifest: BackupManifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));

  let verifiedFilesCount = 0;
  const categoryCounts: Record<string, number> = {};
  const openedSamples: FileOpenVerification[] = [];
  const sampledCategories = new Set<string>();

  for (const item of manifest.files) {
    const full = path.join(extractedBackupDir, item.relativePath);
    if (!fs.existsSync(full)) {
      throw new Error(`Arquivo ausente na restauração: ${item.relativePath}`);
    }
    const sha = await calculateFileSha256Stream(full);
    if (sha !== item.sha256) {
      throw new Error(`SHA-256 divergente na restauração para ${item.relativePath}`);
    }
    verifiedFilesCount++;
    categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;

    // Abre e valida cabeçalho/leitura real de amostras não vazias em references, artwork e avatars
    if (
      item.category !== "database" &&
      item.sizeBytes > 0 &&
      (!sampledCategories.has(item.category) || openedSamples.filter((s) => s.category === item.category).length < 2)
    ) {
      const check = detectFileHeaderFormat(full);
      openedSamples.push({
        category: item.category,
        relativePath: item.relativePath,
        sizeBytes: check.sizeBytes,
        readable: check.readable,
        detectedFormat: check.detectedFormat,
      });
      sampledCategories.add(item.category);
    }
  }

  const dbPath = path.join(extractedBackupDir, "database.db").replace(/\\/g, "/");
  const isolatedPrisma = new PrismaClient({
    datasources: { db: { url: `file:${dbPath}?mode=ro` } },
  });

  try {
    const integrityRaw: any[] = await isolatedPrisma.$queryRawUnsafe("PRAGMA integrity_check;");
    const databaseIntegrity = String(integrityRaw?.[0]?.integrity_check || "ok");
    const recordsCount = {
      users: await isolatedPrisma.user.count(),
      customers: await isolatedPrisma.customer.count(),
      quotations: await isolatedPrisma.quotation.count(),
      orders: await isolatedPrisma.productionOrder.count(),
      batches: await isolatedPrisma.opBatch.count(),
      movements: await isolatedPrisma.opMovement.count(),
      auditLogs: await isolatedPrisma.auditLog.count(),
      attachments: await isolatedPrisma.quotationAttachment.count(),
      artworkVersions: await isolatedPrisma.artworkVersion.count(),
    };

    return {
      manifest,
      verifiedFilesCount,
      categoryCounts,
      databaseIntegrity,
      recordsCount,
      openedSamples,
    };
  } finally {
    await isolatedPrisma.$disconnect();
  }
}
