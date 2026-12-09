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
  console.log("\n=== TESTE DE REGRESSÃO: OBSERVAÇÕES E MÉTRICAS NA LINHA DO TEMPO (TODOS OS SETORES) ===");

  const srv = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const tag = `${Date.now()}`;
    const pwdHash = await hashPassword("SenhaTimeline123@");
    const pinHash = await hashPassword("1234");

    const sectors = await prisma.sector.findMany();
    const byCode = new Map(sectors.map((s) => [s.code, s]));
    const secPreDiag = byCode.get("PRE_DIAGRAMACAO")!;
    assert.ok(secPreDiag, "Setor PRE_DIAGRAMACAO deve existir no banco de teste");

    const admin = await prisma.user.create({
      data: {
        name: `Admin Timeline ${tag}`,
        email: `admin.timeline.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        sectorId: secPreDiag.id,
      },
    });

    const customer = await prisma.customer.create({
      data: {
        companyName: `Cliente Timeline ${tag}`,
        contactName: "Maycon",
        phone: "13 99999-0000",
      },
    });

    const sewingPartner = await prisma.sewingPartner.create({
      data: {
        name: `Oficina Alfa ${tag}`,
        type: "TERCEIRIZADA",
        phone: "13 98888-7777",
        basePricePerPc: 8.5,
      },
    });

    const quotation = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-TL-${tag}`,
        customerId: customer.id,
        sellerId: admin.id,
        teamName: `Time Timeline ${tag}`,
        status: "CONVERTED_TO_OP",
        totalQuantity: 4,
        budgetAmount: 320,
        observations: "Pedido de teste com rastreio completo.",
        items: {
          create: [
            {
              productModel: "Camisa Classic",
              gender: "MASCULINO",
              size: "G",
              quantity: 4,
              unitPrice: 80,
              subtotal: 320,
            },
          ],
        },
      },
    });

    const op = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-TL-${tag}`,
        title: `Time Timeline ${tag}`,
        productType: "Camisa Classic",
        customerId: customer.id,
        quotationId: quotation.id,
        totalQuantityOrdered: 4,
        status: "IN_PRODUCTION",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: admin.id,
        sacReviewedAt: new Date(),
      },
    });

    const batch = await prisma.opBatch.create({
      data: {
        batchNumber: `OP-TL-${tag} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: op.id,
        quantity: 4,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
      },
    });

    const auth = await login(baseUrl, admin.email, "SenhaTimeline123@", `launch-tl-${tag}`);

    const startStep = async (stepName: string) => {
      const res = await fetch(`${baseUrl}/api/production/batches/${batch.id}/start`, {
        method: "POST",
        headers: auth.headers,
        body: JSON.stringify({ notes: "Iniciado pelo operador do painel." }),
      });
      const data = await res.json();
      assert.equal(res.status, 200, `Start falhou em ${stepName}: ${JSON.stringify(data)}`);
    };

    const forwardStep = async (stepName: string, body: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/api/production/batches/${batch.id}/complete-and-forward`, {
        method: "POST",
        headers: auth.headers,
        body: JSON.stringify({ pin: "1234", ...body }),
      });
      const data = await res.json();
      assert.equal(res.status, 200, `Forward falhou em ${stepName}: ${JSON.stringify(data)}`);
    };

    // 05. Pré-Diagramação -> Diagramação (com observação em múltiplas linhas)
    const notePreDiag = "pedido diagramado e pronto para impressão.\nlocal do arquivo perguntar ao Maycon.";
    await startStep("PRE_DIAGRAMACAO");
    await forwardStep("PRE_DIAGRAMACAO", { notes: notePreDiag });

    // 06. Diagramação -> Impressão
    const noteDiag = "Aprovado para impressão";
    await startStep("DIAGRAMACAO");
    await forwardStep("DIAGRAMACAO", {
      notes: noteDiag,
      diagramFileName: "Japastel Camisa",
      diagramFileUrl: "/uploads/diagramacao/japastel_camisa.pdf",
      diagramVersion: 1,
    });

    // 07. Impressão -> Infesto
    const noteImp = "Aprovado na plotter 1";
    await startStep("IMPRESSAO");
    await forwardStep("IMPRESSAO", {
      notes: noteImp,
      machine: "Imprimaprint 1",
      quantityPlanned: 4,
      quantityProduced: 4,
      quantityLost: 0,
    });

    // 08. Infesto -> Calandra
    const noteInf = "Tecido enfestado sem falhas";
    await startStep("INFESTO");
    await forwardStep("INFESTO", {
      notes: noteInf,
      quantityReceived: 4,
      quantityPrepared: 4,
      lossesOrDivergences: 0,
    });

    // 09. Calandra -> Separação
    const noteCal = "Sublimação uniforme sem manchas";
    await startStep("CALANDRA");
    await forwardStep("CALANDRA", {
      notes: noteCal,
      machine: "Calandra Rotativa 02",
      temperature: "205°C",
      speedOrTime: "1.8 m/min",
      quantityProcessed: 4,
    });

    // 10. Separação -> Despache para Oficina
    const noteSep = "Grade separada e conferida 100%";
    await startStep("SEPARACAO");
    await forwardStep("SEPARACAO", {
      notes: noteSep,
      quantitySeparated: 4,
      missingOrDivergences: 0,
      integrityVerified: true,
    });

    // 11. Despache -> Costura
    const noteDisp = "Enviar prioridade para Oficina Alfa";
    const dispRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/dispatch`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        pin: "1234",
        sewingPartnerId: sewingPartner.id,
        expectedReturnDate: new Date(Date.now() + 86400000 * 3).toISOString(),
        sizeGridBreakdown: { G: 4 },
        notes: noteDisp,
      }),
    });
    const dispData = await dispRes.json();
    assert.equal(dispRes.status, 201, `Dispatch falhou: ${JSON.stringify(dispData)}`);

    // 12. Costura: recebimento + avanço para Qualidade
    const noteReceipt = "Recebimento total sem defeitos na costura";
    const recRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/sewing-receipt`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        pin: "1234",
        items: [{ size: "G", quantityReceivedOk: 4, quantityMissing: 0, quantityDamaged: 0 }],
        notes: noteReceipt,
      }),
    });
    const recData = await recRes.json();
    assert.equal(recRes.status, 201, `Sewing receipt falhou: ${JSON.stringify(recData)}`);

    const noteCosturaFwd = "Lote liberado da Costura para Qualidade";
    await forwardStep("COSTURA", { notes: noteCosturaFwd });

    // 13. Qualidade -> Expedição
    const noteQual = "Qualidade 100% aprovada sem ressalvas";
    const qualRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/quality-inspection`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_TOTAL",
        totalApproved: 4,
        totalDefective: 0,
        notes: noteQual,
      }),
    });
    const qualData = await qualRes.json();
    assert.equal(qualRes.status, 201, `Quality inspection falhou: ${JSON.stringify(qualData)}`);

    // 14. Expedição: volumes + romaneio + confirmação de entrega
    const pkgRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/volumes`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        volumes: [{ volumeNumber: 1, sizeBreakdown: { G: 4 } }],
      }),
    });
    assert.equal(pkgRes.status, 201, `Volumes falhou: ${await pkgRes.text()}`);

    const noteManifest = "Caixa reforçada com lacre";
    const dmRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/delivery-manifest`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({
        pin: "1234",
        carrierName: "Motoqueiro Interno",
        notes: noteManifest,
      }),
    });
    const dmData = await dmRes.json();
    assert.equal(dmRes.status, 201, `Delivery manifest falhou: ${JSON.stringify(dmData)}`);

    const noteDelivery = "Entregue na recepção para Carlos";
    const delivRes = await fetch(
      `${baseUrl}/api/production/delivery-manifests/${dmData.manifest.id}/deliver`,
      {
        method: "POST",
        headers: auth.headers,
        body: JSON.stringify({
          pin: "1234",
          deliveredRecipient: "Carlos Silva",
          notes: noteDelivery,
        }),
      }
    );
    const delivData = await delivRes.json();
    assert.equal(delivRes.status, 200, `Deliver falhou: ${JSON.stringify(delivData)}`);

    // === VALIDAÇÃO 1: FICHA UNIVERSAL COMPLETA ===
    const sheetRes = await fetch(`${baseUrl}/api/universal-sheet/orders/${op.id}`, {
      headers: auth.headers,
    });
    const sheet = await sheetRes.json();
    assert.equal(sheetRes.status, 200, `Universal sheet falhou: ${JSON.stringify(sheet)}`);
    assert.equal(sheet.batches.length, 1);

    const movements: any[] = sheet.batches[0].movements;
    assert.ok(movements.length >= 15, `Esperava >= 15 movimentações, obteve ${movements.length}`);

    const findMov = (fromCode: string, toCode: string, movementType?: string) =>
      movements.find(
        (m) =>
          m.fromSector?.code === fromCode &&
          m.toSector?.code === toCode &&
          (!movementType || m.movementType === movementType)
      );

    // Pré-Diagramação -> Diagramação: multi-line preservado e SEM métricas zeradas indevidas
    const mPreDiag = findMov("PRE_DIAGRAMACAO", "DIAGRAMACAO", "FORWARD");
    assert.ok(mPreDiag, "Movimentação PRE_DIAGRAMACAO -> DIAGRAMACAO não encontrada");
    assert.equal(mPreDiag.parsedDetails.userNotes, notePreDiag);
    assert.equal(mPreDiag.parsedDetails.isGenericSystemNote, false);
    assert.equal(
      mPreDiag.parsedDetails.metrics.length,
      0,
      `PRE_DIAGRAMACAO não deveria exibir defaults zerados de outros setores: ${JSON.stringify(mPreDiag.parsedDetails.metrics)}`
    );

    // Diagramação -> Impressão
    const mDiag = findMov("DIAGRAMACAO", "IMPRESSAO", "FORWARD");
    assert.ok(mDiag, "Movimentação DIAGRAMACAO -> IMPRESSAO não encontrada");
    assert.equal(mDiag.parsedDetails.userNotes, noteDiag);
    assert.ok(
      mDiag.parsedDetails.metrics.some((x: any) => x.label === "Arquivo de encaixe" && x.value === "Japastel Camisa"),
      `Arquivo de encaixe ausente em Diagramação: ${JSON.stringify(mDiag.parsedDetails.metrics)}`
    );
    assert.ok(
      mDiag.parsedDetails.metrics.some((x: any) => x.label === "Versão" && x.value === "v1"),
      "Versão do arquivo ausente em Diagramação"
    );

    // Impressão -> Infesto
    const mImp = findMov("IMPRESSAO", "INFESTO", "FORWARD");
    assert.ok(mImp, "Movimentação IMPRESSAO -> INFESTO não encontrada");
    assert.equal(mImp.parsedDetails.userNotes, noteImp);
    assert.ok(
      mImp.parsedDetails.metrics.some((x: any) => x.label === "Máquina" && x.value === "Imprimaprint 1"),
      "Máquina ausente em Impressão"
    );
    assert.ok(
      mImp.parsedDetails.metrics.some((x: any) => x.label === "Produzidas" && x.value === "4"),
      "Produzidas ausente em Impressão"
    );

    // Infesto -> Calandra
    const mInf = findMov("INFESTO", "CALANDRA", "FORWARD");
    assert.ok(mInf, "Movimentação INFESTO -> CALANDRA não encontrada");
    assert.equal(mInf.parsedDetails.userNotes, noteInf);
    assert.ok(
      mInf.parsedDetails.metrics.some((x: any) => x.label === "Preparadas" && x.value === "4"),
      "Preparadas ausente em Infesto"
    );

    // Calandra -> Separação
    const mCal = findMov("CALANDRA", "SEPARACAO", "FORWARD");
    assert.ok(mCal, "Movimentação CALANDRA -> SEPARACAO não encontrada");
    assert.equal(mCal.parsedDetails.userNotes, noteCal);
    assert.ok(
      mCal.parsedDetails.metrics.some((x: any) => x.label === "Temperatura" && x.value === "205°C"),
      "Temperatura ausente em Calandra"
    );
    assert.ok(
      mCal.parsedDetails.metrics.some((x: any) => x.label === "Velocidade/Tempo" && x.value === "1.8 m/min"),
      "Velocidade/Tempo ausente em Calandra"
    );

    // Separação -> Despache
    const mSep = findMov("SEPARACAO", "DESPACHE_OFICINA", "FORWARD");
    assert.ok(mSep, "Movimentação SEPARACAO -> DESPACHE_OFICINA não encontrada");
    assert.equal(mSep.parsedDetails.userNotes, noteSep);
    assert.ok(
      mSep.parsedDetails.metrics.some((x: any) => x.label === "Integridade" && x.value === "Conferida"),
      "Integridade ausente em Separação"
    );

    // Despache -> Costura
    const mDisp = findMov("DESPACHE_OFICINA", "COSTURA", "FORWARD");
    assert.ok(mDisp, "Movimentação DESPACHE_OFICINA -> COSTURA não encontrada");
    assert.equal(mDisp.parsedDetails.userNotes, noteDisp);
    assert.ok(
      mDisp.parsedDetails.metrics.some((x: any) => x.label === "Oficina" && x.value.includes("Oficina Alfa")),
      "Oficina ausente em Despache"
    );

    // Costura: recebimento + avanço
    const mReceipt = findMov("COSTURA", "COSTURA", "SEWING_RECEIPT");
    assert.ok(mReceipt, "Movimentação SEWING_RECEIPT na Costura não encontrada");
    assert.equal(mReceipt.parsedDetails.userNotes, noteReceipt);
    assert.ok(
      mReceipt.parsedDetails.metrics.some((x: any) => x.label === "Recebidas OK" && x.value === "4"),
      "Recebidas OK ausente em Costura"
    );

    const mCosFwd = findMov("COSTURA", "QUALIDADE", "FORWARD");
    assert.ok(mCosFwd, "Movimentação COSTURA -> QUALIDADE não encontrada");
    assert.equal(mCosFwd.parsedDetails.userNotes, noteCosturaFwd);

    // Qualidade -> Expedição
    const mQual = findMov("QUALIDADE", "EXPEDICAO", "FORWARD");
    assert.ok(mQual, "Movimentação QUALIDADE -> EXPEDICAO não encontrada");
    assert.equal(mQual.parsedDetails.userNotes, noteQual);
    assert.ok(
      mQual.parsedDetails.metrics.some((x: any) => x.label === "Inspecionadas" && x.value === "4 pç(s)"),
      "Inspecionadas ausente em Qualidade"
    );

    // Expedição: entrega final
    const mDeliv = findMov("EXPEDICAO", "EXPEDICAO", "FORWARD");
    assert.ok(mDeliv, "Movimentação de entrega na EXPEDICAO não encontrada");
    assert.equal(mDeliv.parsedDetails.userNotes, noteDelivery);
    assert.ok(
      mDeliv.parsedDetails.metrics.some((x: any) => x.label === "Recebedor" && x.value === "Carlos Silva"),
      "Recebedor ausente na entrega"
    );

    // === VALIDAÇÃO 2: productionGuidelines (ABA VISÃO GERAL) ===
    const guideTexts: string[] = (sheet.productionGuidelines || []).map((g: any) => g.text);
    const expectedAllNotes = [
      notePreDiag,
      noteDiag,
      noteImp,
      noteInf,
      noteCal,
      noteSep,
      noteDisp,
      noteReceipt,
      noteCosturaFwd,
      noteQual,
      noteManifest,
      noteDelivery,
    ];
    for (const expectedNote of expectedAllNotes) {
      assert.ok(
        guideTexts.includes(expectedNote),
        `Observação ausente em productionGuidelines: "${expectedNote}". Recebido: ${JSON.stringify(guideTexts)}`
      );
    }
    assert.ok(
      !guideTexts.some((t) => /Iniciado pelo operador do painel/i.test(t)),
      `Texto genérico de sistema não deve poluir productionGuidelines: ${JSON.stringify(guideTexts)}`
    );

    // === VALIDAÇÃO 3: HISTÓRICO DO LOTE (/api/production/batches/:id/history) + HMAC ===
    const histRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/history`, {
      headers: auth.headers,
    });
    const hist = await histRes.json();
    assert.equal(histRes.status, 200);
    assert.ok(Array.isArray(hist.movements) && hist.movements.length >= 15);
    const allSigned = hist.movements.every(
      (m: any) =>
        typeof m.digitalSignatureHash === "string" &&
        m.digitalSignatureHash.length === 64 &&
        (["START", "TAKEOVER"].includes(m.movementType) || m.signerPinVerified === true)
    );
    assert.ok(allSigned, "Todas as movimentações devem manter assinatura HMAC-SHA-256 de 64 chars e PIN verificado");
    assert.ok(
      hist.movements.every((m: any) => m.parsedDetails && Array.isArray(m.parsedDetails.metrics)),
      "Todas as movimentações no /history devem retornar parsedDetails"
    );

    console.log("✔ Todas as observações e métricas dos setores 05 a 14 validadas com sucesso!");
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("FALHA NO TESTE:", err);
  process.exit(1);
});
