import "./setup.js";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { app, server } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import "../src/utils/security.js";
import { verifyTestDatabaseIsolation } from "./setup.js";

function makeToken(user: {
  id: string;
  email: string;
  name: string;
  role: string;
  sectorId?: string | null;
  sectorCode?: string | null;
  sectors?: any[];
  sectorIds?: string[];
  sectorCodes?: string[];
  hasRestrictedSectors?: boolean;
}) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      sectorId: user.sectorId || null,
      sectorCode: user.sectorCode || null,
      sectors: user.sectors || [],
      sectorIds: user.sectorIds || [],
      sectorCodes: user.sectorCodes || [],
      hasRestrictedSectors: user.hasRestrictedSectors || false,
    },
    process.env.JWT_SECRET!,
    { expiresIn: "2h" }
  );
}

async function runTests() {
  await verifyTestDatabaseIsolation();
  await new Promise<void>((resolve) => {
    const listener = server.listen(0, "127.0.0.1", () => resolve());
    void listener;
  });
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function req(method: string, path: string, token: string, body?: any) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data };
  }

  try {
    console.log("[1/4] Preparando setores, usuários e dados isolados...");
    const sectors = await prisma.sector.findMany();
    const byCode = new Map(sectors.map((s) => [s.code, s]));
    const secDespache = byCode.get("DESPACHE_OFICINA")!;
    const secCostura = byCode.get("COSTURA")!;
    const secQualidade = byCode.get("QUALIDADE")!;
    const secExpedicao = byCode.get("EXPEDICAO")!;
    assert.ok(secDespache && secCostura && secQualidade && secExpedicao, "Setores obrigatórios devem existir no test.db");

    const passHash = await bcrypt.hash("123456", 10);
    const pinHash = await bcrypt.hash("1234", 10);
    const ts = Date.now();

    const adminUser = await prisma.user.create({
      data: {
        name: "Admin Teste Stab",
        email: `admin.stab.${ts}@test.local`,
        passwordHash: passHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        isActive: true,
      },
    });
    const gestorOficinas = await prisma.user.create({
      data: {
        name: "Gestor Oficinas Restrito",
        email: `gestor.ofic.${ts}@test.local`,
        passwordHash: passHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
        sectorId: secCostura.id,
        isActive: true,
        userSectors: { create: [{ sectorId: secDespache.id }, { sectorId: secCostura.id }] },
      },
    });
    const gestorExpedicao = await prisma.user.create({
      data: {
        name: "Gestor Expedicao Restrito",
        email: `gestor.exp.${ts}@test.local`,
        passwordHash: passHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
        sectorId: secExpedicao.id,
        isActive: true,
        userSectors: { create: [{ sectorId: secExpedicao.id }] },
      },
    });
    const opCostura = await prisma.user.create({
      data: {
        name: "Operador Costura",
        email: `op.cost.${ts}@test.local`,
        passwordHash: passHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secCostura.id,
        isActive: true,
        userSectors: { create: [{ sectorId: secCostura.id }] },
      },
    });
    const opExpedicao = await prisma.user.create({
      data: {
        name: "Operador Expedicao",
        email: `op.exp.${ts}@test.local`,
        passwordHash: passHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secExpedicao.id,
        isActive: true,
        userSectors: { create: [{ sectorId: secExpedicao.id }] },
      },
    });

    async function loginAs(email: string) {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "123456" }),
      });
      const data = await res.json();
      assert.equal(res.status, 200, `Login falhou para ${email}: ${JSON.stringify(data)}`);
      return data.token as string;
    }

    const tokAdmin = await loginAs(adminUser.email);
    const tokGestorOfic = await loginAs(gestorOficinas.email);
    const tokGestorExp = await loginAs(gestorExpedicao.email);
    const tokOpCostura = await loginAs(opCostura.email);
    const tokOpExp = await loginAs(opExpedicao.email);

    // =========================================================================
    // TESTE 1: Permissões dos relatórios fechados (Oficinas vs Expedição)
    // =========================================================================
    console.log("[2/4] Testando permissões dos relatórios fechados...");
    const expClosing = await prisma.dispatchReportClosing.create({
      data: {
        reportType: "EXPEDICAO_ENTREGUES",
        closedById: adminUser.id,
        closedByName: adminUser.name,
        totalManifests: 1,
        totalPieces: 5,
        snapshotJson: JSON.stringify({
          items: [
            {
              opNumber: "OP-9991",
              customerName: "Cliente Teste",
              totalQuantityDelivered: 5,
              finalValue: 500,
              depositAmount: 200,
              depositConfirmed: true,
              remainingBalance: 300,
              remainingPaid: false,
            },
          ],
        }),
      },
    });
    const oficClosing = await prisma.dispatchReportClosing.create({
      data: {
        reportType: "OFICINAS_DESPACHE",
        closedById: adminUser.id,
        closedByName: adminUser.name,
        totalManifests: 1,
        totalPieces: 4,
        snapshotJson: JSON.stringify({
          items: [{ manifestNumber: "RE-TEST-01", sewingPartnerId: "p1", totalQuantity: 4 }],
          summaryRows: [["OP-9992", "1/1", "RE-TEST-01", "Oficina A", "", "", "", "4x Camisa", 4, 4, 0, 0, 0, "CLOSED", ""]],
          partialRows: [],
        }),
      },
    });

    // Gestor Oficinas e Operador Costura NÃO podem consultar fechamento de Expedição via rota de Oficinas nem rota de Expedição
    for (const tok of [tokGestorOfic, tokOpCostura]) {
      const r1 = await req("GET", `/api/production/dispatch/report?closingId=${expClosing.id}`, tok);
      assert.equal(r1.status, 403, "Rota /dispatch/report deve bloquear closingId de EXPEDICAO_ENTREGUES");
      const r2 = await req("GET", `/api/production/dispatch/export-xlsx?closingId=${expClosing.id}`, tok);
      assert.equal(r2.status, 403, "Rota /dispatch/export-xlsx deve bloquear closingId de EXPEDICAO_ENTREGUES");
      const r3 = await req("GET", `/api/production/expedicao/delivered-orders`, tok);
      assert.equal(r3.status, 403, "Usuário sem setor EXPEDICAO não deve acessar /expedicao/delivered-orders");
      const r4 = await req("GET", `/api/production/expedicao/delivered-export-xlsx?closingId=${expClosing.id}`, tok);
      assert.equal(r4.status, 403, "Usuário sem setor EXPEDICAO não deve exportar /expedicao/delivered-export-xlsx");
    }

    // Operador Expedição vê entregas SEM valores e NÃO acessa relatório de Oficinas
    const opExpView = await req("GET", `/api/production/expedicao/delivered-orders?closingId=${expClosing.id}`, tokOpExp);
    assert.equal(opExpView.status, 200);
    assert.equal(opExpView.data.includeValues, false);
    assert.equal(opExpView.data.items[0].finalValue, undefined, "Operador Expedição não deve ver finalValue");
    assert.equal(opExpView.data.items[0].remainingBalance, undefined, "Operador Expedição não deve ver remainingBalance");
    const opExpCross = await req("GET", `/api/production/expedicao/delivered-orders?closingId=${oficClosing.id}`, tokOpExp);
    assert.equal(opExpCross.status, 403, "Rota /expedicao/delivered-orders deve bloquear closingId de OFICINAS_DESPACHE");
    const opExpOfic = await req("GET", `/api/production/dispatch/report`, tokOpExp);
    assert.equal(opExpOfic.status, 403, "Operador Expedição não deve acessar /dispatch/report");

    // Gestor Expedição vê entregas COM valores e NÃO acessa Oficinas
    const gExpView = await req("GET", `/api/production/expedicao/delivered-orders?closingId=${expClosing.id}`, tokGestorExp);
    assert.equal(gExpView.status, 200);
    assert.equal(gExpView.data.includeValues, true);
    assert.equal(gExpView.data.items[0].finalValue, 500);
    assert.equal((await req("GET", `/api/production/dispatch/report`, tokGestorExp)).status, 403);

    // Admin acessa ambos, mas não cruza closingId errado
    assert.equal((await req("GET", `/api/production/dispatch/report?closingId=${oficClosing.id}`, tokAdmin)).status, 200);
    assert.equal((await req("GET", `/api/production/dispatch/report?closingId=${expClosing.id}`, tokAdmin)).status, 403);
    assert.equal((await req("GET", `/api/production/expedicao/delivered-orders?closingId=${expClosing.id}`, tokAdmin)).status, 200);
    assert.equal((await req("GET", `/api/production/expedicao/delivered-orders?closingId=${oficClosing.id}`, tokAdmin)).status, 403);

    // =========================================================================
    // TESTE 2: Devoluções pendentes após o fechamento do período
    // =========================================================================
    console.log("[3/4] Testando devoluções pendentes após fechamento de período...");
    const customer = await prisma.customer.create({
      data: { companyName: "Cliente Stab", contactName: "Contato", phone: "11999999999" },
    });
    const partner = await prisma.sewingPartner.create({
      data: { name: `Oficina Stab ${ts}`, type: "TERCEIRIZADA", basePricePerPc: 5 },
    });

    const opPending = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-STAB-${ts}`,
        customerId: customer.id,
        title: "Teste Saldo Pendente",
        productType: "Camisa Classic",
        totalQuantityOrdered: 4,
        status: "IN_PROGRESS",
      },
    });
    const batchPending = await prisma.opBatch.create({
      data: {
        productionOrderId: opPending.id,
        batchNumber: `${opPending.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        quantity: 4,
        sizeGridJson: JSON.stringify({ G: 4 }),
        currentSectorId: secCostura.id,
        batchStatus: "IN_PROGRESS",
      },
    });
    const manifestPending = await prisma.dispatchManifest.create({
      data: {
        manifestNumber: `RE-STAB-${ts}`,
        opBatchId: batchPending.id,
        productionOrderId: opPending.id,
        sewingPartnerId: partner.id,
        totalQuantity: 4,
        sizeGridBreakdown: JSON.stringify({ G: 4 }),
        sentItemsSnapshotJson: JSON.stringify([
          { productModel: "Camisa Classic", size: "G", quantity: 4, isLegacyGridOnly: false },
        ]),
        expectedReturnDate: new Date(Date.now() + 86400000),
        createdById: adminUser.id,
        digitalSignatureHash: "sig1",
        qrPayload: "https://test.local/romaneio",
      },
    });

    // Devolução parcial #1 (2 OK, 2 pendentes)
    const rec1 = await req("POST", `/api/production/batches/${batchPending.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 2, quantityMissing: 0, quantityDamaged: 0 }],
    });
    assert.equal(rec1.status, 201);

    // Fechar Período 1
    await new Promise((r) => setTimeout(r, 30));
    const close1 = await req("POST", `/api/production/dispatch/report/close`, tokGestorOfic, { notes: "Fechamento 1" });
    assert.equal(close1.status, 201);

    // No Período 2 aberto, o romaneio com saldo pendente (2) DEVE continuar visível
    const openPeriod2 = await req("GET", `/api/production/dispatch/report`, tokGestorOfic);
    assert.equal(openPeriod2.status, 200);
    const foundCarry = openPeriod2.data.items.find((it: any) => it.manifestId === manifestPending.id);
    assert.ok(foundCarry, "Romaneio com saldo pendente deve permanecer visível após fechamento");
    assert.equal(foundCarry.pendingBalance, 2);
    assert.equal(foundCarry.isCarryOver, true);

    // Devolução #2 (restante: 2 OK) em outro dia/momento após o fechamento
    await new Promise((r) => setTimeout(r, 30));
    const rec2 = await req("POST", `/api/production/batches/${batchPending.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 2, quantityMissing: 0, quantityDamaged: 0 }],
    });
    assert.equal(rec2.status, 201);

    const openPeriod2AfterReturn = await req("GET", `/api/production/dispatch/report`, tokGestorOfic);
    const matchingRows = openPeriod2AfterReturn.data.items.filter((it: any) => it.manifestId === manifestPending.id);
    assert.equal(matchingRows.length, 1, "Romaneio não pode aparecer duplicado");
    assert.equal(matchingRows[0].totalQuantity, 4);
    assert.equal(matchingRows[0].okSum, 4);
    assert.equal(matchingRows[0].pendingBalance, 0);
    assert.equal(matchingRows[0].isCarryOver, true);

    const xlsxRes = await req("GET", `/api/production/dispatch/export-xlsx`, tokGestorOfic);
    assert.equal(xlsxRes.status, 200);
    assert.ok((xlsxRes.data as ArrayBuffer).byteLength > 1000, "XLSX gerado deve ser válido");

    // Fechar Período 2: totalPieces de novos envios não soma o envio anterior duas vezes
    const close2 = await req("POST", `/api/production/dispatch/report/close`, tokGestorOfic, { notes: "Fechamento 2" });
    assert.equal(close2.status, 201);
    assert.equal(close2.data.closing.totalPieces, 0, "Envio de período anterior não deve ser somado duas vezes como novo envio");

    // No Período 3 aberto, o romaneio já fechado e sem novas movimentações não aparece mais
    const openPeriod3 = await req("GET", `/api/production/dispatch/report`, tokGestorOfic);
    assert.equal(
      openPeriod3.data.items.some((it: any) => it.manifestId === manifestPending.id),
      false,
      "Romaneio já quitado e fechado no período anterior não deve reaparecer no período 3"
    );

    // =========================================================================
    // TESTE 3: Costura por peça (2 peças mesmo tamanho com personalizações diferentes)
    // =========================================================================
    console.log("[4/4] Testando conferência individual por peça na Costura...");
    const opPieces = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-PIECES-${ts}`,
        customerId: customer.id,
        title: "Teste Peças Mesmo Tamanho",
        productType: "Camisa Classic",
        totalQuantityOrdered: 2,
        status: "IN_PROGRESS",
      },
    });
    const sentSnap2 = [
      {
        productModel: "Camisa Classic",
        colorName: "Azul",
        artworkCode: "Arte 01",
        size: "G",
        quantity: 1,
        customName: "RAFAEL",
        customNumber: "07",
        isLegacyGridOnly: false,
      },
      {
        productModel: "Camisa Classic",
        colorName: "Preta",
        artworkCode: "Arte 02",
        size: "G",
        quantity: 1,
        customName: "LUCAS",
        customNumber: "10",
        isLegacyGridOnly: false,
      },
    ];
    const batchPieces = await prisma.opBatch.create({
      data: {
        productionOrderId: opPieces.id,
        batchNumber: `${opPieces.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        quantity: 2,
        sizeGridJson: JSON.stringify({ G: 2 }),
        itemsSnapshotJson: JSON.stringify(sentSnap2),
        currentSectorId: secCostura.id,
        batchStatus: "IN_PROGRESS",
      },
    });
    await prisma.dispatchManifest.create({
      data: {
        manifestNumber: `RE-PCS-${ts}`,
        opBatchId: batchPieces.id,
        productionOrderId: opPieces.id,
        sewingPartnerId: partner.id,
        totalQuantity: 2,
        sizeGridBreakdown: JSON.stringify({ G: 2 }),
        sentItemsSnapshotJson: JSON.stringify(sentSnap2),
        expectedReturnDate: new Date(Date.now() + 86400000),
        createdById: adminUser.id,
        digitalSignatureHash: "sig2",
        qrPayload: "https://test.local/romaneio2",
      },
    });

    const confRes = await req("GET", `/api/production/batches/${batchPieces.id}/sewing-receipts`, tokOpCostura);
    assert.equal(confRes.status, 200);
    assert.equal(confRes.data.pieceConference.requiresPieceSelection, true);
    assert.equal(confRes.data.pieceConference.pieces.length, 2);

    // Sem returnedPieces deve bloquear (400)
    const noPiecesRes = await req("POST", `/api/production/batches/${batchPieces.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 1, quantityMissing: 0, quantityDamaged: 0 }],
    });
    assert.equal(noPiecesRes.status, 400);

    // pieceKey inexistente deve bloquear (400)
    const badKeyRes = await req("POST", `/api/production/batches/${batchPieces.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 1, quantityMissing: 0, quantityDamaged: 0 }],
      returnedPieces: [{ pieceKey: "G-999", size: "G", status: "OK" }],
    });
    assert.equal(badKeyRes.status, 400);

    // Recebimento parcial #1: apenas RAFAEL #07 (G-0) voltou OK
    const part1 = await req("POST", `/api/production/batches/${batchPieces.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 1, quantityMissing: 0, quantityDamaged: 0 }],
      returnedPieces: [{ pieceKey: "G-0", size: "G", status: "OK" }],
    });
    assert.equal(part1.status, 201);

    // Tentar contar G-0 novamente deve bloquear (400)
    const dupPiece = await req("POST", `/api/production/batches/${batchPieces.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 1, quantityMissing: 0, quantityDamaged: 0 }],
      returnedPieces: [{ pieceKey: "G-0", size: "G", status: "OK" }],
    });
    assert.equal(dupPiece.status, 400);

    // Recebimento #2: LUCAS #10 (G-1) marcado como Faltante -> fecha romaneio com divergência
    const part2 = await req("POST", `/api/production/batches/${batchPieces.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 0, quantityMissing: 1, quantityDamaged: 0 }],
      returnedPieces: [{ pieceKey: "G-1", size: "G", status: "MISSING" }],
    });
    assert.equal(part2.status, 201);
    assert.equal(part2.data.manifest.isReceiptClosed, true);
    assert.equal(part2.data.manifest.receiptStatus, "CLOSED_WITH_DIVERGENCE");

    // Avançar para Qualidade
    const advRes = await req("POST", `/api/production/batches/${batchPieces.id}/complete-and-forward`, tokAdmin, {
      pin: "1234",
      notes: "Avançando apenas peça OK RAFAEL #07",
    });
    assert.equal(advRes.status, 200);

    const qualQueue = await req("GET", `/api/production/queue/QUALIDADE`, tokAdmin);
    assert.equal(qualQueue.status, 200);
    const inQual = (qualQueue.data.batches || []).find((b: any) => b.id === batchPieces.id);
    assert.ok(inQual, "Lote deve aparecer na fila da Qualidade");
    assert.equal(inQual.quantity, 1);

    const updatedBatch = await prisma.opBatch.findUnique({ where: { id: batchPieces.id } });
    assert.equal(updatedBatch?.currentSectorId, secQualidade.id);
    assert.equal(updatedBatch?.quantity, 1, "Lote na Qualidade deve ter apenas 1 peça OK");
    const snapAfter = JSON.parse((updatedBatch as any).itemsSnapshotJson || "[]");
    assert.equal(snapAfter.length, 1);
    assert.equal(snapAfter[0].customName, "RAFAEL");
    assert.equal(snapAfter[0].customNumber, "07");
    assert.equal(snapAfter[0].artworkCode, "Arte 01");
    assert.equal(snapAfter[0].colorName, "Azul");

    // Verificar romaneio legado apenas com grade (não atribui nomes ou artes por estimativa)
    const opLegacy = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-LEG-${ts}`,
        customerId: customer.id,
        title: "Teste Romaneio Legado",
        productType: "Camisa Classic",
        totalQuantityOrdered: 2,
        status: "IN_PROGRESS",
      },
    });
    const batchLegacy = await prisma.opBatch.create({
      data: {
        productionOrderId: opLegacy.id,
        batchNumber: `${opLegacy.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        quantity: 2,
        sizeGridJson: JSON.stringify({ G: 2 }),
        itemsSnapshotJson: JSON.stringify([
          { productModel: "Camisa Classic", size: "G", quantity: 1, customName: "NAO_CHUTAR_1" },
          { productModel: "Camisa Classic", size: "G", quantity: 1, customName: "NAO_CHUTAR_2" },
        ]),
        currentSectorId: secCostura.id,
        batchStatus: "IN_PROGRESS",
      },
    });
    await prisma.dispatchManifest.create({
      data: {
        manifestNumber: `RE-LEG-${ts}`,
        opBatchId: batchLegacy.id,
        productionOrderId: opLegacy.id,
        sewingPartnerId: partner.id,
        totalQuantity: 2,
        sizeGridBreakdown: JSON.stringify({ G: 2 }),
        sentItemsSnapshotJson: null,
        expectedReturnDate: new Date(Date.now() + 86400000),
        createdById: adminUser.id,
        digitalSignatureHash: "sig3",
        qrPayload: "https://test.local/romaneio3",
      },
    });
    const legConf = await req("GET", `/api/production/batches/${batchLegacy.id}/sewing-receipts`, tokOpCostura);
    assert.equal(legConf.status, 200);
    assert.equal(legConf.data.pieceConference.isLegacyGridOnly, true);
    const legRec = await req("POST", `/api/production/batches/${batchLegacy.id}/sewing-receipt`, tokOpCostura, {
      pin: "1234",
      items: [{ size: "G", quantityReceivedOk: 1, quantityMissing: 1, quantityDamaged: 0 }],
    });
    assert.equal(legRec.status, 201);
    const legAdv = await req("POST", `/api/production/batches/${batchLegacy.id}/complete-and-forward`, tokAdmin, {
      pin: "1234",
    });
    assert.equal(legAdv.status, 200);
    const legBatchAfter = await prisma.opBatch.findUnique({ where: { id: batchLegacy.id } });
    const legSnapAfter = JSON.parse((legBatchAfter as any).itemsSnapshotJson || "[]");
    assert.equal(legSnapAfter[0].isLegacyGridOnly, true);
    assert.equal(legSnapAfter[0].customName, null, "Romaneio legado não deve atribuir nomes por estimativa");

    console.log("✅ TODOS OS TESTES DE ESTABILIZAÇÃO PASSARAM!");
  } finally {
    await prisma.$disconnect();
    server.close();
  }
}

runTests().catch((err) => {
  console.error("❌ FALHA NO TESTE:", err);
  process.exit(1);
});
