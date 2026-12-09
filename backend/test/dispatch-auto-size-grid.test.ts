import "./setup.js";
import assert from "node:assert/strict";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword } from "../src/utils/security.js";
import { serializeBatchComposition } from "../src/utils/batchComposition.js";

async function login(baseUrl: string, email: string, password: string, launchId: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PCP-Launch-Id": launchId },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  assert.equal(res.status, 200, `Login falhou: ${JSON.stringify(data)}`);
  return {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.token}`,
      "X-PCP-Launch-Id": launchId,
    },
  };
}

async function run() {
  console.log("\n=== TESTE DE REGRESSÃO: GRADE E PEÇAS AUTOMÁTICAS NO DESPACHE (SETOR 11) ===");

  const srv = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const tag = `${Date.now()}`;
    const pwdHash = await hashPassword("SenhaDispatchGrid123@");
    const pinHash = await hashPassword("1234");

    const secDespache = await prisma.sector.findUnique({ where: { code: "DESPACHE_OFICINA" } });
    assert.ok(secDespache, "Setor DESPACHE_OFICINA deve existir");

    const admin = await prisma.user.create({
      data: {
        name: `Admin DispatchGrid ${tag}`,
        email: `admin.dgrid.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        sectorId: secDespache.id,
      },
    });

    const customer = await prisma.customer.create({
      data: { companyName: `Japastel Teste ${tag}`, contactName: "Contato", phone: "13 99782-3311" },
    });

    const partner = await prisma.sewingPartner.create({
      data: { name: `Oficina AutoGrid ${tag}`, type: "EXTERNAL", basePricePerPc: 4.5, isActive: true },
    });

    // Cenário 1: Lote único 1/1 com 2x Fem P + 2x Inf 2ANOS (exatamente como OP - 2008)
    const q1 = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-DG1-${tag}`,
        customerId: customer.id,
        sellerId: admin.id,
        teamName: `JAPASTEL ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 4,
        budgetAmount: 240,
        items: {
          create: [
            {
              productModel: "Camisa Classic",
              colorName: "PRETO/DOURADO",
              gender: "FEMININO",
              size: "P",
              quantity: 2,
              unitPrice: 60,
              subtotal: 120,
            },
            {
              productModel: "Camisa Classic",
              colorName: "PRETO/DOURADO",
              gender: "INFANTIL",
              size: "2ANOS",
              quantity: 2,
              unitPrice: 60,
              subtotal: 120,
            },
          ],
        },
      },
      include: { items: true },
    });

    const op1 = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-DG1-${tag}`,
        title: `JAPASTEL ${tag}`,
        productType: "Camisa Classic",
        customerId: customer.id,
        quotationId: q1.id,
        totalQuantityOrdered: 4,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
      },
    });

    const batch1 = await prisma.opBatch.create({
      data: {
        batchNumber: `OP-DG1-${tag} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: op1.id,
        quantity: 4,
        currentSectorId: secDespache.id,
        batchStatus: "WAITING",
      },
    });

    // Cenário 2: OP desmembrada em 2 lotes (1/2 = 2x P, 2/2 = 2x 2ANOS)
    const q2 = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-DG2-${tag}`,
        customerId: customer.id,
        sellerId: admin.id,
        teamName: `DESMEMBRADO ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 4,
        budgetAmount: 240,
        items: {
          create: [
            { productModel: "Camisa Classic", gender: "FEMININO", size: "P", quantity: 2, unitPrice: 60, subtotal: 120 },
            { productModel: "Camisa Classic", gender: "INFANTIL", size: "2ANOS", quantity: 2, unitPrice: 60, subtotal: 120 },
          ],
        },
      },
      include: { items: true },
    });

    const op2 = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-DG2-${tag}`,
        title: `DESMEMBRADO ${tag}`,
        productType: "Camisa Classic",
        customerId: customer.id,
        quotationId: q2.id,
        totalQuantityOrdered: 4,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
      },
    });

    const itemP = q2.items.find((i) => i.size === "P")!;
    const item2Anos = q2.items.find((i) => i.size === "2ANOS")!;

    await prisma.opBatch.create({
      data: {
        batchNumber: `OP-DG2-${tag} - 1/2`,
        subdivisionCode: "1/2",
        productionOrderId: op2.id,
        quantity: 2,
        currentSectorId: secDespache.id,
        batchStatus: "WAITING",
        sizeGridJson: serializeBatchComposition([{ quotationItemId: itemP.id, quantity: 2 }], q2.items),
      },
    });

    const batch2Sub2 = await prisma.opBatch.create({
      data: {
        batchNumber: `OP-DG2-${tag} - 2/2`,
        subdivisionCode: "2/2",
        productionOrderId: op2.id,
        quantity: 2,
        currentSectorId: secDespache.id,
        batchStatus: "WAITING",
        sizeGridJson: serializeBatchComposition([{ quotationItemId: item2Anos.id, quantity: 2 }], q2.items),
      },
    });

    const auth = await login(baseUrl, admin.email, "SenhaDispatchGrid123@", `dg-${tag}`);

    // 1. Verificar fila do Despache (/queue/DESPACHE_OFICINA)
    const queueRes = await fetch(`${baseUrl}/api/production/queue/DESPACHE_OFICINA`, {
      headers: auth.headers,
    });
    assert.equal(queueRes.status, 200);
    const queueData = await queueRes.json();

    const qBatch1 = queueData.batches.find((b: any) => b.id === batch1.id);
    assert.ok(qBatch1, "Lote 1 deve aparecer na fila de Despache");
    assert.equal(qBatch1.compositionStatus, "COMPLETE");
    assert.deepEqual(qBatch1.resolvedSizeGrid, { "2ANOS": 2, P: 2 });
    assert.equal(qBatch1.resolvedItems.length, 2);
    assert.equal(qBatch1.resolvedSizeGrid.M, undefined, "Não deve inventar tamanho M fictício");
    assert.equal(qBatch1.resolvedSizeGrid.GG, undefined, "Não deve inventar tamanho GG fictício");

    const qBatch2Sub2 = queueData.batches.find((b: any) => b.id === batch2Sub2.id);
    assert.ok(qBatch2Sub2, "Sublote 2/2 deve aparecer na fila de Despache");
    assert.equal(qBatch2Sub2.compositionStatus, "COMPLETE");
    assert.deepEqual(qBatch2Sub2.resolvedSizeGrid, { "2ANOS": 2 });
    assert.equal(qBatch2Sub2.resolvedItems.length, 1);

    // 2. Despachar batch1 SEM enviar sizeGridBreakdown -> backend resolve automaticamente { "2ANOS": 2, "P": 2 }
    const dispAutoRes = await fetch(`${baseUrl}/api/production/batches/${batch1.id}/dispatch`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        sewingPartnerId: partner.id,
        expectedReturnDate: new Date(Date.now() + 86400000 * 3).toISOString(),
        pin: "1234",
        notes: "Despache automático sem grade manual",
      }),
    });
    assert.equal(dispAutoRes.status, 201, `Despache automático falhou: ${await dispAutoRes.clone().text()}`);
    const dispAutoData = await dispAutoRes.json();
    assert.deepEqual(JSON.parse(dispAutoData.manifest.sizeGridBreakdown), { "2ANOS": 2, P: 2 });

    // 3. Despachar sublote 2/2 enviando chaves com 0 -> backend limpa zeros e grava somente {"2ANOS":2}
    const dispCleanRes = await fetch(`${baseUrl}/api/production/batches/${batch2Sub2.id}/dispatch`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        sewingPartnerId: partner.id,
        expectedReturnDate: new Date(Date.now() + 86400000 * 3).toISOString(),
        sizeGridBreakdown: { PP: 0, P: 0, "2ANOS": 2, XG: 0 },
        pin: "1234",
      }),
    });
    assert.equal(dispCleanRes.status, 201);
    const dispCleanData = await dispCleanRes.json();
    assert.deepEqual(JSON.parse(dispCleanData.manifest.sizeGridBreakdown), { "2ANOS": 2 });

    console.log("✔ Grade real e peças automáticas no Despache validadas com sucesso!");
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("FALHA NO TESTE:", err);
  process.exit(1);
});
