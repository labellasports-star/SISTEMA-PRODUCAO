import assert from "assert";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "new_production_jwt_secret_key_with_high_entropy_64_chars_0123456789";
process.env.HMAC_SIGNATURE_SECRET = "new_production_hmac_secret_key_with_high_entropy_64_chars_abcdef0123";
const OLD_HMAC = "legacy_dev_hmac_secret_key_before_production_rotation_2026_labella";
process.env.HMAC_LEGACY_SECRETS = OLD_HMAC;

import { ensureSqliteWalMode } from "../src/prisma.js";
import {
  generateDigitalSignature,
  generateDigitalSignatureWithSecret,
  verifyDigitalSignature,
  hashPassword,
  comparePassword,
  hashPin,
  verifyPin,
} from "../src/utils/security.js";
import {
  packAndEncryptBackupDir,
  decryptAndExtractBackupFile,
  isCloudSyncedDriveId,
  verifyRestoredBackupContents,
} from "../src/utils/encryptedDriveBackup.js";
import { calculateFileSha256Stream } from "../src/utils/backup.js";

async function run() {
  console.log("=== TESTE DE PRONTIDÃO DE PRODUÇÃO (WAL, ROTAÇÃO HMAC, BACKUP CRIPTOGRAFADO + AVATARS) ===");

  // 1. Verificar rotação de chaves HMAC + compatibilidade com assinaturas históricas + senhas/PINs bcrypt
  const params = {
    batchId: "batch-hist-1",
    operatorId: "op-1",
    fromSectorId: "sec-4",
    toSectorId: "sec-5",
    timestamp: "2026-12-08T12:00:00.000Z",
  };
  const legacySig = generateDigitalSignatureWithSecret(params, OLD_HMAC);
  const newSig = generateDigitalSignature(params);
  assert.notStrictEqual(legacySig, newSig, "Assinatura nova deve usar a chave rotacionada.");
  assert.strictEqual(verifyDigitalSignature(newSig, params), true, "Assinatura nova deve validar.");
  assert.strictEqual(verifyDigitalSignature(legacySig, params), true, "Assinatura histórica deve validar via HMAC_LEGACY_SECRETS.");

  process.env.HMAC_LEGACY_SECRETS = "";
  assert.strictEqual(
    verifyDigitalSignature(legacySig, params),
    false,
    "Sem HMAC_LEGACY_SECRETS, assinatura histórica da chave antiga não deve validar."
  );
  process.env.HMAC_LEGACY_SECRETS = OLD_HMAC;

  const pwHash = await hashPassword("SenhaForte#2026");
  const pinHash = await hashPin("482910");
  assert.strictEqual(await comparePassword("SenhaForte#2026", pwHash), true, "bcrypt de senha independe de JWT_SECRET.");
  assert.strictEqual(await verifyPin("482910", pinHash), true, "bcrypt de PIN independe de JWT_SECRET.");

  // 2. Validar heurística de sincronização real no Google Drive (rejeitar prefixo 'local-')
  assert.strictEqual(isCloudSyncedDriveId(null), false);
  assert.strictEqual(isCloudSyncedDriveId("local-39509"), false, "ID temporário local- não pode ser tratado como confirmado na nuvem.");
  assert.strictEqual(isCloudSyncedDriveId("1lp_SV5YAKdWTCqD4DQ8r1w9rjzA7vqXa"), true, "ID remoto do Google Drive deve ser reconhecido.");

  // 3. Testar SQLite WAL + empacotamento/criptografia AES-256-GCM + adulteração + restauração isolada incluindo avatars/
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "pcp_prod_ready_test_"));
  try {
    const sampleBackupDir = path.join(tmpBase, "full_backup_test_001");
    fs.mkdirSync(path.join(sampleBackupDir, "uploads", "references"), { recursive: true });
    fs.mkdirSync(path.join(sampleBackupDir, "uploads", "artwork"), { recursive: true });
    fs.mkdirSync(path.join(sampleBackupDir, "uploads", "avatars"), { recursive: true });

    // Copiar test.db atual para um banco isolado e ativar WAL nele
    const testDbSrc = path.resolve(process.cwd(), "prisma", "test.db");
    const isolatedDb = path.join(sampleBackupDir, "database.db");
    fs.copyFileSync(testDbSrc, isolatedDb);

    const walClient = new PrismaClient({
      datasources: { db: { url: `file:${isolatedDb.replace(/\\/g, "/")}` } },
    });
    try {
      const walRes = await ensureSqliteWalMode(walClient);
      assert.strictEqual(walRes.journalMode, "wal", "SQLite WAL deve ser ativado.");
      // Garante checkpoint antes de fechar o banco para o pacote de backup
      await walClient.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE);");
    } finally {
      await walClient.$disconnect();
    }

    // Criar arquivos reais de amostra (PDF, PNG, JPEG avatar)
    const refFile = path.join(sampleBackupDir, "uploads", "references", "ref.pdf");
    const artFile = path.join(sampleBackupDir, "uploads", "artwork", "art.png");
    const avtFile = path.join(sampleBackupDir, "uploads", "avatars", "avatar-test.jpeg");
    fs.writeFileSync(refFile, Buffer.from("%PDF-1.4\nSample PDF Content\n", "ascii"));
    fs.writeFileSync(artFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]));
    fs.writeFileSync(avtFile, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]));

    const files = [
      { category: "database", fileName: "database.db", relativePath: "database.db", full: isolatedDb },
      { category: "references", fileName: "ref.pdf", relativePath: "uploads/references/ref.pdf", full: refFile },
      { category: "artwork", fileName: "art.png", relativePath: "uploads/artwork/art.png", full: artFile },
      { category: "avatars", fileName: "avatar-test.jpeg", relativePath: "uploads/avatars/avatar-test.jpeg", full: avtFile },
    ];
    const manifestFiles = [];
    let totalSize = 0;
    for (const f of files) {
      const st = fs.statSync(f.full);
      const sha = await calculateFileSha256Stream(f.full);
      totalSize += st.size;
      manifestFiles.push({
        category: f.category,
        fileName: f.fileName,
        relativePath: f.relativePath,
        sizeBytes: st.size,
        sha256: sha,
      });
    }
    fs.writeFileSync(
      path.join(sampleBackupDir, "manifest.json"),
      JSON.stringify(
        {
          version: "2.0",
          backupId: "full_backup_test_001",
          createdAt: new Date().toISOString(),
          status: "SUCCESS",
          totalFiles: manifestFiles.length,
          totalSizeBytes: totalSize,
          categories: ["database", "references", "artwork", "avatars"],
          files: manifestFiles,
          system: "PCP Test",
          requestedBy: "UNIT_TEST",
        },
        null,
        2
      )
    );

    const key = crypto.randomBytes(32);
    const wrongKey = crypto.randomBytes(32);
    const encFile = path.join(tmpBase, "backup.tar.gz.enc");

    const encRes = await packAndEncryptBackupDir({
      backupDir: sampleBackupDir,
      outEncryptedPath: encFile,
      key,
    });
    assert.ok(encRes.encryptedSizeBytes > 0, "Arquivo criptografado deve ser gerado.");

    // Falha obrigatória com chave incorreta
    let wrongKeyFailed = false;
    try {
      await decryptAndExtractBackupFile({
        encryptedPath: encFile,
        key: wrongKey,
        targetExtractDir: path.join(tmpBase, "wrong_key_out"),
      });
    } catch {
      wrongKeyFailed = true;
    }
    assert.strictEqual(wrongKeyFailed, true, "Chave errada deve falhar na autenticação GCM.");

    // Falha obrigatória em caso de adulteração de 1 byte no ciphertext
    const tamperedFile = path.join(tmpBase, "tampered.tar.gz.enc");
    const rawBuf = fs.readFileSync(encFile);
    rawBuf[40] = rawBuf[40] ^ 0xff;
    fs.writeFileSync(tamperedFile, rawBuf);
    let tamperDetected = false;
    try {
      await decryptAndExtractBackupFile({
        encryptedPath: tamperedFile,
        key,
        targetExtractDir: path.join(tmpBase, "tampered_out"),
      });
    } catch {
      tamperDetected = true;
    }
    assert.strictEqual(tamperDetected, true, "Adulteração do backup criptografado deve ser rejeitada pelo AuthTag GCM.");

    // Restauração legítima + verificação de integridade SQLite e cabeçalhos (PDF, PNG, JPEG avatar)
    const restoreDir = path.join(tmpBase, "restored_ok");
    const ext = await decryptAndExtractBackupFile({
      encryptedPath: encFile,
      key,
      targetExtractDir: restoreDir,
    });
    const verified = await verifyRestoredBackupContents(ext.extractedRootDir);
    assert.strictEqual(verified.databaseIntegrity, "ok", "SQLite restaurado deve passar no PRAGMA integrity_check.");
    assert.strictEqual(verified.verifiedFilesCount, 4, "Todos os 4 arquivos (incluindo avatar) devem conferir SHA-256.");
    assert.strictEqual(verified.categoryCounts.avatars, 1, "Categoria avatars deve estar presente no backup restaurado.");
    assert.ok(
      verified.openedSamples.some((s) => s.category === "avatars" && s.detectedFormat === "JPEG"),
      "Foto de perfil JPEG deve abrir corretamente."
    );
    assert.ok(
      verified.openedSamples.some((s) => s.category === "references" && s.detectedFormat === "PDF"),
      "Anexo PDF deve abrir corretamente."
    );
    assert.ok(
      verified.openedSamples.some((s) => s.category === "artwork" && s.detectedFormat === "PNG"),
      "Arte PNG deve abrir corretamente."
    );

    console.log("✔ Todos os testes de prontidão de produção (WAL, rotação HMAC, AES-256-GCM e restauração com avatars) passaram!");
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("❌ Falha no teste de prontidão:", err);
  process.exit(1);
});
