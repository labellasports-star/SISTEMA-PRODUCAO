import { execSync } from "child_process";
import path from "path";
import fs from "fs";
import { PrismaClient } from "@prisma/client";

/**
 * Valida o versionamento das migrações Prisma em dois cenários isolados:
 *  1) Cópia de uma base operacional já existente que JÁ possui `User.themePreference`
 *     e `OpBatch.legacyBatchNumbers` aplicados diretamente (sem tabela `_prisma_migrations`),
 *     confirmando baseline + aplicação exclusiva de `20261205140000_add_user_avatar_url`
 *     sem reaplicar alterações anteriores e preservando 100% dos dados.
 *  2) Base nova criada do zero via `prisma migrate deploy` aplicando todas as migrações versionadas.
 */
async function main() {
  const backendDir = path.resolve(process.cwd());
  const migrationsDir = path.resolve(backendDir, "prisma", "migrations");
  const devDbPath = path.resolve(backendDir, "prisma", "dev.db");
  const sandboxDir = path.resolve(backendDir, "backups", "migration_validation_sandbox");

  fs.mkdirSync(sandboxDir, { recursive: true });
  const copyDbPath = path.resolve(sandboxDir, "copy_existing_dev.db");
  const freshDbPath = path.resolve(sandboxDir, "fresh_from_zero.db");

  for (const base of [copyDbPath, freshDbPath]) {
    for (const ext of ["", "-journal", "-wal", "-shm"]) {
      const f = `${base}${ext}`;
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {}
      }
    }
  }

  // Copia a base operacional (usa o arquivo live se acessível, ou o backup pré-migração atualizado)
  const copySource = (() => {
    try {
      fs.copyFileSync(devDbPath, copyDbPath);
      return devDbPath;
    } catch {
      // Se o servidor estiver mantendo lock exclusivo momentâneo no dev.db, usa SQLite backup? Não:
      // vamos tentar ler stream em modo read-only (Windows permite leitura compartilhada de SQLite!)
      const buf = fs.readFileSync(devDbPath);
      fs.writeFileSync(copyDbPath, buf);
      return devDbPath;
    }
  })();

  console.log("==============================================================================");
  console.log("=== VALIDAÇÃO DE MIGRAÇÕES VERSIONADAS (THEME + LEGACY BATCH + AVATAR) ===");
  console.log("==============================================================================");
  console.log(`[Origem da cópia] ${copySource}`);

  const copyUrl = `file:${copyDbPath.replace(/\\/g, "/")}`;
  const freshUrl = `file:${freshDbPath.replace(/\\/g, "/")}`;

  // Listar todas as migrações versionadas em ordem
  const allMigrationNames = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  console.log(`[Migrações versionadas encontradas (${allMigrationNames.length})]:`);
  for (const name of allMigrationNames) {
    console.log(`  - ${name}`);
  }

  // Inspecionar colunas já presentes na cópia da base operacional
  const pBefore = new PrismaClient({ datasources: { db: { url: copyUrl } } });
  const userColsBefore: Array<{ name: string }> = await pBefore.$queryRawUnsafe(`PRAGMA table_info("User")`);
  const batchColsBefore: Array<{ name: string }> = await pBefore.$queryRawUnsafe(`PRAGMA table_info("OpBatch")`);
  const existingUsersCount = (await pBefore.$queryRawUnsafe<Array<{ c: bigint }>>(`SELECT COUNT(*) as c FROM "User"`))[0].c;
  const existingOpsCount = (await pBefore.$queryRawUnsafe<Array<{ c: bigint }>>(`SELECT COUNT(*) as c FROM "ProductionOrder"`))[0].c;
  const existingBatchesCount = (await pBefore.$queryRawUnsafe<Array<{ c: bigint }>>(`SELECT COUNT(*) as c FROM "OpBatch"`))[0].c;
  await pBefore.$disconnect();

  const hasThemeBefore = userColsBefore.some((c) => c.name === "themePreference");
  const hasLegacyBefore = batchColsBefore.some((c) => c.name === "legacyBatchNumbers");
  const hasAvatarBefore = userColsBefore.some((c) => c.name === "avatarUrl");

  console.log(
    `\n[Cenário 1] Estado inicial da cópia da base operacional: users=${existingUsersCount}, ops=${existingOpsCount}, batches=${existingBatchesCount}`
  );
  console.log(
    `  Colunas pré-existentes: themePreference=${hasThemeBefore}, legacyBatchNumbers=${hasLegacyBefore}, avatarUrl=${hasAvatarBefore}`
  );

  if (!hasThemeBefore || !hasLegacyBefore) {
    throw new Error(
      "Esperava uma cópia da base que já contém themePreference e legacyBatchNumbers aplicados anteriormente!"
    );
  }

  // 1.1 Fazer resolve --applied para todas as migrações já refletidas no schema (tudo exceto avatarUrl se não existir)
  const migrationsToMarkApplied = allMigrationNames.filter((name) => {
    if (name === "20261205140000_add_user_avatar_url" && !hasAvatarBefore) {
      return false;
    }
    return true;
  });

  console.log(`\n[1.1] Registrando baseline das ${migrationsToMarkApplied.length} migrações já presentes via 'prisma migrate resolve --applied'...`);
  for (const mig of migrationsToMarkApplied) {
    execSync(`npx.cmd prisma migrate resolve --applied ${mig}`, {
      cwd: backendDir,
      env: { ...process.env, DATABASE_URL: copyUrl },
      stdio: "pipe",
    });
  }

  // 1.2 Executar prisma migrate deploy -> deve aplicar SOMENTE a nova migração (avatarUrl) sem erro!
  console.log("\n[1.2] Executando 'prisma migrate deploy' na cópia da base operacional...");
  const deployOut = execSync("npx.cmd prisma migrate deploy", {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: copyUrl },
  }).toString();
  console.log(deployOut.trim());

  if (!hasAvatarBefore && !deployOut.includes("20261205140000_add_user_avatar_url")) {
    throw new Error("Esperava que prisma migrate deploy aplicasse 20261205140000_add_user_avatar_url!");
  }
  if (deployOut.includes("Applying migration `20261205000000_add_theme_preference_and_legacy_batch_numbers`")) {
    throw new Error("ERRO: A migração de themePreference/legacyBatchNumbers NÃO deveria ser reaplicada!");
  }

  // 1.3 Verificar prisma migrate status
  const statusCopyOut = execSync("npx.cmd prisma migrate status", {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: copyUrl },
  }).toString();
  console.log("\n[1.3] prisma migrate status (cópia operacional):");
  console.log(statusCopyOut.trim());
  if (!statusCopyOut.includes("Database schema is up to date!")) {
    throw new Error("Status da cópia operacional não ficou 'Database schema is up to date!'");
  }

  // 1.4 Validar integridade e dados na cópia migrada
  const pAfter = new PrismaClient({ datasources: { db: { url: copyUrl } } });
  const integrityCopy = await pAfter.$queryRawUnsafe<Array<{ integrity_check: string }>>(`PRAGMA integrity_check`);
  const userColsAfter: Array<{ name: string }> = await pAfter.$queryRawUnsafe(`PRAGMA table_info("User")`);
  const batchColsAfter: Array<{ name: string }> = await pAfter.$queryRawUnsafe(`PRAGMA table_info("OpBatch")`);
  const usersAfter = (await pAfter.$queryRawUnsafe<Array<{ c: bigint }>>(`SELECT COUNT(*) as c FROM "User"`))[0].c;
  const opsAfter = (await pAfter.$queryRawUnsafe<Array<{ c: bigint }>>(`SELECT COUNT(*) as c FROM "ProductionOrder"`))[0].c;
  const batchesAfter = (await pAfter.$queryRawUnsafe<Array<{ c: bigint }>>(`SELECT COUNT(*) as c FROM "OpBatch"`))[0].c;
  const migRows = await pAfter.$queryRawUnsafe<Array<{ migration_name: string }>>(
    `SELECT migration_name FROM "_prisma_migrations" ORDER BY started_at ASC`
  );
  await pAfter.$disconnect();

  if (integrityCopy[0]?.integrity_check !== "ok") {
    throw new Error("PRAGMA integrity_check falhou na cópia migrada!");
  }
  if (!userColsAfter.some((c) => c.name === "avatarUrl")) {
    throw new Error("Coluna User.avatarUrl não foi criada!");
  }
  if (!userColsAfter.some((c) => c.name === "themePreference")) {
    throw new Error("Coluna User.themePreference não encontrada pós-migração!");
  }
  if (!batchColsAfter.some((c) => c.name === "legacyBatchNumbers")) {
    throw new Error("Coluna OpBatch.legacyBatchNumbers não encontrada pós-migração!");
  }
  if (usersAfter !== existingUsersCount || opsAfter !== existingOpsCount || batchesAfter !== existingBatchesCount) {
    throw new Error("Contagem de registros mudou durante a migração!");
  }
  console.log(
    `✔ [Cenário 1 APROVADO] Cópia operacional migrada sem reaplicar campos anteriores: integrity=ok, ${migRows.length} migrações registradas, ${usersAfter} usuários, ${opsAfter} OPs, ${batchesAfter} lotes preservados.`
  );

  // 2. Validar criação do zero com todas as 12 migrações
  console.log("\n[Cenário 2] Validando 'prisma migrate deploy' do zero (todas as migrações versionadas)...");
  const freshDeployOut = execSync("npx.cmd prisma migrate deploy", {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: freshUrl },
  }).toString();
  console.log(freshDeployOut.trim());

  const freshStatusOut = execSync("npx.cmd prisma migrate status", {
    cwd: backendDir,
    env: { ...process.env, DATABASE_URL: freshUrl },
  }).toString();
  if (!freshStatusOut.includes("Database schema is up to date!")) {
    throw new Error("Banco novo do zero não ficou 'Database schema is up to date!'");
  }

  const pFresh = new PrismaClient({ datasources: { db: { url: freshUrl } } });
  const freshIntegrity = await pFresh.$queryRawUnsafe<Array<{ integrity_check: string }>>(`PRAGMA integrity_check`);
  const freshUserCols: Array<{ name: string }> = await pFresh.$queryRawUnsafe(`PRAGMA table_info("User")`);
  const freshBatchCols: Array<{ name: string }> = await pFresh.$queryRawUnsafe(`PRAGMA table_info("OpBatch")`);
  await pFresh.$disconnect();

  if (
    freshIntegrity[0]?.integrity_check !== "ok" ||
    !freshUserCols.some((c) => c.name === "themePreference") ||
    !freshUserCols.some((c) => c.name === "avatarUrl") ||
    !freshBatchCols.some((c) => c.name === "legacyBatchNumbers")
  ) {
    throw new Error("Banco criado do zero não possui todas as colunas versionadas esperadas!");
  }
  console.log("✔ [Cenário 2 APROVADO] Banco criado do zero aplicou todas as migrações versionadas com integridade ok!");

  // Limpar sandbox isolado
  fs.rmSync(sandboxDir, { recursive: true, force: true });
  console.log("\n✔ VALIDAÇÃO DE MIGRAÇÕES VERSIONADAS CONCLUÍDA COM 100% DE SUCESSO!");
}

main().catch((err) => {
  console.error("❌ ERRO NA VALIDAÇÃO DE MIGRAÇÕES:", err);
  process.exit(1);
});
