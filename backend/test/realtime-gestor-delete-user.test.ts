import assert from "node:assert";
import crypto from "node:crypto";
import { io as ioc, Socket } from "socket.io-client";
import { server } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword, hashPin } from "../src/utils/security.js";

function waitForEvent<T = any>(socket: Socket, eventName: string, timeoutMs = 6000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timeout aguardando evento Socket.IO '${eventName}' (${timeoutMs}ms)`));
    }, timeoutMs);
    const handler = (data: T) => {
      clearTimeout(timer);
      socket.off(eventName, handler);
      resolve(data);
    };
    socket.on(eventName, handler);
  });
}

async function loginStation(baseUrl: string, email: string, password: string, launchId: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-PCP-Launch-Id": launchId,
    },
    body: JSON.stringify({ email, password, launchId }),
  });
  const body = await res.json();
  assert.strictEqual(res.status, 200, `Login falhou para ${email}: ${JSON.stringify(body)}`);
  return { token: body.token as string, user: body.user, launchId };
}

async function connectSocket(baseUrl: string, token: string, launchId: string): Promise<Socket> {
  const sock = ioc(baseUrl, {
    auth: { token, launchId },
    transports: ["websocket"],
    reconnection: true,
    reconnectionDelay: 200,
  });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Timeout conectando Socket.IO")), 6000);
    sock.once("connect", () => {
      clearTimeout(t);
      resolve();
    });
    sock.once("connect_error", (err) => {
      clearTimeout(t);
      reject(err);
    });
  });
  return sock;
}

async function runTests() {
  console.log("===============================================================================");
  console.log("=== SUÍTE DE TESTES: TEMPO REAL, GESTOR MULTI-SETOR E EXCLUSÃO DE USUÁRIOS ===");
  console.log("===============================================================================");

  const srv = server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const socketsToClose: Socket[] = [];

  try {
    // -------------------------------------------------------------------------
    // SETUP: Garantir setores, admin, operadores e oficina de costura
    // -------------------------------------------------------------------------
    const [secSac, secPreDiag, secDiag, secImp, secCal, secDesp, secCost] = await Promise.all([
      prisma.sector.findUniqueOrThrow({ where: { code: "SAC_INTERNO" } }),
      prisma.sector.findUniqueOrThrow({ where: { code: "PRE_DIAGRAMACAO" } }),
      prisma.sector.findUniqueOrThrow({ where: { code: "DIAGRAMACAO" } }),
      prisma.sector.findUniqueOrThrow({ where: { code: "IMPRESSAO" } }),
      prisma.sector.findUniqueOrThrow({ where: { code: "CALANDRA" } }),
      prisma.sector.findUniqueOrThrow({ where: { code: "DESPACHE_OFICINA" } }),
      prisma.sector.findUniqueOrThrow({ where: { code: "COSTURA" } }),
    ]);

    const pwd = "TestPassword#2026";
    const pin = "123456";
    const pwdHash = await hashPassword(pwd);
    const pinHash = await hashPin(pin);

    const adminUser = await prisma.user.upsert({
      where: { email: "admin@fabrica.com" },
      update: { passwordHash: pwdHash, signaturePinHash: pinHash, isActive: true, deletedAt: null },
      create: {
        name: "Admin Teste",
        email: "admin@fabrica.com",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        isActive: true,
      },
    });

    const opPreDiag = await prisma.user.upsert({
      where: { email: "rt_prediag@fabrica.com" },
      update: { passwordHash: pwdHash, signaturePinHash: pinHash, sectorId: secPreDiag.id, isActive: true, deletedAt: null },
      create: {
        name: "Operador RT PreDiag",
        email: "rt_prediag@fabrica.com",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secPreDiag.id,
        isActive: true,
      },
    });

    const opDiag = await prisma.user.upsert({
      where: { email: "rt_diag@fabrica.com" },
      update: { passwordHash: pwdHash, signaturePinHash: pinHash, sectorId: secDiag.id, isActive: true, deletedAt: null },
      create: {
        name: "Operador RT Diag",
        email: "rt_diag@fabrica.com",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secDiag.id,
        isActive: true,
      },
    });

    const opDespache = await prisma.user.upsert({
      where: { email: "rt_despache@fabrica.com" },
      update: { passwordHash: pwdHash, signaturePinHash: pinHash, sectorId: secDesp.id, isActive: true, deletedAt: null },
      create: {
        name: "Operador RT Despache",
        email: "rt_despache@fabrica.com",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secDesp.id,
        isActive: true,
      },
    });

    const opCostura = await prisma.user.upsert({
      where: { email: "rt_costura@fabrica.com" },
      update: { passwordHash: pwdHash, signaturePinHash: pinHash, sectorId: secCost.id, isActive: true, deletedAt: null },
      create: {
        name: "Operador RT Costura",
        email: "rt_costura@fabrica.com",
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secCost.id,
        isActive: true,
      },
    });

    const partner =
      (await prisma.sewingPartner.findFirst({ where: { isActive: true } })) ||
      (await prisma.sewingPartner.create({
        data: {
          name: "Oficina RT Teste",
          type: "EXTERNAL",
          contactPerson: "Maria",
          phone: "11999990000",
          basePricePerPc: 5.0,
          isActive: true,
        },
      }));

    const customer = await prisma.customer.create({
      data: {
        companyName: "Cliente Tempo Real SA",
        contactName: "Roberto",
        phone: "11988887777",
      },
    });

    const op = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-RT-${Date.now().toString().slice(-5)}`,
        customerId: customer.id,
        title: "Pedido Tempo Real 20 peças",
        productType: "Uniformes",
        totalQuantityOrdered: 20,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
      },
    });

    const batchProd = await prisma.opBatch.create({
      data: {
        batchNumber: `${op.opNumber}-L01`,
        productionOrderId: op.id,
        quantity: 20,
        currentSectorId: secPreDiag.id,
        batchStatus: "IN_PROGRESS",
      },
    });

    const batchDespache = await prisma.opBatch.create({
      data: {
        batchNumber: `${op.opNumber}-L02`,
        productionOrderId: op.id,
        quantity: 10,
        currentSectorId: secDesp.id,
        batchStatus: "WAITING",
      },
    });

    // =========================================================================
    // BLOCO 1: ATUALIZAÇÃO EM TEMPO REAL ENTRE DUAS ESTAÇÕES (PRODUÇÃO + SETOR 11)
    // =========================================================================
    console.log("\n[BLOCO 1] Tempo real entre estações com launchId de sessão + reconexão + Setor 11...");

    const stPreDiagA = await loginStation(baseUrl, opPreDiag.email, pwd, `launch-a-${crypto.randomUUID()}`);
    const stPreDiagB = await loginStation(baseUrl, opPreDiag.email, pwd, `launch-b-${crypto.randomUUID()}`);
    const stDiagC = await loginStation(baseUrl, opDiag.email, pwd, `launch-c-${crypto.randomUUID()}`);

    const sockPreDiagB = await connectSocket(baseUrl, stPreDiagB.token, stPreDiagB.launchId);
    const sockDiagC = await connectSocket(baseUrl, stDiagC.token, stDiagC.launchId);
    socketsToClose.push(sockPreDiagB, sockDiagC);

    const joinedOrigin = waitForEvent(sockPreDiagB, "sector_joined");
    sockPreDiagB.emit("join_sector", "PRE_DIAGRAMACAO");
    await joinedOrigin;

    const joinedDest = waitForEvent(sockDiagC, "sector_joined");
    sockDiagC.emit("join_sector", "DIAGRAMACAO");
    await joinedDest;

    // 1.1 Movimentar lote na Estação A (PRE_DIAGRAMACAO -> DIAGRAMACAO) e confirmar eventos em B e C sem F5
    const evOriginPromise = waitForEvent(sockPreDiagB, "batch_moved");
    const evDestPromise = waitForEvent(sockDiagC, "batch_moved");

    const moveRes = await fetch(`${baseUrl}/api/production/batches/${batchProd.id}/complete-and-forward`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${stPreDiagA.token}`,
        "X-PCP-Launch-Id": stPreDiagA.launchId,
      },
      body: JSON.stringify({ pin, notes: "Avanço tempo real estação A" }),
    });
    assert.strictEqual(moveRes.status, 200, "Avanço de lote em PRE_DIAGRAMACAO deve retornar 200");

    const [evOrigin, evDest] = await Promise.all([evOriginPromise, evDestPromise]);
    assert.strictEqual(evOrigin.batchId, batchProd.id, "Estação origem recebeu batch_moved");
    assert.strictEqual(evDest.batchId, batchProd.id, "Estação destino recebeu batch_moved");
    assert.strictEqual(evDest.toSectorCode, "DIAGRAMACAO");

    // Confirma via API que saiu da fila de origem e apareceu na fila de destino
    const qOriginAfter = await (
      await fetch(`${baseUrl}/api/production/queue/PRE_DIAGRAMACAO`, {
        headers: { Authorization: `Bearer ${stPreDiagB.token}`, "X-PCP-Launch-Id": stPreDiagB.launchId },
      })
    ).json();
    const qDestAfter = await (
      await fetch(`${baseUrl}/api/production/queue/DIAGRAMACAO`, {
        headers: { Authorization: `Bearer ${stDiagC.token}`, "X-PCP-Launch-Id": stDiagC.launchId },
      })
    ).json();

    assert.ok(!qOriginAfter.batches.some((b: any) => b.id === batchProd.id), "Lote saiu da fila de origem (PRE_DIAGRAMACAO)");
    assert.ok(qDestAfter.batches.some((b: any) => b.id === batchProd.id), "Lote apareceu na fila de destino (DIAGRAMACAO)");
    console.log("✔ [TEST 1.1 APROVADO] Movimentação em estação A removeu da fila de origem e entregou em tempo real na fila de destino.");

    // 1.2 Reconexão Socket.IO mantém inscrição na sala do setor
    sockDiagC.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    const reconnected = new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Timeout reconectando socket")), 5000);
      sockDiagC.once("connect", () => {
        clearTimeout(t);
        resolve();
      });
    });
    sockDiagC.connect();
    await reconnected;
    const rejoinedDiag = waitForEvent(sockDiagC, "sector_joined");
    sockDiagC.emit("join_sector", "DIAGRAMACAO");
    await rejoinedDiag;

    const evStartedAfterReconnect = waitForEvent(sockDiagC, "batch_started");
    const startRes = await fetch(`${baseUrl}/api/production/batches/${batchProd.id}/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${stDiagC.token}`,
        "X-PCP-Launch-Id": stDiagC.launchId,
      },
      body: JSON.stringify({ notes: "Iniciado após reconexão" }),
    });
    assert.strictEqual(startRes.status, 200);
    const evStartData = await evStartedAfterReconnect;
    assert.strictEqual(evStartData.batchId, batchProd.id);
    console.log("✔ [TEST 1.2 APROVADO] Reconexão Socket.IO reinscreveu a sala do setor e recebeu eventos em tempo real.");

    // 1.3 Teste de Despache no Setor 11 (DESPACHE_OFICINA -> COSTURA) entre duas estações
    const stDespA = await loginStation(baseUrl, opDespache.email, pwd, `launch-desp-a-${crypto.randomUUID()}`);
    const stDespB = await loginStation(baseUrl, opDespache.email, pwd, `launch-desp-b-${crypto.randomUUID()}`);
    const stCostC = await loginStation(baseUrl, opCostura.email, pwd, `launch-cost-c-${crypto.randomUUID()}`);

    const sockDespB = await connectSocket(baseUrl, stDespB.token, stDespB.launchId);
    const sockCostC = await connectSocket(baseUrl, stCostC.token, stCostC.launchId);
    socketsToClose.push(sockDespB, sockCostC);

    const jDesp = waitForEvent(sockDespB, "sector_joined");
    sockDespB.emit("join_sector", "DESPACHE_OFICINA");
    await jDesp;

    const jCost = waitForEvent(sockCostC, "sector_joined");
    sockCostC.emit("join_sector", "COSTURA");
    await jCost;

    const evDespOrigin = waitForEvent(sockDespB, "batch_dispatched");
    const evCostDest = waitForEvent(sockCostC, "batch_dispatched");
    const evCostMoved = waitForEvent(sockCostC, "batch_moved");

    const futureDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    const dispatchRes = await fetch(`${baseUrl}/api/production/batches/${batchDespache.id}/dispatch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${stDespA.token}`,
        "X-PCP-Launch-Id": stDespA.launchId,
      },
      body: JSON.stringify({
        sewingPartnerId: partner.id,
        expectedReturnDate: futureDate,
        sizeGridBreakdown: { P: 2, M: 4, G: 4 },
        pin,
        notes: "Despache tempo real Setor 11",
      }),
    });
    assert.strictEqual(dispatchRes.status, 201, "Despache no Setor 11 deve retornar 201");

    const [dOrigin, dDest, dMoved] = await Promise.all([evDespOrigin, evCostDest, evCostMoved]);
    assert.strictEqual(dOrigin.batchId, batchDespache.id);
    assert.strictEqual(dDest.batchId, batchDespache.id);
    assert.strictEqual(dMoved.toSectorCode, "COSTURA");

    const qDespAfter = await (
      await fetch(`${baseUrl}/api/production/queue/DESPACHE_OFICINA`, {
        headers: { Authorization: `Bearer ${stDespB.token}`, "X-PCP-Launch-Id": stDespB.launchId },
      })
    ).json();
    const qCostAfter = await (
      await fetch(`${baseUrl}/api/production/queue/COSTURA`, {
        headers: { Authorization: `Bearer ${stCostC.token}`, "X-PCP-Launch-Id": stCostC.launchId },
      })
    ).json();

    assert.ok(!qDespAfter.batches.some((b: any) => b.id === batchDespache.id), "Lote saiu da fila do Setor 11 (Despache)");
    assert.ok(qCostAfter.batches.some((b: any) => b.id === batchDespache.id), "Lote apareceu na fila do Setor 12 (Costura)");
    console.log("✔ [TEST 1.3 APROVADO] Despache no Setor 11 atualizou fila de Despache e Costura em tempo real sem F5.");

    // =========================================================================
    // BLOCO 2: MAIS DE UM SETOR PARA O PERFIL GESTOR (BANCO, API, SOCKET E LEGADO)
    // =========================================================================
    console.log("\n[BLOCO 2] Perfil Gestor com múltiplos setores + preservação de gestores legados...");

    const stAdmin = await loginStation(baseUrl, adminUser.email, pwd, `launch-admin-${crypto.randomUUID()}`);
    const adminHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${stAdmin.token}`,
      "X-PCP-Launch-Id": stAdmin.launchId,
    };

    // 2.1 Admin cria Gestor vinculado a SAC Interno + Impressão
    const gestorEmail = `gestor.multi.${Date.now()}@fabrica.com`;
    const createGestorRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "Gestor SAC e Impressão",
        email: gestorEmail,
        password: pwd,
        role: "GESTOR",
        sectorIds: [secSac.id, secImp.id],
        signaturePin: pin,
      }),
    });
    assert.strictEqual(createGestorRes.status, 201, "Criação de Gestor multi-setor deve retornar 201");
    const createdGestor = await createGestorRes.json();
    assert.deepStrictEqual(createdGestor.sectorCodes, ["SAC_INTERNO", "IMPRESSAO"]);
    assert.strictEqual(createdGestor.hasRestrictedSectors, true);

    // 2.2 Confirma exibição na lista GET /api/users com os setores selecionados
    const listUsersRes = await fetch(`${baseUrl}/api/users`, { headers: adminHeaders });
    const usersList = await listUsersRes.json();
    const listedGestor = usersList.find((u: any) => u.id === createdGestor.id);
    assert.ok(listedGestor, "Gestor multi-setor deve aparecer na listagem");
    assert.deepStrictEqual(listedGestor.sectorIds.sort(), [secSac.id, secImp.id].sort());

    // 2.3 Login do Gestor multi-setor -> API e Socket.IO respeitam estritamente SAC e Impressão
    const stGestorMulti = await loginStation(baseUrl, gestorEmail, pwd, `launch-gmulti-${crypto.randomUUID()}`);
    assert.deepStrictEqual(stGestorMulti.user.sectorCodes, ["SAC_INTERNO", "IMPRESSAO"]);

    const gHeaders = {
      Authorization: `Bearer ${stGestorMulti.token}`,
      "X-PCP-Launch-Id": stGestorMulti.launchId,
    };

    const gSacQueue = await fetch(`${baseUrl}/api/sac/queue`, { headers: gHeaders });
    assert.strictEqual(gSacQueue.status, 200, "Gestor vinculado ao SAC deve acessar /api/sac/queue");

    const gImpQueue = await fetch(`${baseUrl}/api/production/queue/IMPRESSAO`, { headers: gHeaders });
    assert.strictEqual(gImpQueue.status, 200, "Gestor vinculado à Impressão deve acessar /api/production/queue/IMPRESSAO");

    const gCalQueue = await fetch(`${baseUrl}/api/production/queue/CALANDRA`, { headers: gHeaders });
    assert.strictEqual(gCalQueue.status, 403, "Gestor sem vínculo com Calandra deve receber 403");

    const gCostQueue = await fetch(`${baseUrl}/api/production/queue/COSTURA`, { headers: gHeaders });
    assert.strictEqual(gCostQueue.status, 403, "Gestor sem vínculo com Costura deve receber 403");

    // Socket.IO do Gestor multi-setor: entra em SAC e IMPRESSAO, negado em CALANDRA
    const sockGestorMulti = await connectSocket(baseUrl, stGestorMulti.token, stGestorMulti.launchId);
    socketsToClose.push(sockGestorMulti);

    const gJoinImp = waitForEvent(sockGestorMulti, "sector_joined");
    sockGestorMulti.emit("join_sector", "IMPRESSAO");
    await gJoinImp;

    const gDenyCal = waitForEvent(sockGestorMulti, "sector_access_denied");
    sockGestorMulti.emit("join_sector", "CALANDRA");
    await gDenyCal;
    console.log("✔ [TEST 2.1 APROVADO] Gestor vinculado a SAC + Impressão acessa ambos na API/Socket e é bloqueado em setores não vinculados.");

    // 2.4 Preservação de acesso de Gestor legado (sem registros em UserSector, mesmo com sectorId antigo)
    const legacyGestorEmail = `gestor.legado.${Date.now()}@fabrica.com`;
    const legacyGestor = await prisma.user.create({
      data: {
        name: "Gestor Legado PCP",
        email: legacyGestorEmail,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
        sectorId: secCal.id, // Tinha sectorId legado, mas 0 linhas em UserSector
        isActive: true,
      },
    });
    const stLegacy = await loginStation(baseUrl, legacyGestorEmail, pwd, `launch-gleg-${crypto.randomUUID()}`);
    assert.strictEqual(stLegacy.user.hasRestrictedSectors, false);
    const legImp = await fetch(`${baseUrl}/api/production/queue/IMPRESSAO`, {
      headers: { Authorization: `Bearer ${stLegacy.token}`, "X-PCP-Launch-Id": stLegacy.launchId },
    });
    const legSac = await fetch(`${baseUrl}/api/sac/queue`, {
      headers: { Authorization: `Bearer ${stLegacy.token}`, "X-PCP-Launch-Id": stLegacy.launchId },
    });
    assert.strictEqual(legImp.status, 200, "Gestor legado mantém acesso a Impressão");
    assert.strictEqual(legSac.status, 200, "Gestor legado mantém acesso ao SAC");

    // Após Admin alterar explicitamente os vínculos do Gestor legado para [CALANDRA], o acesso passa a ser restrito
    const editLegacyRes = await fetch(`${baseUrl}/api/users/${legacyGestor.id}`, {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ sectorIds: [secCal.id] }),
    });
    assert.strictEqual(editLegacyRes.status, 200);

    const stLegacyAfter = await loginStation(baseUrl, legacyGestorEmail, pwd, `launch-gleg2-${crypto.randomUUID()}`);
    assert.deepStrictEqual(stLegacyAfter.user.sectorCodes, ["CALANDRA"]);
    const legCalOk = await fetch(`${baseUrl}/api/production/queue/CALANDRA`, {
      headers: { Authorization: `Bearer ${stLegacyAfter.token}`, "X-PCP-Launch-Id": stLegacyAfter.launchId },
    });
    const legImpBlocked = await fetch(`${baseUrl}/api/production/queue/IMPRESSAO`, {
      headers: { Authorization: `Bearer ${stLegacyAfter.token}`, "X-PCP-Launch-Id": stLegacyAfter.launchId },
    });
    assert.strictEqual(legCalOk.status, 200, "Gestor editado acessa setor vinculado (Calandra)");
    assert.strictEqual(legImpBlocked.status, 403, "Gestor editado perde acesso a setor não vinculado (Impressão)");
    console.log("✔ [TEST 2.2 APROVADO] Gestor legado preservou acesso amplo até edição explícita pelo Administrador.");

    // =========================================================================
    // BLOCO 3: EXCLUSÃO DE USUÁRIOS PELO ADMINISTRADOR + REVOGAÇÃO EM OUTRA ESTAÇÃO
    // =========================================================================
    console.log("\n[BLOCO 3] Exclusão de usuários pelo Admin, proteções e revogação remota...");

    // 3.1 Não-ADMIN tentando excluir -> 403
    const nonAdminDel = await fetch(`${baseUrl}/api/users/${createdGestor.id}`, {
      method: "DELETE",
      headers: gHeaders,
    });
    assert.strictEqual(nonAdminDel.status, 403, "Gestor não pode excluir usuários (403)");

    // 3.2 Admin tentando excluir a própria conta -> 400
    const selfDel = await fetch(`${baseUrl}/api/users/${adminUser.id}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    assert.strictEqual(selfDel.status, 400, "Admin não pode excluir a própria conta (400)");

    // 3.3 Proteção contra deixar o sistema sem administrador ativo:
    // Garante temporariamente apenas 1 admin ativo, cria 2º admin, testa que excluir o 2º funciona e não permite desativar o único restante
    const secondAdminEmail = `admin.extra.${Date.now()}@fabrica.com`;
    const createSecondAdminRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "Segundo Admin",
        email: secondAdminEmail,
        password: pwd,
        role: "ADMIN",
        signaturePin: pin,
      }),
    });
    assert.strictEqual(createSecondAdminRes.status, 201);
    const secondAdmin = await createSecondAdminRes.json();

    // Desativar o único admin ativo restante (simulando tentativa de rebaixar adminUser quando secondAdmin já for excluído)
    const delSecondAdminRes = await fetch(`${baseUrl}/api/users/${secondAdmin.id}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    assert.strictEqual(delSecondAdminRes.status, 200, "Excluir 2º admin quando existe outro ativo deve funcionar");

    const activeAdminsLeft = await prisma.user.count({
      where: { role: "ADMIN", isActive: true, deletedAt: null },
    });
    if (activeAdminsLeft === 1) {
      const demoteLastAdmin = await fetch(`${baseUrl}/api/users/${adminUser.id}`, {
        method: "PUT",
        headers: adminHeaders,
        body: JSON.stringify({ isActive: false }),
      });
      assert.strictEqual(demoteLastAdmin.status, 400, "Não pode desativar o único administrador ativo");
    }

    // 3.4 Criar usuário alvo, registrar vínculo histórico (cotação + auditoria), conectá-lo em OUTRA estação e excluí-lo
    const targetEmail = `usuario.excluir.${Date.now()}@fabrica.com`;
    const createTargetRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "Colaborador Temporário",
        email: targetEmail,
        password: pwd,
        role: "GESTOR",
        sectorIds: [secSac.id],
        signaturePin: pin,
      }),
    });
    assert.strictEqual(createTargetRes.status, 201);
    const targetUser = await createTargetRes.json();

    // Cria histórico vinculado (cotação) para provar preservação de FKs após exclusão
    const histQuote = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-HIST-${Date.now().toString().slice(-5)}`,
        customerId: customer.id,
        teamName: "Time Histórico Preservado",
        sellerId: targetUser.id,
        totalQuantity: 10,
        budgetAmount: 500,
      },
    });

    // Conectar o usuário alvo em outra estação (login + Socket.IO ativo)
    const stTargetOtherPc = await loginStation(baseUrl, targetEmail, pwd, `launch-other-pc-${crypto.randomUUID()}`);
    const sockTargetOtherPc = await connectSocket(baseUrl, stTargetOtherPc.token, stTargetOtherPc.launchId);
    socketsToClose.push(sockTargetOtherPc);

    const revokedEventPromise = waitForEvent<{ reason?: string }>(sockTargetOtherPc, "session_revoked");
    const disconnectedPromise = new Promise<void>((resolve) => {
      sockTargetOtherPc.once("disconnect", () => resolve());
    });

    // Admin exclui a conta
    const deleteTargetRes = await fetch(`${baseUrl}/api/users/${targetUser.id}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    assert.strictEqual(deleteTargetRes.status, 200, "Exclusão pelo Admin deve retornar 200");
    const deleteBody = await deleteTargetRes.json();
    assert.strictEqual(deleteBody.success, true);

    // Verifica revogação imediata na outra estação via Socket.IO
    const [revokedPayload] = await Promise.all([revokedEventPromise, disconnectedPromise]);
    assert.ok(revokedPayload.reason && revokedPayload.reason.length > 5, "Outra estação recebeu session_revoked");

    // Verifica que token da outra estação agora falha na API com 401
    const meAfterDel = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${stTargetOtherPc.token}`, "X-PCP-Launch-Id": stTargetOtherPc.launchId },
    });
    assert.strictEqual(meAfterDel.status, 401, "API deve retornar 401 para sessão da conta excluída");

    // Verifica que novo login é impedido (401)
    const loginAfterDel = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: targetEmail, password: pwd }),
    });
    assert.strictEqual(loginAfterDel.status, 401, "Novo login da conta excluída deve ser bloqueado com 401");

    // Verifica que sumiu da lista de usuários e dos seletores de responsáveis
    const usersAfterDel = await (await fetch(`${baseUrl}/api/users`, { headers: adminHeaders })).json();
    assert.ok(!usersAfterDel.some((u: any) => u.id === targetUser.id), "Conta excluída não deve aparecer em GET /api/users");

    const sacOpsAfterDel = await (
      await fetch(`${baseUrl}/api/sectors/${secSac.id}/operators`, { headers: adminHeaders })
    ).json();
    assert.ok(!sacOpsAfterDel.some((u: any) => u.id === targetUser.id), "Conta excluída não deve aparecer em operadores do setor");

    const eligibleMgrsAfterDel = await (
      await fetch(`${baseUrl}/api/quotations/eligible-managers`, { headers: adminHeaders })
    ).json();
    assert.ok(!eligibleMgrsAfterDel.some((u: any) => u.id === targetUser.id), "Conta excluída não deve aparecer em gestores elegíveis");

    // Verifica preservação do vínculo histórico por ID sem bloquear reutilização do e-mail excluído
    const dbQuoteAfterDel = await prisma.quotation.findUnique({
      where: { id: histQuote.id },
      include: { seller: true },
    });
    assert.ok(
      dbQuoteAfterDel && dbQuoteAfterDel.sellerId === targetUser.id && dbQuoteAfterDel.seller?.email !== targetEmail,
      "Vínculo histórico do pedido por ID é mantido quando há pedidos, mas o e-mail excluído deve ser liberado"
    );

    const dbDeletedUser = await prisma.user.findUnique({ where: { id: targetUser.id } });
    assert.ok(dbDeletedUser?.deletedAt !== null, "deletedAt deve estar registrado quando há vínculo histórico");
    assert.strictEqual(dbDeletedUser?.deletedById, adminUser.id, "deletedById deve registrar o administrador que excluiu");

    // Verifica que o mesmo e-mail pode ser cadastrado novamente imediatamente após a exclusão
    const recreateSameEmailRes = await fetch(`${baseUrl}/api/users`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "Colaborador Recadastrado",
        email: targetEmail,
        password: pwd,
        pin: "4321",
        role: "OPERADOR",
        sectorId: secSac.id,
      }),
    });
    assert.strictEqual(recreateSameEmailRes.status, 201, "E-mail de usuário excluído deve poder ser recadastrado imediatamente");
    const recreatedUser = await recreateSameEmailRes.json();

    // Usuário recadastrado sem vínculos históricos deve ser excluído permanentemente do banco
    const hardDelRes = await fetch(`${baseUrl}/api/users/${recreatedUser.id}`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    assert.strictEqual(hardDelRes.status, 200);
    const dbAfterHardDel = await prisma.user.findUnique({ where: { id: recreatedUser.id } });
    assert.strictEqual(dbAfterHardDel, null, "Usuário sem vínculos históricos deve ser removido permanentemente do banco");

    const deleteAudit = await prisma.auditLog.findFirst({
      where: { action: "USER_DELETED", entityId: targetUser.id },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(deleteAudit && deleteAudit.userId === adminUser.id, "AuditLog USER_DELETED deve registrar quem excluiu e quando");
    console.log("✔ [TEST 3 APROVADO] Exclusão auditada revogou a outra estação em tempo real, removeu de listas/seletores e preservou histórico.");

    console.log("\n===============================================================================");
    console.log("✔ TODOS OS TESTES DE TEMPO REAL, GESTOR MULTI-SETOR E EXCLUSÃO FORAM APROVADOS!");
    console.log("===============================================================================");
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {}
    }
    srv.close();
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error("❌ Falha na suíte de testes:", err);
  process.exit(1);
});
