import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { io as ioClient, Socket } from "socket.io-client";
import { server } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword, hashPin } from "../src/utils/security.js";
import {
  getArtworkDir,
  getReferencesDir,
  ensureUploadDirectoriesExist,
} from "../src/utils/storageConfig.js";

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
  console.log("=== SUÍTE: IMPRESSÃO DA FICHA DA OP + FLUXO DE TRABALHO E RASTREIO GERAL    ===");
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
    const secPreVenda = byCode.get("PRE_VENDA")!;
    const secSac = byCode.get("SAC_INTERNO")!;
    const secImp = byCode.get("IMPRESSAO")!;
    const secCostura = byCode.get("COSTURA")!;
    const secQualidade = byCode.get("QUALIDADE")!;

    assert.ok(
      secPreVenda && secSac && secImp && secCostura && secQualidade,
      "Setores obrigatórios devem existir"
    );

    // Criar usuários dedicados para todos os perfis testados
    const adminUser = await prisma.user.create({
      data: {
        name: `Admin PrintTrack ${tag}`,
        email: `admin.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
      },
    });

    const gestorGeral = await prisma.user.create({
      data: {
        name: `Gestor Geral ${tag}`,
        email: `gestor.geral.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
      },
    });

    const gestorSacOnly = await prisma.user.create({
      data: {
        name: `Gestor Apenas SAC ${tag}`,
        email: `gestor.sac.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
        sectorId: secSac.id,
        userSectors: {
          create: [{ sectorId: secSac.id }],
        },
      },
    });

    const sellerOwner = await prisma.user.create({
      data: {
        name: `Vendedor Dono ${tag}`,
        email: `vendedor.dono.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "VENDEDOR",
        phone: "(11) 99111-2233",
      },
    });

    const sellerOther = await prisma.user.create({
      data: {
        name: `Outro Vendedor ${tag}`,
        email: `vendedor.outro.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "VENDEDOR",
      },
    });

    const preVendaOperator = await prisma.user.create({
      data: {
        name: `Operador PreVenda ${tag}`,
        email: `op.prevenda.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secPreVenda.id,
      },
    });

    const costuraOperator = await prisma.user.create({
      data: {
        name: `Operador Costura ${tag}`,
        email: `op.costura.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secCostura.id,
      },
    });

    const designerUser = await prisma.user.create({
      data: {
        name: `Designer PT ${tag}`,
        email: `designer.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "DESIGNER",
      },
    });

    // Efetuar logins
    const lAdmin = await login(baseUrl, adminUser.email, "SenhaTeste123@", `ln-admin-${tag}`);
    const lGestorGeral = await login(baseUrl, gestorGeral.email, "SenhaTeste123@", `ln-gg-${tag}`);
    const lGestorSac = await login(baseUrl, gestorSacOnly.email, "SenhaTeste123@", `ln-gsac-${tag}`);
    const lSellerOwner = await login(baseUrl, sellerOwner.email, "SenhaTeste123@", `ln-sown-${tag}`);
    const lSellerOther = await login(baseUrl, sellerOther.email, "SenhaTeste123@", `ln-soth-${tag}`);
    const lOpPreVenda = await login(baseUrl, preVendaOperator.email, "SenhaTeste123@", `ln-opv-${tag}`);
    const lOpCostura = await login(baseUrl, costuraOperator.email, "SenhaTeste123@", `ln-ocos-${tag}`);
    const lDesigner = await login(baseUrl, designerUser.email, "SenhaTeste123@", `ln-des-${tag}`);

    for (const r of [lAdmin, lGestorGeral, lGestorSac, lSellerOwner, lSellerOther, lOpPreVenda, lOpCostura, lDesigner]) {
      assert.equal(r.status, 200, "Todos os logins de teste devem retornar 200");
    }

    const hAdmin = { Authorization: `Bearer ${lAdmin.data.token}`, "X-PCP-Launch-Id": `ln-admin-${tag}` };
    const hGestorGeral = { Authorization: `Bearer ${lGestorGeral.data.token}`, "X-PCP-Launch-Id": `ln-gg-${tag}` };
    const hGestorSac = { Authorization: `Bearer ${lGestorSac.data.token}`, "X-PCP-Launch-Id": `ln-gsac-${tag}` };
    const hSellerOwner = { Authorization: `Bearer ${lSellerOwner.data.token}`, "X-PCP-Launch-Id": `ln-sown-${tag}` };
    const hSellerOther = { Authorization: `Bearer ${lSellerOther.data.token}`, "X-PCP-Launch-Id": `ln-soth-${tag}` };
    const hOpPreVenda = { Authorization: `Bearer ${lOpPreVenda.data.token}`, "X-PCP-Launch-Id": `ln-opv-${tag}` };
    const hOpCostura = { Authorization: `Bearer ${lOpCostura.data.token}`, "X-PCP-Launch-Id": `ln-ocos-${tag}` };
    const hDesigner = { Authorization: `Bearer ${lDesigner.data.token}`, "X-PCP-Launch-Id": `ln-des-${tag}` };

    // Criar cliente e anexos reais em test_uploads
    const customer = await prisma.customer.create({
      data: {
        companyName: `Atlética Engenharia Labella ${tag}`,
        contactName: "Mariana Costa",
        phone: "(11) 98888-7766",
        email: `mariana.${tag}@atletica.test`,
        cityState: "São Paulo / SP",
        sellerId: sellerOwner.id,
      },
    });

    const artFilename = `arte_aprovada_v2_${tag}.png`;
    const refFilename1 = `ref_escudo_${tag}.png`;
    const refFilename2 = `ref_lista_nomes_${tag}.png`;
    createdFiles.push(writeTestPng(getArtworkDir(), artFilename));
    createdFiles.push(writeTestPng(getReferencesDir(), refFilename1));
    createdFiles.push(writeTestPng(getReferencesDir(), refFilename2));

    const artworkUrl = `/api/files/artwork/${artFilename}`;
    const refUrl1 = `/api/files/references/${refFilename1}`;
    const refUrl2 = `/api/files/references/${refFilename2}`;

    // 1) Criar Pré-Venda NÃO convertida (para confirmar 400 na impressão)
    const qNotConverted = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-NC-${tag}`,
        customerId: customer.id,
        teamName: `Time Ainda Em Orcamento ${tag}`,
        status: "ORCAMENTO_ENVIADO",
        totalQuantity: 15,
        budgetAmount: 1200,
        sellerId: sellerOwner.id,
      },
    });

    // 2) Criar Pré-Venda CONVERTIDA em OP multi-modelo, multi-tamanho, personalização "07", arte aprovada e 2 lotes em setores diferentes (COSTURA e IMPRESSAO)
    const qMain = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-PT-${tag}`,
        customerId: customer.id,
        teamName: `Tubarões Futsal ${tag}`,
        status: "CONVERTIDA_VENDA",
        productsSummary: "Camisas Jogo DryFit + Calções Oficiais",
        totalQuantity: 24,
        budgetAmount: 2400.0,
        desiredDeadline: new Date(Date.now() + 7 * 86400000),
        observations: "Embalar peças numeradas em ordem crescente por modelo.",
        isArtworkApproved: true,
        artworkApprovalDate: new Date(),
        artworkApprovedBy: "Mariana Costa (WhatsApp)",
        artworkApprovalNotes: "Aprovado com escudo TPU no peito esquerdo.",
        sellerId: sellerOwner.id,
        designerId: designerUser.id,
        items: {
          create: [
            // Modelo 1: Camisa Jogo DryFit Pro (vários gêneros/tamanhos + personalizações incluindo "07", "01", "00")
            {
              productModel: "Camisa Jogo DryFit Pro",
              fabricType: "DryFit Microfuro 100% Poliéster",
              collarType: "Gola V Especial",
              customizationNotes: "Escudo TPU 3D + Patrocínio Costas",
              gender: "MASCULINO",
              size: "M",
              quantity: 1,
              unitPrice: 85,
              subtotal: 85,
              customName: "LUCAS",
              customNumber: "07",
            },
            {
              productModel: "Camisa Jogo DryFit Pro",
              fabricType: "DryFit Microfuro 100% Poliéster",
              collarType: "Gola V Especial",
              customizationNotes: "Escudo TPU 3D + Patrocínio Costas",
              gender: "FEMININO",
              size: "P",
              quantity: 1,
              unitPrice: 85,
              subtotal: 85,
              customName: "ANA",
              customNumber: "01",
            },
            {
              productModel: "Camisa Jogo DryFit Pro",
              fabricType: "DryFit Microfuro 100% Poliéster",
              collarType: "Gola V Especial",
              customizationNotes: "Escudo TPU 3D + Patrocínio Costas",
              gender: "MASCULINO",
              size: "GG",
              quantity: 1,
              unitPrice: 85,
              subtotal: 85,
              customName: "RAFAEL",
              customNumber: "00",
            },
            {
              productModel: "Camisa Jogo DryFit Pro",
              fabricType: "DryFit Microfuro 100% Poliéster",
              collarType: "Gola V Especial",
              customizationNotes: "Escudo TPU 3D + Patrocínio Costas",
              gender: "MASCULINO",
              size: "G",
              quantity: 6,
              unitPrice: 85,
              subtotal: 510,
            },
            {
              productModel: "Camisa Jogo DryFit Pro",
              fabricType: "DryFit Microfuro 100% Poliéster",
              collarType: "Gola V Especial",
              customizationNotes: "Escudo TPU 3D + Patrocínio Costas",
              gender: "INFANTIL",
              size: "10",
              quantity: 5,
              unitPrice: 75,
              subtotal: 375,
            },
            // Modelo 2: Calção Oficial
            {
              productModel: "Calção Oficial Sublimado",
              fabricType: "Helanca Light",
              collarType: "Não se aplica",
              customizationNotes: "Número na perna direita",
              gender: "MASCULINO",
              size: "G",
              quantity: 1,
              unitPrice: 55,
              subtotal: 55,
              customName: "PEDRO",
              customNumber: "07",
            },
            {
              productModel: "Calção Oficial Sublimado",
              fabricType: "Helanca Light",
              collarType: "Não se aplica",
              customizationNotes: "Número na perna direita",
              gender: "MASCULINO",
              size: "M",
              quantity: 5,
              unitPrice: 55,
              subtotal: 275,
            },
            {
              productModel: "Calção Oficial Sublimado",
              fabricType: "Helanca Light",
              collarType: "Não se aplica",
              customizationNotes: "Número na perna direita",
              gender: "FEMININO",
              size: "P",
              quantity: 4,
              unitPrice: 55,
              subtotal: 220,
            },
          ],
        },
        attachments: {
          create: [
            {
              fileName: refFilename1,
              originalName: "escudo-tubaroes-vetor.png",
              fileType: "REFERENCE",
              fileExtension: "PNG",
              fileSize: 12040,
              fileUrl: refUrl1,
              uploadedById: sellerOwner.id,
            },
            {
              fileName: refFilename2,
              originalName: "planilha-referencia-cores.png",
              fileType: "CLIENT_PROOF",
              fileExtension: "PNG",
              fileSize: 8420,
              fileUrl: refUrl2,
              uploadedById: sellerOwner.id,
            },
          ],
        },
        designBrief: {
          create: {
            briefingText: "Azul marinho predominante com detalhes em vermelho Labella e listras laterais.",
            predominantColors: "Azul Marinho, Branco e Vermelho",
            printType: "Sublimação Total",
            status: "COMPLETED",
            versions: {
              create: [
                {
                  versionNumber: 1,
                  previewUrl: artworkUrl,
                  changeNotes: "Primeira proposta inicial",
                  designerId: designerUser.id,
                  status: "REVISION_REQUESTED",
                },
                {
                  versionNumber: 2,
                  previewUrl: artworkUrl,
                  changeNotes: "Ajustado tamanho do escudo e fonte dos números",
                  designerId: designerUser.id,
                  status: "APPROVED",
                },
              ],
            },
          },
        },
      },
    });

    const opMain = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-PT-${tag}`,
        customerId: customer.id,
        quotationId: qMain.id,
        title: `Tubarões Futsal ${tag}`,
        productType: "Uniforme Completo",
        totalQuantityOrdered: 24,
        priority: "ALTA",
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        promisedDeliveryDate: new Date(Date.now() + 7 * 86400000),
        technicalNotes: "Conferir alinhamento do número 07 nas costas antes da calandra.",
        artworkUrl,
      },
    });

    // Lote 01 na COSTURA (com romaneio de oficina de costura recebido e pronto para avançar para Qualidade)
    const sewingPartner = await prisma.sewingPartner.create({
      data: {
        name: `Oficina Costura Central ${tag}`,
        type: "INTERNAL",
        contactPerson: "Dona Maria",
        phone: "(11) 97777-6655",
      },
    });

    const batchCostura = await prisma.opBatch.create({
      data: {
        batchNumber: `${opMain.opNumber}-L01`,
        subdivisionCode: "1/2",
        productionOrderId: opMain.id,
        quantity: 14,
        currentSectorId: secCostura.id,
        batchStatus: "WAITING",
      },
    });

    await prisma.dispatchManifest.create({
      data: {
        manifestNumber: `RE-PT-${tag}`,
        productionOrderId: opMain.id,
        opBatchId: batchCostura.id,
        sewingPartnerId: sewingPartner.id,
        createdById: adminUser.id,
        totalQuantity: 14,
        sizeGridBreakdown: JSON.stringify({ M: 1, P: 1, GG: 1, G: 6, "10": 5 }),
        expectedReturnDate: new Date(Date.now() + 2 * 86400000),
        digitalSignatureHash: `sig-pt-${tag}`,
        isReceiptClosed: true,
        receiptStatus: "CLOSED",
        closedAt: new Date(),
        closedById: costuraOperator.id,
        receipts: {
          create: [
            {
              opBatchId: batchCostura.id,
              receiptNumber: 1,
              operatorId: costuraOperator.id,
              totalReceivedOk: 14,
              totalMissing: 0,
              totalDamaged: 0,
              digitalSignatureHash: `sig-rec-${tag}`,
            },
          ],
        },
      },
    });

    // Lote 02 na IMPRESSAO (mesma OP em dois setores diferentes!)
    const batchImpressao = await prisma.opBatch.create({
      data: {
        batchNumber: `${opMain.opNumber}-L02`,
        subdivisionCode: "2/2",
        productionOrderId: opMain.id,
        quantity: 10,
        currentSectorId: secImp.id,
        batchStatus: "IN_PROGRESS",
      },
    });

    // 3) Criar OP no SAC_INTERNO (para validar que Gestor do SAC PODE abrir/imprimir a do SAC, mas NÃO a da Costura)
    const qSac = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-SAC-${tag}`,
        customerId: customer.id,
        teamName: `Equipe SAC ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 10,
        budgetAmount: 900,
        sellerId: sellerOwner.id,
      },
    });

    const opSac = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-SAC-${tag}`,
        customerId: customer.id,
        quotationId: qSac.id,
        title: `Pedido SAC ${tag}`,
        productType: "Camisas",
        totalQuantityOrdered: 10,
        status: "ACTIVE",
        sacApprovalStatus: "PENDING_REVIEW",
      },
    });

    await prisma.opBatch.create({
      data: {
        batchNumber: `${opSac.opNumber}-L01`,
        productionOrderId: opSac.id,
        quantity: 10,
        currentSectorId: secSac.id,
        batchStatus: "WAITING",
      },
    });

    // =========================================================================
    // BLOCO 1: IMPRESSÃO DA FICHA DA OP E PERMISSÕES NO BACKEND
    // =========================================================================
    console.log("\n[BLOCO 1] Validando Ficha de Impressão A4 da OP, conteúdo completo e RBAC...");

    // Pré-venda NÃO convertida deve retornar 400 na rota de impressão
    const resNotConvertedPrint = await fetch(
      `${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}/print`,
      { headers: hSellerOwner }
    );
    assert.equal(resNotConvertedPrint.status, 400, "Pré-venda sem OP vinculada deve retornar 400 na impressão");

    const resNotConvertedSheet = await fetch(
      `${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}`,
      { headers: hSellerOwner }
    );
    const dataNotConvertedSheet = await resNotConvertedSheet.json();
    assert.equal(dataNotConvertedSheet.canPrint, false, "canPrint deve ser false antes da conversão");

    // Vendedor responsável consegue imprimir sua OP mesmo após envio ao SAC e avanço para Costura!
    const resSellerPrint = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`,
      { headers: hSellerOwner }
    );
    assert.equal(resSellerPrint.status, 200, "Vendedor responsável deve poder imprimir sua OP após envio ao SAC");
    const printData = await resSellerPrint.json();

    // Também funciona via /quotations/:id/print
    const resSellerPrintByQuotation = await fetch(
      `${baseUrl}/api/universal-sheet/quotations/${qMain.id}/print`,
      { headers: hSellerOwner }
    );
    assert.equal(resSellerPrintByQuotation.status, 200, "Impressão via quotationId convertido deve retornar 200");

    // Validar TODOS os campos obrigatórios da ficha impressa
    assert.equal(printData.opNumber, opMain.opNumber);
    assert.equal(printData.quotation.quotationNumber, qMain.quotationNumber);
    assert.equal(printData.customer.companyName, customer.companyName);
    assert.equal(printData.quotation.teamName, qMain.teamName);
    assert.equal(printData.customer.contactName, "Mariana Costa");
    assert.equal(printData.seller.name, sellerOwner.name);
    assert.ok(printData.promisedDeliveryDate, "Prazo deve constar na ficha impressa");
    assert.equal(printData.totalQuantityOrdered, 24);
    assert.equal(printData.modelGroups.length, 2, "Deve agrupar os 2 modelos distintos");

    // Verificar modelos, tecidos, golas, opcionais e grades
    const camisaGroup = printData.modelGroups.find((g: any) => g.modelName === "Camisa Jogo DryFit Pro");
    const calcaoGroup = printData.modelGroups.find((g: any) => g.modelName === "Calção Oficial Sublimado");
    assert.ok(camisaGroup, "Grupo Camisa Jogo DryFit Pro deve existir");
    assert.ok(calcaoGroup, "Grupo Calção Oficial Sublimado deve existir");
    assert.equal(camisaGroup.fabricName, "DryFit Microfuro 100% Poliéster");
    assert.equal(camisaGroup.collarName, "Gola V Especial");
    assert.equal(camisaGroup.optionals, "Escudo TPU 3D + Patrocínio Costas");
    assert.equal(camisaGroup.totalQuantity, 14);
    assert.equal(calcaoGroup.totalQuantity, 10);

    // Verificar preservação rigorosa de números com zero à esquerda ("07", "01", "00") vinculados a modelo e tamanho
    assert.equal(printData.allPersonalizations.length, 4, "Deve listar todas as 4 peças personalizadas");
    const lucas07 = printData.allPersonalizations.find(
      (p: any) => p.customName === "LUCAS" && p.modelName === "Camisa Jogo DryFit Pro"
    );
    const ana01 = printData.allPersonalizations.find((p: any) => p.customName === "ANA");
    const rafael00 = printData.allPersonalizations.find((p: any) => p.customName === "RAFAEL");
    const pedro07 = printData.allPersonalizations.find(
      (p: any) => p.customName === "PEDRO" && p.modelName === "Calção Oficial Sublimado"
    );
    assert.strictEqual(lucas07?.customNumber, "07", 'Número "07" deve ser preservado exatamente como string');
    assert.equal(lucas07?.size, "M");
    assert.equal(lucas07?.gender, "MASCULINO");
    assert.strictEqual(ana01?.customNumber, "01", 'Número "01" deve ser preservado');
    assert.strictEqual(rafael00?.customNumber, "00", 'Número "00" deve ser preservado');
    assert.strictEqual(pedro07?.customNumber, "07", 'Número "07" no 2º modelo deve ser preservado');
    assert.equal(pedro07?.size, "G");

    // Arte aprovada, versão, briefing, observações técnicas, anexos e lotes
    assert.equal(printData.artwork.approvedVersion.versionNumber, 2, "Deve identificar versão v2 aprovada");
    assert.equal(printData.artwork.approvedVersion.status, "APPROVED");
    assert.ok(printData.briefing.briefingText.includes("Azul marinho"));
    assert.ok(printData.technicalNotes.includes("número 07"));
    assert.ok(printData.productionGuidelines.length >= 2, "Deve consolidar orientações de produção");
    assert.equal(printData.attachments.length, 2, "Deve listar os 2 anexos de referência");
    assert.equal(printData.batches.length, 2, "Deve listar os 2 lotes da OP");

    // Vendedor responsável consegue carregar a imagem da arte aprovada para impressão
    const resSellerArt = await fetch(`${baseUrl}${artworkUrl}?inline=1`, { headers: hSellerOwner });
    assert.equal(resSellerArt.status, 200, "Vendedor dono deve conseguir carregar a arte aprovada");

    // RBAC de Impressão:
    // Outro vendedor -> 403
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hSellerOther })).status,
      403,
      "Outro vendedor NÃO pode imprimir OP de terceiros"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}`, { headers: hSellerOther })).status,
      403,
      "Outro vendedor NÃO pode consultar ficha da OP de terceiros"
    );

    // Operador autorizado da Pré-Venda -> 200 (sem valores financeiros!)
    const resPreVendaPrint = await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, {
      headers: hOpPreVenda,
    });
    assert.equal(resPreVendaPrint.status, 200, "Usuário autorizado da Pré-Venda deve poder imprimir OP");
    const preVendaPrintData = await resPreVendaPrint.json();
    assert.equal(preVendaPrintData.quotation.budgetAmount, undefined, "Operador não deve receber valor financeiro");
    assert.equal(
      (await fetch(`${baseUrl}${artworkUrl}?inline=1`, { headers: hOpPreVenda })).status,
      200,
      "Operador Pré-Venda deve carregar arte aprovada para impressão"
    );

    // Operador Costura e Designer -> 403 na impressão
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hOpCostura })).status,
      403,
      "Operador de Costura NÃO pode imprimir Ficha da OP"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hDesigner })).status,
      403,
      "Designer NÃO pode imprimir Ficha da OP"
    );

    // Admin e Gestor Geral -> 200
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hAdmin })).status,
      200,
      "Administrador imprime qualquer OP"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hGestorGeral })).status,
      200,
      "Gestor Geral imprime qualquer OP"
    );

    // Gestor vinculado apenas ao SAC -> 200 para OP do SAC, 403 para OP na Costura/Impressão!
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opSac.id}/print`, { headers: hGestorSac })).status,
      200,
      "Gestor do SAC imprime OP posicionada no SAC"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hGestorSac })).status,
      403,
      "Gestor apenas do SAC NÃO pode imprimir OP fora do SAC"
    );
    console.log("✔ BLOCO 1 APROVADO: Ficha de Impressão completa, zeros à esquerda e RBAC validados.");

    // =========================================================================
    // BLOCO 2: FLUXO DE TRABALHO E RASTREIO GERAL + SEPARAÇÃO DE PERMISSÕES
    // =========================================================================
    console.log("\n[BLOCO 2] Validando Fluxo de Trabalho e Rastreio Geral (Gestor SAC + Admin)...");

    // Perfis sem permissão de gestão recebem 403 no rastreio geral
    assert.equal(
      (await fetch(`${baseUrl}/api/dashboard/tracking`, { headers: hSellerOwner })).status,
      403,
      "Vendedor não acessa /api/dashboard/tracking"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/dashboard/tracking`, { headers: hOpCostura })).status,
      403,
      "Operador não acessa /api/dashboard/tracking"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/dashboard/tracking`, { headers: hDesigner })).status,
      403,
      "Designer não acessa /api/dashboard/tracking"
    );

    // Gestor vinculado apenas ao SAC acessa /api/dashboard/tracking e localiza a OP na Costura/Impressão!
    const resTrackSac = await fetch(
      `${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(opMain.opNumber)}`,
      { headers: hGestorSac }
    );
    assert.equal(resTrackSac.status, 200, "Gestor vinculado só ao SAC deve acessar /api/dashboard/tracking");
    const trackSac = await resTrackSac.json();

    assert.equal(trackSac.readOnlyTracking, true);
    assert.equal(trackSac.isRestrictedGestor, true);
    assert.ok(trackSac.sectors.length >= 14, "Deve listar todos os 14 setores no filtro");
    assert.equal(trackSac.orders.length, 1, "Busca pelo número da OP deve localizar exatamente a OP");

    const trackedOp = trackSac.orders[0];
    assert.equal(trackedOp.opNumber, opMain.opNumber);
    assert.equal(trackedOp.customerName, customer.companyName);
    assert.equal(trackedOp.teamName, qMain.teamName);
    assert.equal(trackedOp.hasMultipleSectors, true, "Deve sinalizar que os lotes estão em setores diferentes");
    assert.equal(trackedOp.batches.length, 2, "Deve mostrar os 2 lotes");
    assert.ok(trackedOp.lastMovementAt, "Deve informar data/hora da última movimentação");
    assert.equal(trackedOp.canOpenFullSheet, false, "Gestor SAC NÃO pode abrir ficha completa desta OP");
    assert.equal(trackedOp.canPrintSheet, false, "Gestor SAC NÃO pode imprimir esta OP");
    assert.equal((trackedOp as any).budgetAmount, undefined, "Rastreio não pode vazar dados financeiros");
    assert.equal((trackedOp as any).attachments, undefined, "Rastreio não pode vazar anexos");

    const trackedBatchCostura = trackedOp.batches.find((b: any) => b.id === batchCostura.id);
    const trackedBatchImp = trackedOp.batches.find((b: any) => b.id === batchImpressao.id);
    assert.equal(trackedBatchCostura.sectorCode, "COSTURA");
    assert.equal(trackedBatchCostura.batchStatus, "WAITING");
    assert.equal(trackedBatchCostura.canOperateInSector, false);
    assert.equal(trackedBatchImp.sectorCode, "IMPRESSAO");
    assert.equal(trackedBatchImp.batchStatus, "IN_PROGRESS");
    assert.equal(trackedBatchImp.canOperateInSector, false);

    // Filtros por setor e status no rastreio
    const resFilterCostura = await fetch(
      `${baseUrl}/api/dashboard/tracking?sectorCode=COSTURA&status=SPLIT_SECTORS`,
      { headers: hGestorSac }
    );
    const dataFilterCostura = await resFilterCostura.json();
    assert.ok(
      dataFilterCostura.orders.some((o: any) => o.id === opMain.id),
      "Filtro por setor COSTURA + SPLIT_SECTORS deve incluir a OP"
    );

    // Para a OP do SAC, o Gestor do SAC vê canOpenFullSheet = true e canPrintSheet = true
    const resTrackSacOwn = await fetch(
      `${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(opSac.opNumber)}`,
      { headers: hGestorSac }
    );
    const dataTrackSacOwn = await resTrackSacOwn.json();
    assert.equal(dataTrackSacOwn.orders[0].canOpenFullSheet, true);
    assert.equal(dataTrackSacOwn.orders[0].canPrintSheet, true);

    // Confirmar bloqueio estrito de ficha, anexos e ações operacionais fora do SAC para Gestor do SAC!
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}`, { headers: hGestorSac })).status,
      403,
      "Gestor SAC continua bloqueado para abrir Ficha Universal fora do SAC"
    );
    assert.equal(
      (await fetch(`${baseUrl}${refUrl1}`, { headers: hGestorSac })).status,
      403,
      "Gestor SAC continua bloqueado para baixar anexo de OP na Costura"
    );
    assert.equal(
      (await fetch(`${baseUrl}${artworkUrl}`, { headers: hGestorSac })).status,
      403,
      "Gestor SAC continua bloqueado para baixar arte de OP na Costura"
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/production/batches/${batchCostura.id}/start`, {
          method: "POST",
          headers: { ...hGestorSac, "Content-Type": "application/json" },
          body: JSON.stringify({ notes: "Tentativa indevida" }),
        })
      ).status,
      403,
      "Gestor SAC continua bloqueado para operar/movimentar lote na Costura"
    );

    // Administrador vê todas as OPs com permissão total de ficha e impressão
    const resTrackAdmin = await fetch(
      `${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(opMain.opNumber)}`,
      { headers: hAdmin }
    );
    assert.equal(resTrackAdmin.status, 200);
    const dataTrackAdmin = await resTrackAdmin.json();
    assert.equal(dataTrackAdmin.orders[0].canOpenFullSheet, true);
    assert.equal(dataTrackAdmin.orders[0].canPrintSheet, true);

    console.log("✔ BLOCO 2 APROVADO: Rastreio geral funciona para Gestor SAC e Admin preservando bloqueios.");

    // =========================================================================
    // BLOCO 3: ATUALIZAÇÃO EM TEMPO REAL (SOCKET.IO) COSTURA -> QUALIDADE SEM F5
    // =========================================================================
    console.log("\n[BLOCO 3] Validando atualização em tempo real (COSTURA -> QUALIDADE) via Socket.IO...");

    const sockGestorSac = await connectSocket(baseUrl, lGestorSac.data.token, `ln-gsac-${tag}`);
    const sockAdmin = await connectSocket(baseUrl, lAdmin.data.token, `ln-admin-${tag}`);
    const sockSeller = await connectSocket(baseUrl, lSellerOwner.data.token, `ln-sown-${tag}`);
    socketsToClose.push(sockGestorSac, sockAdmin, sockSeller);

    // Gestor SAC continua bloqueado de ingressar manualmente na sala operacional da COSTURA ou QUALIDADE
    const deniedPromise = new Promise<any>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Esperava sector_access_denied")), 3000);
      sockGestorSac.once("sector_access_denied", (payload) => {
        clearTimeout(t);
        resolve(payload);
      });
    });
    sockGestorSac.emit("join_sector", "COSTURA");
    const deniedPayload = await deniedPromise;
    assert.ok(
      String(deniedPayload?.error || "").includes("COSTURA"),
      "Gestor SAC deve ter join_sector('COSTURA') negado"
    );

    // Monitorar que Gestor SAC NÃO recebe batch_moved operacional de Costura, mas RECEBE op_tracking_updated!
    let gestorSacReceivedOperationalMove = false;
    sockGestorSac.on("batch_moved", (p: any) => {
      if (p?.batchId === batchCostura.id) {
        gestorSacReceivedOperationalMove = true;
      }
    });

    let sellerReceivedTracking = false;
    sockSeller.on("op_tracking_updated", () => {
      sellerReceivedTracking = true;
    });

    const waitTrackingEvent = (sock: Socket, expectedToSector: string) =>
      new Promise<any>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Timeout aguardando op_tracking_updated para ${expectedToSector}`)),
          5000
        );
        const handler = (payload: any) => {
          if (payload?.batchId === batchCostura.id && payload?.toSectorCode === expectedToSector) {
            clearTimeout(timer);
            sock.off("op_tracking_updated", handler);
            resolve(payload);
          }
        };
        sock.on("op_tracking_updated", handler);
      });

    // 1. Operador de Costura inicia o lote
    const resStartCostura = await fetch(`${baseUrl}/api/production/batches/${batchCostura.id}/start`, {
      method: "POST",
      headers: { ...hOpCostura, "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "Iniciando costura do lote 01" }),
    });
    assert.equal(resStartCostura.status, 200, "Operador da Costura deve iniciar o lote");

    // 2. Registrar listeners antes de movimentar COSTURA -> QUALIDADE
    const sacTrackingMovePromise = waitTrackingEvent(sockGestorSac, "QUALIDADE");
    const adminTrackingMovePromise = waitTrackingEvent(sockAdmin, "QUALIDADE");

    const resForwardQuality = await fetch(
      `${baseUrl}/api/production/batches/${batchCostura.id}/complete-and-forward`,
      {
        method: "POST",
        headers: { ...hOpCostura, "Content-Type": "application/json" },
        body: JSON.stringify({
          pin: "1234",
          notes: "Costura concluída e liberada para Qualidade",
        }),
      }
    );
    assert.equal(resForwardQuality.status, 200, "Operador da Costura deve avançar lote para QUALIDADE");

    const [sacEv, adminEv] = await Promise.all([sacTrackingMovePromise, adminTrackingMovePromise]);
    assert.equal(sacEv.fromSectorCode, "COSTURA");
    assert.equal(sacEv.toSectorCode, "QUALIDADE");
    assert.equal(adminEv.toSectorCode, "QUALIDADE");

    // Pequena pausa para garantir que nenhum evento indevido chegue atrasado
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(
      gestorSacReceivedOperationalMove,
      false,
      "Gestor do SAC NÃO deve receber evento operacional batch_moved de Costura/Qualidade"
    );
    assert.equal(
      sellerReceivedTracking,
      false,
      "Vendedor NÃO deve receber eventos da sala tracking_GESTAO"
    );

    // Consultar /api/dashboard/tracking novamente: lote 01 agora está em QUALIDADE!
    const resAfterMove = await fetch(
      `${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(opMain.opNumber)}`,
      { headers: hGestorSac }
    );
    const dataAfterMove = await resAfterMove.json();
    const movedBatch = dataAfterMove.orders[0].batches.find((b: any) => b.id === batchCostura.id);
    assert.equal(movedBatch.sectorCode, "QUALIDADE", "Lote 01 deve constar em QUALIDADE no rastreio");
    assert.equal(
      dataAfterMove.orders[0].canOpenFullSheet,
      false,
      "Mesmo após mover para Qualidade, Gestor do SAC continua sem abrir ficha completa"
    );
    assert.equal(
      dataAfterMove.orders[0].canPrintSheet,
      false,
      "Mesmo após mover para Qualidade, Gestor do SAC continua sem permissão de impressão"
    );

    console.log("✔ BLOCO 3 APROVADO: Tempo real COSTURA -> QUALIDADE validado com separação total de salas!");
    console.log("\n=== TODOS OS TESTES DE IMPRESSÃO A4 E RASTREIO GERAL PASSARAM COM SUCESSO! ===");
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {
        // ignore
      }
    }
    for (const f of createdFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
    if (typeof (server as any).closeAllConnections === "function") {
      (server as any).closeAllConnections();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
    process.exit(0);
  }
}

run().catch((err) => {
  console.error("❌ Falha na suíte op-print-and-workflow-tracking:", err);
  process.exit(1);
});
