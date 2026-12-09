import "./setup.js";
import assert from "node:assert/strict";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword } from "../src/utils/security.js";

async function login(baseUrl: string, email: string, password: string, launchId: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-PCP-Launch-Id": launchId },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  assert.equal(res.status, 200, `Login falhou para ${email}: ${JSON.stringify(data)}`);
  return {
    token: data.token as string,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.token}`,
      "X-PCP-Launch-Id": launchId,
    },
  };
}

async function run() {
  console.log("\n=== TESTE DE REGRESSÃO: OFICINAS + EDIÇÃO DE OP EM QUALQUER SETOR + EXCLUSÃO PERMANENTE (EXCLUSIVO ADMIN) ===");

  const srv = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const tag = `${Date.now()}`;
    const pwdHash = await hashPassword("SenhaAdminOps123@");
    const pinHash = await hashPassword("1234");

    const sectors = await prisma.sector.findMany();
    const byCode = new Map(sectors.map((s) => [s.code, s]));
    const secImpressao = byCode.get("IMPRESSAO")!;
    const secDespache = byCode.get("DESPACHE_OFICINA")!;
    const secCostura = byCode.get("COSTURA")!;
    const secQualidade = byCode.get("QUALIDADE")!;
    const secExpedicao = byCode.get("EXPEDICAO")!;
    const secSac = byCode.get("SAC_INTERNO")!;
    const secVendas = byCode.get("VENDAS")!;
    const secDesign = byCode.get("DESIGNER") || byCode.get("DESIGN")!;

    const admin = await prisma.user.create({
      data: {
        name: `Admin Master ${tag}`,
        email: `admin.ops.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        sectorId: secImpressao.id,
      },
    });
    const gestor = await prisma.user.create({
      data: {
        name: `Gestor Geral ${tag}`,
        email: `gestor.ops.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
      },
    });
    const seller = await prisma.user.create({
      data: {
        name: `Vendedor ${tag}`,
        email: `vend.ops.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "VENDEDOR",
        sectorId: secVendas.id,
      },
    });
    const designer = await prisma.user.create({
      data: {
        name: `Designer ${tag}`,
        email: `des.ops.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "DESIGNER",
        sectorId: secDesign.id,
      },
    });
    const opCostura = await prisma.user.create({
      data: {
        name: `Operador Costura ${tag}`,
        email: `op.cos.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secCostura.id,
      },
    });
    const opSac = await prisma.user.create({
      data: {
        name: `Operador SAC ${tag}`,
        email: `op.sac.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secSac.id,
      },
    });

    const adminAuth = await login(baseUrl, admin.email, "SenhaAdminOps123@", `adm-${tag}`);
    const gestorAuth = await login(baseUrl, gestor.email, "SenhaAdminOps123@", `ges-${tag}`);
    const sellerAuth = await login(baseUrl, seller.email, "SenhaAdminOps123@", `sel-${tag}`);
    const designerAuth = await login(baseUrl, designer.email, "SenhaAdminOps123@", `des-${tag}`);
    const opCosturaAuth = await login(baseUrl, opCostura.email, "SenhaAdminOps123@", `cos-${tag}`);
    const opSacAuth = await login(baseUrl, opSac.email, "SenhaAdminOps123@", `sac-${tag}`);

    const nonAdmins = [
      { label: "GESTOR", auth: gestorAuth },
      { label: "VENDEDOR", auth: sellerAuth },
      { label: "DESIGNER", auth: designerAuth },
      { label: "OPERADOR_COSTURA", auth: opCosturaAuth },
      { label: "OPERADOR_SAC", auth: opSacAuth },
    ];

    // =========================================================================
    // 1. OFICINAS DE COSTURA: ADICIONAR E REMOVER (EXCLUSIVO ADMIN)
    // =========================================================================
    console.log("  1) Validando cadastro e remoção de oficinas de costura (exclusivo ADMIN)...");

    // Não-admins NÃO podem adicionar oficinas
    for (const actor of nonAdmins) {
      const res = await fetch(`${baseUrl}/api/sewing-partners`, {
        method: "POST",
        headers: actor.auth.headers,
        body: JSON.stringify({
          type: "EXTERNAL",
          name: `Oficina Nao Permitida ${actor.label} ${tag}`,
          basePricePerPc: 6.5,
        }),
      });
      assert.equal(res.status, 403, `${actor.label} deveria receber 403 ao criar oficina, recebeu ${res.status}`);
    }

    // ADMIN cria oficina sem remessas
    const createP1 = await fetch(`${baseUrl}/api/sewing-partners`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({
        type: "EXTERNAL",
        name: `Oficina Livre ${tag}`,
        documentNumber: "12.345.678/0001-99",
        contactPerson: "Sra. Paula",
        phone: "13 99111-2222",
        address: "Rua Industrial, 100",
        basePricePerPc: 7.25,
      }),
    });
    assert.equal(createP1.status, 201);
    const partnerFree = await createP1.json();
    assert.equal(partnerFree.name, `Oficina Livre ${tag}`);
    assert.equal(partnerFree.address, "Rua Industrial, 100");

    // Não-admins NÃO podem editar ou remover oficina
    for (const actor of nonAdmins) {
      const delRes = await fetch(`${baseUrl}/api/sewing-partners/${partnerFree.id}`, {
        method: "DELETE",
        headers: actor.auth.headers,
      });
      assert.equal(delRes.status, 403, `${actor.label} deveria receber 403 ao remover oficina`);

      const putRes = await fetch(`${baseUrl}/api/sewing-partners/${partnerFree.id}`, {
        method: "PUT",
        headers: actor.auth.headers,
        body: JSON.stringify({ name: "Hack" }),
      });
      assert.equal(putRes.status, 403, `${actor.label} deveria receber 403 ao editar oficina`);
    }

    // ADMIN remove oficina sem vínculos -> exclusão permanente do banco
    const delFreeRes = await fetch(`${baseUrl}/api/sewing-partners/${partnerFree.id}`, {
      method: "DELETE",
      headers: adminAuth.headers,
    });
    assert.equal(delFreeRes.status, 200);
    const delFreeData = await delFreeRes.json();
    assert.equal(delFreeData.deleted, true);
    assert.equal(delFreeData.deactivated, false);
    assert.equal(await prisma.sewingPartner.findUnique({ where: { id: partnerFree.id } }), null);

    // =========================================================================
    // 2. EDIÇÃO DE FICHA DE OP EM QUALQUER SETOR (EXCLUSIVO ADMIN)
    // =========================================================================
    console.log("  2) Validando edição de ficha de OP em qualquer setor (exclusivo ADMIN)...");

    const customer = await prisma.customer.create({
      data: {
        companyName: `Cliente AdminOps ${tag}`,
        contactName: "Lucas",
        phone: "13 98888-1111",
        sellerId: seller.id,
      },
    });

    const catalogProduct = await prisma.catalogProduct.findFirst({ where: { isActive: true } });
    assert.ok(catalogProduct, "Deve existir ao menos 1 produto ativo no catálogo de teste");

    const quotation1 = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-ADM1-${tag}`,
        customerId: customer.id,
        sellerId: seller.id,
        teamName: `Time Impressao ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 12,
        budgetAmount: 1200,
        observations: "Obs original",
        isArtworkApproved: true,
        items: {
          create: [
            {
              productModel: catalogProduct.name,
              catalogProductId: catalogProduct.id,
              gender: "MASCULINO",
              size: "G",
              quantity: 12,
              unitPrice: 100,
              subtotal: 1200,
            },
          ],
        },
      },
    });

    const opInPrint = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-ADM1-${tag}`,
        title: `Time Impressao ${tag} - 12 pcs`,
        productType: catalogProduct.name,
        customerId: customer.id,
        quotationId: quotation1.id,
        totalQuantityOrdered: 12,
        priority: "NORMAL",
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: opSac.id,
        sacReviewedAt: new Date(),
        technicalNotes: "Nota técnica inicial",
      },
    });

    const batchInPrint = await prisma.opBatch.create({
      data: {
        batchNumber: `OP-ADM1-${tag} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opInPrint.id,
        quantity: 12,
        currentSectorId: secImpressao.id,
        batchStatus: "IN_PROGRESS",
      },
    });

    // Não-admins NÃO podem editar OP já na Impressão (nem via /quotations/:id, nem /production-groups, nem /production-orders/:opId)
    for (const actor of nonAdmins) {
      const r1 = await fetch(`${baseUrl}/api/quotations/${quotation1.id}`, {
        method: "PUT",
        headers: actor.auth.headers,
        body: JSON.stringify({ teamName: "Tentativa Bloqueada" }),
      });
      assert.equal(r1.status, 403, `${actor.label} deveria receber 403 em PUT /quotations/:id na Impressão (obteve ${r1.status})`);

      const r2 = await fetch(`${baseUrl}/api/production-orders/${opInPrint.id}`, {
        method: "PUT",
        headers: actor.auth.headers,
        body: JSON.stringify({ priority: "URGENTE" }),
      });
      assert.equal(r2.status, 403, `${actor.label} deveria receber 403 em PUT /production-orders/:opId (obteve ${r2.status})`);
    }

    // ADMIN edita a ficha da OP na Impressão (PUT /api/quotations/:id com priority + technicalNotes + teamName)
    const editByAdminRes = await fetch(`${baseUrl}/api/quotations/${quotation1.id}`, {
      method: "PUT",
      headers: adminAuth.headers,
      body: JSON.stringify({
        teamName: `Time Editado Pelo Admin ${tag}`,
        observations: "Observação alterada pelo Administrador na Impressão",
        technicalNotes: "Nota técnica ajustada pelo Admin",
        priority: "URGENTE",
        desiredDeadline: "2026-12-28T00:00:00.000Z",
      }),
    });
    assert.equal(editByAdminRes.status, 200, `Admin falhou ao editar ficha na Impressão: ${await editByAdminRes.clone().text()}`);

    const sheetAfterEditRes = await fetch(`${baseUrl}/api/universal-sheet/orders/${opInPrint.id}`, {
      headers: adminAuth.headers,
    });
    const sheetAfterEdit = await sheetAfterEditRes.json();
    assert.equal(sheetAfterEdit.priority, "URGENTE");
    assert.equal(sheetAfterEdit.technicalNotes, "Nota técnica ajustada pelo Admin");
    assert.equal(sheetAfterEdit.quotation.teamName, `Time Editado Pelo Admin ${tag}`);
    assert.equal(sheetAfterEdit.quotation.observations, "Observação alterada pelo Administrador na Impressão");

    // ADMIN também edita diretamente via PUT /api/production-orders/:opId em outro setor (ex: Expedição)
    await prisma.opBatch.update({
      where: { id: batchInPrint.id },
      data: { currentSectorId: secExpedicao.id },
    });
    const directOpEditRes = await fetch(`${baseUrl}/api/production-orders/${opInPrint.id}`, {
      method: "PUT",
      headers: adminAuth.headers,
      body: JSON.stringify({
        priority: "ALTA",
        technicalNotes: "Atualizado pelo Admin na Expedição",
      }),
    });
    assert.equal(directOpEditRes.status, 200);
    const directOpEditData = await directOpEditRes.json();
    assert.equal(directOpEditData.productionOrder.priority, "ALTA");
    assert.equal(directOpEditData.productionOrder.technicalNotes, "Atualizado pelo Admin na Expedição");

    // =========================================================================
    // 3. EXCLUSÃO PERMANENTE DE QUALQUER OP EM QUALQUER SETOR (EXCLUSIVO ADMIN)
    // =========================================================================
    console.log("  3) Validando exclusão permanente de OP (incluindo OP completa com romaneios/inspeções/entrega)...");

    // Criar oficina que terá vínculo histórico em OP2
    const createP2 = await fetch(`${baseUrl}/api/sewing-partners`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({
        type: "EXTERNAL",
        name: `Oficina Com Historico ${tag}`,
        basePricePerPc: 9.0,
      }),
    });
    assert.equal(createP2.status, 201);
    const partnerWithHistory = await createP2.json();

    // Criar OP2 e levar do Despache -> Costura -> Qualidade -> Expedição (entrega concluída!)
    const quotation2 = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-ADM2-${tag}`,
        customerId: customer.id,
        sellerId: seller.id,
        teamName: `Time Completo ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 10,
        budgetAmount: 1000,
        isArtworkApproved: true,
        items: {
          create: [
            {
              productModel: catalogProduct.name,
              catalogProductId: catalogProduct.id,
              gender: "MASCULINO",
              size: "M",
              quantity: 10,
              unitPrice: 100,
              subtotal: 1000,
            },
          ],
        },
      },
    });

    const opFull = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-ADM2-${tag}`,
        title: `Time Completo ${tag} - 10 pcs`,
        productType: catalogProduct.name,
        customerId: customer.id,
        quotationId: quotation2.id,
        totalQuantityOrdered: 10,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: opSac.id,
        sacReviewedAt: new Date(),
      },
    });

    const batchFull = await prisma.opBatch.create({
      data: {
        batchNumber: `OP-ADM2-${tag} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opFull.id,
        quantity: 10,
        currentSectorId: secDespache.id,
        batchStatus: "WAITING",
      },
    });

    // Despache -> Costura (cria DispatchManifest + SewingDispatch)
    const dispRes = await fetch(`${baseUrl}/api/production/batches/${batchFull.id}/dispatch`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({
        pin: "1234",
        sewingPartnerId: partnerWithHistory.id,
        expectedReturnDate: new Date(Date.now() + 86400000 * 2).toISOString(),
        sizeGridBreakdown: { M: 10 },
        notes: "Remessa para teste de exclusão completa",
      }),
    });
    assert.equal(dispRes.status, 201, `Dispatch OP2 falhou: ${await dispRes.clone().text()}`);

    // Testar remoção de oficina COM romaneio vinculado -> desativa preservando histórico!
    const delLinkedPartnerRes = await fetch(`${baseUrl}/api/sewing-partners/${partnerWithHistory.id}`, {
      method: "DELETE",
      headers: adminAuth.headers,
    });
    assert.equal(delLinkedPartnerRes.status, 200);
    const delLinkedPartnerData = await delLinkedPartnerRes.json();
    assert.equal(delLinkedPartnerData.deleted, false);
    assert.equal(delLinkedPartnerData.deactivated, true);
    const activePartnersAfter = await (
      await fetch(`${baseUrl}/api/sewing-partners`, { headers: adminAuth.headers })
    ).json();
    assert.ok(
      !activePartnersAfter.some((p: any) => p.id === partnerWithHistory.id),
      "Oficina removida não deve mais aparecer na lista ativa de oficinas"
    );

    // Costura -> Recebimento + Avanço p/ Qualidade
    const recRes = await fetch(`${baseUrl}/api/production/batches/${batchFull.id}/sewing-receipt`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({
        pin: "1234",
        items: [{ size: "M", quantityReceivedOk: 10, quantityMissing: 0, quantityDamaged: 0 }],
        notes: "Recebimento completo",
      }),
    });
    assert.equal(recRes.status, 201);

    const fwdCosRes = await fetch(`${baseUrl}/api/production/batches/${batchFull.id}/complete-and-forward`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({ pin: "1234", notes: "Costura ok" }),
    });
    assert.equal(fwdCosRes.status, 200);

    // Qualidade -> Expedição
    const qualRes = await fetch(`${baseUrl}/api/production/batches/${batchFull.id}/quality-inspection`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_TOTAL",
        totalApproved: 10,
        totalDefective: 0,
        notes: "Aprovado total",
      }),
    });
    assert.equal(qualRes.status, 201);

    // Expedição -> Volumes + Romaneio de entrega + Entrega concluída
    const volRes = await fetch(`${baseUrl}/api/production/batches/${batchFull.id}/volumes`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({ volumes: [{ volumeNumber: 1, sizeBreakdown: { M: 10 } }] }),
    });
    assert.equal(volRes.status, 201);

    const dmRes = await fetch(`${baseUrl}/api/production/batches/${batchFull.id}/delivery-manifest`, {
      method: "POST",
      headers: adminAuth.headers,
      body: JSON.stringify({ pin: "1234", carrierName: "Motoboy", notes: "Caixa 1" }),
    });
    assert.equal(dmRes.status, 201);
    const dmData = await dmRes.json();

    const delivRes = await fetch(
      `${baseUrl}/api/production/delivery-manifests/${dmData.manifest.id}/deliver`,
      {
        method: "POST",
        headers: adminAuth.headers,
        body: JSON.stringify({ pin: "1234", deliveredRecipient: "Lucas", notes: "Entregue" }),
      }
    );
    assert.equal(delivRes.status, 200);

    // Não-admins NÃO podem excluir NENHUMA OP (nem via /production-orders/:opId nem /quotations/:id)
    for (const actor of nonAdmins) {
      const d1 = await fetch(`${baseUrl}/api/production-orders/${opFull.id}`, {
        method: "DELETE",
        headers: actor.auth.headers,
        body: JSON.stringify({ reason: "Tentativa indevida" }),
      });
      assert.equal(d1.status, 403, `${actor.label} deveria receber 403 ao excluir OP (obteve ${d1.status})`);

      const d2 = await fetch(`${baseUrl}/api/quotations/${quotation2.id}`, {
        method: "DELETE",
        headers: actor.auth.headers,
      });
      assert.equal(d2.status, 403, `${actor.label} deveria receber 403 ao excluir cotação convertida em OP`);
    }

    // ADMIN exclui permanentemente OP1 (em Expedição) e OP2 (CONCLUÍDA com todos os registros dependentes)
    const delOp1Res = await fetch(`${baseUrl}/api/production-orders/${opInPrint.id}`, {
      method: "DELETE",
      headers: adminAuth.headers,
      body: JSON.stringify({ reason: "Exclusão permanente teste OP1" }),
    });
    assert.equal(delOp1Res.status, 200, `Falha ao excluir OP1: ${await delOp1Res.clone().text()}`);
    const delOp1Data = await delOp1Res.json();
    assert.equal(delOp1Data.permanentlyDeleted, true);

    const delOp2Res = await fetch(`${baseUrl}/api/production-orders/${opFull.id}`, {
      method: "DELETE",
      headers: adminAuth.headers,
      body: JSON.stringify({ reason: "Exclusão permanente teste OP2 completa" }),
    });
    assert.equal(delOp2Res.status, 200, `Falha ao excluir OP2 completa: ${await delOp2Res.clone().text()}`);
    const delOp2Data = await delOp2Res.json();
    assert.equal(delOp2Data.permanentlyDeleted, true);
    assert.ok(delOp2Data.deletedBatchesCount >= 1);
    assert.ok(delOp2Data.deletedDispatchManifestsCount >= 1);
    assert.ok(delOp2Data.deletedDeliveryManifestsCount >= 1);
    assert.ok(delOp2Data.deletedQualityInspectionsCount >= 1);

    // Conferir que OP1, OP2, seus lotes e orçamentos desapareceram permanentemente do banco
    assert.equal(await prisma.productionOrder.findUnique({ where: { id: opInPrint.id } }), null);
    assert.equal(await prisma.productionOrder.findUnique({ where: { id: opFull.id } }), null);
    assert.equal(await prisma.quotation.findUnique({ where: { id: quotation1.id } }), null);
    assert.equal(await prisma.quotation.findUnique({ where: { id: quotation2.id } }), null);
    assert.equal(await prisma.opBatch.count({ where: { productionOrderId: opFull.id } }), 0);

    // Conferir 404 na Ficha Universal
    const check404 = await fetch(`${baseUrl}/api/universal-sheet/orders/${opFull.id}`, {
      headers: adminAuth.headers,
    });
    assert.equal(check404.status, 404);

    // Conferir trilha de auditoria gravada
    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        action: "PRODUCTION_ORDER_PERMANENTLY_DELETED",
        entityId: opFull.id,
      },
    });
    assert.ok(auditEntry, "Exclusão permanente da OP deve ser registrada no AuditLog");

    // Agora que OP2 (e seu romaneio) foi excluída, a oficina partnerWithHistory não tem mais vínculos e pode ser excluída permanentemente!
    const delP2FinalRes = await fetch(`${baseUrl}/api/sewing-partners/${partnerWithHistory.id}`, {
      method: "DELETE",
      headers: adminAuth.headers,
    });
    assert.equal(delP2FinalRes.status, 200);
    const delP2FinalData = await delP2FinalRes.json();
    assert.equal(delP2FinalData.deleted, true);
    assert.equal(await prisma.sewingPartner.findUnique({ where: { id: partnerWithHistory.id } }), null);

    console.log("✔ TODOS OS TESTES DE OFICINAS, EDIÇÃO EM QUALQUER SETOR E EXCLUSÃO PERMANENTE (EXCLUSIVO ADMIN) PASSARAM!");
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("FALHA NO TESTE:", err);
  process.exit(1);
});
