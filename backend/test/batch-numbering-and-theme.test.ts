import assert from "node:assert/strict";
import crypto from "crypto";
import { io as ioClient, Socket } from "socket.io-client";
import { prisma } from "../src/prisma.js";
import { server } from "../src/server.js";
import { hashPassword, hashPin } from "../src/utils/security.js";
import { normalizeAllLegacyOpBatches } from "../src/utils/batchNumbering.js";

function assertOk(condition: unknown, msg: string) {
  if (!condition) {
    throw new Error(`FALHA NO TESTE: ${msg}`);
  }
  console.log(`  [PASS] ${msg}`);
}

async function loginAccount(baseUrl: string, email: string, password: string, launchId: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-PCP-Launch-Id": launchId,
    },
    body: JSON.stringify({ email, password, launchId }),
  });
  const data = await res.json();
  return { status: res.status, data };
}

function connectSocket(baseUrl: string, token: string, launchId: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token, launchId },
      transports: ["websocket"],
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("Timeout ao conectar Socket.IO"));
    }, 5000);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitSocketEvent(
  socket: Socket,
  eventName: string,
  predicate: (payload: any) => boolean = () => true,
  timeoutMs = 5000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timeout aguardando evento '${eventName}'`));
    }, timeoutMs);
    const handler = (payload: any) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(eventName, handler);
        resolve(payload);
      }
    };
    socket.on(eventName, handler);
  });
}

async function runTests() {
  console.log("=== TESTE DE NUMERAÇÃO POSIÇÃO/TOTAL, LEGADO L02, CONCORRÊNCIA, QR E TEMAS ===");
  const tag = Date.now();
  const socketsToClose: Socket[] = [];

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const password = `Pcp@${tag}`;
    const pin = "4321";
    const passwordHash = await hashPassword(password);
    const pinHash = await hashPin(pin);

    const secPreDiag = await prisma.sector.findUniqueOrThrow({ where: { code: "PRE_DIAGRAMACAO" } });
    const secDiag = await prisma.sector.findUniqueOrThrow({ where: { code: "DIAGRAMACAO" } });
    const secSac = await prisma.sector.findUniqueOrThrow({ where: { code: "SAC_INTERNO" } });

    const adminUser = await prisma.user.create({
      data: {
        name: `Admin Tema Lotes ${tag}`,
        email: `admin.theme.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        isActive: true,
      },
    });

    const gestorUser = await prisma.user.create({
      data: {
        name: `Gestor Tema ${tag}`,
        email: `gestor.theme.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
        isActive: true,
      },
    });

    const opPreDiag = await prisma.user.create({
      data: {
        name: `Operador PreDiag ${tag}`,
        email: `op.prediag.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secPreDiag.id,
        isActive: true,
      },
    });

    const opDiag = await prisma.user.create({
      data: {
        name: `Operador Diag ${tag}`,
        email: `op.diag.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secDiag.id,
        isActive: true,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        companyName: `Cliente Lotes ${tag}`,
        contactName: "Carlos Teste",
        phone: "(11) 99999-0000",
        sellerId: adminUser.id,
      },
    });

    const partner = await prisma.sewingPartner.create({
      data: {
        name: `Oficina QR ${tag}`,
        type: "INTERNAL",
        basePricePerPc: 5,
      },
    });

    const launchAdmin = `ln-adm-${crypto.randomUUID()}`;
    const launchGestor = `ln-gst-${crypto.randomUUID()}`;
    const launchOpPre = `ln-pre-${crypto.randomUUID()}`;
    const launchOpDiag = `ln-dia-${crypto.randomUUID()}`;

    const lAdmin = await loginAccount(baseUrl, adminUser.email, password, launchAdmin);
    const lGestor = await loginAccount(baseUrl, gestorUser.email, password, launchGestor);
    const lOpPre = await loginAccount(baseUrl, opPreDiag.email, password, launchOpPre);
    const lOpDiag = await loginAccount(baseUrl, opDiag.email, password, launchOpDiag);

    assert.equal(lAdmin.status, 200);
    assert.equal(lGestor.status, 200);
    assert.equal(lOpPre.status, 200);
    assert.equal(lOpDiag.status, 200);

    const hAdmin = {
      Authorization: `Bearer ${lAdmin.data.token}`,
      "X-PCP-Launch-Id": launchAdmin,
      "Content-Type": "application/json",
    };
    const hGestor = {
      Authorization: `Bearer ${lGestor.data.token}`,
      "X-PCP-Launch-Id": launchGestor,
      "Content-Type": "application/json",
    };
    const hOpPre = {
      Authorization: `Bearer ${lOpPre.data.token}`,
      "X-PCP-Launch-Id": launchOpPre,
      "Content-Type": "application/json",
    };
    const hOpDiag = {
      Authorization: `Bearer ${lOpDiag.data.token}`,
      "X-PCP-Launch-Id": launchOpDiag,
      "Content-Type": "application/json",
    };

    // =========================================================================
    // BLOCO 1: 1/1 -> 1/2 e 2/2 -> 1/3, 2/3 e 3/3 + TEMPO REAL + QR CODES ANTIGOS
    // =========================================================================
    console.log("\n[BLOCO 1] Desmembramento progressivo 1/1 -> 1/2, 2/2 -> 1/3, 2/3, 3/3 + QR + Tempo Real...");

    const quot1 = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-SPLIT-${tag}`,
        customerId: customer.id,
        sellerId: adminUser.id,
        teamName: `Time Split ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 30,
        budgetAmount: 2400,
      },
    });

    const op1 = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-BN-${tag}`,
        title: `Pedido Split ${tag}`,
        productType: "Camisa",
        quotationId: quot1.id,
        customerId: customer.id,
        totalQuantityOrdered: 30,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: adminUser.id,
        sacReviewedAt: new Date(),
      },
    });

    const originalBatch = await prisma.opBatch.create({
      data: {
        batchNumber: `${op1.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: op1.id,
        quantity: 30,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
      },
    });

    // Registrar movimentação prévia + manifesto/QR antigo (quando o lote ainda era "1/1")
    const originalMovement = await prisma.opMovement.create({
      data: {
        opBatchId: originalBatch.id,
        fromSectorId: secSac.id,
        toSectorId: secPreDiag.id,
        operatorId: adminUser.id,
        movementType: "FORWARD",
        receivedAt: new Date(),
        finishedAt: new Date(),
        digitalSignatureHash: `sig-orig-${tag}`,
        signerPinVerified: true,
        notes: "Movimentação original pré-desmembramento",
      },
    });

    const oldQrPayload = JSON.stringify({
      manifestNumber: `RE-OLD-${tag}`,
      batchNumber: `${op1.opNumber} - 1/1`,
      opNumber: op1.opNumber,
      totalQuantity: 30,
    });

    const oldManifest = await prisma.dispatchManifest.create({
      data: {
        manifestNumber: `RE-OLD-${tag}`,
        opBatchId: originalBatch.id,
        productionOrderId: op1.id,
        sewingPartnerId: partner.id,
        totalQuantity: 30,
        sizeGridBreakdown: JSON.stringify({ M: 30 }),
        expectedReturnDate: new Date(Date.now() + 86400000),
        createdById: adminUser.id,
        digitalSignatureHash: `hmac-old-${tag}`,
        qrPayload: oldQrPayload,
      },
    });

    const oldLabelQrCode = `VOL-${op1.opNumber} - 1/1-V01-AA11BB`;
    await prisma.packageVolume.create({
      data: {
        opBatchId: originalBatch.id,
        volumeNumber: 1,
        labelQrCode: oldLabelQrCode,
        sizeBreakdown: JSON.stringify({ M: 30 }),
        quantity: 30,
        createdById: adminUser.id,
      },
    });

    // 1.1 Primeiro desmembramento: 1/1 (30) -> 1/2 (20) e 2/2 (10)
    const split1Res = await fetch(`${baseUrl}/api/batches/${originalBatch.id}/split`, {
      method: "POST",
      headers: hOpPre,
      body: JSON.stringify({ splitQuantity: 10, notes: "Primeiro split" }),
    });
    assert.equal(split1Res.status, 201);
    const split1Data = await split1Res.json();

    assert.equal(split1Data.originalBatch.id, originalBatch.id, "ID interno do lote original preservado");
    assert.equal(split1Data.originalBatch.batchNumber, `${op1.opNumber} - 1/2`);
    assert.equal(split1Data.originalBatch.subdivisionCode, "1/2");
    assert.equal(split1Data.originalBatch.quantity, 20);
    assert.equal(split1Data.newBatch.batchNumber, `${op1.opNumber} - 2/2`);
    assert.equal(split1Data.newBatch.subdivisionCode, "2/2");
    assert.equal(split1Data.newBatch.quantity, 10);
    assertOk(true, "1/1 dividido corretamente em 1/2 (20 pcs) e 2/2 (10 pcs)");

    const secondBatchId = split1Data.newBatch.id;

    // 1.2 Mover lote 2/2 para outro setor (DIAGRAMACAO) para validar atualização cross-sector sem F5!
    const start2Res = await fetch(`${baseUrl}/api/production/batches/${secondBatchId}/start`, {
      method: "POST",
      headers: hOpPre,
      body: JSON.stringify({ notes: "Iniciando 2/2" }),
    });
    assert.equal(start2Res.status, 200);

    const fwd2Res = await fetch(`${baseUrl}/api/production/batches/${secondBatchId}/complete-and-forward`, {
      method: "POST",
      headers: hOpPre,
      body: JSON.stringify({ pin, notes: "Avançando 2/2 para Diagramação" }),
    });
    assert.equal(fwd2Res.status, 200);

    // Conectar 3 estações via Socket.IO: Setor 05, Setor 06 (outro setor!) e Rastreio Geral
    const sockPreDiag = await connectSocket(baseUrl, lOpPre.data.token, launchOpPre);
    const sockDiag = await connectSocket(baseUrl, lOpDiag.data.token, launchOpDiag);
    const sockGestor = await connectSocket(baseUrl, lGestor.data.token, launchGestor);
    socketsToClose.push(sockPreDiag, sockDiag, sockGestor);

    const pJoinPre = waitSocketEvent(sockPreDiag, "sector_joined");
    sockPreDiag.emit("join_sector", "PRE_DIAGRAMACAO");
    await pJoinPre;

    const pJoinDiag = waitSocketEvent(sockDiag, "sector_joined");
    sockDiag.emit("join_sector", "DIAGRAMACAO");
    await pJoinDiag;

    // Preparar listeners ANTES do 2º desmembramento
    const evPreDiagPromise = waitSocketEvent(sockPreDiag, "op_batches_renumbered", (p) => p?.opId === op1.id);
    const evDiagPromise = waitSocketEvent(sockDiag, "op_batches_renumbered", (p) => p?.opId === op1.id);
    const evTrackingPromise = waitSocketEvent(sockGestor, "op_tracking_updated", (p) => p?.opId === op1.id);

    // 1.3 Segundo desmembramento no lote 1/2 (Setor 05): 1/2 (20) -> 1/3 (15), 2/3 (10 @ Setor 06), 3/3 (5 @ Setor 05)
    const split2Res = await fetch(`${baseUrl}/api/batches/${originalBatch.id}/split`, {
      method: "POST",
      headers: hOpPre,
      body: JSON.stringify({ splitQuantity: 5, notes: "Segundo split" }),
    });
    assert.equal(split2Res.status, 201);
    const split2Data = await split2Res.json();

    const [evPreDiag, evDiag, evTracking] = await Promise.all([
      evPreDiagPromise,
      evDiagPromise,
      evTrackingPromise,
    ]);

    assert.equal(evPreDiag.totalBatches, 3);
    assert.equal(evDiag.totalBatches, 3, "Outro setor (DIAGRAMACAO) recebeu atualização de total sem F5");
    assert.equal(evTracking.opId, op1.id, "Rastreio Geral recebeu op_tracking_updated sem F5");
    assertOk(true, "Eventos Socket.IO recebidos em tempo real no setor de origem, no outro setor e no Rastreio");

    // Validar filas de ambos os setores, Rastreio, Ficha Universal e Impressão
    const queuePre = await (await fetch(`${baseUrl}/api/production/queue/PRE_DIAGRAMACAO`, { headers: hOpPre })).json();
    const queueDiag = await (await fetch(`${baseUrl}/api/production/queue/DIAGRAMACAO`, { headers: hOpDiag })).json();
    const trackingRes = await (
      await fetch(`${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(op1.opNumber)}`, { headers: hGestor })
    ).json();
    const sheetRes = await (
      await fetch(`${baseUrl}/api/universal-sheet/orders/${op1.id}`, { headers: hAdmin })
    ).json();
    const printRes = await (
      await fetch(`${baseUrl}/api/universal-sheet/orders/${op1.id}/print`, { headers: hAdmin })
    ).json();

    const preLote1 = queuePre.batches.find((b: any) => b.id === originalBatch.id);
    const preLote3 = queuePre.batches.find((b: any) => b.id === split2Data.newBatch.id);
    const diagLote2 = queueDiag.batches.find((b: any) => b.id === secondBatchId);

    assert.equal(preLote1?.batchNumber, `${op1.opNumber} - 1/3`);
    assert.equal(preLote1?.subdivisionCode, "1/3");
    assert.equal(preLote1?.quantity, 15);
    assert.equal(diagLote2?.batchNumber, `${op1.opNumber} - 2/3`, "Lote já em Diagramação atualizado para 2/3!");
    assert.equal(diagLote2?.subdivisionCode, "2/3");
    assert.equal(diagLote2?.quantity, 10);
    assert.equal(preLote3?.batchNumber, `${op1.opNumber} - 3/3`);
    assert.equal(preLote3?.subdivisionCode, "3/3");
    assert.equal(preLote3?.quantity, 5);

    const trackedBatches = trackingRes.orders[0].batches;
    assert.deepEqual(
      trackedBatches.map((b: any) => `${b.subdivisionCode}:${b.quantity}`),
      ["1/3:15", "2/3:10", "3/3:5"]
    );
    assert.deepEqual(
      sheetRes.batches.map((b: any) => `${b.batchNumber}:${b.quantity}`),
      [`${op1.opNumber} - 1/3:15`, `${op1.opNumber} - 2/3:10`, `${op1.opNumber} - 3/3:5`]
    );
    assert.deepEqual(
      printRes.batches.map((b: any) => `${b.batchNumber}:${b.quantity}`),
      [`${op1.opNumber} - 1/3:15`, `${op1.opNumber} - 2/3:10`, `${op1.opNumber} - 3/3:5`]
    );
    assertOk(true, "Filas (ambos os setores), Rastreio, Ficha Universal e Impressão exibem 1/3, 2/3 e 3/3 com quantidades intactas");

    // 1.4 Validar histórico preservado e QR codes antigos abrindo o lote atualizado!
    const historyRes = await (
      await fetch(`${baseUrl}/api/production/batches/${originalBatch.id}/history`, { headers: hAdmin })
    ).json();
    assert.equal(historyRes.batchNumber, `${op1.opNumber} - 1/3`);
    assert.ok(
      historyRes.movements.some((m: any) => m.id === originalMovement.id),
      "Histórico de movimentações pré-desmembramento preservado"
    );

    const dbManifestAfter = await prisma.dispatchManifest.findUniqueOrThrow({ where: { id: oldManifest.id } });
    assert.equal(dbManifestAfter.qrPayload, oldQrPayload, "qrPayload gravado no romaneio antigo preservado intacto");

    for (const oldCode of [
      originalBatch.id,
      `${op1.opNumber} - 1/1`,
      `${op1.opNumber} - 1/2`,
      oldManifest.manifestNumber,
      oldLabelQrCode,
      oldQrPayload,
    ]) {
      const qrSheetRes = await fetch(
        `${baseUrl}/api/universal-sheet/by-batch/${encodeURIComponent(oldCode)}`,
        { headers: hAdmin }
      );
      assert.equal(qrSheetRes.status, 200, `QR/código antigo '${oldCode.slice(0, 40)}' deve abrir a ficha do lote`);
      const qrSheetData = await qrSheetRes.json();
      assert.equal(qrSheetData.orderId, op1.id);
      assert.equal(qrSheetData.resolvedBatchId, originalBatch.id);

      const resolveRes = await fetch(
        `${baseUrl}/api/batches/resolve/${encodeURIComponent(oldCode)}`,
        { headers: hAdmin }
      );
      assert.equal(resolveRes.status, 200);
      const resolveData = await resolveRes.json();
      assert.equal(resolveData.batch.id, originalBatch.id);
      assert.equal(resolveData.batch.batchNumber, `${op1.opNumber} - 1/3`);
    }
    assertOk(true, "QR codes antigos (UUID, 1/1, 1/2, manifestNumber, labelQrCode e qrPayload JSON) continuam abrindo o lote");

    // =========================================================================
    // BLOCO 2: OP LEGADA COM "L02" E "L03" SEM EXIGIR NOVO DESMEMBRAMENTO
    // =========================================================================
    console.log("\n[BLOCO 2] Validando OP legada com numeração L02/L03 sem novo desmembramento...");

    const quotLegacy = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-LEG-${tag}`,
        customerId: customer.id,
        sellerId: adminUser.id,
        teamName: `Time Legado ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 17,
        budgetAmount: 1500,
      },
    });

    const opLegacy = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-LEG-${tag}`,
        title: `Pedido Legado L02 ${tag}`,
        productType: "Camisa",
        quotationId: quotLegacy.id,
        customerId: customer.id,
        totalQuantityOrdered: 17,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: adminUser.id,
        sacReviewedAt: new Date(),
      },
    });

    const tBase = Date.now() - 60_000;
    const leg1 = await prisma.opBatch.create({
      data: {
        batchNumber: `${opLegacy.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opLegacy.id,
        quantity: 11,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
        createdAt: new Date(tBase),
      },
    });
    const leg2 = await prisma.opBatch.create({
      data: {
        batchNumber: `${opLegacy.opNumber}-L02`,
        subdivisionCode: "Sublote 2",
        parentBatchId: leg1.id,
        productionOrderId: opLegacy.id,
        quantity: 2,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
        createdAt: new Date(tBase + 1000),
      },
    });
    const leg3 = await prisma.opBatch.create({
      data: {
        batchNumber: `${opLegacy.opNumber}-L03`,
        subdivisionCode: "Sublote 3",
        parentBatchId: leg1.id,
        productionOrderId: opLegacy.id,
        quantity: 4,
        currentSectorId: secDiag.id,
        batchStatus: "WAITING",
        createdAt: new Date(tBase + 2000),
      },
    });

    // Mesmo ANTES de rodar normalização persistente, a leitura já corrige L02/L03!
    const legTrackBefore = await (
      await fetch(`${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(opLegacy.opNumber)}`, {
        headers: hGestor,
      })
    ).json();
    assert.deepEqual(
      legTrackBefore.orders[0].batches.map((b: any) => b.batchNumber),
      [`${opLegacy.opNumber} - 1/3`, `${opLegacy.opNumber} - 2/3`, `${opLegacy.opNumber} - 3/3`],
      "Rastreio já corrige OP legada L02/L03 na leitura sem exigir novo desmembramento"
    );

    const legQueuePreBefore = await (
      await fetch(`${baseUrl}/api/production/queue/PRE_DIAGRAMACAO`, { headers: hOpPre })
    ).json();
    const leg1InQueue = legQueuePreBefore.batches.find((b: any) => b.id === leg1.id);
    const leg2InQueue = legQueuePreBefore.batches.find((b: any) => b.id === leg2.id);
    assert.equal(leg1InQueue?.batchNumber, `${opLegacy.opNumber} - 1/3`);
    assert.equal(leg2InQueue?.batchNumber, `${opLegacy.opNumber} - 2/3`);

    // Agora executa normalização persistente (igual ao boot do servidor)
    const normStats = await normalizeAllLegacyOpBatches();
    assert.ok(normStats.updatedOrders >= 1);

    const dbLegBatches = await prisma.opBatch.findMany({
      where: { productionOrderId: opLegacy.id },
      orderBy: { createdAt: "asc" },
    });
    assert.deepEqual(
      dbLegBatches.map((b) => ({ id: b.id, bn: b.batchNumber, sub: b.subdivisionCode, q: b.quantity })),
      [
        { id: leg1.id, bn: `${opLegacy.opNumber} - 1/3`, sub: "1/3", q: 11 },
        { id: leg2.id, bn: `${opLegacy.opNumber} - 2/3`, sub: "2/3", q: 2 },
        { id: leg3.id, bn: `${opLegacy.opNumber} - 3/3`, sub: "3/3", q: 4 },
      ]
    );

    // Código legado "-L02" ainda abre o lote 2/3!
    const resolveLegacyL02 = await fetch(
      `${baseUrl}/api/universal-sheet/by-batch/${encodeURIComponent(`${opLegacy.opNumber}-L02`)}`,
      { headers: hAdmin }
    );
    assert.equal(resolveLegacyL02.status, 200);
    const resolveLegacyData = await resolveLegacyL02.json();
    assert.equal(resolveLegacyData.resolvedBatchId, leg2.id);
    assertOk(true, "OP legada com L02/L03 normalizada para 1/3, 2/3, 3/3 sem novo desmembramento e preservando QR/código antigo L02");

    // =========================================================================
    // BLOCO 3: DESMEMBRAMENTOS SIMULTÂNEOS (CONCORRÊNCIA)
    // =========================================================================
    console.log("\n[BLOCO 3] Validando desmembramentos simultâneos (Promise.all)...");

    const quotConc = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-CONC-${tag}`,
        customerId: customer.id,
        sellerId: adminUser.id,
        teamName: `Time Concorrente ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 50,
        budgetAmount: 3500,
      },
    });

    const opConc = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-CONC-${tag}`,
        title: `Pedido Concorrente ${tag}`,
        productType: "Camisa",
        quotationId: quotConc.id,
        customerId: customer.id,
        totalQuantityOrdered: 50,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: adminUser.id,
        sacReviewedAt: new Date(),
      },
    });

    const concBatch = await prisma.opBatch.create({
      data: {
        batchNumber: `${opConc.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opConc.id,
        quantity: 50,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
      },
    });

    // Dispara 5 splits simultâneos de 5 peças cada sobre o mesmo lote de 50 peças
    const parallelSplits = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        fetch(`${baseUrl}/api/batches/${concBatch.id}/split`, {
          method: "POST",
          headers: hAdmin,
          body: JSON.stringify({ splitQuantity: 5, notes: `Split concorrente #${idx}` }),
        })
      )
    );
    assert.ok(parallelSplits.every((r) => r.status === 201), "Todos os 5 splits simultâneos válidos devem suceder");

    const concBatchesAfter5 = await prisma.opBatch.findMany({
      where: { productionOrderId: opConc.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(concBatchesAfter5.length, 6);
    const totalPiecesAfter5 = concBatchesAfter5.reduce((sum, b) => sum + b.quantity, 0);
    assert.equal(totalPiecesAfter5, 50, "Quantidade total de peças 100% conservada");
    assert.equal(concBatchesAfter5[0].id, concBatch.id, "Lote original permanece em 1º lugar");
    assert.equal(concBatchesAfter5[0].quantity, 25);
    assert.deepEqual(
      concBatchesAfter5.map((b) => b.subdivisionCode),
      ["1/6", "2/6", "3/6", "4/6", "5/6", "6/6"],
      "Nenhuma posição duplicada gerada sob concorrência"
    );

    // Dispara 2 splits simultâneos de 20 peças sobre o lote original (que só tem 25 peças restantes!)
    // Exatamente 1 deve suceder (sobrando 5) e o outro deve falhar com 400!
    const racingOverSplits = await Promise.all([
      fetch(`${baseUrl}/api/batches/${concBatch.id}/split`, {
        method: "POST",
        headers: hAdmin,
        body: JSON.stringify({ splitQuantity: 20, notes: "Corrida A" }),
      }),
      fetch(`${baseUrl}/api/batches/${concBatch.id}/split`, {
        method: "POST",
        headers: hAdmin,
        body: JSON.stringify({ splitQuantity: 20, notes: "Corrida B" }),
      }),
    ]);
    const raceStatuses = racingOverSplits.map((r) => r.status).sort();
    assert.deepEqual(raceStatuses, [201, 400], "Apenas um dos splits concorrentes acima do saldo deve passar");

    const concBatchesFinal = await prisma.opBatch.findMany({
      where: { productionOrderId: opConc.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(concBatchesFinal.length, 7);
    assert.equal(concBatchesFinal.reduce((s, b) => s + b.quantity, 0), 50);
    assert.ok(concBatchesFinal.every((b) => b.quantity > 0));
    assert.deepEqual(
      concBatchesFinal.map((b) => b.subdivisionCode),
      ["1/7", "2/7", "3/7", "4/7", "5/7", "6/7", "7/7"]
    );
    assertOk(true, "Desmembramentos simultâneos serializados sem posições duplicadas nem perda/excesso de peças");

    // =========================================================================
    // BLOCO 4: PREFERÊNCIA DE TEMA CLARO / ESCURO POR CONTA
    // =========================================================================
    console.log("\n[BLOCO 4] Validando preferência de Tema Claro/Escuro por usuário...");

    // Padrão DARK para quem ainda não escolheu
    assert.equal(lAdmin.data.user.themePreference, "DARK", "Padrão de conta sem escolha é DARK");
    assert.equal(lGestor.data.user.themePreference, "DARK", "Segunda conta também inicia em DARK");

    // Valor inválido -> 400
    const badThemeRes = await fetch(`${baseUrl}/api/auth/preferences`, {
      method: "PATCH",
      headers: hAdmin,
      body: JSON.stringify({ themePreference: "NEON" }),
    });
    assert.equal(badThemeRes.status, 400);

    // Conta A escolhe LIGHT
    const setLightRes = await fetch(`${baseUrl}/api/auth/preferences`, {
      method: "PATCH",
      headers: hAdmin,
      body: JSON.stringify({ themePreference: "LIGHT" }),
    });
    assert.equal(setLightRes.status, 200);
    const setLightData = await setLightRes.json();
    assert.equal(setLightData.themePreference, "LIGHT");
    assert.equal(setLightData.user.themePreference, "LIGHT");

    // Confirmar que /me da Conta A retorna LIGHT e /me da Conta B continua DARK
    const meAdmin = await (await fetch(`${baseUrl}/api/auth/me`, { headers: hAdmin })).json();
    const meGestor = await (await fetch(`${baseUrl}/api/auth/me`, { headers: hGestor })).json();
    assert.equal(meAdmin.user.themePreference, "LIGHT", "Conta A persiste LIGHT em /me");
    assert.equal(meGestor.user.themePreference, "DARK", "Conta B permanece isolada em DARK");

    // Simular nova estação (novo login com outro launchId) para ambas as contas
    const reloginAdmin = await loginAccount(baseUrl, adminUser.email, password, `ln-other-pc-${crypto.randomUUID()}`);
    const reloginGestor = await loginAccount(baseUrl, gestorUser.email, password, `ln-other-pc2-${crypto.randomUUID()}`);
    assert.equal(reloginAdmin.status, 200);
    assert.equal(reloginAdmin.data.user.themePreference, "LIGHT", "Preferência LIGHT restaurada em outra estação");
    assert.equal(reloginGestor.status, 200);
    assert.equal(reloginGestor.data.user.themePreference, "DARK", "Preferência DARK preservada na outra conta");

    // Conta A alterna de volta para DARK
    const setDarkRes = await fetch(`${baseUrl}/api/auth/preferences`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${reloginAdmin.data.token}`,
        "X-PCP-Launch-Id": reloginAdmin.data.launchId,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ themePreference: "DARK" }),
    });
    assert.equal(setDarkRes.status, 200);
    const reloginAdminDark = await loginAccount(baseUrl, adminUser.email, password, `ln-third-${crypto.randomUUID()}`);
    assert.equal(reloginAdminDark.data.user.themePreference, "DARK");
    assertOk(true, "Preferência de tema Claro/Escuro salva e restaurada por conta com isolamento completo");

    console.log("\n✔ TODOS OS TESTES DE NUMERAÇÃO POSIÇÃO/TOTAL, LEGADO L02, CONCORRÊNCIA, QR E TEMAS PASSARAM!");
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {
        // ignore
      }
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error("❌ ERRO NA SUÍTE batch-numbering-and-theme.test.ts:", err);
  process.exit(1);
});
