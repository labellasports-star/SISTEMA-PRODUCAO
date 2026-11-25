import assert from "node:assert";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { app } from "../src/server.js";

async function runTests() {
  console.log("===============================================================================");
  console.log("=== SUÍTE DE TESTES — MANIFESTO DE VERSÃO E ATUALIZAÇÃO OBRIGATÓRIA ===");
  console.log("===============================================================================");

  const tempDir = path.resolve(process.cwd(), "test_uploads", "version_manifest_tests");
  fs.mkdirSync(tempDir, { recursive: true });
  const tempManifestPath = path.join(tempDir, "test-version-manifest.json");

  const srv = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Verifica o manifesto padrão de produção (instalador atual sem assinatura digital)
    delete process.env.PCP_VERSION_MANIFEST_PATH;
    const resDefault = await fetch(`${baseUrl}/api/app-version`);
    assert.strictEqual(resDefault.status, 200, "GET /api/app-version deve retornar 200");
    assert.ok(
      (resDefault.headers.get("cache-control") || "").includes("no-store"),
      "Cabeçalho Cache-Control deve impedir cache de versão"
    );

    const bodyDefault = await resDefault.json();
    assert.strictEqual(bodyDefault.webVersion, "2.1.0");
    assert.strictEqual(bodyDefault.desktopVersion, "2.1.0");
    assert.strictEqual(bodyDefault.installerAvailable, true, "Instalador deve estar disponível");
    assert.strictEqual(bodyDefault.installerSha256.length, 64, "Deve fornecer SHA-256 completo");
    assert.strictEqual(
      bodyDefault.autoExeDistributionEnabled,
      false,
      "Sem assinatura digital confiável, autoExeDistributionEnabled deve permanecer false"
    );
    assert.ok(
      bodyDefault.pendingAutoExeReason.length > 10,
      "Deve informar claramente o motivo pendente da assinatura digital"
    );
    console.log("✔ [TEST 1 APROVADO] Manifesto padrão expõe webVersion, desktopVersion, SHA-256 e bloqueia auto-exe sem assinatura.");

    // 2. Verifica que /download/instalador entrega exatamente o binário correspondente ao SHA-256 publicado
    const resInstaller = await fetch(`${baseUrl}/download/instalador`);
    assert.strictEqual(resInstaller.status, 200, "GET /download/instalador deve retornar 200");
    const installerBytes = Buffer.from(await resInstaller.arrayBuffer());
    const downloadedSha256 = crypto.createHash("sha256").update(installerBytes).digest("hex");
    assert.strictEqual(
      downloadedSha256,
      bodyDefault.installerSha256,
      "O instalador entregue em /download/instalador deve ter o exato SHA-256 do manifesto"
    );
    assert.strictEqual(
      installerBytes.length,
      bodyDefault.installerSize,
      "O tamanho do instalador deve bater exatamente com installerSize"
    );
    console.log("✔ [TEST 2 APROVADO] /download/instalador entrega o pacote íntegro com SHA-256 idêntico ao manifesto.");

    // 3. Verifica fail-safe do servidor: mesmo que alguém tente forçar autoExeDistributionEnabled=true
    // em manifesto customizado, o servidor mantém false enquanto o instalador não possuir assinatura Authenticode!
    fs.writeFileSync(
      tempManifestPath,
      JSON.stringify(
        {
          webVersion: "2.1.5",
          desktopVersion: "2.2.0",
          installerUrl: "/download/instalador",
          installerFileName: "Instalador-PCP-Labella-Sports.exe",
          autoExeDistributionEnabled: true,
          trustedSignerThumbprint: "AABBCCDDEEFF00112233445566778899AABBCCDD",
          trustedSignerSubject: "CN=Labella Sports",
          publishedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    );
    process.env.PCP_VERSION_MANIFEST_PATH = tempManifestPath;

    const resForced = await fetch(`${baseUrl}/api/app-version`);
    const bodyForced = await resForced.json();
    assert.strictEqual(bodyForced.webVersion, "2.1.5", "Versão web independente atualizada");
    assert.strictEqual(bodyForced.desktopVersion, "2.2.0", "Versão desktop independente atualizada");
    assert.strictEqual(
      bodyForced.installerSigned,
      false,
      "Deve detectar que o binário PE atual não possui tabela Authenticode"
    );
    assert.strictEqual(
      bodyForced.autoExeDistributionEnabled,
      false,
      "Fail-safe deve impedir autoExeDistributionEnabled=true quando o PE não está assinado"
    );
    console.log("✔ [TEST 3 APROVADO] Controle independente de webVersion/desktopVersion e fail-safe contra binário não assinado validados.");
  } finally {
    delete process.env.PCP_VERSION_MANIFEST_PATH;
    srv.close();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

runTests().catch((err) => {
  console.error("Falha nos testes de atualização obrigatória:", err);
  process.exit(1);
});
