import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { io as ioClient, Socket } from "socket.io-client";
import { server } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword, hashPin, generateToken, verifyToken } from "../src/utils/security.js";
import { getArtworkDir, getReferencesDir, ensureUploadDirectoriesExist } from "../src/utils/storageConfig.js";
import {
  createLaunchBoundSession,
  revokeAllUserSessions,
  validateAndTouchSession,
} from "../src/utils/sessionManager.js";

function getBaseUrl(): string {
  const addr: any = server.address();
  return `http://127.0.0.1:${addr.port}`;
}

async function login(baseUrl: string, email: string, password: string, launchId: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PCP-Launch-Id": launchId },
    body: JSON.stringify({ email, password, launchId }),
  });
  const data = await res.json();
  return { status: res.status, data };
}

function connectSocket(baseUrl: string, token: string, launchId: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      auth: { token, launchId },
      transports: ["websocket"],
      reconnection: false,
      timeout: 5000,
    });
    const timer = setTimeout(() => {
      s.disconnect();
      reject(new Error("Timeout conectando Socket.IO"));
    }, 5000);
    s.on("connect", () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.on("connect_error", (err) => {
      clearTimeout(timer);
      s.disconnect();
      reject(err);
    });
  });
}

function writeTestPng(dir: string, filename: string): string {
  // Cabeçalho PNG válido (magic bytes 89 50 4E 47 0D 0A 1A 0A) + payload simples
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82,
  ]);
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, pngBytes);
  return fullPath;
}

async function run() {
  console.log("===============================================================================");
  console.log("=== SUÍTE: RELOGIN NO MESMO SEGUNDO + RESTRIÇÃO POR SETOR (DOWNLOADS/PAINEL) ===");
  console.log("===============================================================================");

  ensureUploadDirectoriesExist();

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const baseUrl = getBaseUrl();
  const socketsToClose: Socket[] = [];
  const createdFiles: string[] = [];

  try {
    const tag = Date.now().toString().slice(-6);
    const pwdHash = await hashPassword("SenhaTeste123@");
    const pinHash = await hashPin("1234");

    const sectors = await prisma.sector.findMany();
    const byCode = new Map(sectors.map((s) => [s.code, s]));
    const secSac = byCode.get("SAC_INTERNO")!;
    const secImp = byCode.get("IMPRESSAO")!;
    const secCal = byCode.get("CALANDRA")!;
    const secCos = byCode.get("COSTURA")!;
    const secExp = byCode.get("EXPEDICAO")!;
    const secQual = byCode.get("QUALIDADE")!;

    assert.ok(secSac && secImp && secCal && secCos && secExp && secQual, "Setores obrigatórios devem existir");

    // -------------------------------------------------------------------------
    // TESTE 1: UNITÁRIO DIRETO NO sessionManager (MESMO SEGUNDO EXATO)
    // -------------------------------------------------------------------------
    console.log("\n[BLOCO 1] Correção do login imediato no mesmo segundo após revogação...");
    const syntheticUserId = `user-same-sec-${tag}`;
    const s1 = createLaunchBoundSession({ userId: syntheticUserId, launchId: `launch-1-${tag}` });
    const issuedSec = Math.floor(Date.now() / 1000);
    assert.equal(
      validateAndTouchSession({
        sessionId: s1.sessionId,
        userId: syntheticUserId,
        tokenIssuedAtSec: issuedSec,
        expectedLaunchId: s1.launchId,
      }).valid,
      true,
      "Sessão 1 deve ser válida antes da revogação"
    );

    revokeAllUserSessions(syntheticUserId, "Setores do gestor alterados.");

    // Cria nova sessão imediatamente no MESMO segundo exato (mesmo `iat`)
    const s2 = createLaunchBoundSession({ userId: syntheticUserId, launchId: `launch-2-${tag}` });
    const checkOld = validateAndTouchSession({
      sessionId: s1.sessionId,
      userId: syntheticUserId,
      tokenIssuedAtSec: issuedSec,
      expectedLaunchId: s1.launchId,
    });
    const checkNewSameSec = validateAndTouchSession({
      sessionId: s2.sessionId,
      userId: syntheticUserId,
      tokenIssuedAtSec: issuedSec, // EXATAMENTE o mesmo segundo inteiro do JWT
      expectedLaunchId: s2.launchId,
    });
    const checkWrongLaunch = validateAndTouchSession({
      sessionId: s2.sessionId,
      userId: syntheticUserId,
      tokenIssuedAtSec: issuedSec,
      expectedLaunchId: `launch-outro-${tag}`,
    });

    assert.equal(checkOld.valid, false, "Sessão antiga deve ser imediatamente revogada");
    assert.equal(checkNewSameSec.valid, true, "Nova sessão criada no mesmo segundo da revogação deve ser válida");
    assert.equal(checkWrongLaunch.valid, false, "Regra de login por abertura (launchId distinto) deve continuar bloqueando");
    console.log("✔ [TEST 1.1 APROVADO] sessionManager revoga sessão anterior e aceita novo login no mesmo segundo, preservando launchId.");

    // -------------------------------------------------------------------------
    // TESTE 1.2: INTEGRAÇÃO COMPLETA (PUT /api/users/:id -> NOVO LOGIN NO MESMO SEGUNDO -> API + SOCKET.IO)
    // -------------------------------------------------------------------------
    const adminUser = await prisma.user.create({
      data: {
        name: `Admin SecTest ${tag}`,
        email: `admin.sectest.${tag}@fabrica.com`,
        role: "ADMIN",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        isActive: true,
      },
    });

    const gestorGeral = await prisma.user.create({
      data: {
        name: `Gestor Geral ${tag}`,
        email: `gestor.geral.${tag}@fabrica.com`,
        role: "GESTOR",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        isActive: true,
      },
    });

    const gestorRestrito = await prisma.user.create({
      data: {
        name: `Gestor SAC e Impressão ${tag}`,
        email: `gestor.sacimp.${tag}@fabrica.com`,
        role: "GESTOR",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        isActive: true,
        userSectors: {
          create: [{ sectorId: secSac.id }],
        },
      },
    });

    const adminLaunch = `launch-adm-${tag}`;
    const adminLogin = await login(baseUrl, adminUser.email, "SenhaTeste123@", adminLaunch);
    assert.equal(adminLogin.status, 200);
    const adminHeaders = {
      Authorization: `Bearer ${adminLogin.data.token}`,
      "X-PCP-Launch-Id": adminLaunch,
      "Content-Type": "application/json",
    };

    // Gestor faz login inicial (Sessão A) na API e no Socket.IO
    const launchBefore = `launch-g1-${tag}`;
    const loginBefore = await login(baseUrl, gestorRestrito.email, "SenhaTeste123@", launchBefore);
    assert.equal(loginBefore.status, 200);
    const oldSocket = await connectSocket(baseUrl, loginBefore.data.token, launchBefore);
    socketsToClose.push(oldSocket);

    let revokedEventReceived = false;
    oldSocket.on("session_revoked", () => {
      revokedEventReceived = true;
    });

    // Aguarda transição para o início de um novo segundo (ms < 150) para GARANTIR que PUT + novo login + API + Socket rodem NO MESMO SEGUNDO!
    while (Date.now() % 1000 > 150) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const secStart = Math.floor(Date.now() / 1000);

    // Admin altera os setores do Gestor para SAC_INTERNO + IMPRESSAO (dispara revokeAllUserSessions)
    const putRes = await fetch(`${baseUrl}/api/users/${gestorRestrito.id}`, {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({
        role: "GESTOR",
        sectorIds: [secSac.id, secImp.id],
      }),
    });
    assert.equal(putRes.status, 200, "Admin deve conseguir alterar setores do Gestor");

    // Imediatamente (sem sleep, no MESMO segundo), o Gestor faz novo login (Sessão B)
    const launchAfter = `launch-g2-${tag}`;
    const loginAfter = await login(baseUrl, gestorRestrito.email, "SenhaTeste123@", launchAfter);
    const secAfterLogin = Math.floor(Date.now() / 1000);
    assert.equal(loginAfter.status, 200, "Novo login logo após alterar setores deve retornar 200");

    // Valida API com o NOVO token imediatamente
    const newHeaders = {
      Authorization: `Bearer ${loginAfter.data.token}`,
      "X-PCP-Launch-Id": launchAfter,
      "Content-Type": "application/json",
    };
    const meNewRes = await fetch(`${baseUrl}/api/auth/me`, { headers: newHeaders });
    assert.equal(meNewRes.status, 200, "Novo token criado no mesmo segundo da revogação NÃO pode receber 401 na API");

    const queueImpNewRes = await fetch(`${baseUrl}/api/production/queue/IMPRESSAO`, { headers: newHeaders });
    assert.equal(queueImpNewRes.status, 200, "Novo token deve acessar imediatamente a fila do setor recém-vinculado (IMPRESSAO)");

    // Valida Socket.IO com o NOVO token imediatamente
    const newSocket = await connectSocket(baseUrl, loginAfter.data.token, launchAfter);
    socketsToClose.push(newSocket);
    assert.equal(newSocket.connected, true, "Socket.IO com novo token no mesmo segundo deve conectar imediatamente");

    // Valida que a Sessão A antiga foi REVOGADA na API e no Socket.IO
    const meOldRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${loginBefore.data.token}`,
        "X-PCP-Launch-Id": launchBefore,
      },
    });
    assert.equal(meOldRes.status, 401, "Sessão antiga deve retornar 401 imediatamente após revogação");

    let oldSocketRejected = false;
    try {
      const s = await connectSocket(baseUrl, loginBefore.data.token, launchBefore);
      s.disconnect();
    } catch {
      oldSocketRejected = true;
    }
    assert.equal(oldSocketRejected, true, "Handshake Socket.IO com token revogado deve ser bloqueado");
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(revokedEventReceived || !oldSocket.connected, true, "Socket antigo deve ter sido desconectado na revogação");

    // Confirma que a regra de login por abertura continua ativa no novo token
    const crossLaunchRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${loginAfter.data.token}`,
        "X-PCP-Launch-Id": `reabertura-nova-${tag}`,
      },
    });
    assert.equal(crossLaunchRes.status, 401, "Reutilização do token em outra abertura (launchId distinto) continua bloqueada");

    console.log(
      `✔ [TEST 1.2 APROVADO] Relogin após alteração de setores (secStart=${secStart}, secAfterLogin=${secAfterLogin}) funcionou imediatamente na API e no Socket.IO, revogando a sessão anterior.`
    );

    // TESTE 1.3: Prova determinística HTTP + Socket.IO EXATAMENTE NO MESMO SEGUNDO (iat == floor(revokedAt/1000))
    while (Date.now() % 1000 > 200) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const sameSecLaunchOld = `launch-samesec-old-${tag}`;
    const sameSecOldSession = createLaunchBoundSession({ userId: gestorRestrito.id, launchId: sameSecLaunchOld });
    const sameSecOldToken = generateToken({ userId: gestorRestrito.id, sid: sameSecOldSession.sessionId, lid: sameSecLaunchOld });

    const revTsMs = Date.now();
    revokeAllUserSessions(gestorRestrito.id, "Revogação determinística no mesmo segundo");

    const sameSecLaunchNew = `launch-samesec-new-${tag}`;
    const sameSecNewSession = createLaunchBoundSession({ userId: gestorRestrito.id, launchId: sameSecLaunchNew });
    const sameSecNewToken = generateToken({ userId: gestorRestrito.id, sid: sameSecNewSession.sessionId, lid: sameSecLaunchNew });
    const decodedNew = verifyToken(sameSecNewToken) as { iat: number };
    assert.equal(
      decodedNew.iat,
      Math.floor(revTsMs / 1000),
      "O novo JWT deve ter sido emitido EXATAMENTE no mesmo segundo inteiro da revogação"
    );

    const sameSecOldApi = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${sameSecOldToken}`, "X-PCP-Launch-Id": sameSecLaunchOld },
    });
    assert.equal(sameSecOldApi.status, 401, "Token antigo no mesmo segundo deve receber 401");

    const sameSecNewApi = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${sameSecNewToken}`, "X-PCP-Launch-Id": sameSecLaunchNew },
    });
    assert.equal(sameSecNewApi.status, 200, "Novo token emitido no MESMO segundo da revogação deve receber 200 na API");

    const sameSecNewSock = await connectSocket(baseUrl, sameSecNewToken, sameSecLaunchNew);
    socketsToClose.push(sameSecNewSock);
    assert.equal(sameSecNewSock.connected, true, "Novo token emitido no MESMO segundo da revogação deve conectar no Socket.IO");
    console.log("✔ [TEST 1.3 APROVADO] Prova determinística no mesmo segundo exato (iat === floor(revokedAt/1000)) validada na API (200) e Socket.IO.");

    // Mantém uma sessão ativa válida para o bloco 2 (já que 1.3 revogou a sessão anterior)
    const loginForBlock2Launch = `launch-b2-${tag}`;
    const loginForBlock2 = await login(baseUrl, gestorRestrito.email, "SenhaTeste123@", loginForBlock2Launch);
    assert.equal(loginForBlock2.status, 200);
    const block2Headers = {
      Authorization: `Bearer ${loginForBlock2.data.token}`,
      "X-PCP-Launch-Id": loginForBlock2Launch,
      "Content-Type": "application/json",
    };

    // -------------------------------------------------------------------------
    // BLOCO 2: RESTRIÇÃO POR SETOR EM DOWNLOADS E PAINEL GERENCIAL
    // -------------------------------------------------------------------------
    console.log("\n[BLOCO 2] Restrição por setor em downloads, painel gerencial, auditoria e relatórios...");

    const seller = await prisma.user.findUnique({ where: { email: "vendedor@fabrica.com" } });
    const designer = await prisma.user.findUnique({ where: { email: "designer@fabrica.com" } });
    assert.ok(seller && designer);

    const customer = await prisma.customer.create({
      data: {
        companyName: `Cliente Escopo ${tag}`,
        contactName: "Contato Escopo",
        phone: "11999991111",
        sellerId: seller.id,
      },
    });

    const sewingPartner =
      (await prisma.sewingPartner.findFirst({ where: { isActive: true } })) ||
      (await prisma.sewingPartner.create({
        data: { type: "INTERNAL", name: `Oficina Escopo ${tag}`, isActive: true },
      }));

    // Helper para criar arquivos PNG reais em test_uploads e entidades vinculadas
    const makeArtifactFiles = (prefix: string) => {
      const refName = `${crypto.randomUUID()}-${prefix}_ref.png`;
      const artName = `${crypto.randomUUID()}-${prefix}_art.png`;
      createdFiles.push(writeTestPng(getReferencesDir(), refName));
      createdFiles.push(writeTestPng(getArtworkDir(), artName));
      return {
        refName,
        artName,
        refUrl: `/api/files/references/${refName}`,
        artUrl: `/api/files/artwork/${artName}`,
      };
    };

    // 1. Cotação PRÉ-VENDA (sem OP) — FORA do escopo de SAC + Impressão
    const filesPreVenda = makeArtifactFiles("prevenda");
    const qPreVenda = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-SC-PRE-${tag}`,
        customerId: customer.id,
        sellerId: seller.id,
        designerId: designer.id,
        teamName: `Time PreVenda ${tag}`,
        status: "AGUARDANDO_APROVACAO_ARTE",
        totalQuantity: 20,
        budgetAmount: 1000,
        attachments: {
          create: {
            fileName: filesPreVenda.refName,
            originalName: "prevenda_ref.png",
            fileType: "REFERENCE",
            fileExtension: "PNG",
            fileUrl: filesPreVenda.refUrl,
            uploadedById: seller.id,
          },
        },
        designBrief: {
          create: {
            briefingText: "Briefing PreVenda",
            versions: {
              create: {
                versionNumber: 1,
                designerId: designer.id,
                previewUrl: filesPreVenda.artUrl,
                status: "SUBMITTED",
              },
            },
          },
        },
      },
    });

    // Helper para criar Cotação + OP + Lote em um setor específico
    const makeOpInSector = async (label: string, sectorId: string, opStatus = "ACTIVE") => {
      const files = makeArtifactFiles(label);
      const q = await prisma.quotation.create({
        data: {
          quotationNumber: `ORC-SC-${label}-${tag}`,
          customerId: customer.id,
          sellerId: seller.id,
          designerId: designer.id,
          teamName: `Time ${label} ${tag}`,
          status: "CONVERTIDA_VENDA",
          isArtworkApproved: true,
          totalQuantity: 30,
          budgetAmount: 1500,
          attachments: {
            create: {
              fileName: files.refName,
              originalName: `${label}_ref.png`,
              fileType: "REFERENCE",
              fileExtension: "PNG",
              fileUrl: files.refUrl,
              uploadedById: seller.id,
            },
          },
          designBrief: {
            create: {
              briefingText: `Briefing ${label}`,
              versions: {
                create: {
                  versionNumber: 1,
                  designerId: designer.id,
                  previewUrl: files.artUrl,
                  vectorUrl: files.artUrl,
                  status: "APPROVED",
                },
              },
            },
          },
        },
      });
      const op = await prisma.productionOrder.create({
        data: {
          opNumber: `OP-SC-${label}-${tag}`,
          quotationId: q.id,
          customerId: customer.id,
          title: `Pedido ${label} ${tag}`,
          productType: "Camisa",
          totalQuantityOrdered: 30,
          totalQuantityDelivered: opStatus === "COMPLETED" ? 30 : 0,
          status: opStatus,
          sacApprovalStatus: sectorId === secSac.id ? "PENDING_REVIEW" : "APPROVED",
          artworkUrl: files.artUrl,
        },
      });
      const batch = await prisma.opBatch.create({
        data: {
          batchNumber: `OP-SC-${label}-${tag}-L01`,
          productionOrderId: op.id,
          quantity: 30,
          currentSectorId: sectorId,
          batchStatus: opStatus === "COMPLETED" ? "DELIVERED" : "WAITING",
        },
      });
      return { q, op, batch, files };
    };

    const opSac = await makeOpInSector("SAC", secSac.id);
    const opImp = await makeOpInSector("IMP", secImp.id);
    const opCal = await makeOpInSector("CAL", secCal.id);
    const opCos = await makeOpInSector("COS", secCos.id);
    const opExpDone = await makeOpInSector("EXP", secExp.id, "COMPLETED");

    // Cria romaneio de despache para OP da Costura (para testar /dispatch/manifests e /sewing-receipts)
    const dispatchManifest = await prisma.dispatchManifest.create({
      data: {
        manifestNumber: `RE-SC-${tag}`,
        productionOrderId: opCos.op.id,
        opBatchId: opCos.batch.id,
        sewingPartnerId: sewingPartner.id,
        totalQuantity: 30,
        sizeGridBreakdown: JSON.stringify({ M: 30 }),
        expectedReturnDate: new Date(Date.now() + 86400000 * 5),
        createdById: adminUser.id,
        digitalSignatureHash: "sig-test-hash",
        qrPayload: "qr-test-payload",
      },
    });

    // Login do Gestor Geral (sem restrição)
    const launchGeral = `launch-gg-${tag}`;
    const loginGeral = await login(baseUrl, gestorGeral.email, "SenhaTeste123@", launchGeral);
    assert.equal(loginGeral.status, 200);
    const geralHeaders = {
      Authorization: `Bearer ${loginGeral.data.token}`,
      "X-PCP-Launch-Id": launchGeral,
      "Content-Type": "application/json",
    };

    const gToken = loginForBlock2.data.token;
    const gLaunch = loginForBlock2Launch;
    Object.assign(newHeaders, block2Headers);

    // -------------------------------------------------------------------------
    // 2.1 DOWNLOADS (/api/files/:category/:filename e /api/files/:filename — Header e URL direta ?token=)
    // -------------------------------------------------------------------------
    // Permitidos para Gestor (SAC + Impressão): SAC e Impressão
    for (const allowedUrl of [
      `${baseUrl}/api/files/references/${opSac.files.refName}`,
      `${baseUrl}/api/files/artwork/${opSac.files.artName}`,
      `${baseUrl}/api/files/references/${opImp.files.refName}?token=${encodeURIComponent(gToken)}&launchId=${encodeURIComponent(gLaunch)}`,
      `${baseUrl}/api/files/${opImp.files.artName}?token=${encodeURIComponent(gToken)}&launchId=${encodeURIComponent(gLaunch)}`,
    ]) {
      const r = await fetch(allowedUrl, {
        headers: allowedUrl.includes("token=") ? {} : newHeaders,
      });
      assert.equal(r.status, 200, `Gestor SAC+Impressão deveria poder baixar: ${allowedUrl}`);
    }

    // Bloqueados para Gestor (SAC + Impressão): Calandra, Costura e Pré-Venda (inclusive por URL direta!)
    for (const blockedUrl of [
      `${baseUrl}/api/files/references/${opCal.files.refName}`,
      `${baseUrl}/api/files/artwork/${opCal.files.artName}`,
      `${baseUrl}/api/files/${opCal.files.refName}?token=${encodeURIComponent(gToken)}&launchId=${encodeURIComponent(gLaunch)}`,
      `${baseUrl}/api/files/references/${opCos.files.refName}?token=${encodeURIComponent(gToken)}&launchId=${encodeURIComponent(gLaunch)}`,
      `${baseUrl}/api/files/references/${filesPreVenda.refName}`,
      `${baseUrl}/api/files/artwork/${filesPreVenda.artName}`,
    ]) {
      const r = await fetch(blockedUrl, {
        headers: blockedUrl.includes("token=") ? {} : newHeaders,
      });
      assert.equal(r.status, 403, `Gestor SAC+Impressão DEVE ser bloqueado (403) ao baixar: ${blockedUrl}`);
    }

    // Preservado para ADMIN e Gestor Geral (conseguem baixar Calandra e Pré-Venda)
    for (const hdr of [adminHeaders, geralHeaders]) {
      const rCal = await fetch(`${baseUrl}/api/files/references/${opCal.files.refName}`, { headers: hdr });
      const rPre = await fetch(`${baseUrl}/api/files/artwork/${filesPreVenda.artName}`, { headers: hdr });
      assert.equal(rCal.status, 200, "Admin e Gestor Geral devem manter acesso total a downloads de Calandra");
      assert.equal(rPre.status, 200, "Admin e Gestor Geral devem manter acesso total a downloads de Pré-Venda");
    }

    // Upload artwork bloqueado para Gestor SAC+Impressão (sem vínculo com DESIGN/DIAGRAMACAO)
    const upBlocked = await fetch(`${baseUrl}/api/files/upload/artwork`, {
      method: "POST",
      headers: newHeaders,
    });
    assert.equal(upBlocked.status, 403, "Upload de arte final deve ser bloqueado (403) para Gestor SAC+Impressão");
    console.log("✔ [TEST 2.1 APROVADO] Downloads (/api/files/*, inclusive URL direta) e uploads respeitam setores autorizados.");

    // -------------------------------------------------------------------------
    // 2.2 PAINEL GERENCIAL (/api/dashboard/overview)
    // -------------------------------------------------------------------------
    const dashRestricted = await fetch(`${baseUrl}/api/dashboard/overview?period=days`, { headers: newHeaders });
    assert.equal(dashRestricted.status, 200);
    const dashData = await dashRestricted.json();

    const distCodes = dashData.sectorDistribution.map((s: any) => s.code);
    assert.deepEqual(distCodes.sort(), ["IMPRESSAO", "SAC_INTERNO"], "sectorDistribution deve conter apenas SAC_INTERNO e IMPRESSAO");

    const pipeOpNumbers = dashData.pipelineOrders.map((o: any) => o.opNumber);
    assert.ok(pipeOpNumbers.includes(opSac.op.opNumber), "Pipeline deve incluir OP do SAC_INTERNO");
    assert.ok(pipeOpNumbers.includes(opImp.op.opNumber), "Pipeline deve incluir OP da IMPRESSAO");
    assert.ok(!pipeOpNumbers.includes(opCal.op.opNumber), "Pipeline NÃO pode vazar OP da CALANDRA");
    assert.ok(!pipeOpNumbers.includes(opCos.op.opNumber), "Pipeline NÃO pode vazar OP da COSTURA");

    const completedOpNums = dashData.completedOrdersList.map((o: any) => o.opNumber);
    assert.equal(completedOpNums.length, 0, "Gestor sem EXPEDICAO não deve receber entregas concluídas");

    // Query por setor autorizado (200) vs setor não autorizado (403)
    const dashAllowedSector = await fetch(`${baseUrl}/api/dashboard/overview?period=days&sectorCode=IMPRESSAO`, {
      headers: newHeaders,
    });
    assert.equal(dashAllowedSector.status, 200);
    const dashImpOnly = await dashAllowedSector.json();
    assert.deepEqual(
      dashImpOnly.sectorDistribution.map((s: any) => s.code),
      ["IMPRESSAO"],
      "Filtro ?sectorCode=IMPRESSAO deve retornar apenas IMPRESSAO"
    );

    const dashBlockedSector = await fetch(`${baseUrl}/api/dashboard/overview?period=days&sectorCode=CALANDRA`, {
      headers: newHeaders,
    });
    assert.equal(dashBlockedSector.status, 403, "Filtro ?sectorCode=CALANDRA deve retornar 403 para Gestor SAC+Impressão");

    // Admin e Gestor Geral preservam visão global de todos os 14 setores + OPs de Calandra/Concluídas
    for (const hdr of [adminHeaders, geralHeaders]) {
      const rFull = await fetch(`${baseUrl}/api/dashboard/overview?period=days`, { headers: hdr });
      assert.equal(rFull.status, 200);
      const fullData = await rFull.json();
      assert.equal(fullData.sectorDistribution.length, 14, "Admin e Gestor Geral devem ver todos os 14 setores");
      assert.ok(
        fullData.pipelineOrders.some((o: any) => o.opNumber === opCal.op.opNumber),
        "Admin e Gestor Geral devem ver OP da Calandra"
      );
      assert.ok(
        fullData.completedOrdersList.some((o: any) => o.opNumber === opExpDone.op.opNumber),
        "Admin e Gestor Geral devem ver OPs concluídas"
      );
    }
    console.log("✔ [TEST 2.2 APROVADO] API /api/dashboard/overview escopada para Gestor restrito e preservada para Admin e Gestor Geral.");

    // -------------------------------------------------------------------------
    // 2.3 AUDITORIA, SETORES, FICHA UNIVERSAL, COTAÇÕES, LOTES E RELATÓRIOS
    // -------------------------------------------------------------------------
    // Audit logs: bloqueado para restrito, permitido para Admin/Geral
    assert.equal((await fetch(`${baseUrl}/api/audit-logs`, { headers: newHeaders })).status, 403, "/api/audit-logs bloqueado para Gestor restrito");
    assert.equal((await fetch(`${baseUrl}/api/audit-logs`, { headers: geralHeaders })).status, 200, "/api/audit-logs permitido para Gestor Geral");
    assert.equal((await fetch(`${baseUrl}/api/audit-logs`, { headers: adminHeaders })).status, 200, "/api/audit-logs permitido para Admin");

    // Sectors & operators
    const secListRest = await (await fetch(`${baseUrl}/api/sectors`, { headers: newHeaders })).json();
    assert.deepEqual(secListRest.map((s: any) => s.code).sort(), ["IMPRESSAO", "SAC_INTERNO"], "/api/sectors retorna apenas setores do Gestor restrito");
    assert.equal((await fetch(`${baseUrl}/api/sectors/${secImp.id}/operators`, { headers: newHeaders })).status, 200, "Operadores de IMPRESSAO permitidos");
    assert.equal((await fetch(`${baseUrl}/api/sectors/${secCal.id}/operators`, { headers: newHeaders })).status, 403, "Operadores de CALANDRA bloqueados");
    assert.equal((await fetch(`${baseUrl}/api/sectors/${secCal.id}/operators`, { headers: geralHeaders })).status, 200, "Operadores de CALANDRA permitidos para Gestor Geral");

    // Universal Sheet (orders, by-batch, quotations)
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/orders/${opImp.op.id}`, { headers: newHeaders })).status, 200, "Ficha OP IMPRESSAO permitida");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/orders/${opCal.op.id}`, { headers: newHeaders })).status, 403, "Ficha OP CALANDRA bloqueada");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/by-batch/${opSac.batch.id}`, { headers: newHeaders })).status, 200, "Ficha por lote SAC permitida");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/by-batch/${opCal.batch.id}`, { headers: newHeaders })).status, 403, "Ficha por lote CALANDRA bloqueada");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/quotations/${opImp.q.id}`, { headers: newHeaders })).status, 200, "Ficha cotação OP IMPRESSAO permitida");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/quotations/${opCal.q.id}`, { headers: newHeaders })).status, 403, "Ficha cotação OP CALANDRA bloqueada");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/quotations/${qPreVenda.id}`, { headers: newHeaders })).status, 403, "Ficha cotação Pré-Venda bloqueada");
    assert.equal((await fetch(`${baseUrl}/api/universal-sheet/orders/${opCal.op.id}`, { headers: geralHeaders })).status, 200, "Gestor Geral acessa ficha OP CALANDRA");

    // Quotations list & detail
    const qListRest = await (await fetch(`${baseUrl}/api/quotations`, { headers: newHeaders })).json();
    const qListIds = qListRest.map((q: any) => q.id);
    assert.ok(qListIds.includes(opSac.q.id) && qListIds.includes(opImp.q.id), "GET /api/quotations lista SAC e IMPRESSAO");
    assert.ok(!qListIds.includes(opCal.q.id) && !qListIds.includes(qPreVenda.id), "GET /api/quotations NÃO vaza CALANDRA nem Pré-Venda");
    assert.equal((await fetch(`${baseUrl}/api/quotations/${opSac.q.id}`, { headers: newHeaders })).status, 200, "GET /api/quotations/:id SAC permitido");
    assert.equal((await fetch(`${baseUrl}/api/quotations/${opCal.q.id}`, { headers: newHeaders })).status, 403, "GET /api/quotations/:id CALANDRA bloqueado");
    assert.equal((await fetch(`${baseUrl}/api/quotations/${qPreVenda.id}`, { headers: newHeaders })).status, 403, "GET /api/quotations/:id Pré-Venda bloqueado");

    // Batch history & OP batches
    assert.equal((await fetch(`${baseUrl}/api/production/batches/${opImp.batch.id}/history`, { headers: newHeaders })).status, 200, "History IMPRESSAO permitido");
    assert.equal((await fetch(`${baseUrl}/api/production/batches/${opCal.batch.id}/history`, { headers: newHeaders })).status, 403, "History CALANDRA bloqueado");
    assert.equal((await fetch(`${baseUrl}/api/production-orders/${opImp.op.id}/batches`, { headers: newHeaders })).status, 200, "Batches OP IMPRESSAO permitido");
    assert.equal((await fetch(`${baseUrl}/api/production-orders/${opCal.op.id}/batches`, { headers: newHeaders })).status, 403, "Batches OP CALANDRA bloqueado");
    assert.equal(
      (
        await fetch(`${baseUrl}/api/batches/${opCal.batch.id}`, {
          method: "PUT",
          headers: newHeaders,
          body: JSON.stringify({ quantity: 25 }),
        })
      ).status,
      403,
      "PUT /api/batches/:id em CALANDRA bloqueado"
    );

    // Relatórios e rotas de setores não vinculados (Costura, Despache, Qualidade, Oficinas, Aprovação/Conversão)
    assert.equal((await fetch(`${baseUrl}/api/production/sewing/yield-report`, { headers: newHeaders })).status, 403, "Yield report costura bloqueado para SAC+Impressão");
    assert.equal((await fetch(`${baseUrl}/api/production/sewing/yield-report`, { headers: geralHeaders })).status, 200, "Yield report costura permitido para Gestor Geral");
    assert.equal((await fetch(`${baseUrl}/api/production/batches/${opCos.batch.id}/sewing-receipts`, { headers: newHeaders })).status, 403, "Sewing receipts bloqueado");
    assert.equal((await fetch(`${baseUrl}/api/production/batches/${opCos.batch.id}/sewing-receipts`, { headers: geralHeaders })).status, 200, "Sewing receipts permitido para Gestor Geral");
    assert.equal((await fetch(`${baseUrl}/api/production/dispatch/manifests/${dispatchManifest.id}`, { headers: newHeaders })).status, 403, "Dispatch manifest bloqueado");
    assert.equal((await fetch(`${baseUrl}/api/production/dispatch/manifests/${dispatchManifest.id}`, { headers: geralHeaders })).status, 200, "Dispatch manifest permitido para Gestor Geral");
    assert.equal((await fetch(`${baseUrl}/api/production/dispatch/manifests/${dispatchManifest.id}/qr-code`, { headers: newHeaders })).status, 403, "Dispatch QR bloqueado");
    assert.equal((await fetch(`${baseUrl}/api/production/quality/defect-report`, { headers: newHeaders })).status, 403, "Quality defect report bloqueado");
    assert.equal((await fetch(`${baseUrl}/api/production/quality/defect-report`, { headers: geralHeaders })).status, 200, "Quality defect report permitido para Gestor Geral");
    assert.equal(
      (
        await fetch(`${baseUrl}/api/production/quality/defect-types`, {
          method: "POST",
          headers: newHeaders,
          body: JSON.stringify({ code: `DEF_${tag}`, name: "Defeito Teste" }),
        })
      ).status,
      403,
      "POST defect-types bloqueado para SAC+Impressão"
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/sewing-partners`, {
          method: "POST",
          headers: newHeaders,
          body: JSON.stringify({ type: "EXTERNAL", name: `Oficina Bloq ${tag}` }),
        })
      ).status,
      403,
      "POST sewing-partners bloqueado para SAC+Impressão"
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/quotations/${qPreVenda.id}/client-approval`, {
          method: "POST",
          headers: newHeaders,
          body: JSON.stringify({ decision: "APPROVED", feedbackNotes: "Tentativa bloqueada" }),
        })
      ).status,
      403,
      "POST client-approval bloqueado para SAC+Impressão"
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/quotations/${qPreVenda.id}/convert-to-op`, {
          method: "POST",
          headers: newHeaders,
          body: JSON.stringify({ promisedDeliveryDate: "2026-12-30" }),
        })
      ).status,
      403,
      "POST convert-to-op bloqueado para SAC+Impressão"
    );

    console.log("✔ [TEST 2.3 APROVADO] Auditoria, setores, ficha universal, cotações, lotes e relatórios setoriais 100% restritos aos setores autorizados.");
    console.log("\n===============================================================================");
    console.log("✔ TODOS OS TESTES DE RELOGIN NO MESMO SEGUNDO E RESTRIÇÃO POR SETOR PASSARAM!");
    console.log("===============================================================================");
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {}
    }
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("❌ Falha na suíte session-relogin-and-sector-restrictions:", err);
  process.exit(1);
});
