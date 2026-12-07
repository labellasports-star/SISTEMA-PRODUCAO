import assert from "node:assert";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword } from "../src/utils/security.js";

async function runTests() {
  console.log("===============================================================================");
  console.log("=== SUÍTE DE TESTES — MANIFESTO DE VERSÃO E ATUALIZAÇÃO OBRIGATÓRIA ===");
  console.log("===============================================================================");

  const tempDir = path.resolve(process.cwd(), "test_uploads", "version_manifest_tests");
  fs.mkdirSync(tempDir, { recursive: true });
  const tempManifestPath = path.join(tempDir, "test-version-manifest.json");
  const tempIndexA = path.join(tempDir, "index-a.html");
  const tempIndexB = path.join(tempDir, "index-b.html");

  const srv = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Verifica o manifesto padrão de produção (revisão automática por build + instalador sem assinatura)
    delete process.env.PCP_VERSION_MANIFEST_PATH;
    delete process.env.PCP_FRONTEND_INDEX_PATH;
    const resDefault = await fetch(`${baseUrl}/api/app-version`);
    assert.strictEqual(resDefault.status, 200, "GET /api/app-version deve retornar 200");
    assert.ok(
      (resDefault.headers.get("cache-control") || "").includes("no-store"),
      "Cabeçalho Cache-Control deve impedir cache de versão"
    );

    const bodyDefault = await resDefault.json();
    assert.strictEqual(bodyDefault.webBaseVersion, "2.3.0");
    assert.match(
      bodyDefault.webVersion,
      /^2\.3\.0-r\.[0-9a-f]{8}$/,
      "webVersion deve incluir automaticamente o hash de revisão do build atual"
    );
    assert.strictEqual(bodyDefault.systemRevision.length, 8, "systemRevision deve ter 8 caracteres hex");
    assert.strictEqual(bodyDefault.updateEnforcementEnabled, true);
    assert.strictEqual(bodyDefault.desktopVersion, "2.2.0");
    assert.strictEqual(bodyDefault.latestInstallerVersion, "2.2.0");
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
    console.log(
      `✔ [TEST 1 APROVADO] Manifesto padrão expõe webVersion=${bodyDefault.webVersion} (base=${bodyDefault.webBaseVersion}), desktopVersion=2.2.0, SHA-256 e bloqueia auto-exe sem assinatura.`
    );

    // 1B. Verifica compatibilidade sem bloqueio para estações legadas v2.1.0 (que recebem o novo webVersion e atualizam a interface)
    const resLegacy210 = await fetch(`${baseUrl}/api/app-version?_t=638999999999999999`);
    assert.strictEqual(resLegacy210.status, 200);
    const bodyLegacy210 = await resLegacy210.json();
    assert.strictEqual(
      bodyLegacy210.webVersion,
      bodyDefault.webVersion,
      "Estação legada 2.1.0 recebe a revisão web atualizada para disparar a atualização obrigatória"
    );
    assert.strictEqual(
      bodyLegacy210.desktopVersion,
      "2.1.0",
      "Estação legada 2.1.0 não é bloqueada por desktopVersion enquanto .exe estiver sem assinatura"
    );
    assert.strictEqual(bodyLegacy210.latestInstallerVersion, "2.2.0");
    assert.strictEqual(bodyLegacy210.manualDesktopUpgradeAvailable, true);

    const resClient220 = await fetch(
      `${baseUrl}/api/app-version?_t=638999999999999999&clientDesktop=2.2.0`,
      { headers: { "X-PCP-Desktop-Version": "2.2.0" } }
    );
    const bodyClient220 = await resClient220.json();
    assert.strictEqual(bodyClient220.desktopVersion, "2.2.0");
    assert.strictEqual(bodyClient220.manualDesktopUpgradeAvailable, false);
    console.log("✔ [TEST 1B APROVADO] Estações v2.1.0 e v2.2.0 recebem atualização web automática sem trava por .exe não assinado.");

    // 2. Verifica que /download/instalador entrega exatamente o binário correspondente ao SHA-256 publicado
    const resInstaller = await fetch(`${baseUrl}/download/instalador`);
    assert.strictEqual(resInstaller.status, 200, "GET /download/instalador deve retornar 200");
    const installerBytes = Buffer.from(await resInstaller.arrayBuffer());
    const downloadedSha256 = crypto.createHash("sha256").update(installerBytes).digest("hex");
    assert.strictEqual(downloadedSha256, bodyDefault.installerSha256);
    assert.strictEqual(installerBytes.length, bodyDefault.installerSize);
    console.log("✔ [TEST 2 APROVADO] /download/instalador entrega o pacote íntegro com SHA-256 idêntico ao manifesto.");

    // 3. Verifica fail-safe do servidor contra autoExeDistributionEnabled=true sem assinatura Authenticode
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
    assert.strictEqual(bodyForced.webVersion, "2.1.5", "Manifesto explícito sem autoAppend preserva webVersion fixa");
    assert.strictEqual(bodyForced.desktopVersion, "2.2.0");
    assert.strictEqual(bodyForced.installerSigned, false);
    assert.strictEqual(bodyForced.autoExeDistributionEnabled, false);
    delete process.env.PCP_VERSION_MANIFEST_PATH;
    console.log("✔ [TEST 3 APROVADO] Fail-safe contra binário não assinado validado.");

    // 4. Verifica mudança automática de webVersion e webBundleFile a cada nova alteração compilada
    fs.writeFileSync(
      tempIndexA,
      `<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/index-AAA11111.js"></script></body></html>`,
      "utf8"
    );
    fs.writeFileSync(
      tempIndexB,
      `<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/index-BBB22222.js"></script></body></html>`,
      "utf8"
    );

    process.env.PCP_FRONTEND_INDEX_PATH = tempIndexA;
    const vA = await (await fetch(`${baseUrl}/api/app-version`)).json();
    process.env.PCP_FRONTEND_INDEX_PATH = tempIndexB;
    const vB = await (await fetch(`${baseUrl}/api/app-version`)).json();
    delete process.env.PCP_FRONTEND_INDEX_PATH;

    assert.strictEqual(vA.webBundleFile, "index-AAA11111.js");
    assert.strictEqual(vB.webBundleFile, "index-BBB22222.js");
    assert.notStrictEqual(
      vA.webVersion,
      vB.webVersion,
      "Qualquer alteração no build deve gerar automaticamente um novo webVersion sem edição manual"
    );
    assert.notStrictEqual(vA.systemRevision, vB.systemRevision);
    console.log(`✔ [TEST 4 APROVADO] Alteração de build detectada automaticamente (${vA.webVersion} -> ${vB.webVersion}).`);

    // 5. Verifica bloqueio obrigatório no POST /api/auth/login (HTTP 426) para clientes desatualizados
    const testUserEmail = `update.gate.${Date.now()}@labella.local`;
    const testUserPassword = "SenhaUpdate123@";
    const testUser = await prisma.user.create({
      data: {
        name: "Usuário Teste Update Gate",
        email: testUserEmail,
        passwordHash: await hashPassword(testUserPassword),
        role: "ADMIN",
        isActive: true,
      },
    });

    const resOutdatedVer = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-PCP-Web-Version": "2.2.0",
      },
      body: JSON.stringify({ email: testUserEmail, password: testUserPassword }),
    });
    assert.strictEqual(
      resOutdatedVer.status,
      426,
      "Login com X-PCP-Web-Version desatualizado deve retornar HTTP 426 Upgrade Required"
    );
    const outdatedVerBody = await resOutdatedVer.json();
    assert.strictEqual(outdatedVerBody.code, "UPDATE_REQUIRED");
    assert.strictEqual(outdatedVerBody.requiredWebVersion, bodyDefault.webVersion);

    const resOutdatedBundle = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-PCP-Web-Version": bodyDefault.webVersion,
        "X-PCP-Web-Bundle": "index-DESATUALIZADO.js",
      },
      body: JSON.stringify({ email: testUserEmail, password: testUserPassword }),
    });
    assert.strictEqual(
      resOutdatedBundle.status,
      426,
      "Login com X-PCP-Web-Bundle antigo deve retornar HTTP 426 Upgrade Required"
    );
    const outdatedBundleBody = await resOutdatedBundle.json();
    assert.strictEqual(outdatedBundleBody.code, "UPDATE_REQUIRED");

    const resUpdatedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-PCP-Web-Version": bodyDefault.webVersion,
        ...(bodyDefault.webBundleFile ? { "X-PCP-Web-Bundle": bodyDefault.webBundleFile } : {}),
      },
      body: JSON.stringify({ email: testUserEmail, password: testUserPassword }),
    });
    assert.strictEqual(
      resUpdatedLogin.status,
      200,
      "Login com versão e bundle atualizados deve ser liberado normalmente (HTTP 200)"
    );
    await prisma.user.delete({ where: { id: testUser.id } }).catch(() => {});
    console.log("✔ [TEST 5 APROVADO] Bloqueio de login HTTP 426 para clientes desatualizados e liberação após atualização validados.");
  } finally {
    delete process.env.PCP_VERSION_MANIFEST_PATH;
    delete process.env.PCP_FRONTEND_INDEX_PATH;
    srv.close();
    await prisma.$disconnect();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

runTests().catch((err) => {
  console.error("Falha nos testes de atualização obrigatória:", err);
  process.exit(1);
});
