import assert from "node:assert/strict";
import { server } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword, hashPin } from "../src/utils/security.js";
import { ensureUploadDirectoriesExist } from "../src/utils/storageConfig.js";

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
  assert.equal(res.status, 200, `Login falhou para ${email}: ${JSON.stringify(data)}`);
  return data.token as string;
}

function authHeaders(token: string, launchId: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "X-PCP-Launch-Id": launchId,
  };
}

function makeSamplePngBuffer(): Buffer {
  return Buffer.from([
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
}

function makeSamplePdfBuffer(): Buffer {
  return Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
}

function makeSampleCdrBuffer(): Buffer {
  // ZIP PK\x03\x04 magic bytes (CorelDRAW X4+)
  return Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

function makeSamplePsdBuffer(): Buffer {
  return Buffer.from([0x38, 0x42, 0x50, 0x53, 0x00, 0x01, 0x00, 0x00]);
}

function makeSampleAiBuffer(): Buffer {
  return Buffer.from("%!PS-Adobe-3.0\n%%EOF\n");
}

async function uploadFile(
  baseUrl: string,
  token: string,
  launchId: string,
  category: "references" | "artwork",
  fileName: string,
  content: Buffer,
  mimeType: string
) {
  const form = new FormData();
  form.append("file", new Blob([content], { type: mimeType }), fileName);
  const res = await fetch(`${baseUrl}/api/files/upload/${category}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-PCP-Launch-Id": launchId,
    },
    body: form,
  });
  const data = await res.json();
  assert.equal(res.status, 201, `Upload ${fileName} falhou: ${JSON.stringify(data)}`);
  return data;
}

async function run() {
  ensureUploadDirectoriesExist();

  await new Promise<void>((resolve) => {
    if (server.listening) return resolve();
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const baseUrl = getBaseUrl();
  console.log(`\n=== TESTE MULTI-ARTE, PRÉ-VENDA SIMPLIFICADA, GRUPOS DE PRODUÇÃO E FICHA A4 ===`);
  console.log(`Servidor de teste ativo em ${baseUrl}`);

  const tag = Date.now().toString().slice(-6);
  const pwdHash = await hashPassword("SenhaMultiArt123@");
  const pinHash = await hashPin("1234");
  const sectors = await prisma.sector.findMany();
  const byCode = new Map(sectors.map((s) => [s.code, s]));
  const secPreVenda = byCode.get("PRE_VENDA")!;
  const secDesign = byCode.get("ARTE_FINAL") || byCode.get("DESIGN");
  const secSac = byCode.get("SAC_INTERNO")!;

  const sellerUser = await prisma.user.create({
    data: {
      name: `Vendedor MultiArt ${tag}`,
      email: `vendedor.ma.${tag}@labella.test`,
      passwordHash: pwdHash,
      role: "VENDEDOR",
      sectorId: secPreVenda?.id || null,
      userSectors: secPreVenda ? { create: [{ sectorId: secPreVenda.id }] } : undefined,
    },
  });
  const designerUser = await prisma.user.create({
    data: {
      name: `Designer MultiArt ${tag}`,
      email: `designer.ma.${tag}@labella.test`,
      passwordHash: pwdHash,
      role: "DESIGNER",
      sectorId: secDesign?.id || null,
      userSectors: secDesign ? { create: [{ sectorId: secDesign.id }] } : undefined,
    },
  });
  const sacUser = await prisma.user.create({
    data: {
      name: `SAC MultiArt ${tag}`,
      email: `sac.ma.${tag}@labella.test`,
      passwordHash: pwdHash,
      signaturePinHash: pinHash,
      role: "OPERADOR",
      sectorId: secSac?.id || null,
      userSectors: secSac ? { create: [{ sectorId: secSac.id }] } : undefined,
    },
  });
  const adminUser = await prisma.user.create({
    data: {
      name: `Admin MultiArt ${tag}`,
      email: `admin.ma.${tag}@labella.test`,
      passwordHash: pwdHash,
      signaturePinHash: pinHash,
      role: "ADMIN",
    },
  });

  const sellerLaunch = `launch_multiart_seller_${tag}`;
  const designerLaunch = `launch_multiart_designer_${tag}`;
  const sacLaunch = `launch_multiart_sac_${tag}`;
  const adminLaunch = `launch_multiart_admin_${tag}`;

  const sellerToken = await login(baseUrl, sellerUser.email, "SenhaMultiArt123@", sellerLaunch);
  const designerToken = await login(baseUrl, designerUser.email, "SenhaMultiArt123@", designerLaunch);
  const sacToken = await login(baseUrl, sacUser.email, "SenhaMultiArt123@", sacLaunch);
  const adminToken = await login(baseUrl, adminUser.email, "SenhaMultiArt123@", adminLaunch);

  const catalogProducts = await prisma.catalogProduct.findMany({ where: { isActive: true } });
  assert.ok(catalogProducts.length >= 3, "Catálogo deve possuir ao menos 3 produtos ativos.");
  const prodCamisa = catalogProducts.find((p) => p.code === "CAMISA_PRIME") || catalogProducts[0];
  const prodRegata =
    catalogProducts.find((p) => p.code === "REGATA_CONFORT" && p.id !== prodCamisa.id) ||
    catalogProducts.find((p) => p.id !== prodCamisa.id)!;
  const prodCalcao =
    catalogProducts.find((p) => p.code === "CALCAO_JOGO" && p.id !== prodCamisa.id && p.id !== prodRegata.id) ||
    catalogProducts.find((p) => p.id !== prodCamisa.id && p.id !== prodRegata.id)!;

  // =========================================================================
  // 1. PRÉ-VENDA SIMPLIFICADA SEM GRADE + REGRA DE PIN < 10 PEÇAS
  // =========================================================================
  console.log("[1/7] Validando Pré-Venda simplificada e PIN abaixo de 10 peças...");

  const pinBlockedRes = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: {
        companyName: "Clube Pin Teste",
        contactName: "Carlos",
        phone: "(11) 98888-1111",
      },
      teamName: "Time 7 Peças",
      briefingText: "Pedido pequeno de teste",
      modelRequirements: [
        {
          catalogProductId: prodCamisa.id,
          productModel: prodCamisa.name,
          negotiatedQuantity: 7,
        },
      ],
    }),
  });
  assert.equal(pinBlockedRes.status, 400, "Pré-venda simplificada com 7 peças sem PIN deve ser bloqueada.");

  const pinAllowedRes = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: {
        companyName: "Clube Pin Teste",
        contactName: "Carlos",
        phone: "(11) 98888-1111",
      },
      teamName: "Time 7 Peças Autorizado",
      briefingText: "Pedido pequeno autorizado por PIN",
      managerPin: "1234",
      modelRequirements: [
        {
          catalogProductId: prodCamisa.id,
          productModel: prodCamisa.name,
          negotiatedQuantity: 7,
        },
      ],
    }),
  });
  const pinAllowedData = await pinAllowedRes.json();
  assert.equal(pinAllowedRes.status, 201, `Criação simplificada <10 com PIN falhou: ${JSON.stringify(pinAllowedData)}`);
  assert.equal(pinAllowedData.totalQuantity, 7);
  assert.equal(Number(pinAllowedData.budgetAmount), Number((7 * prodCamisa.basePrice).toFixed(2)));
  assert.equal(pinAllowedData.items.length, 0, "Deve salvar sem exigir grade/nomes/números.");

  // Criar ficha de referência completa com 3 MODELAGENS (40 peças total) + anexo de referência
  const refUpload = await uploadFile(
    baseUrl,
    sellerToken,
    sellerLaunch,
    "references",
    "referencia-escudo.png",
    makeSamplePngBuffer(),
    "image/png"
  );

  const createMainRes = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: {
        companyName: "Atlética Engenharia Federal",
        contactName: "Marcos Oliveira",
        phone: "(11) 97777-2026",
        email: "marcos@atleticaeng.com.br",
      },
      teamName: "Copa Interatléticas 2026 — 3 Modelagens & 8 Artes",
      briefingText: "Pedido com 3 modelagens (Camisa Prime em duas cores, Regata Esportiva e Calção Pro) e 8 artes distintas.",
      observations: "Separar conferência por cor e arte na expedição.",
      modelRequirements: [
        {
          catalogProductId: prodCamisa.id,
          productModel: prodCamisa.name,
          negotiatedQuantity: 20,
        },
        {
          catalogProductId: prodRegata.id,
          productModel: prodRegata.name,
          negotiatedQuantity: 12,
        },
        {
          catalogProductId: prodCalcao.id,
          productModel: prodCalcao.name,
          negotiatedQuantity: 8,
        },
      ],
      attachments: [
        {
          fileName: refUpload.fileName,
          originalName: refUpload.originalName,
          fileType: "REFERENCE",
          fileUrl: refUpload.fileUrl,
          fileSize: refUpload.fileSize,
        },
      ],
    }),
  });
  const mainQuotation = await createMainRes.json();
  assert.equal(createMainRes.status, 201, `Criação simplificada principal falhou: ${JSON.stringify(mainQuotation)}`);
  assert.equal(mainQuotation.totalQuantity, 40);
  const expectedMainBudget = Number(
    (20 * prodCamisa.basePrice + 12 * prodRegata.basePrice + 8 * prodCalcao.basePrice).toFixed(2)
  );
  assert.equal(Number(mainQuotation.budgetAmount), expectedMainBudget);
  assert.equal(mainQuotation.modelRequirements.length, 3);
  assert.equal(mainQuotation.items.length, 0);

  const reqCamisa = mainQuotation.modelRequirements[0];
  const reqRegata = mainQuotation.modelRequirements[1];
  const reqCalcao = mainQuotation.modelRequirements[2];

  // =========================================================================
  // 2. ACEITE COMERCIAL + SOLICITAÇÃO DE ARTE NA MESMA FICHA
  // =========================================================================
  console.log("[2/7] Registrando aceite comercial e solicitando arte na mesma ficha...");

  const acceptRes = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/accept-and-request-art`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      desiredDeadline: "2026-12-28T12:00:00.000Z",
      acceptedBy: "Marcos Oliveira (Presidente)",
      notes: "Termos e data de entrega aprovados via WhatsApp.",
      requestArt: true,
    }),
  });
  const acceptData = await acceptRes.json();
  assert.equal(acceptRes.status, 200, `Aceite comercial falhou: ${JSON.stringify(acceptData)}`);
  assert.equal(acceptData.quotation.commercialTermsAccepted, true);
  assert.equal(acceptData.quotation.status, "SOLICITACAO_ARTE");

  // =========================================================================
  // 3. ARTE-FINALISTA ENVIA 8 ARTES COM MÚLTIPLOS ARQUIVOS (PNG, PDF, CDR, PSD, AI) E VERSÕES
  // =========================================================================
  console.log("[3/7] Arte-finalista assumindo e cadastrando 8 artes com prévias e arquivos de produção...");

  const claimRes = await fetch(`${baseUrl}/api/design/${mainQuotation.id}/claim`, {
    method: "POST",
    headers: authHeaders(designerToken, designerLaunch),
  });
  assert.equal(claimRes.status, 200);

  const artDefs = [
    { code: "Arte 01", name: "Arte 01 — Azul-marinho Titular", colorHint: "Azul-marinho", ext: "cdr", buf: makeSampleCdrBuffer(), mime: "application/octet-stream" },
    { code: "Arte 02", name: "Arte 02 — Azul-marinho Goleiro", colorHint: "Azul-marinho", ext: "pdf", buf: makeSamplePdfBuffer(), mime: "application/pdf" },
    { code: "Arte 03", name: "Arte 03 — Azul-marinho Capitão", colorHint: "Azul-marinho", ext: "psd", buf: makeSamplePsdBuffer(), mime: "application/octet-stream" },
    { code: "Arte 04", name: "Arte 04 — Preta Reserva", colorHint: "Preta", ext: "ai", buf: makeSampleAiBuffer(), mime: "application/postscript" },
    { code: "Arte 05", name: "Arte 05 — Preta Comissão Técnica", colorHint: "Preta", ext: "cdr", buf: makeSampleCdrBuffer(), mime: "application/octet-stream" },
    { code: "Arte 06", name: "Arte 06 — Branca Basquete", colorHint: "Branca", ext: "pdf", buf: makeSamplePdfBuffer(), mime: "application/pdf" },
    { code: "Arte 07", name: "Arte 07 — Vermelha Torcida", colorHint: "Vermelha", ext: "ai", buf: makeSampleAiBuffer(), mime: "application/postscript" },
    { code: "Arte 08", name: "Arte 08 — Azul-marinho Calção", colorHint: "Azul-marinho", ext: "psd", buf: makeSamplePsdBuffer(), mime: "application/octet-stream" },
  ];

  const createdArts: any[] = [];
  for (let i = 0; i < artDefs.length; i++) {
    const def = artDefs[i];
    const upFrente = await uploadFile(
      baseUrl,
      designerToken,
      designerLaunch,
      "artwork",
      `arte-${i + 1}-frente.png`,
      makeSamplePngBuffer(),
      "image/png"
    );
    const upCostas = await uploadFile(
      baseUrl,
      designerToken,
      designerLaunch,
      "artwork",
      `arte-${i + 1}-costas.png`,
      makeSamplePngBuffer(),
      "image/png"
    );
    const upProd = await uploadFile(
      baseUrl,
      designerToken,
      designerLaunch,
      "artwork",
      `arte-${i + 1}-producao.${def.ext}`,
      def.buf,
      def.mime
    );

    const artRes = await fetch(`${baseUrl}/api/design/${mainQuotation.id}/artworks`, {
      method: "POST",
      headers: authHeaders(designerToken, designerLaunch),
      body: JSON.stringify({
        code: def.code,
        name: def.name,
        colorHint: def.colorHint,
        changeNotes: `Frente, costas e arquivo ${def.ext.toUpperCase()} da ${def.code}.`,
        files: [
          { fileRole: "PREVIEW", viewLabel: "Frente", fileName: upFrente.fileName, originalName: upFrente.originalName, fileExtension: "PNG", fileSize: upFrente.fileSize, fileUrl: upFrente.fileUrl },
          { fileRole: "PREVIEW", viewLabel: "Costas", fileName: upCostas.fileName, originalName: upCostas.originalName, fileExtension: "PNG", fileSize: upCostas.fileSize, fileUrl: upCostas.fileUrl },
          { fileRole: "PRODUCTION", viewLabel: `Arquivo ${def.ext.toUpperCase()}`, fileName: upProd.fileName, originalName: upProd.originalName, fileExtension: def.ext.toUpperCase(), fileSize: upProd.fileSize, fileUrl: upProd.fileUrl },
        ],
        sendForApproval: false,
      }),
    });
    const artData = await artRes.json();
    assert.equal(artRes.status, 201, `Erro criando ${def.code}: ${JSON.stringify(artData)}`);
    assert.equal(artData.versions[0].files.length, 3, "Frente, Costas e arquivo de produção devem ficar juntos na mesma arte.");
    createdArts.push(artData);
  }

  // Testar nova versão (v2) da Arte 03 preservando histórico v1 e download individual!
  const upArt3v2 = await uploadFile(baseUrl, designerToken, designerLaunch, "artwork", "arte-3-v2-frente.png", makeSamplePngBuffer(), "image/png");
  const v2Res = await fetch(`${baseUrl}/api/design/${mainQuotation.id}/artworks/${createdArts[2].id}/versions`, {
    method: "POST",
    headers: authHeaders(designerToken, designerLaunch),
    body: JSON.stringify({
      changeNotes: "Ajuste do brasão central na Arte 03 (v2).",
      files: [
        { fileRole: "PREVIEW", viewLabel: "Frente", fileName: upArt3v2.fileName, originalName: upArt3v2.originalName, fileExtension: "PNG", fileSize: upArt3v2.fileSize, fileUrl: upArt3v2.fileUrl },
      ],
    }),
  });
  const art3Updated = await v2Res.json();
  assert.equal(v2Res.status, 201);
  assert.equal(art3Updated.currentVersionNumber, 2);
  assert.equal(art3Updated.versions.length, 2, "Histórico de versões v1 e v2 deve ser preservado.");
  createdArts[2] = art3Updated;

  // Testar download individual autenticado pelo vendedor de um arquivo CDR da Arte 01
  const art1CdrUrl = createdArts[0].versions[0].files.find((f: any) => f.fileExtension === "CDR").fileUrl;
  const dlRes = await fetch(`${baseUrl}${art1CdrUrl}`, {
    headers: { Authorization: `Bearer ${sellerToken}`, "X-PCP-Launch-Id": sellerLaunch },
  });
  assert.equal(dlRes.status, 200, "Vendedor dono da ficha deve conseguir baixar arquivo CDR individualmente.");

  // Encaminhar todas as 8 artes para aprovação do cliente
  const submitAllRes = await fetch(`${baseUrl}/api/design/${mainQuotation.id}/submit-for-approval`, {
    method: "POST",
    headers: authHeaders(designerToken, designerLaunch),
    body: JSON.stringify({ notes: "Todas as 8 artes prontas para revisão lado a lado." }),
  });
  assert.equal(submitAllRes.status, 200);

  // =========================================================================
  // 4. APROVAÇÃO LADO A LADO + AJUSTE PARCIAL SEM PERDER APROVADAS
  // =========================================================================
  console.log("[4/7] Testando aprovação múltipla lado a lado e ajuste parcial preservando aprovadas...");

  const art3V2Id = createdArts[2].versions.find((v: any) => v.versionNumber === 2).id;
  const partialApproveRes = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/client-approval`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      approvedByPerson: "Marcos Oliveira",
      feedbackNotes: "Artes 01 a 07 aprovadas; ajustar apenas detalhe da lateral na Arte 08.",
      approvedArtworks: createdArts.slice(0, 7).map((a, idx) => ({
        artworkId: a.id,
        versionId: idx === 2 ? art3V2Id : a.versions[0].id,
      })),
      revisionArtworks: [{ artworkId: createdArts[7].id, notes: "Aumentar contraste da faixa branca lateral." }],
    }),
  });
  const partialData = await partialApproveRes.json();
  assert.equal(partialApproveRes.status, 200, `Aprovação parcial falhou: ${JSON.stringify(partialData)}`);
  assert.equal(partialData.quotation.status, "ARTE_EM_ALTERACAO");
  assert.equal(partialData.quotation.isArtworkApproved, true, "Aprovações já registradas devem permanecer válidas.");

  const art3AfterPartial = partialData.quotation.artworks.find((a: any) => a.id === createdArts[2].id);
  const art8AfterPartial = partialData.quotation.artworks.find((a: any) => a.id === createdArts[7].id);
  assert.equal(art3AfterPartial.status, "APPROVED");
  assert.equal(art3AfterPartial.approvedVersionNumber, 2, "Versão exata v2 da Arte 03 deve ficar registrada.");
  assert.equal(art8AfterPartial.status, "REVISION_REQUESTED");

  // Designer sobe v2 da Arte 08 e envia para aprovação -> vendedor aprova Arte 08 v2 mantendo Artes 01..07 intactas!
  const upArt8v2 = await uploadFile(baseUrl, designerToken, designerLaunch, "artwork", "arte-8-v2-frente.png", makeSamplePngBuffer(), "image/png");
  const art8v2Res = await fetch(`${baseUrl}/api/design/${mainQuotation.id}/artworks/${createdArts[7].id}/versions`, {
    method: "POST",
    headers: authHeaders(designerToken, designerLaunch),
    body: JSON.stringify({
      changeNotes: "Contraste ajustado na faixa lateral da Arte 08 (v2).",
      files: [{ fileRole: "PREVIEW", viewLabel: "Frente", fileName: upArt8v2.fileName, originalName: upArt8v2.originalName, fileExtension: "PNG", fileSize: upArt8v2.fileSize, fileUrl: upArt8v2.fileUrl }],
      sendForApproval: true,
    }),
  });
  const art8v2Data = await art8v2Res.json();
  assert.equal(art8v2Res.status, 201);
  createdArts[7] = art8v2Data;

  const finalApproveRes = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/client-approval`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      approvedByPerson: "Marcos Oliveira",
      feedbackNotes: "Arte 08 v2 aprovada! Todas as 8 artes fechadas.",
      approvedArtworks: [{ artworkId: createdArts[7].id, versionId: art8v2Data.versions[0].id }],
    }),
  });
  const finalApproveData = await finalApproveRes.json();
  assert.equal(finalApproveRes.status, 200);
  assert.equal(finalApproveData.quotation.status, "ORCAMENTO_APROVADO");
  assert.equal(finalApproveData.quotation.artworks.filter((a: any) => a.status === "APPROVED").length, 8);

  // =========================================================================
  // 5. GRUPOS DE PRODUÇÃO + CONTROLE DE SALDO + VALIDAÇÃO PRÉ-OP
  // =========================================================================
  console.log("[5/7] Testando bloqueio de saldo divergente e salvamento dos 8 grupos de produção...");

  // Bloqueio: tentar converter sem grupos montados
  const convBeforeGroups = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/convert-to-op`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({ promisedDeliveryDate: "2026-12-28T12:00:00.000Z" }),
  });
  assert.equal(convBeforeGroups.status, 400, "Não deve converter em OP antes de montar grupos de produção.");

  // Salvar grupos INCOMPLETOS primeiro para testar controle de saldo e bloqueio na conversão
  const incompleteGroupsRes = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/production-groups`, {
    method: "PUT",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      groups: [
        {
          modelRequirementId: reqCamisa.id,
          productModel: "Camisa Prime Dry Fit",
          isCustomModel: true,
          colorName: "Azul-marinho",
          artworkId: createdArts[0].id,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola V",
          printPosition: "Frente e Costas",
          grade: [{ gender: "MASCULINO", size: "G", quantity: 5 }],
        },
      ],
    }),
  });
  const incompleteGroupsData = await incompleteGroupsRes.json();
  assert.equal(incompleteGroupsRes.status, 200);
  assert.equal(incompleteGroupsData.modelBalances.allBalanced, false);
  assert.equal(incompleteGroupsData.modelBalances.entries[0].remainingQuantity, 15, "Saldo restante da Camisa Prime deve ser 15.");

  const convUnbalanced = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/convert-to-op`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({ promisedDeliveryDate: "2026-12-28T12:00:00.000Z" }),
  });
  assert.equal(convUnbalanced.status, 400, "Conversão deve ser bloqueada enquanto houver saldo pendente.");

  // Montar os 8 GRUPOS DE PRODUÇÃO exatos cobrindo 3 modelagens (20 + 12 + 8 = 40 peças) e todas as 8 artes!
  // Inclui: Camisa Prime em Azul-marinho (Arte 01, Arte 02, Arte 03 com RAFAEL 07) E Preta (Arte 04, Arte 05) separadas!
  // Inclui personalizações: só nome, só número, ambos ("RAFAEL" / "07"), e nenhum; Frente e Costas contando 1 única vez!
  const fullGroupsPayload = [
    // Modelagem 1: Camisa Prime Dry Fit (20 pcs = 5 + 3 + 4 + 4 + 4)
    {
      modelRequirementId: reqCamisa.id,
      productModel: "Camisa Prime Dry Fit",
      isCustomModel: true,
      colorName: "Azul-marinho",
      artworkId: createdArts[0].id, // Arte 01
      fabricType: "Dry Fit Colmeia",
      collarType: "Gola Careca",
      printPosition: "Frente e Costas",
      observations: "Escudo sublimado peito esquerdo",
      grade: [
        { gender: "MASCULINO", size: "M", quantity: 3, pieces: [{ customName: "LUCAS", customNumber: "04" }, { customName: "PEDRO", customNumber: null }, { customName: null, customNumber: "09" }] },
        { gender: "MASCULINO", size: "G", quantity: 2 },
      ],
    },
    {
      modelRequirementId: reqCamisa.id,
      productModel: "Camisa Prime Dry Fit",
      isCustomModel: true,
      colorName: "Azul-marinho",
      artworkId: createdArts[1].id, // Arte 02
      fabricType: "Dry Fit Colmeia",
      collarType: "Gola V",
      printPosition: "Frente e Costas",
      grade: [
        { gender: "MASCULINO", size: "GG", quantity: 3, pieces: [{ customName: "BRUNO", customNumber: "01" }, { customName: "DIEGO", customNumber: "12" }] },
      ],
    },
    {
      modelRequirementId: reqCamisa.id,
      productModel: "Camisa Prime Dry Fit",
      isCustomModel: true,
      colorName: "Azul-marinho",
      artworkId: createdArts[2].id, // Arte 03 v2 — EXEMPLO EXATO DO PROMPT!
      fabricType: "Dry Fit Tradicional",
      collarType: "Gola Careca",
      printPosition: "Frente e Costas",
      optionals: "Escudo TPU 3D (+R$ 15)",
      grade: [
        {
          gender: "MASCULINO",
          size: "G",
          quantity: 2,
          pieces: [
            { customName: "RAFAEL", customNumber: "07" },
            { customName: "THIAGO", customNumber: "10" },
          ],
        },
        { gender: "FEMININO", size: "M", quantity: 2, pieces: [{ customName: "CARLA", customNumber: "08" }] },
      ],
    },
    {
      modelRequirementId: reqCamisa.id,
      productModel: "Camisa Prime Dry Fit",
      isCustomModel: true,
      colorName: "Preta",
      artworkId: createdArts[3].id, // Arte 04
      fabricType: "Dry Fit Tradicional",
      collarType: "Gola V",
      printPosition: "Frente e Costas",
      grade: [
        { gender: "MASCULINO", size: "M", quantity: 2, pieces: [{ customName: "GUSTAVO", customNumber: "11" }] },
        { gender: "MASCULINO", size: "G", quantity: 2, pieces: [{ customName: "ANDRE", customNumber: "05" }] },
      ],
    },
    {
      modelRequirementId: reqCamisa.id,
      productModel: "Camisa Prime Dry Fit",
      isCustomModel: true,
      colorName: "Preta",
      artworkId: createdArts[4].id, // Arte 05 — Camisa Prime Preta separada da Azul-marinho!
      fabricType: "Dry Fit Tradicional",
      collarType: "Gola Polo",
      printPosition: "Frente e Costas",
      grade: [
        { gender: "MASCULINO", size: "GG", quantity: 2, pieces: [{ customName: "PROF. MARCELO", customNumber: null }] },
        { gender: "FEMININO", size: "P", quantity: 2, pieces: [{ customName: "JULIANA", customNumber: "02" }] },
      ],
    },
    // Modelagem 2: Regata Esportiva Pro (12 pcs = 6 + 6)
    {
      modelRequirementId: reqRegata.id,
      productModel: "Regata Esportiva Pro",
      isCustomModel: true,
      colorName: "Branca",
      artworkId: createdArts[5].id, // Arte 06
      fabricType: "Dry Fit Colmeia",
      collarType: "Gola Careca",
      printPosition: "Frente e Costas",
      grade: [
        { gender: "MASCULINO", size: "G", quantity: 3, pieces: [{ customName: "MATHEUS", customNumber: "23" }, { customName: "FELIPE", customNumber: "03" }] },
        { gender: "FEMININO", size: "M", quantity: 3, pieces: [{ customName: "ANA", customNumber: "06" }] },
      ],
    },
    {
      modelRequirementId: reqRegata.id,
      productModel: "Regata Esportiva Pro",
      isCustomModel: true,
      colorName: "Vermelha",
      artworkId: createdArts[6].id, // Arte 07
      fabricType: "Dry Fit Tradicional",
      collarType: "Gola V",
      printPosition: "Frente",
      grade: [
        { gender: "UNISSEX", size: "M", quantity: 4 },
        { gender: "UNISSEX", size: "G", quantity: 2, pieces: [{ customName: "TORCIDA", customNumber: "99" }] },
      ],
    },
    // Modelagem 3: Calção Esportivo Sublimado (8 pcs)
    {
      modelRequirementId: reqCalcao.id,
      productModel: "Calção Esportivo Sublimado",
      isCustomModel: true,
      colorName: "Azul-marinho",
      artworkId: createdArts[7].id, // Arte 08 v2
      fabricType: "Helanca Premium",
      collarType: "Sem Gola (Calção/Short)",
      printPosition: "Perna Direita / Esquerda",
      grade: [
        { gender: "MASCULINO", size: "M", quantity: 4, pieces: [{ customName: null, customNumber: "04" }, { customName: null, customNumber: "07" }] },
        { gender: "MASCULINO", size: "G", quantity: 4, pieces: [{ customName: null, customNumber: "10" }] },
      ],
    },
  ];

  const saveFullGroupsRes = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/production-groups`, {
    method: "PUT",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({ groups: fullGroupsPayload }),
  });
  const savedGroupsData = await saveFullGroupsRes.json();
  assert.equal(saveFullGroupsRes.status, 200, `Falha salvando grupos completos: ${JSON.stringify(savedGroupsData)}`);
  assert.equal(savedGroupsData.modelBalances.allBalanced, true);
  assert.equal(savedGroupsData.modelBalances.totalAllocated, 40, "Peças com frente e costas devem ser contadas 1 única vez (40 total).");
  assert.equal(savedGroupsData.productionGroups.length, 8);
  // 4 peças com Escudo TPU 3D (+R$15 cada = +R$60) sobre base negociada das 3 modelagens do catálogo
  assert.equal(Number(savedGroupsData.budgetAmount), Number((expectedMainBudget + 4 * 15).toFixed(2)));

  // =========================================================================
  // 6. CONVERSÃO EM OP + IMPRESSÃO A4 (ORÇAMENTO -> PEDIDO APROVADO) + IMPRESSÃO POR LOTE
  // =========================================================================
  console.log("[6/7] Convertendo em OP, validando impressão A4 agrupada, SAC e impressão por lote...");

  const convRes = await fetch(`${baseUrl}/api/quotations/${mainQuotation.id}/convert-to-op`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      promisedDeliveryDate: "2026-12-28T12:00:00.000Z",
      technicalNotes: "Conferir alinhamento do Escudo TPU 3D nas camisas Arte 03.",
    }),
  });
  const convData = await convRes.json();
  assert.equal(convRes.status, 201, `Conversão em OP falhou: ${JSON.stringify(convData)}`);
  const opId = convData.productionOrder.id;

  // Antes da revisão do SAC: título deve ser ORÇAMENTO
  const printPreSacRes = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=true`, {
    headers: authHeaders(sellerToken, sellerLaunch),
  });
  const printPreSac = await printPreSacRes.json();
  assert.equal(printPreSacRes.status, 200);
  assert.equal(printPreSac.printSheet.documentTitle, "ORÇAMENTO");
  assert.equal(printPreSac.printSheet.hasStructuredGroups, true);
  assert.equal(printPreSac.printSheet.modelSections.length, 3);
  assert.equal(printPreSac.printSheet.flatGroups.length, 8);
  assert.equal(printPreSac.printSheet.totalPieces, 40);
  assert.equal(printPreSac.printSheet.legacyLinkAudit.hasUnlinkedItems, false);

  // Verificar exemplo exato do prompt: Camisa Prime Dry Fit · Azul-marinho · Arte 03 · Masc. G · RAFAEL · 07
  const grpArt3 = printPreSac.printSheet.flatGroups.find((g: any) => g.artworkCode === "Arte 03");
  const grpArt5 = printPreSac.printSheet.flatGroups.find((g: any) => g.artworkCode === "Arte 05");
  assert.ok(grpArt3 && grpArt5, "Grupos Arte 03 e Arte 05 devem existir separados.");
  assert.equal(grpArt3.colorName, "Azul-marinho");
  assert.equal(grpArt3.artworkVersionNumber, 2);
  assert.equal(grpArt5.colorName, "Preta");
  const rafaelEntry = grpArt3.personalizations.find((p: any) => p.customName === "RAFAEL");
  assert.ok(rafaelEntry, "RAFAEL deve estar no grupo da Arte 03.");
  assert.equal(rafaelEntry.customNumber, "07", "Zero à esquerda '07' deve ser preservado.");
  assert.equal(rafaelEntry.formattedLabel, "Camisa Prime Dry Fit · Azul-marinho · Arte 03 · Masc. G · RAFAEL · 07");

  // Confirmar revisão pelo SAC -> título muda para PEDIDO APROVADO
  const sacApproveRes = await fetch(`${baseUrl}/api/sac/${opId}/approve`, {
    method: "POST",
    headers: authHeaders(sacToken, sacLaunch),
    body: JSON.stringify({ pin: "1234", notes: "Ficha multi-arte conferida no SAC." }),
  });
  assert.equal(sacApproveRes.status, 200);

  const printPostSacNoValRes = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=false`, {
    headers: authHeaders(sellerToken, sellerLaunch),
  });
  const printPostSacNoVal = await printPostSacNoValRes.json();
  assert.equal(printPostSacNoValRes.status, 200);
  assert.equal(printPostSacNoVal.printSheet.documentTitle, "PEDIDO APROVADO");
  assert.equal(printPostSacNoVal.printSheet.order.finalValue, undefined, "Sem valor não pode retornar finalValue.");

  // Desmembrar OP em 2 lotes (Lote 1/2: 20 peças só Camisa Prime; Lote 2/2: 20 peças só Regata + Calção)
  const allOpItems = await prisma.quotationItem.findMany({ where: { quotationId: mainQuotation.id } });
  const lote1Allocs = allOpItems
    .filter((it) => it.productModel === "Camisa Prime Dry Fit")
    .map((it) => ({ quotationItemId: it.id, quantity: it.quantity }));
  const lote2Allocs = allOpItems
    .filter((it) => it.productModel !== "Camisa Prime Dry Fit")
    .map((it) => ({ quotationItemId: it.id, quantity: it.quantity }));

  const subRes = await fetch(`${baseUrl}/api/batches/production-orders/${opId}/subdivide`, {
    method: "POST",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({
      pin: "1234",
      subdivisions: [
        { quantity: 20, notes: "Lote Camisas Prime", allocations: lote1Allocs },
        { quantity: 20, notes: "Lote Regatas e Calções", allocations: lote2Allocs },
      ],
    }),
  });
  const subData = await subRes.json();
  assert.equal(subRes.status, 201, `Subdivisão falhou: ${JSON.stringify(subData)}`);
  const batch1Id = subData.batches[0].id;
  const batch2Id = subData.batches[1].id;

  const printBatch1Res = await fetch(
    `${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=false&batchId=${batch1Id}`,
    { headers: authHeaders(adminToken, adminLaunch) }
  );
  const printBatch1 = await printBatch1Res.json();
  assert.equal(printBatch1Res.status, 200);
  assert.equal(printBatch1.printSheet.totalPieces, 20);
  assert.equal(printBatch1.printSheet.modelSections.length, 1, "Lote 1/2 deve exibir somente Camisa Prime.");
  assert.equal(printBatch1.printSheet.flatGroups.length, 5, "Lote 1/2 deve conter apenas os 5 grupos de Camisa Prime.");

  const printBatch2Res = await fetch(
    `${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=false&batchId=${batch2Id}`,
    { headers: authHeaders(adminToken, adminLaunch) }
  );
  const printBatch2 = await printBatch2Res.json();
  assert.equal(printBatch2Res.status, 200);
  assert.equal(printBatch2.printSheet.totalPieces, 20);
  assert.equal(printBatch2.printSheet.modelSections.length, 2, "Lote 2/2 deve exibir somente Regata e Calção.");
  assert.equal(printBatch2.printSheet.flatGroups.length, 3, "Lote 2/2 deve conter apenas os 3 grupos de Regata/Calção.");

  // =========================================================================
  // 7. RETROCOMPATIBILIDADE: FICHA ANTIGA SEM VÍNCULO COR/ARTE/PEÇA
  // =========================================================================
  console.log("[7/7] Validando leitura de ficha legada sem vínculo cor/arte/peça e aviso explícito...");

  const legacyCreateRes = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: {
        companyName: "Cliente Legado Ltda",
        contactName: "Roberto",
        phone: "(11) 96666-0000",
      },
      teamName: "Pedido Legado Sem Vínculo",
      briefingText: "Ficha antiga no formato tradicional.",
      items: [
        {
          catalogProductId: prodCamisa.id,
          productModel: prodCamisa.name,
          gender: "MASCULINO",
          size: "M",
          quantity: 10,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola Careca",
        },
      ],
    }),
  });
  const legacyQ = await legacyCreateRes.json();
  assert.equal(legacyCreateRes.status, 201);

  const legacySheetRes = await fetch(`${baseUrl}/api/universal-sheet/quotations/${legacyQ.id}/print`, {
    headers: authHeaders(sellerToken, sellerLaunch),
  });
  const legacySheet = await legacySheetRes.json();
  assert.equal(legacySheetRes.status, 200);
  assert.equal(legacySheet.printSheet.hasStructuredGroups, false);
  assert.equal(legacySheet.printSheet.legacyLinkAudit.hasUnlinkedItems, true);
  assert.ok(
    String(legacySheet.printSheet.legacyLinkAudit.warningMessage).includes("sem vínculo"),
    "Ficha legada deve informar explicitamente a ausência de vínculo entre cor, arte e peça."
  );

  console.log("✔ TODOS OS 7 BLOCOS DO TESTE MULTI-ARTE E GRUPOS DE PRODUÇÃO PASSARAM COM 100% DE EXATIDÃO!");
  await prisma.$disconnect();
  server.close();
  process.exit(0);
}

run().catch(async (err) => {
  console.error("❌ ERRO NO TESTE MULTI-ARTE:", err);
  try {
    await prisma.$disconnect();
  } catch {}
  server.close();
  process.exit(1);
});
