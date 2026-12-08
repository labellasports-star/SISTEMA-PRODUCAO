import path from "path";
import fs from "fs";
import {
  decryptAndExtractBackupFile,
  ensureOrLoadEncryptionKey,
  getDefaultKeyFilePath,
  verifyRestoredBackupContents,
} from "../src/utils/encryptedDriveBackup.js";

async function main() {
  const encryptedPath = process.argv[2];
  const targetDirArg = process.argv[3];
  const keyPathArg = process.argv[4] || getDefaultKeyFilePath();

  if (!encryptedPath || !fs.existsSync(encryptedPath)) {
    console.error("Uso: restore-encrypted-backup <caminho-arquivo.tar.gz.enc> [diretorio-isolado] [caminho-chave]");
    process.exit(1);
  }

  const startedAt = Date.now();
  const startedIso = new Date(startedAt).toISOString();
  const targetDir =
    targetDirArg ||
    path.resolve(
      process.env.TEMP || "C:\\Temp",
      `pcp_restore_drill_${Date.now()}`
    );

  console.log("====================================================================");
  console.log("=== TESTE DE RESTAURAÇÃO ISOLADA DE BACKUP CRIPTOGRAFADO (PCP) ===");
  console.log(`Início:   ${startedIso}`);
  console.log(`Origem:   ${encryptedPath}`);
  console.log(`Destino:  ${targetDir}`);
  console.log(`Chave:    ${keyPathArg}`);
  console.log("====================================================================");

  const keyInfo = ensureOrLoadEncryptionKey(keyPathArg);
  const extractResult = await decryptAndExtractBackupFile({
    encryptedPath,
    key: keyInfo.key,
    targetExtractDir: targetDir,
  });

  const verification = await verifyRestoredBackupContents(extractResult.extractedRootDir);
  const elapsedMs = Date.now() - startedAt;
  const elapsedSeconds = Number((elapsedMs / 1000).toFixed(2));

  const report = {
    testedAt: startedIso,
    completedAt: new Date().toISOString(),
    elapsedSeconds,
    sourceEncryptedFile: encryptedPath,
    sourceSizeBytes: fs.statSync(encryptedPath).size,
    decryptedTarSizeBytes: extractResult.decryptedTarSizeBytes,
    isolatedRestoredDir: extractResult.extractedRootDir,
    backupId: verification.manifest.backupId,
    verifiedFilesCount: verification.verifiedFilesCount,
    categoryCounts: verification.categoryCounts,
    databaseIntegrity: verification.databaseIntegrity,
    recordsCount: verification.recordsCount,
    openedSamples: verification.openedSamples,
  };

  console.log(JSON.stringify(report, null, 2));

  if (verification.databaseIntegrity.toLowerCase() !== "ok") {
    console.error(`❌ Falha na integridade SQLite: ${verification.databaseIntegrity}`);
    process.exit(1);
  }
  console.log(`✔ Restauração isolada validada com sucesso em ${elapsedSeconds}s!`);
}

main().catch((err) => {
  console.error("❌ Erro na restauração criptografada:", err);
  process.exit(1);
});
