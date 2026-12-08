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
    const secCalandra = byCode.get("CALANDRA")!;
    const secCostura = byCode.get("COSTURA")!;
    const secQualidade = byCode.get("QUALIDADE")!;

    assert.ok(
      secPreVenda && secSac && secImp && secCalandra && secCostura && secQualidade,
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

    const calandraOperator = await prisma.user.create({
      data: {
        name: `Operador Calandra ${tag}`,
        email: `op.calandra.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secCalandra.id,
      },
    });

    const sacOperator = await prisma.user.create({
      data: {
        name: `Operador SAC ${tag}`,
        email: `op.sac.pt.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secSac.id,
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
    const lOpCalandra = await login(baseUrl, calandraOperator.email, "SenhaTeste123@", `ln-ocal-${tag}`);
    const lOpSac = await login(baseUrl, sacOperator.email, "SenhaTeste123@", `ln-osac-${tag}`);
    const lDesigner = await login(baseUrl, designerUser.email, "SenhaTeste123@", `ln-des-${tag}`);

    for (const r of [lAdmin, lGestorGeral, lGestorSac, lSellerOwner, lSellerOther, lOpPreVenda, lOpCostura, lOpCalandra, lOpSac, lDesigner]) {
      assert.equal(r.status, 200, "Todos os logins de teste devem retornar 200");
    }

    const hAdmin = { Authorization: `Bearer ${lAdmin.data.token}`, "X-PCP-Launch-Id": `ln-admin-${tag}` };
    const hGestorGeral = { Authorization: `Bearer ${lGestorGeral.data.token}`, "X-PCP-Launch-Id": `ln-gg-${tag}` };
    const hGestorSac = { Authorization: `Bearer ${lGestorSac.data.token}`, "X-PCP-Launch-Id": `ln-gsac-${tag}` };
    const hSellerOwner = { Authorization: `Bearer ${lSellerOwner.data.token}`, "X-PCP-Launch-Id": `ln-sown-${tag}` };
    const hSellerOther = { Authorization: `Bearer ${lSellerOther.data.token}`, "X-PCP-Launch-Id": `ln-soth-${tag}` };
    const hOpPreVenda = { Authorization: `Bearer ${lOpPreVenda.data.token}`, "X-PCP-Launch-Id": `ln-opv-${tag}` };
    const hOpCostura = { Authorization: `Bearer ${lOpCostura.data.token}`, "X-PCP-Launch-Id": `ln-ocos-${tag}` };
    const hOpCalandra = { Authorization: `Bearer ${lOpCalandra.data.token}`, "X-PCP-Launch-Id": `ln-ocal-${tag}` };
    const hOpSac = { Authorization: `Bearer ${lOpSac.data.token}`, "X-PCP-Launch-Id": `ln-osac-${tag}` };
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
        timeline: {
          create: [
            {
              fromStatus: "DESENVOLVIMENTO_ARTE",
              toStatus: "AGUARDANDO_APROVACAO_ARTE",
              userId: designerUser.id,
              notes: "Arte v2 entregue pelo arte-finalista.",
            },
            {
              fromStatus: "AGUARDANDO_APROVACAO_ARTE",
              toStatus: "ORCAMENTO_APROVADO",
              userId: sellerOwner.id,
              notes: "Aprovação do cliente registrada pelo vendedor.",
            },
            {
              fromStatus: "ORCAMENTO_APROVADO",
              toStatus: "CONVERTIDA_VENDA",
              userId: sellerOwner.id,
              notes: "Pedido convertido em OP pelo vendedor.",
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
        sacReviewedById: gestorSacOnly.id,
        sacReviewedAt: new Date(),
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

    // Pré-venda NÃO convertida (ORÇAMENTO) -> liberada para quem tem acesso, identificada como "ORÇAMENTO" com número do orçamento!
    const resNotConvertedPrint = await fetch(
      `${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}/print?includeValue=true`,
      { headers: hSellerOwner }
    );
    assert.equal(resNotConvertedPrint.status, 200, "Orçamento pré-OP deve poder ser impresso pelo vendedor dono como ORÇAMENTO");
    const dataNotConvertedPrint = await resNotConvertedPrint.json();
    assert.equal(dataNotConvertedPrint.printSheet.documentTitle, "ORÇAMENTO");
    assert.equal(dataNotConvertedPrint.printSheet.order.statusLabel, "ORÇAMENTO");
    assert.equal(dataNotConvertedPrint.printSheet.orderInfo.displayOrderNumber, qNotConverted.quotationNumber);
    assert.equal(dataNotConvertedPrint.printSheet.orderInfo.isConvertedToOp, false);
    assert.equal(dataNotConvertedPrint.printSheet.order.stages[2].statusLabel, "Pendente");
    assert.equal(dataNotConvertedPrint.printSheet.order.finalValue, 1200);

    // Conta fora do escopo (Designer antes de ir para Design, Operador Costura, Outro Vendedor) -> 403 no orçamento pré-OP!
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}/print`, { headers: hDesigner })).status,
      403,
      "Designer não pode imprimir orçamento que ainda não entrou na fase de Design"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}/print`, { headers: hOpCostura })).status,
      403,
      "Operador de Costura não pode imprimir orçamento ainda não convertido"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}/print`, { headers: hSellerOther })).status,
      403,
      "Outro vendedor não pode imprimir orçamento de terceiros"
    );

    const resNotConvertedSheet = await fetch(
      `${baseUrl}/api/universal-sheet/quotations/${qNotConverted.id}`,
      { headers: hSellerOwner }
    );
    const dataNotConvertedSheet = await resNotConvertedSheet.json();
    assert.equal(dataNotConvertedSheet.canPrint, true, "canPrint deve ser true para conta com acesso ao orçamento");
    assert.equal(dataNotConvertedSheet.printDocumentStatus, "ORÇAMENTO");

    // Vendedor responsável consegue imprimir sua OP revisada mesmo após envio ao SAC e avanço para Costura!
    const resSellerPrint = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opMain.id}/print?includeValue=true`,
      { headers: hSellerOwner }
    );
    assert.equal(resSellerPrint.status, 200, "Vendedor responsável deve poder imprimir sua OP após revisão do SAC");
    const printData = await resSellerPrint.json();

    // Validar os 4 BLOCOS da nova Ficha Impressa (printSheet)
    assert.equal(printData.printSheet.orderInfo.branch, "CORPORATIVA MATRIZ", "Filial fixa deve ser CORPORATIVA MATRIZ");
    assert.equal(printData.printSheet.orderInfo.displayOrderNumber, opMain.opNumber);
    assert.equal(printData.printSheet.orderInfo.batchesSummaryLabel, "Lotes: 1/2, 2/2");
    assert.equal(printData.printSheet.orderInfo.customerName, customer.companyName);
    assert.equal(printData.printSheet.orderInfo.teamName, qMain.teamName);
    assert.equal(printData.printSheet.orderInfo.customerPhone, "(11) 98888-7766");
    assert.equal(printData.printSheet.orderInfo.customerEmail, customer.email);
    assert.equal(printData.printSheet.orderInfo.artFinalistName, designerUser.name);
    assert.equal(printData.printSheet.orderInfo.sellerName, sellerOwner.name);
    assert.ok(printData.printSheet.orderInfo.issuedAt);
    assert.ok(printData.printSheet.orderInfo.estimatedDeliveryDate);

    // Impressão de lote antigo sem composição registrada (batchImpressao 2/2 sem sizeGridJson):
    // DEVE informar composição incompleta e NUNCA imprimir conteúdo da OP inteira sob cabeçalho de lote!
    const resBatchPrint = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opMain.id}/print?includeValue=false&batchId=${encodeURIComponent(batchImpressao.id)}`,
      { headers: hSellerOwner }
    );
    assert.equal(resBatchPrint.status, 200);
    const batchPrintData = await resBatchPrint.json();
    assert.equal(
      batchPrintData.printSheet.orderInfo.displayOrderNumber,
      `${opMain.opNumber} — 2/2`,
      "Impressão de lote desmembrado deve exibir sequência no número da OP"
    );
    assert.equal(
      batchPrintData.printSheet.batchComposition.status,
      "INCOMPLETE",
      "Lote antigo sem vínculos de modelagens/personalizações deve sinalizar composição incompleta"
    );
    assert.equal(batchPrintData.printSheet.batchComposition.canPrintWholeOp, true);
    assert.equal(batchPrintData.printSheet.items.length, 0, "Não pode imprimir itens da OP inteira sob cabeçalho de lote incompleto");
    assert.equal(batchPrintData.printSheet.observations.personalizationsByModel.length, 0, "Não pode atribuir personalizações por estimativa");
    assert.equal(batchPrintData.printSheet.order.valueIncluded, false, "Opção sem valor deve desativar valueIncluded");
    assert.equal(batchPrintData.printSheet.order.finalValue, undefined, "Opção sem valor não pode enviar finalValue");
    assert.equal(batchPrintData.quotation.budgetAmount, undefined, "Opção sem valor não pode enviar budgetAmount");
    assert.equal(batchPrintData.modelGroups[0].subtotalAmount, undefined, "Opção sem valor não pode enviar subtotais");

    // Bloco PEDIDO: status "PEDIDO APROVADO", etapas na ordem Vendedor -> Arte-finalista -> SAC Interno e valor incluído
    assert.equal(printData.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(printData.printSheet.order.statusLabel, "PEDIDO APROVADO");
    assert.deepEqual(
      printData.printSheet.order.stages.map((s: any) => s.label),
      ["Vendedor", "Arte-finalista", "SAC Interno"],
      "Etapas devem estar exatamente na ordem Vendedor, Arte-finalista e SAC Interno"
    );
    assert.equal(printData.printSheet.order.stages[0].statusLabel, "Aprovado");
    assert.equal(printData.printSheet.order.stages[0].actorName, sellerOwner.name);
    assert.equal(printData.printSheet.order.stages[1].statusLabel, "Arte entregue");
    assert.equal(printData.printSheet.order.stages[1].actorName, designerUser.name);
    assert.equal(printData.printSheet.order.stages[2].statusLabel, "Aprovado");
    assert.equal(printData.printSheet.order.stages[2].actorName, gestorSacOnly.name);
    assert.equal(printData.printSheet.order.valueIncluded, true);
    assert.equal(printData.printSheet.order.finalValue, 2400);

    // Bloco ITENS DO PEDIDO e OBSERVAÇÕES DO PEDIDO
    assert.equal(printData.printSheet.items.length, 2);
    assert.equal(printData.printSheet.items[0].name, "Camisa Jogo DryFit Pro");
    assert.equal(printData.printSheet.items[0].quantity, 14);
    assert.equal(printData.printSheet.items[1].name, "Calção Oficial Sublimado");
    assert.equal(printData.printSheet.items[1].quantity, 10);
    assert.equal(printData.printSheet.totalPieces, 24);
    assert.equal(printData.printSheet.observations.personalizationsByModel.length, 2);
    assert.strictEqual(
      printData.printSheet.observations.personalizationsByModel[0].entries.find((e: any) => e.customName === "LUCAS")?.customNumber,
      "07"
    );
    assert.ok(printData.printSheet.observations.generalObservations.length >= 2);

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

    // Operador autorizado da Pré-Venda -> 200 (sempre sem valores financeiros, mesmo pedindo includeValue=true!)
    const resPreVendaPrint = await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print?includeValue=true`, {
      headers: hOpPreVenda,
    });
    assert.equal(resPreVendaPrint.status, 200, "Usuário autorizado da Pré-Venda deve poder imprimir OP");
    const preVendaPrintData = await resPreVendaPrint.json();
    assert.equal(preVendaPrintData.quotation.budgetAmount, undefined, "Operador não deve receber valor financeiro");
    assert.equal(preVendaPrintData.printSheet.order.canIncludeValue, false, "Operador não tem permissão para incluir valor");
    assert.equal(preVendaPrintData.printSheet.order.valueIncluded, false, "Operador nunca imprime com valor");
    assert.equal(preVendaPrintData.printSheet.order.finalValue, undefined, "Operador nunca recebe finalValue");
    assert.equal(
      (await fetch(`${baseUrl}${artworkUrl}?inline=1`, { headers: hOpPreVenda })).status,
      200,
      "Operador Pré-Venda deve carregar arte aprovada para impressão"
    );

    // Operador de Costura (lote ativo na Costura) e Designer (ficha no fluxo de arte/convertida) -> 200 SEM VALORES!
    const resCosturaPrint = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opMain.id}/print?includeValue=true`,
      { headers: hOpCostura }
    );
    assert.equal(resCosturaPrint.status, 200, "Operador de Costura com lote na Costura deve poder imprimir a ficha");
    const costuraPrintData = await resCosturaPrint.json();
    assert.equal(costuraPrintData.printSheet.order.valueIncluded, false, "Operador de Costura nunca imprime com valor");
    assert.equal(costuraPrintData.printSheet.order.finalValue, undefined);
    assert.equal(costuraPrintData.quotation.budgetAmount, undefined);

    const resDesignerPrint = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opMain.id}/print?includeValue=true`,
      { headers: hDesigner }
    );
    assert.equal(resDesignerPrint.status, 200, "Designer com acesso à ficha deve poder imprimir SEM valores");
    const designerPrintData = await resDesignerPrint.json();
    assert.equal(designerPrintData.printSheet.order.valueIncluded, false, "Designer nunca imprime com valor");
    assert.equal(designerPrintData.printSheet.order.finalValue, undefined);
    assert.equal(designerPrintData.quotation.budgetAmount, undefined);

    // Conta fora do escopo (Operador de Calandra — opMain só tem lotes em Costura e Impressão) -> 403!
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}`, { headers: hOpCalandra })).status,
      403,
      "Operador fora do escopo (Calandra) não pode consultar ficha de OP em Costura/Impressão"
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hOpCalandra })).status,
      403,
      "Operador fora do escopo (Calandra) não pode imprimir ficha de OP em Costura/Impressão"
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

    // OP no SAC ainda PENDING_REVIEW -> LIBERADA para quem tem acesso, identificada como "ORÇAMENTO" (nunca bloqueada)!
    const resSacUnreviewedGestor = await fetch(`${baseUrl}/api/universal-sheet/orders/${opSac.id}/print`, {
      headers: hGestorSac,
    });
    assert.equal(resSacUnreviewedGestor.status, 200, "OP aguardando revisão no SAC deve imprimir como ORÇAMENTO");
    const sacUnreviewedBody = await resSacUnreviewedGestor.json();
    assert.equal(sacUnreviewedBody.printSheet.documentTitle, "ORÇAMENTO");
    assert.equal(sacUnreviewedBody.printSheet.order.statusLabel, "ORÇAMENTO");
    assert.equal(sacUnreviewedBody.printSheet.orderInfo.displayOrderNumber, opSac.opNumber);
    assert.equal(sacUnreviewedBody.printSheet.order.stages[2].statusLabel, "Pendente");

    const resSacUnreviewedOp = await fetch(`${baseUrl}/api/universal-sheet/orders/${opSac.id}/print?includeValue=true`, {
      headers: hOpSac,
    });
    assert.equal(resSacUnreviewedOp.status, 200, "Operador do SAC imprime OP pendente no SAC como ORÇAMENTO sem valores");
    const sacUnreviewedOpBody = await resSacUnreviewedOp.json();
    assert.equal(sacUnreviewedOpBody.printSheet.documentTitle, "ORÇAMENTO");
    assert.equal(sacUnreviewedOpBody.printSheet.order.finalValue, undefined);

    assert.equal(
      (await fetch(`${baseUrl}/api/universal-sheet/orders/${opMain.id}/print`, { headers: hGestorSac })).status,
      403,
      "Gestor apenas do SAC NÃO pode imprimir OP fora do SAC"
    );

    // Registro antigo incompleto (sacApprovalStatus APPROVED sem sacReviewedById ou sem sacReviewedAt) -> continua "ORÇAMENTO"!
    const opMissingReviewer = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-NOREV-${tag}`,
        customerId: customer.id,
        title: `Sem Revisor ${tag}`,
        productType: "Camisas",
        totalQuantityOrdered: 10,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: null,
        sacReviewedAt: null,
      },
    });
    const resIncompleteReview = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opMissingReviewer.id}/print`,
      { headers: hAdmin }
    );
    assert.equal(resIncompleteReview.status, 200, "OP antiga com revisão incompleta ainda pode ser impressa");
    const incompleteReviewData = await resIncompleteReview.json();
    assert.equal(
      incompleteReviewData.printSheet.documentTitle,
      "ORÇAMENTO",
      "Registro antigo sem sacReviewedById/sacReviewedAt deve permanecer identificado como ORÇAMENTO"
    );
    assert.equal(incompleteReviewData.printSheet.order.stages[2].statusLabel, "Pendente");
    console.log("✔ BLOCO 1 APROVADO: Impressão por escopo, ORÇAMENTO vs PEDIDO APROVADO, lote antigo incompleto e RBAC validados.");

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

    // Para a OP do SAC ainda PENDING_REVIEW, Gestor SAC abre e imprime a ficha (identificada como ORÇAMENTO até confirmar revisão!)
    const resTrackSacOwn = await fetch(
      `${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(opSac.opNumber)}`,
      { headers: hGestorSac }
    );
    const dataTrackSacOwn = await resTrackSacOwn.json();
    assert.equal(dataTrackSacOwn.orders[0].canOpenFullSheet, true);
    assert.equal(dataTrackSacOwn.orders[0].canPrintSheet, true, "Gestor SAC pode imprimir OP no SAC como ORÇAMENTO");
    assert.equal(dataTrackSacOwn.orders[0].printDocumentStatus, "ORÇAMENTO");

    // Após o Gestor SAC confirmar a revisão via POST /api/sac/:opId/approve com PIN, muda para PEDIDO APROVADO!
    const resApproveSacOp = await fetch(`${baseUrl}/api/sac/${opSac.id}/approve`, {
      method: "POST",
      headers: { ...hGestorSac, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "1234", notes: "Revisão do SAC confirmada" }),
    });
    assert.equal(resApproveSacOp.status, 200, "Confirmação da revisão no SAC deve retornar 200");

    const resPrintSacAfterApproval = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opSac.id}/print?includeValue=true`,
      { headers: hSellerOwner }
    );
    assert.equal(resPrintSacAfterApproval.status, 200, "Após revisão do SAC, vendedor dono imprime como PEDIDO APROVADO");
    const sacApprovedPrintData = await resPrintSacAfterApproval.json();
    assert.equal(sacApprovedPrintData.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(sacApprovedPrintData.printSheet.order.statusLabel, "PEDIDO APROVADO");
    assert.equal(sacApprovedPrintData.printSheet.order.stages[2].statusLabel, "Aprovado");
    assert.equal(sacApprovedPrintData.printSheet.order.stages[2].actorName, gestorSacOnly.name);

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

    // =========================================================================
    // BLOCO 4: 3 MOMENTOS DA MESMA FICHA + IMUTABILIDADE DO REVISOR + LOTES 2/3 COM COMPOSIÇÃO REAL
    // =========================================================================
    console.log("\n[BLOCO 4] Validando 3 momentos da ficha, revisor alterado/desativado e composição exata por lote...");

    // Criar ficha comercial com 2 modelagens e personalizações distintas ("07", "01", "00")
    const createCycleRes = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: { ...hSellerOwner, "Content-Type": "application/json" },
      body: JSON.stringify({
        customerId: customer.id,
        teamName: `Ciclo 3 Momentos ${tag}`,
        totalQuantity: 10,
        budgetAmount: 760,
        observations: "Validar 3 momentos e desmembramento com composição exata.",
        items: [
          {
            productModel: "Camisa Polo Dry",
            isCustomModel: true,
            customModelName: "Camisa Polo Dry",
            fabricType: "Dry Fit",
            collarType: "Gola Polo",
            gender: "MASCULINO",
            size: "M",
            quantity: 6,
            unitPrice: 80,
            pieces: [
              { customName: "BRUNO", customNumber: "07" },
              { customName: "CAIO", customNumber: "01" },
              { customName: null, customNumber: null },
              { customName: null, customNumber: null },
              { customName: null, customNumber: null },
              { customName: null, customNumber: null },
            ],
          },
          {
            productModel: "Regata Treino",
            isCustomModel: true,
            customModelName: "Regata Treino",
            fabricType: "Furadinho",
            collarType: "Gola V",
            gender: "FEMININO",
            size: "P",
            quantity: 4,
            unitPrice: 70,
            pieces: [
              { customName: "AMANDA", customNumber: "07" },
              { customName: "BEATRIZ", customNumber: "00" },
              { customName: null, customNumber: null },
              { customName: null, customNumber: null },
            ],
          },
        ],
      }),
    });
    assert.equal(createCycleRes.status, 201, "Criação da ficha de ciclo deve retornar 201");
    const createCycleBody = await createCycleRes.json();
    const cycleQ = createCycleBody.quotation || createCycleBody;
    assert.ok(cycleQ?.id, "cycleQ.id deve existir");

    // MOMENTO 1: Antes da conversão -> número do orçamento + ORÇAMENTO
    const resMoment1 = await fetch(
      `${baseUrl}/api/universal-sheet/quotations/${cycleQ.id}/print?includeValue=true`,
      { headers: hSellerOwner }
    );
    assert.equal(resMoment1.status, 200);
    const m1 = await resMoment1.json();
    assert.equal(m1.printSheet.documentTitle, "ORÇAMENTO");
    assert.equal(m1.printSheet.order.statusLabel, "ORÇAMENTO");
    assert.equal(m1.printSheet.orderInfo.displayOrderNumber, cycleQ.quotationNumber);
    assert.equal(m1.printSheet.order.approvedArtworkUrl, null, "Sem arte aprovada, não exibe rascunho");
    assert.equal(m1.printSheet.totalPieces, 10);

    // Designer assume, envia arte, cliente aprova e vendedor converte em OP (fica PENDING_REVIEW no SAC)
    assert.equal((await fetch(`${baseUrl}/api/design/${cycleQ.id}/claim`, { method: "POST", headers: hDesigner })).status, 200);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/design/${cycleQ.id}/versions`, {
          method: "POST",
          headers: { ...hDesigner, "Content-Type": "application/json" },
          body: JSON.stringify({ previewUrl: artworkUrl, designerNotes: "Arte v1" }),
        })
      ).status,
      201
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/quotations/${cycleQ.id}/client-approval`, {
          method: "POST",
          headers: { ...hSellerOwner, "Content-Type": "application/json" },
          body: JSON.stringify({ decision: "APPROVED", approvedByPerson: "Mariana Costa", feedbackNotes: "Arte aprovada" }),
        })
      ).status,
      200
    );
    const convCycleRes = await fetch(`${baseUrl}/api/quotations/${cycleQ.id}/convert-to-op`, {
      method: "POST",
      headers: { ...hSellerOwner, "Content-Type": "application/json" },
      body: JSON.stringify({ promisedDeliveryDate: "2026-12-30", technicalNotes: "Nota técnica ciclo" }),
    });
    assert.equal(convCycleRes.status, 201);
    const convCycleBody = await convCycleRes.json();
    const cycleOp = convCycleBody.productionOrder || convCycleBody;
    assert.ok(cycleOp?.id, "cycleOp.id deve existir");

    // MOMENTO 2: OP convertida aguardando revisão no SAC -> número da OP + ORÇAMENTO
    const resMoment2 = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${cycleOp.id}/print?includeValue=true`,
      { headers: hSellerOwner }
    );
    assert.equal(resMoment2.status, 200);
    const m2 = await resMoment2.json();
    assert.equal(m2.printSheet.documentTitle, "ORÇAMENTO");
    assert.equal(m2.printSheet.order.statusLabel, "ORÇAMENTO");
    assert.equal(m2.printSheet.orderInfo.displayOrderNumber, cycleOp.opNumber);
    assert.equal(m2.printSheet.order.stages[2].statusLabel, "Pendente");

    // MOMENTO 3: Operador SAC temporário confirma a revisão -> vira PEDIDO APROVADO!
    const sacReviewerTemp = await prisma.user.create({
      data: {
        name: `Revisor SAC Temporário ${tag}`,
        email: `sac.temp.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secSac.id,
      },
    });
    const lSacTemp = await login(baseUrl, sacReviewerTemp.email, "SenhaTeste123@", `ln-sactemp-${tag}`);
    const hSacTemp = { Authorization: `Bearer ${lSacTemp.data.token}`, "X-PCP-Launch-Id": `ln-sactemp-${tag}` };

    const resApproveCycle = await fetch(`${baseUrl}/api/sac/${cycleOp.id}/approve`, {
      method: "POST",
      headers: { ...hSacTemp, "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "1234", notes: "Revisão oficial concluída" }),
    });
    assert.equal(resApproveCycle.status, 200);

    const resMoment3 = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${cycleOp.id}/print?includeValue=true`,
      { headers: hAdmin }
    );
    assert.equal(resMoment3.status, 200);
    const m3 = await resMoment3.json();
    assert.equal(m3.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(m3.printSheet.order.statusLabel, "PEDIDO APROVADO");
    assert.equal(m3.printSheet.orderInfo.displayOrderNumber, cycleOp.opNumber);
    assert.equal(m3.printSheet.order.stages[2].statusLabel, "Aprovado");
    assert.equal(m3.printSheet.order.stages[2].actorName, sacReviewerTemp.name);
    const savedReviewedAt = m3.sacReviewedAt;
    assert.ok(savedReviewedAt, "sacReviewedAt deve estar persistido");

    // Mudar setor, perfil e DESATIVAR o revisor depois -> a revisão já concluída DEVE CONTINUAR VÁLIDA!
    await prisma.user.update({
      where: { id: sacReviewerTemp.id },
      data: {
        sectorId: secCostura.id,
        role: "DESIGNER",
        isActive: false,
        deletedAt: new Date(),
      },
    });

    const resAfterReviewerChanged = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${cycleOp.id}/print?includeValue=true`,
      { headers: hAdmin }
    );
    assert.equal(resAfterReviewerChanged.status, 200);
    const m3After = await resAfterReviewerChanged.json();
    assert.equal(
      m3After.printSheet.documentTitle,
      "PEDIDO APROVADO",
      "Revisão já registrada deve continuar PEDIDO APROVADO após revisor mudar de setor/perfil e ser desativado"
    );
    assert.equal(m3After.printSheet.order.stages[2].statusLabel, "Aprovado");
    assert.equal(m3After.printSheet.order.stages[2].actorName, sacReviewerTemp.name);
    assert.equal(m3After.sacReviewedAt, savedReviewedAt);

    // DESMEMBRAMENTO REAL COM COMPOSIÇÃO (1/3 = 4 pcs, 2/3 = 3 pcs, 3/3 = 3 pcs)
    const cycleItems = m3After.quotation.items as any[];
    const itemBruno07 = cycleItems.find((i) => i.customName === "BRUNO" && i.customNumber === "07")!;
    const itemCaio01 = cycleItems.find((i) => i.customName === "CAIO" && i.customNumber === "01")!;
    const itemAmanda07 = cycleItems.find((i) => i.customName === "AMANDA" && i.customNumber === "07")!;
    const itemBeatriz00 = cycleItems.find((i) => i.customName === "BEATRIZ" && i.customNumber === "00")!;

    // Consumir peças lisas respeitando se o backend salvou 1 item agrupado (qty=4) ou N itens individuais (qty=1)
    const blankRemaining = new Map<string, number>(
      cycleItems
        .filter((i) => !i.customName && !i.customNumber)
        .map((i) => [String(i.id), Number(i.quantity)])
    );
    const takeBlankAllocations = (modelName: string, needed: number) => {
      const allocs: Array<{ quotationItemId: string; quantity: number }> = [];
      let left = needed;
      for (const it of cycleItems) {
        if (left <= 0) break;
        if (it.productModel !== modelName || it.customName || it.customNumber) continue;
        const avail = blankRemaining.get(String(it.id)) || 0;
        if (avail <= 0) continue;
        const take = Math.min(avail, left);
        allocs.push({ quotationItemId: String(it.id), quantity: take });
        blankRemaining.set(String(it.id), avail - take);
        left -= take;
      }
      assert.equal(left, 0, `Saldo de peças lisas insuficiente para ${modelName}`);
      return allocs;
    };

    const poloBlankForL1 = takeBlankAllocations("Camisa Polo Dry", 2);
    const poloBlankForL2 = takeBlankAllocations("Camisa Polo Dry", 1);
    const poloBlankForL3 = takeBlankAllocations("Camisa Polo Dry", 1);
    const regataBlankForL3 = takeBlankAllocations("Regata Treino", 2);

    const subdivideRes = await fetch(`${baseUrl}/api/batches/production-orders/${cycleOp.id}/subdivide`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        notes: "Subdivisão com composição exata por modelagem e personalização",
        subdivisions: [
          {
            quantity: 4,
            allocations: [
              { quotationItemId: itemCaio01.id, quantity: 1 },
              ...poloBlankForL1,
              { quotationItemId: itemBeatriz00.id, quantity: 1 },
            ],
          },
          {
            // LOTE 2/3: 3 peças -> 2 Camisas Polo (incl. BRUNO 07) + 1 Regata (AMANDA 07)
            quantity: 3,
            allocations: [
              { quotationItemId: itemBruno07.id, quantity: 1 },
              ...poloBlankForL2,
              { quotationItemId: itemAmanda07.id, quantity: 1 },
            ],
          },
          {
            quantity: 3,
            allocations: [
              ...poloBlankForL3,
              ...regataBlankForL3,
            ],
          },
        ],
      }),
    });
    const subData = await subdivideRes.json();
    assert.equal(subdivideRes.status, 201, `Subdivisão com alocações válidas deve retornar 201: ${JSON.stringify(subData)}`);
    const batch2of3 = subData.batches.find((b: any) => b.subdivisionCode === "2/3");
    assert.ok(batch2of3, "Lote 2/3 deve existir");

    // Imprimir LOTE 2/3 -> cabeçalho, modelagens, total e personalizações EXCLUSIVAS do lote 2/3!
    const resPrintLote23 = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${cycleOp.id}/print?includeValue=true&batchId=${encodeURIComponent(batch2of3.id)}`,
      { headers: hAdmin }
    );
    assert.equal(resPrintLote23.status, 200);
    const p23 = await resPrintLote23.json();
    assert.equal(p23.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(p23.printSheet.orderInfo.displayOrderNumber, `${cycleOp.opNumber} — 2/3`);
    assert.equal(p23.printSheet.batchComposition.status, "COMPLETE");
    assert.equal(p23.printSheet.totalPieces, 3, "Total do lote 2/3 deve ser 3 peças, não 10");
    assert.equal(p23.printSheet.items.length, 2);
    assert.equal(p23.printSheet.items.find((i: any) => i.modelName === "Camisa Polo Dry")?.quantity, 2);
    assert.equal(p23.printSheet.items.find((i: any) => i.modelName === "Regata Treino")?.quantity, 1);

    const p23PersFlat = p23.printSheet.observations.personalizationsByModel.flatMap((g: any) => g.entries);
    assert.equal(p23PersFlat.length, 2, "Lote 2/3 deve exibir apenas suas 2 personalizações");
    assert.strictEqual(p23PersFlat.find((e: any) => e.customName === "BRUNO")?.customNumber, "07");
    assert.strictEqual(p23PersFlat.find((e: any) => e.customName === "AMANDA")?.customNumber, "07");
    assert.equal(p23PersFlat.some((e: any) => e.customName === "CAIO" || e.customName === "BEATRIZ"), false, "Não pode vazar personalizações de outros lotes");

    // Imprimir OP INTEIRA -> todas as 10 peças, todas as 4 personalizações e Lotes: 1/3, 2/3, 3/3!
    const resPrintWholeOp = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${cycleOp.id}/print?includeValue=false`,
      { headers: hAdmin }
    );
    assert.equal(resPrintWholeOp.status, 200);
    const pWhole = await resPrintWholeOp.json();
    assert.equal(pWhole.printSheet.orderInfo.displayOrderNumber, cycleOp.opNumber);
    assert.equal(pWhole.printSheet.orderInfo.batchesSummaryLabel, "Lotes: 1/3, 2/3, 3/3");
    assert.equal(pWhole.printSheet.totalPieces, 10);
    assert.equal(pWhole.printSheet.observations.personalizationsByModel.flatMap((g: any) => g.entries).length, 4);
    assert.equal(pWhole.printSheet.order.finalValue, undefined);

    // Fracionamento parcial (/split) com allocations a partir do lote 1/3 (4 pcs -> separa CAIO 01 + 1 Polo lisa = 2 pcs)
    const batch1of3 = subData.batches.find((b: any) => b.subdivisionCode === "1/3");
    const splitAllocRes = await fetch(`${baseUrl}/api/batches/${batch1of3.id}/split`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        splitQuantity: 2,
        pin: "1234",
        notes: "Separação parcial com peças vinculadas",
        allocations: [
          { quotationItemId: itemCaio01.id, quantity: 1 },
          { quotationItemId: poloBlankForL1[0].quotationItemId, quantity: 1 },
        ],
      }),
    });
    assert.equal(splitAllocRes.status, 201, "Split parcial com alocações deve retornar 201");
    const splitAllocData = await splitAllocRes.json();
    const resPrint4of4 = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${cycleOp.id}/print?includeValue=false&batchId=${encodeURIComponent(splitAllocData.newBatch.id)}`,
      { headers: hAdmin }
    );
    assert.equal(resPrint4of4.status, 200);
    const p44 = await resPrint4of4.json();
    assert.equal(p44.printSheet.orderInfo.displayOrderNumber, `${cycleOp.opNumber} — 4/4`);
    assert.equal(p44.printSheet.batchComposition.status, "COMPLETE");
    assert.equal(p44.printSheet.totalPieces, 2);
    assert.equal(p44.printSheet.items.length, 1);
    assert.equal(p44.printSheet.items[0].modelName, "Camisa Polo Dry");
    assert.equal(p44.printSheet.items[0].quantity, 2);
    const p44Pers = p44.printSheet.observations.personalizationsByModel.flatMap((g: any) => g.entries);
    assert.equal(p44Pers.length, 1);
    assert.equal(p44Pers[0].customName, "CAIO");
    assert.strictEqual(p44Pers[0].customNumber, "01");

    console.log("✔ BLOCO 4 APROVADO: 3 momentos da ficha, preservação após alteração/desativação do revisor e composição exata de sublotes validados!");

    // =========================================================================
    // BLOCO 5: BLOQUEIO DE RE-DESMEMBRAMENTO EM OP JÁ DIVIDIDA + CONCORRÊNCIA /subdivide
    // =========================================================================
    console.log("\n[BLOCO 5] Validando bloqueio de duplicação em /subdivide (OP já dividida e concorrência simultânea)...");

    const batchesBeforeRetry = await prisma.opBatch.findMany({
      where: { productionOrderId: cycleOp.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(batchesBeforeRetry.length, 4);
    assert.equal(batchesBeforeRetry.reduce((s, b) => s + b.quantity, 0), 10);

    // 5.1 Tentar desmembrar novamente a OP inteira cycleOp (já dividida em 4 lotes) -> 409 ALREADY_SUBDIVIDED
    const resRetrySubdivide = await fetch(`${baseUrl}/api/batches/production-orders/${cycleOp.id}/subdivide`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        notes: "Tentativa indevida de re-desmembrar OP já dividida",
        subdivisions: [{ quantity: 5 }, { quantity: 5 }],
      }),
    });
    assert.equal(
      resRetrySubdivide.status,
      409,
      "Re-desmembrar OP já dividida deve retornar HTTP 409 Conflict"
    );
    const retryBody = await resRetrySubdivide.json();
    assert.equal(retryBody.code, "ALREADY_SUBDIVIDED");

    const batchesAfterRetry = await prisma.opBatch.findMany({
      where: { productionOrderId: cycleOp.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(batchesAfterRetry.length, 4, "Quantidade de lotes não pode mudar após 409");
    assert.equal(
      batchesAfterRetry.reduce((s, b) => s + b.quantity, 0),
      10,
      "Soma de peças não pode ser duplicada após tentativa de re-desmembramento"
    );
    assert.deepEqual(
      batchesAfterRetry.map((b) => b.id),
      batchesBeforeRetry.map((b) => b.id),
      "IDs dos lotes existentes devem ser preservados integralmente"
    );

    // 5.2 Duas solicitações simultâneas de /subdivide (clique duplo / race condition) -> exatamente 1x 201 e 1x 409
    const qConc = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-CONC-${tag}`,
        customerId: customer.id,
        sellerId: sellerOwner.id,
        designerId: designerUser.id,
        teamName: "Equipe Concorrência Subdivide",
        productsSummary: "Camisa Polo Dry + Regata Treino",
        totalQuantity: 10,
        budgetAmount: 1000,
        status: "CONVERTIDA_VENDA",
        items: {
          create: [
            {
              productModel: "Camisa Polo Dry",
              fabricType: "DryFit",
              collarType: "Polo",
              gender: "MASCULINO",
              size: "M",
              quantity: 1,
              customName: "BRUNO",
              customNumber: "07",
              unitPrice: 100,
              subtotal: 100,
            },
            {
              productModel: "Camisa Polo Dry",
              fabricType: "DryFit",
              collarType: "Polo",
              gender: "MASCULINO",
              size: "G",
              quantity: 5,
              unitPrice: 100,
              subtotal: 500,
            },
            {
              productModel: "Regata Treino",
              fabricType: "DryFit Light",
              collarType: "Careca",
              gender: "FEMININO",
              size: "P",
              quantity: 1,
              customName: "AMANDA",
              customNumber: "07",
              unitPrice: 100,
              subtotal: 100,
            },
            {
              productModel: "Regata Treino",
              fabricType: "DryFit Light",
              collarType: "Careca",
              gender: "UNISSEX",
              size: "M",
              quantity: 3,
              unitPrice: 100,
              subtotal: 300,
            },
          ],
        },
      },
      include: { items: { orderBy: { createdAt: "asc" } } },
    });

    const opConc = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-CONC-${tag}`,
        quotationId: qConc.id,
        customerId: customer.id,
        title: "OP Concorrência Subdivide",
        productType: "Camisa Polo Dry",
        totalQuantityOrdered: 10,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: gestorSacOnly.id,
        sacReviewedAt: new Date(),
      },
    });
    const opConcOriginalBatch = await prisma.opBatch.create({
      data: {
        batchNumber: `${opConc.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opConc.id,
        quantity: 10,
        currentSectorId: secSac.id,
        batchStatus: "WAITING",
      },
    });

    const concPayload = {
      pin: "1234",
      notes: "Subdivisão simultânea de concorrência",
      subdivisions: [
        {
          quantity: 6,
          allocations: [
            { quotationItemId: qConc.items[0].id, quantity: 1 },
            { quotationItemId: qConc.items[1].id, quantity: 5 },
          ],
        },
        {
          quantity: 4,
          allocations: [
            { quotationItemId: qConc.items[2].id, quantity: 1 },
            { quotationItemId: qConc.items[3].id, quantity: 3 },
          ],
        },
      ],
    };

    const [concResA, concResB] = await Promise.all([
      fetch(`${baseUrl}/api/batches/production-orders/${opConc.id}/subdivide`, {
        method: "POST",
        headers: { ...hAdmin, "Content-Type": "application/json" },
        body: JSON.stringify(concPayload),
      }).then(async (r) => ({ status: r.status, body: await r.json() })),
      fetch(`${baseUrl}/api/batches/production-orders/${opConc.id}/subdivide`, {
        method: "POST",
        headers: { ...hAdmin, "Content-Type": "application/json" },
        body: JSON.stringify(concPayload),
      }).then(async (r) => ({ status: r.status, body: await r.json() })),
    ]);

    const concStatuses = [concResA.status, concResB.status].sort((a, b) => a - b);
    assert.deepEqual(
      concStatuses,
      [201, 409],
      `Duas chamadas simultâneas de /subdivide devem resultar exatamente em [201, 409], obtido [${concStatuses.join(", ")}]`
    );

    const concBatchesAfter = await prisma.opBatch.findMany({
      where: { productionOrderId: opConc.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(concBatchesAfter.length, 2, "Deve haver exatamente 2 lotes após subdivisão concorrente");
    assert.equal(
      concBatchesAfter.reduce((s, b) => s + b.quantity, 0),
      10,
      "Soma de peças deve permanecer exatamente 10 (ZERO duplicação)"
    );
    assert.equal(concBatchesAfter[0].id, opConcOriginalBatch.id, "ID original do primeiro lote deve ser preservado");
    assert.deepEqual(
      concBatchesAfter.map((b) => b.subdivisionCode),
      ["1/2", "2/2"],
      "Sequências devem ser exatamente 1/2 e 2/2"
    );

    console.log("✔ BLOCO 5 APROVADO: /subdivide bloqueia re-desmembramento (409) e serializa chamadas simultâneas sem duplicar peças!");

    // =========================================================================
    // BLOCO 6: PRESERVAÇÃO DA COMPOSIÇÃO NA APROVAÇÃO PARCIAL DA QUALIDADE (EXPEDIÇÃO x RETRABALHO)
    // =========================================================================
    console.log("\n[BLOCO 6] Validando preservação exata da composição na Aprovação Parcial da Qualidade...");

    const secExpedicao = byCode.get("EXPEDICAO")!;
    assert.ok(secExpedicao, "Setor EXPEDICAO deve existir");
    const defectTypeQual = (await prisma.defectType.findFirst({ where: { isActive: true } }))!;
    assert.ok(defectTypeQual, "Tipo de defeito ativo deve existir");

    const qQualComp = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-QUAL-${tag}`,
        customerId: customer.id,
        sellerId: sellerOwner.id,
        designerId: designerUser.id,
        teamName: "Equipe Qualidade Composição",
        productsSummary: "Camisa Polo Dry + Regata Treino",
        totalQuantity: 10,
        budgetAmount: 1100,
        status: "CONVERTIDA_VENDA",
        items: {
          create: [
            {
              productModel: "Camisa Polo Dry",
              fabricType: "DryFit",
              collarType: "Polo",
              gender: "MASCULINO",
              size: "M",
              quantity: 1,
              customName: "BRUNO",
              customNumber: "07",
              unitPrice: 120,
              subtotal: 120,
            },
            {
              productModel: "Camisa Polo Dry",
              fabricType: "DryFit",
              collarType: "Polo",
              gender: "MASCULINO",
              size: "G",
              quantity: 1,
              customName: "CAIO",
              customNumber: "01",
              unitPrice: 120,
              subtotal: 120,
            },
            {
              productModel: "Camisa Polo Dry",
              fabricType: "DryFit",
              collarType: "Polo",
              gender: "MASCULINO",
              size: "G",
              quantity: 4,
              unitPrice: 110,
              subtotal: 440,
            },
            {
              productModel: "Regata Treino",
              fabricType: "DryFit Light",
              collarType: "Careca",
              gender: "FEMININO",
              size: "P",
              quantity: 1,
              customName: "AMANDA",
              customNumber: "07",
              unitPrice: 110,
              subtotal: 110,
            },
            {
              productModel: "Regata Treino",
              fabricType: "DryFit Light",
              collarType: "Careca",
              gender: "FEMININO",
              size: "M",
              quantity: 1,
              customName: "BEATRIZ",
              customNumber: "00",
              unitPrice: 110,
              subtotal: 110,
            },
            {
              productModel: "Regata Treino",
              fabricType: "DryFit Light",
              collarType: "Careca",
              gender: "UNISSEX",
              size: "GG",
              quantity: 2,
              unitPrice: 100,
              subtotal: 200,
            },
          ],
        },
      },
      include: { items: { orderBy: { createdAt: "asc" } } },
    });

    const opQualComp = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-QUAL-${tag}`,
        quotationId: qQualComp.id,
        customerId: customer.id,
        title: "OP Qualidade Aprovação Parcial Composição",
        productType: "Camisa Polo Dry",
        totalQuantityOrdered: 10,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: gestorSacOnly.id,
        sacReviewedAt: new Date(),
      },
    });

    const qualMainBatch = await prisma.opBatch.create({
      data: {
        batchNumber: `${opQualComp.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opQualComp.id,
        quantity: 10,
        currentSectorId: secQualidade.id,
        batchStatus: "PENDING",
      },
    });

    const [qItemBruno07, qItemCaio01, qItemPoloLisas, qItemAmanda07, qItemBeatriz00, qItemRegataLisas] = qQualComp.items;

    // 6.0 Quando composição real existe (COMPLETE), backend DEVE exigir defectiveAllocations e preservar os vínculos em caso de recusa
    const resQualMissingAlloc = await fetch(`${baseUrl}/api/production/batches/${qualMainBatch.id}/quality-inspection`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_PARTIAL",
        totalApproved: 7,
        totalDefective: 3,
        reworkTargetSectorCode: "COSTURA",
        reworkReason: "Tentativa omitindo peças reprovadas",
        defects: [{ defectTypeId: defectTypeQual.id, size: "M", quantity: 3 }],
      }),
    });
    assert.equal(
      resQualMissingAlloc.status,
      400,
      "Backend deve exigir defectiveAllocations (HTTP 400) quando lote possui composição real"
    );
    const missingAllocBody = await resQualMissingAlloc.json();
    assert.equal(missingAllocBody.code, "DEFECTIVE_ALLOCATIONS_REQUIRED");
    const batchesAfterMissing = await prisma.opBatch.findMany({ where: { productionOrderId: opQualComp.id } });
    assert.equal(batchesAfterMissing.length, 1, "Recusa não pode criar sublote nem alterar composição do lote");
    assert.equal(batchesAfterMissing[0].quantity, 10);
    assert.equal(batchesAfterMissing[0].currentSectorId, secQualidade.id);

    // 6.1 Rejeição 400 se defectiveAllocations exceder o saldo real de um item (sem alterar o banco)
    const resQualInvalidAlloc = await fetch(`${baseUrl}/api/production/batches/${qualMainBatch.id}/quality-inspection`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_PARTIAL",
        totalApproved: 8,
        totalDefective: 2,
        reworkTargetSectorCode: "COSTURA",
        reworkReason: "Teste excesso saldo item",
        defects: [{ defectTypeId: defectTypeQual.id, size: "M", quantity: 2 }],
        defectiveAllocations: [{ quotationItemId: qItemBruno07.id, quantity: 2 }], // BRUNO 07 só tem 1 pç!
      }),
    });
    assert.equal(resQualInvalidAlloc.status, 400, "Exceder saldo real de item em defectiveAllocations deve retornar 400");

    // 6.2 Aprovação parcial válida: 3 peças reprovadas (BRUNO 07 + AMANDA 07 + 1 Polo lisa G) -> Retrabalho (2/2)
    //     e saldo real de 7 peças (CAIO 01 + 3 Polo lisas + BEATRIZ 00 + 2 Regata lisas) -> Expedição (1/2)
    const resQualValidPartial = await fetch(`${baseUrl}/api/production/batches/${qualMainBatch.id}/quality-inspection`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_PARTIAL",
        totalApproved: 7,
        totalDefective: 3,
        reworkTargetSectorCode: "COSTURA",
        reworkReason: "Costura desalinhada em BRUNO 07, AMANDA 07 e 1 Polo G",
        notes: "Aprovação parcial com preservação integral da composição",
        defects: [
          { defectTypeId: defectTypeQual.id, size: "M", quantity: 1 },
          { defectTypeId: defectTypeQual.id, size: "P", quantity: 1 },
          { defectTypeId: defectTypeQual.id, size: "G", quantity: 1 },
        ],
        defectiveAllocations: [
          { quotationItemId: qItemBruno07.id, quantity: 1 },
          { quotationItemId: qItemAmanda07.id, quantity: 1 },
          { quotationItemId: qItemPoloLisas.id, quantity: 1 },
        ],
      }),
    });
    assert.equal(resQualValidPartial.status, 201, "Aprovação parcial com defectiveAllocations válida deve retornar 201");
    const qualValidBody = await resQualValidPartial.json();
    const reworkBatchId = qualValidBody.newReworkBatch?.id;
    assert.ok(reworkBatchId, "Sublote de retrabalho deve ser criado");

    const qualBatchesAfter = await prisma.opBatch.findMany({
      where: { productionOrderId: opQualComp.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(qualBatchesAfter.length, 2);
    assert.equal(qualBatchesAfter.reduce((s, b) => s + b.quantity, 0), 10, "Soma das quantidades preservada (7 + 3 = 10)");
    assert.equal(qualBatchesAfter[0].id, qualMainBatch.id, "ID do lote principal preservado no lote 1/2");
    assert.equal(qualBatchesAfter[0].subdivisionCode, "1/2");
    assert.equal(qualBatchesAfter[0].quantity, 7);
    assert.equal(qualBatchesAfter[0].currentSectorId, secExpedicao.id);
    assert.equal(qualBatchesAfter[1].id, reworkBatchId);
    assert.equal(qualBatchesAfter[1].subdivisionCode, "2/2");
    assert.equal(qualBatchesAfter[1].quantity, 3);
    assert.equal(qualBatchesAfter[1].currentSectorId, secCostura.id);
    assert.equal(qualBatchesAfter[1].isUnderRework, true);

    // 6.3 Validar impressão individual do lote de EXPEDIÇÃO (1/2 - 7 peças)
    const resPrintExp = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opQualComp.id}/print?includeValue=true&batchId=${encodeURIComponent(qualMainBatch.id)}`,
      { headers: hAdmin }
    );
    assert.equal(resPrintExp.status, 200);
    const pExp = await resPrintExp.json();
    assert.equal(pExp.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(pExp.printSheet.orderInfo.displayOrderNumber, `${opQualComp.opNumber} — 1/2`);
    assert.equal(pExp.printSheet.batchComposition.status, "COMPLETE");
    assert.equal(pExp.printSheet.totalPieces, 7);
    assert.equal(pExp.printSheet.items.find((i: any) => i.modelName === "Camisa Polo Dry")?.quantity, 4);
    assert.equal(pExp.printSheet.items.find((i: any) => i.modelName === "Regata Treino")?.quantity, 3);
    const expPers = pExp.printSheet.observations.personalizationsByModel.flatMap((g: any) => g.entries);
    assert.equal(expPers.length, 2, "Expedição 1/2 deve conter exatamente CAIO 01 e BEATRIZ 00");
    assert.strictEqual(expPers.find((e: any) => e.customName === "CAIO")?.customNumber, "01");
    assert.strictEqual(expPers.find((e: any) => e.customName === "BEATRIZ")?.customNumber, "00");
    assert.equal(expPers.some((e: any) => e.customName === "BRUNO" || e.customName === "AMANDA"), false, "Peças reprovadas não podem aparecer na Expedição");

    // 6.4 Validar impressão individual do lote de RETRABALHO (2/2 - 3 peças)
    const resPrintRew = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opQualComp.id}/print?includeValue=false&batchId=${encodeURIComponent(reworkBatchId)}`,
      { headers: hAdmin }
    );
    assert.equal(resPrintRew.status, 200);
    const pRew = await resPrintRew.json();
    assert.equal(pRew.printSheet.documentTitle, "PEDIDO APROVADO");
    assert.equal(pRew.printSheet.orderInfo.displayOrderNumber, `${opQualComp.opNumber} — 2/2`);
    assert.equal(pRew.printSheet.batchComposition.status, "COMPLETE");
    assert.equal(pRew.printSheet.totalPieces, 3);
    assert.equal(pRew.printSheet.order.finalValue, undefined, "Opção sem valor preservada na impressão do lote de Retrabalho");
    assert.equal(pRew.printSheet.items.find((i: any) => i.modelName === "Camisa Polo Dry")?.quantity, 2);
    assert.equal(pRew.printSheet.items.find((i: any) => i.modelName === "Regata Treino")?.quantity, 1);
    const rewPers = pRew.printSheet.observations.personalizationsByModel.flatMap((g: any) => g.entries);
    assert.equal(rewPers.length, 2, "Retrabalho 2/2 deve conter exatamente BRUNO 07 e AMANDA 07");
    assert.strictEqual(rewPers.find((e: any) => e.customName === "BRUNO")?.customNumber, "07");
    assert.strictEqual(rewPers.find((e: any) => e.customName === "AMANDA")?.customNumber, "07");
    assert.equal(rewPers.some((e: any) => e.customName === "CAIO" || e.customName === "BEATRIZ"), false, "Peças aprovadas não podem aparecer no Retrabalho");

    // Conferir partição exata (cada peça uma única vez: 7 + 3 = 10, união das 4 personalizações sem duplicidade)
    assert.equal(pExp.printSheet.totalPieces + pRew.printSheet.totalPieces, 10);
    assert.equal(expPers.length + rewPers.length, 4);
    assert.ok(qItemRegataLisas.quantity === 2);

    // 6.5 Lote antigo sem composição detalhada na aprovação parcial -> preserva fluxo existente sem estimar
    const qQualLegacy = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-QLEG-${tag}`,
        customerId: customer.id,
        sellerId: sellerOwner.id,
        teamName: "Equipe Legada Qualidade",
        productsSummary: "Camisa",
        totalQuantity: 10,
        budgetAmount: 800,
        status: "CONVERTIDA_VENDA",
        items: {
          create: [
            { productModel: "Camisa", fabricType: "Dry", collarType: "V", gender: "UNISSEX", size: "M", quantity: 10, unitPrice: 80, subtotal: 800 },
          ],
        },
      },
    });
    const opLegacyQ = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-QLEG-${tag}`,
        quotationId: qQualLegacy.id,
        customerId: customer.id,
        title: "OP Legada Sem Composição Qualidade",
        productType: "Camisa",
        totalQuantityOrdered: 10,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
        sacReviewedById: gestorSacOnly.id,
        sacReviewedAt: new Date(),
      },
    });
    const legacyB1 = await prisma.opBatch.create({
      data: {
        batchNumber: `${opLegacyQ.opNumber} - 1/2`,
        subdivisionCode: "1/2",
        productionOrderId: opLegacyQ.id,
        quantity: 6,
        sizeGridJson: null, // Lote antigo sem composição detalhada!
        currentSectorId: secQualidade.id,
        batchStatus: "PENDING",
      },
    });
    await prisma.opBatch.create({
      data: {
        batchNumber: `${opLegacyQ.opNumber} - 2/2`,
        subdivisionCode: "2/2",
        productionOrderId: opLegacyQ.id,
        quantity: 4,
        sizeGridJson: null,
        currentSectorId: secCostura.id,
        batchStatus: "WAITING",
      },
    });

    // 6.5a Lote legado sem composição não pode aceitar defectiveAllocations estimados/inventados (400)
    const resLegacyInventedAlloc = await fetch(`${baseUrl}/api/production/batches/${legacyB1.id}/quality-inspection`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_PARTIAL",
        totalApproved: 4,
        totalDefective: 2,
        reworkTargetSectorCode: "COSTURA",
        reworkReason: "Tentativa de vincular peça em lote legado sem composição",
        defects: [{ defectTypeId: defectTypeQual.id, size: "M", quantity: 2 }],
        defectiveAllocations: [{ quotationItemId: qItemBruno07.id, quantity: 2 }],
      }),
    });
    assert.equal(resLegacyInventedAlloc.status, 400, "Lote legado sem composição não pode aceitar defectiveAllocations");

    // 6.5b Fluxo legado (sem defectiveAllocations) continua aceito sem estimar composição
    const resLegacyPartial = await fetch(`${baseUrl}/api/production/batches/${legacyB1.id}/quality-inspection`, {
      method: "POST",
      headers: { ...hAdmin, "Content-Type": "application/json" },
      body: JSON.stringify({
        pin: "1234",
        result: "APPROVED_PARTIAL",
        totalApproved: 4,
        totalDefective: 2,
        reworkTargetSectorCode: "COSTURA",
        reworkReason: "Lote antigo sem composição detalhada",
        defects: [{ defectTypeId: defectTypeQual.id, size: "M", quantity: 2 }],
      }),
    });
    assert.equal(resLegacyPartial.status, 201, "Lote antigo sem composição deve continuar funcionando sem defectiveAllocations");
    const legPartialBody = await resLegacyPartial.json();
    const resPrintLegRew = await fetch(
      `${baseUrl}/api/universal-sheet/orders/${opLegacyQ.id}/print?includeValue=false&batchId=${encodeURIComponent(legPartialBody.newReworkBatch.id)}`,
      { headers: hAdmin }
    );
    assert.equal(resPrintLegRew.status, 200);
    const pLegRew = await resPrintLegRew.json();
    assert.equal(pLegRew.printSheet.batchComposition.status, "INCOMPLETE", "Lote legado dividido sem composição deve indicar limitação sem estimar");
    assert.equal(pLegRew.printSheet.batchComposition.canPrintWholeOp, true);
    assert.equal(pLegRew.printSheet.items.length, 0);

    console.log("✔ BLOCO 6 APROVADO: Composição Expedição × Retrabalho preservada na mesma transação e fluxo legado protegido!");
    console.log("\n=== TODOS OS TESTES DE IMPRESSÃO A4, DESMEMBRAMENTO, QUALIDADE E RASTREIO PASSARAM COM SUCESSO! ===");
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
  }
}

run()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("❌ Falha na suíte op-print-and-workflow-tracking:", err);
    process.exit(1);
  });
