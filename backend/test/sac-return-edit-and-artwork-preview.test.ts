import "./setup.js";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword } from "../src/utils/security.js";

const SAMPLE_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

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
    authOnly: {
      Authorization: `Bearer ${data.token}`,
      "X-PCP-Launch-Id": launchId,
    },
  };
}

async function run() {
  console.log("\n=== TESTE DE REGRESSÃO: PRÉVIA DE ARTE NA FICHA IMPRESSA + EDIÇÃO APÓS RETORNO DO SAC ===");

  const srv = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => srv.once("listening", resolve));
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const tag = `${Date.now()}`;
    const pwdHash = await hashPassword("SenhaRegressao123@");
    const pinHash = await hashPassword("1234");

    const sectors = await prisma.sector.findMany();
    const byCode = new Map(sectors.map((s) => [s.code, s]));
    const secVendas = byCode.get("VENDAS")!;
    const secDesign = byCode.get("DESIGNER") || byCode.get("DESIGN")!;
    const secSac = byCode.get("SAC_INTERNO")!;
    const secCostura = byCode.get("COSTURA")!;

    const sellerA = await prisma.user.create({
      data: {
        name: `Vendedor A Regressao ${tag}`,
        email: `vend.a.reg.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "VENDEDOR",
        sectorId: secVendas.id,
      },
    });
    const sellerB = await prisma.user.create({
      data: {
        name: `Vendedor B Regressao ${tag}`,
        email: `vend.b.reg.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "VENDEDOR",
        sectorId: secVendas.id,
      },
    });
    const designer = await prisma.user.create({
      data: {
        name: `Designer Regressao ${tag}`,
        email: `des.reg.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "DESIGNER",
        sectorId: secDesign.id,
      },
    });
    const sacOp = await prisma.user.create({
      data: {
        name: `SAC Regressao ${tag}`,
        email: `sac.reg.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secSac.id,
      },
    });
    const costuraOp = await prisma.user.create({
      data: {
        name: `Costura Regressao ${tag}`,
        email: `cost.reg.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secCostura.id,
      },
    });

    const authSellerA = await login(baseUrl, sellerA.email, "SenhaRegressao123@", `ln-sa-${tag}`);
    const authSellerB = await login(baseUrl, sellerB.email, "SenhaRegressao123@", `ln-sb-${tag}`);
    const authDesigner = await login(baseUrl, designer.email, "SenhaRegressao123@", `ln-des-${tag}`);
    const authSac = await login(baseUrl, sacOp.email, "SenhaRegressao123@", `ln-sac-${tag}`);
    const authCostura = await login(baseUrl, costuraOp.email, "SenhaRegressao123@", `ln-cost-${tag}`);

    const activeProd = await prisma.catalogProduct.findFirst({ where: { isActive: true } });
    assert.ok(activeProd, "Deve existir ao menos 1 produto ativo no catálogo de teste");

    // 1. Criar Pré-Venda simplificada (10 pcs) e encaminhar para arte
    const resCreate = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: authSellerA.headers,
      body: JSON.stringify({
        customer: {
          companyName: `Japastel Regressao ${tag}`,
          contactName: "Paula",
          phone: "13997823311",
        },
        teamName: "JAPASTEL",
        briefingText: "Pedido repetição com arte JPEG em PRODUCTION",
        modelRequirements: [
          {
            catalogProductId: activeProd.id,
            productModel: activeProd.name,
            negotiatedQuantity: 10,
          },
        ],
      }),
    });
    assert.equal(resCreate.status, 201);
    const createdQ = await resCreate.json();

    const resAccept = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/accept-and-request-art`, {
      method: "POST",
      headers: authSellerA.headers,
      body: JSON.stringify({
        desiredDeadline: "2026-12-25T00:00:00.000Z",
        acceptedBy: "Paula",
        requestArt: true,
      }),
    });
    assert.equal(resAccept.status, 200);

    // 2. Designer assume e sobe imagem JPEG marcada como fileRole="PRODUCTION" (cenário real da OP - 2008!)
    assert.equal(
      (await fetch(`${baseUrl}/api/design/${createdQ.id}/claim`, { method: "POST", headers: authDesigner.authOnly })).status,
      200
    );

    const form1 = new FormData();
    form1.append("file", new Blob([SAMPLE_JPEG_BYTES], { type: "image/jpeg" }), "APRESENTACAO_JAPASTEL.jpeg");
    const upRes = await fetch(`${baseUrl}/api/files/upload/artwork`, {
      method: "POST",
      headers: authDesigner.authOnly,
      body: form1,
    });
    assert.equal(upRes.status, 201);
    const uploadedArt1 = await upRes.json();

    const resCreateArt = await fetch(`${baseUrl}/api/design/${createdQ.id}/artworks`, {
      method: "POST",
      headers: authDesigner.headers,
      body: JSON.stringify({
        code: "Arte 01",
        name: "Preto e Dourado",
        colorHint: "Preto/dourado",
        files: [
          {
            fileRole: "PRODUCTION",
            viewLabel: "Arte 01",
            fileName: uploadedArt1.fileName,
            originalName: "APRESENTACAO_JAPASTEL.jpeg",
            fileExtension: "JPEG",
            fileSize: SAMPLE_JPEG_BYTES.length,
            fileUrl: uploadedArt1.fileUrl,
          },
        ],
        sendForApproval: true,
      }),
    });
    assert.equal(resCreateArt.status, 201);
    const createdArt = await resCreateArt.json();
    const artId = createdArt.id;
    const artV1Id = createdArt.versions[0].id;

    // 3. Cliente aprova Arte 01, vendedor monta grupos de produção e converte em OP
    const resApproveArt = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/client-approval`, {
      method: "POST",
      headers: authSellerA.headers,
      body: JSON.stringify({
        approvedByPerson: "Paula",
        feedbackNotes: "Artes conferidas junto ao cliente.",
        approvedArtworks: [{ artworkId: artId, versionId: artV1Id }],
      }),
    });
    assert.equal(resApproveArt.status, 200);

    const reqId = createdQ.modelRequirements[0].id;
    const resGroups = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/production-groups`, {
      method: "PUT",
      headers: authSellerA.headers,
      body: JSON.stringify({
        groups: [
          {
            modelRequirementId: reqId,
            catalogProductId: activeProd.id,
            productModel: activeProd.name,
            colorName: "Preto/dourado",
            artworkId: artId,
            fabricType: "Dry Fit Tradicional",
            collarType: "Gola Careca",
            printPosition: "Frente e Costas",
            grade: [
              { gender: "FEMININO", size: "P", quantity: 6 },
              { gender: "INFANTIL", size: "2ANOS", quantity: 4 },
            ],
          },
        ],
      }),
    });
    assert.equal(resGroups.status, 200);

    const resConv = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/convert-to-op`, {
      method: "POST",
      headers: authSellerA.headers,
      body: JSON.stringify({
        promisedDeliveryDate: "2026-12-25T00:00:00.000Z",
        technicalNotes: "Pedido repetição",
      }),
    });
    assert.equal(resConv.status, 201);
    const convBody = await resConv.json();
    const opId = convBody.productionOrder.id;

    // =========================================================================
    // VALIDAÇÃO 1: PRÉVIA DA ARTE APROVADA APARECE NA FICHA DE IMPRESSÃO MESMO SENDO JPEG EM PRODUCTION
    // =========================================================================
    const resPrint1 = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=true`,
      { headers: authSellerA.authOnly }
    );
    assert.equal(resPrint1.status, 200);
    const print1 = await resPrint1.json();
    assert.equal(
      print1.printSheet.order.approvedArtworkUrl,
      uploadedArt1.fileUrl,
      "approvedArtworkUrl deve resolver imagem JPEG mesmo salva com fileRole=PRODUCTION"
    );
    assert.equal(print1.printSheet.flatGroups.length, 1);
    assert.equal(
      print1.printSheet.flatGroups[0].primaryPreviewUrl,
      uploadedArt1.fileUrl,
      "Grupo na ficha impressa deve trazer primaryPreviewUrl preenchido (nunca Sem prévia)"
    );
    assert.equal(
      print1.printSheet.flatGroups[0].previewFiles.length,
      1,
      "Grupo na ficha impressa deve listar o arquivo de imagem em previewFiles"
    );
    assert.equal(print1.printSheet.flatGroups[0].previewFiles[0].fileUrl, uploadedArt1.fileUrl);

    // Conferir que o arquivo de prévia realmente carrega via HTTP 200 autenticado (inline=1)
    const imgRes = await fetch(`${baseUrl}${uploadedArt1.fileUrl}?inline=1`, {
      headers: authSellerA.authOnly,
    });
    assert.equal(imgRes.status, 200, "Imagem de prévia deve ser servida com HTTP 200 para o vendedor");
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.equal(imgBuf.length, SAMPLE_JPEG_BYTES.length);
    console.log("✔ [BUG 1 VALIDADO] Prévia da arte aprovada (.jpeg salvo como PRODUCTION) aparece na ficha de impressão e carrega via HTTP 200.");

    // =========================================================================
    // VALIDAÇÃO 2: BLOQUEIO ENQUANTO NO SAC -> LIBERAÇÃO AO RETORNAR DO SAC -> REENVIO -> RELOCK
    // =========================================================================
    // 2.1 Enquanto está em conferência no SAC (PENDING_REVIEW), Vendedor continua bloqueado
    const resBlockedWhileSac = await fetch(`${baseUrl}/api/quotations/${createdQ.id}`, {
      method: "PUT",
      headers: authSellerA.headers,
      body: JSON.stringify({ observations: "Tentativa indevida enquanto no SAC" }),
    });
    assert.equal(resBlockedWhileSac.status, 403, "Enquanto em PENDING_REVIEW no SAC, vendedor deve permanecer bloqueado");

    const resBlockedGroupsWhileSac = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/production-groups`, {
      method: "PUT",
      headers: authSellerA.headers,
      body: JSON.stringify({ groups: [] }),
    });
    assert.equal(resBlockedGroupsWhileSac.status, 403, "Grupos bloqueados para vendedor enquanto OP está no SAC");

    // 2.2 SAC Interno reprova/devolve OP para Vendas
    const resSacReject = await fetch(`${baseUrl}/api/sac/${opId}/reject`, {
      method: "POST",
      headers: authSac.headers,
      body: JSON.stringify({
        pin: "1234",
        reason: "Ajustar cor da gola e adicionar personalização na peça P",
      }),
    });
    assert.equal(resSacReject.status, 200);

    // 2.3 GET /api/quotations e GET /api/quotations/:id expõem sacApprovalStatus=REJECTED, motivo e lote em VENDAS
    const resListA = await fetch(`${baseUrl}/api/quotations`, { headers: authSellerA.authOnly });
    assert.equal(resListA.status, 200);
    const listA = await resListA.json();
    const foundQ = listA.find((q: any) => q.id === createdQ.id);
    assert.ok(foundQ, "Cotação devolvida deve aparecer na listagem do vendedor");
    assert.equal(foundQ.productionOrder?.sacApprovalStatus, "REJECTED");
    assert.equal(
      foundQ.productionOrder?.sacRejectionReason,
      "Ajustar cor da gola e adicionar personalização na peça P"
    );
    assert.equal(foundQ.productionOrder?.batches?.[0]?.currentSector?.code, "VENDAS");

    // 2.4 Isolamento mantido mesmo após retorno do SAC: outro vendedor e operador de Costura continuam bloqueados (403)
    assert.equal(
      (
        await fetch(`${baseUrl}/api/quotations/${createdQ.id}`, {
          method: "PUT",
          headers: authSellerB.headers,
          body: JSON.stringify({ observations: "Ataque vendedor B" }),
        })
      ).status,
      403,
      "Outro vendedor não pode editar ficha devolvida pelo SAC"
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/quotations/${createdQ.id}`, {
          method: "PUT",
          headers: authCostura.headers,
          body: JSON.stringify({ observations: "Ataque costura" }),
        })
      ).status,
      403,
      "Operador de Costura não pode editar ficha devolvida ao comercial"
    );

    // 2.5 Vendedor A (dono) EDITA a ficha (dados gerais) e preserva vínculos dos grupos!
    const resEditReturned = await fetch(`${baseUrl}/api/quotations/${createdQ.id}`, {
      method: "PUT",
      headers: authSellerA.headers,
      body: JSON.stringify({
        teamName: "JAPASTEL AJUSTADO",
        observations: "Gola ajustada conforme solicitação do SAC Interno",
      }),
    });
    assert.equal(resEditReturned.status, 200, "Vendedor dono deve conseguir editar ficha devolvida pelo SAC");
    const editedQ = await resEditReturned.json();
    assert.equal(editedQ.teamName, "JAPASTEL AJUSTADO");
    assert.equal(editedQ.productionGroups.length, 1, "Grupos de produção devem permanecer intactos");

    // 2.6 Vendedor A (dono) EDITA os grupos de produção (gola + personalização "07")!
    const resEditGroupsReturned = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/production-groups`, {
      method: "PUT",
      headers: authSellerA.headers,
      body: JSON.stringify({
        groups: [
          {
            modelRequirementId: reqId,
            catalogProductId: activeProd.id,
            productModel: activeProd.name,
            colorName: "Preto/dourado",
            artworkId: artId,
            fabricType: "Dry Fit Tradicional",
            collarType: "Gola V",
            printPosition: "Frente e Costas",
            grade: [
              {
                gender: "FEMININO",
                size: "P",
                quantity: 6,
                pieces: [
                  { customName: "PAULA", customNumber: "07" },
                  { customName: "", customNumber: "" },
                  { customName: "", customNumber: "" },
                  { customName: "", customNumber: "" },
                  { customName: "", customNumber: "" },
                  { customName: "", customNumber: "" },
                ],
              },
              { gender: "INFANTIL", size: "2ANOS", quantity: 4 },
            ],
          },
        ],
      }),
    });
    assert.equal(resEditGroupsReturned.status, 200, "Vendedor dono deve conseguir editar grupos na ficha devolvida pelo SAC");

    // 2.7 Fluxo de revisão de arte também funciona após retorno do SAC (mantendo vínculo da OP)
    const form2 = new FormData();
    form2.append("file", new Blob([SAMPLE_JPEG_BYTES], { type: "image/jpeg" }), "APRESENTACAO_JAPASTEL_V2.jpeg");
    const upRes2 = await fetch(`${baseUrl}/api/files/upload/artwork`, {
      method: "POST",
      headers: authDesigner.authOnly,
      body: form2,
    });
    assert.equal(upRes2.status, 201);
    const uploadedArt2 = await upRes2.json();

    const resArtV2 = await fetch(`${baseUrl}/api/design/${createdQ.id}/artworks/${artId}/versions`, {
      method: "POST",
      headers: authDesigner.headers,
      body: JSON.stringify({
        changeNotes: "Ajuste v2 solicitado no retorno do SAC",
        files: [
          {
            fileRole: "PREVIEW",
            viewLabel: "Frente",
            fileName: uploadedArt2.fileName,
            originalName: "APRESENTACAO_JAPASTEL_V2.jpeg",
            fileExtension: "JPEG",
            fileSize: SAMPLE_JPEG_BYTES.length,
            fileUrl: uploadedArt2.fileUrl,
          },
        ],
      }),
    });
    assert.equal(resArtV2.status, 201, "Designer deve conseguir subir v2 quando OP foi devolvida pelo SAC");
    const artAfterV2 = await resArtV2.json();
    const artV2Id = artAfterV2.versions[0].id;

    const resApproveV2 = await fetch(`${baseUrl}/api/quotations/${createdQ.id}/client-approval`, {
      method: "POST",
      headers: authSellerA.headers,
      body: JSON.stringify({
        approvedByPerson: "Paula",
        feedbackNotes: "Versão v2 aprovada após retorno do SAC",
        approvedArtworks: [{ artworkId: artId, versionId: artV2Id }],
      }),
    });
    assert.equal(resApproveV2.status, 200, "Vendedor deve conseguir aprovar v2 enquanto OP está devolvida pelo SAC");

    // 2.8 Vendedor A reenvia OP corrigida ao SAC Interno
    const resResubmit = await fetch(`${baseUrl}/api/sac/${opId}/resubmit`, {
      method: "POST",
      headers: authSellerA.headers,
      body: JSON.stringify({
        correctionNotes: "Gola alterada para Gola V, personalização PAULA 07 incluída e arte v2 aprovada.",
      }),
    });
    assert.equal(resResubmit.status, 200, "Vendedor deve conseguir reenviar OP corrigida ao SAC");

    // 2.9 Imediatamente após o reenvio ao SAC, bloqueio de edição volta a vigorar para o vendedor!
    const resRelocked = await fetch(`${baseUrl}/api/quotations/${createdQ.id}`, {
      method: "PUT",
      headers: authSellerA.headers,
      body: JSON.stringify({ observations: "Tentativa após reenvio ao SAC" }),
    });
    assert.equal(resRelocked.status, 403, "Após reenvio ao SAC, vendedor deve voltar a ser bloqueado");

    // 2.10 SAC encontra a OP na fila, aprova e a ficha impressa mostra PEDIDO APROVADO + gola V + PAULA 07 + prévia!
    const resSacQueue = await fetch(`${baseUrl}/api/sac/queue`, { headers: authSac.authOnly });
    assert.equal(resSacQueue.status, 200);
    const sacQueue = await resSacQueue.json();
    assert.ok(sacQueue.some((o: any) => o.id === opId), "OP reenviada deve voltar para a fila do SAC Interno");

    const resSacApprove = await fetch(`${baseUrl}/api/sac/${opId}/approve`, {
      method: "POST",
      headers: authSac.headers,
      body: JSON.stringify({ pin: "1234", notes: "Conferido após correções do comercial" }),
    });
    assert.equal(resSacApprove.status, 200);

    const resPrintFinal = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=true`,
      { headers: authSellerA.authOnly }
    );
    assert.equal(resPrintFinal.status, 200);
    const printFinal = await resPrintFinal.json();
    assert.equal(printFinal.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(printFinal.printSheet.orderInfo.teamName, "JAPASTEL AJUSTADO");
    assert.equal(printFinal.printSheet.flatGroups[0].collarName, "Gola V");
    assert.ok(printFinal.printSheet.flatGroups[0].primaryPreviewUrl, "Prévia da arte v2 deve estar presente");
    assert.ok(
      printFinal.printSheet.flatGroups[0].personalizations.some(
        (p: any) => p.customName === "PAULA" && p.customNumber === "07"
      ),
      "Personalização PAULA 07 editada após retorno do SAC deve constar na ficha final"
    );

    console.log("✔ [BUG 2 VALIDADO] Retorno do SAC libera edição completa (ficha, grupos, artes), mantém isolamento, permite reenvio e reativa bloqueio no SAC!");
    console.log("\n=== SUCESSO TOTAL: REGRESSÃO DE PRÉVIA E RETORNO DO SAC 100% APROVADA ===\n");
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("❌ ERRO NO TESTE DE REGRESSÃO:", err);
  process.exit(1);
});
