import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { server } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword, hashPin } from "../src/utils/security.js";
import { getArtworkDir, ensureUploadDirectoriesExist } from "../src/utils/storageConfig.js";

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
  console.log("=== SUÍTE: MÚLTIPLAS MODELAGENS NA MESMA FICHA DE PRÉ-VENDA E OP ÚNICA     ===");
  console.log("===============================================================================");

  ensureUploadDirectoriesExist();

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const baseUrl = getBaseUrl();
  const createdFiles: string[] = [];

  try {
    const tag = Date.now().toString().slice(-6);
    const pwdHash = await hashPassword("SenhaTeste123@");
    const pinHash = await hashPin("1234");

    const sectors = await prisma.sector.findMany();
    const byCode = new Map(sectors.map((s) => [s.code, s]));
    const secPreVenda = byCode.get("PRE_VENDA")!;
    const secDesign = byCode.get("DESIGNER")!;
    const secSac = byCode.get("SAC_INTERNO")!;
    const secImp = byCode.get("IMPRESSAO")!;

    assert.ok(secPreVenda && secDesign && secSac && secImp, "Setores obrigatórios devem existir");

    const catalogProducts = await prisma.catalogProduct.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
    });
    assert.ok(catalogProducts.length >= 1, "Deve existir ao menos 1 produto ativo no catálogo");
    const catProd = catalogProducts[0];

    // Criar usuários isolados
    const admin = await prisma.user.create({
      data: {
        name: `Admin Multi ${tag}`,
        email: `admin.multi.${tag}@labella.local`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        sectorId: secPreVenda.id,
        isActive: true,
      },
    });

    const seller = await prisma.user.create({
      data: {
        name: `Vendedor Multi ${tag}`,
        email: `vend.multi.${tag}@labella.local`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "VENDEDOR",
        sectorId: secPreVenda.id,
        isActive: true,
      },
    });

    const designer = await prisma.user.create({
      data: {
        name: `Designer Multi ${tag}`,
        email: `des.multi.${tag}@labella.local`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "DESIGNER",
        sectorId: secDesign.id,
        isActive: true,
      },
    });

    const sacOp = await prisma.user.create({
      data: {
        name: `SAC Op Multi ${tag}`,
        email: `sac.multi.${tag}@labella.local`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secSac.id,
        isActive: true,
      },
    });

    const authHeaders = (token: string, launchId: string) => ({
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-PCP-Launch-Id": launchId,
    });

    const lAdmin = await login(baseUrl, admin.email, "SenhaTeste123@", `mm-adm-${tag}`);
    const lSeller = await login(baseUrl, seller.email, "SenhaTeste123@", `mm-vnd-${tag}`);
    const lDesigner = await login(baseUrl, designer.email, "SenhaTeste123@", `mm-des-${tag}`);
    const lSac = await login(baseUrl, sacOp.email, "SenhaTeste123@", `mm-sac-${tag}`);

    const hAdmin = authHeaders(lAdmin.data.token, `mm-adm-${tag}`);
    const hSeller = authHeaders(lSeller.data.token, `mm-vnd-${tag}`);
    const hDesigner = authHeaders(lDesigner.data.token, `mm-des-${tag}`);
    const hSac = authHeaders(lSac.data.token, `mm-sac-${tag}`);

    // =========================================================================
    // 1. REGRA DE PIN < 10 PEÇAS APLICADA SOBRE O TOTAL CONSOLIDADO DA FICHA
    // =========================================================================
    console.log("  [1/6] Validando regra de PIN (< 10 peças) sobre o total consolidado de múltiplas modelagens...");
    const under10Payload = {
      customer: { companyName: `Cliente PIN ${tag}`, contactName: "Carlos", phone: "11999990001" },
      teamName: `Time PIN Multi ${tag}`,
      totalQuantity: 8,
      budgetAmount: 500,
      items: [
        {
          catalogProductId: catProd.id,
          productModel: catProd.name,
          isCustomModel: false,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola Polo",
          gender: "MASCULINO",
          size: "M",
          quantity: 4,
          unitPrice: catProd.basePrice,
          customizationNotes: "",
        },
        {
          catalogProductId: null,
          productModel: "Regata Treino Especial",
          isCustomModel: true,
          customModelName: "Regata Treino Especial",
          fabricType: "Helanca Premium",
          collarType: "Gola Careca",
          gender: "UNISSEX",
          size: "G",
          quantity: 4,
          unitPrice: 40.0,
          customizationNotes: "",
        },
      ],
    };

    const resNoPin = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: hSeller,
      body: JSON.stringify(under10Payload),
    });
    assert.equal(resNoPin.status, 400, "4 + 4 = 8 peças sem PIN deve retornar 400");

    const resWithPin = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: hSeller,
      body: JSON.stringify({ ...under10Payload, managerPin: "1234", managerId: admin.id }),
    });
    assert.equal(resWithPin.status, 201, "4 + 4 = 8 peças com PIN válido deve retornar 201");
    const qPin = await resWithPin.json();
    assert.equal(qPin.totalQuantity, 8);
    assert.equal(qPin.minQtyApprovedQuantity, 8);
    const expectedPinBudget = Number((4 * catProd.basePrice + 4 * 40.0).toFixed(2));
    assert.equal(Number(qPin.budgetAmount), expectedPinBudget, "Orçamento 4+4 deve somar catálogo + Outros");

    // Aumentar a 2ª modelagem para 6 peças (4 + 6 = 10) dispensa novo PIN
    const resUpTo10 = await fetch(`${baseUrl}/api/quotations/${qPin.id}`, {
      method: "PUT",
      headers: hSeller,
      body: JSON.stringify({
        items: [
          under10Payload.items[0],
          { ...under10Payload.items[1], quantity: 6 },
        ],
      }),
    });
    assert.equal(resUpTo10.status, 200, "4 + 6 = 10 peças deve dispensar PIN");
    const qUp10 = await resUpTo10.json();
    assert.equal(qUp10.totalQuantity, 10);

    // =========================================================================
    // 2. MESMO MODELO COM TECIDOS / GOLAS DIFERENTES MANTIDO SEPARADO
    // =========================================================================
    console.log("  [2/6] Validando separação do mesmo modelo quando adicionado com tecidos ou golas diferentes...");
    const resSameModelDiff = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: hSeller,
      body: JSON.stringify({
        customer: { companyName: `Cliente Variantes ${tag}`, contactName: "Marina", phone: "11999990002" },
        teamName: `Time Variantes ${tag}`,
        totalQuantity: 10,
        budgetAmount: 0,
        items: [
          {
            catalogProductId: catProd.id,
            productModel: catProd.name,
            isCustomModel: false,
            fabricType: "Dry Fit Tradicional",
            collarType: "Gola Polo",
            gender: "MASCULINO",
            size: "M",
            quantity: 5,
            unitPrice: catProd.basePrice,
            customizationNotes: "Nome, Número",
            pieces: [
              { customName: "ANA", customNumber: "07" },
              { customName: "", customNumber: "" },
              { customName: "", customNumber: "" },
              { customName: "", customNumber: "" },
              { customName: "", customNumber: "" },
            ],
          },
          {
            catalogProductId: catProd.id,
            productModel: catProd.name,
            isCustomModel: false,
            fabricType: "Dry Fit Colmeia",
            collarType: "Gola V",
            gender: "FEMININO",
            size: "P",
            quantity: 5,
            unitPrice: catProd.basePrice,
            customizationNotes: "Nome, Número",
            pieces: [
              { customName: "BIA", customNumber: "09" },
              { customName: "", customNumber: "" },
              { customName: "", customNumber: "" },
              { customName: "", customNumber: "" },
              { customName: "", customNumber: "" },
            ],
          },
        ],
      }),
    });
    assert.equal(resSameModelDiff.status, 201);
    const qVar = await resSameModelDiff.json();

    const resVarSheet = await fetch(`${baseUrl}/api/universal-sheet/quotations/${qVar.id}`, {
      headers: hSeller,
    });
    assert.equal(resVarSheet.status, 200);
    const varSheet = await resVarSheet.json();
    assert.equal(varSheet.modelGroups.length, 2, "Mesmo modelo com tecido/gola diferente deve gerar 2 modelGroups separados");
    assert.equal(varSheet.modelGroups[0].fabricName, "Dry Fit Tradicional");
    assert.equal(varSheet.modelGroups[0].collarName, "Gola Polo");
    assert.equal(varSheet.modelGroups[0].totalQuantity, 5);
    assert.equal(varSheet.modelGroups[1].fabricName, "Dry Fit Colmeia");
    assert.equal(varSheet.modelGroups[1].collarName, "Gola V");
    assert.equal(varSheet.modelGroups[1].totalQuantity, 5);
    assert.equal(varSheet.allPersonalizations.length, 2);
    assert.equal(varSheet.allPersonalizations[0].modelGroupIndex, 1);
    assert.equal(varSheet.allPersonalizations[0].customNumber, "07");
    assert.equal(varSheet.allPersonalizations[1].modelGroupIndex, 2);
    assert.equal(varSheet.allPersonalizations[1].customNumber, "09");

    // =========================================================================
    // 3. FICHA COMPLETA: CATÁLOGO (+TPU + NOME/NÚMERO) + OUTROS (SEM TPU + NOME/NÚMERO)
    // =========================================================================
    console.log("  [3/6] Criando ficha com 1 modelo do catálogo (TPU + Nome/Nº) e 1 modelo 'Outros' (Nome/Nº)...");
    const model1Items = [
      {
        catalogProductId: catProd.id,
        productModel: catProd.name,
        isCustomModel: false,
        fabricType: "Dry Fit Tradicional",
        collarType: "Gola Polo",
        gender: "MASCULINO",
        size: "M",
        quantity: 3,
        unitPrice: catProd.basePrice, // base sem TPU; backend soma +15
        customizationNotes: "Escudo TPU 3D (+R$ 15), Nome, Número",
        pieces: [
          { customName: "SILVA", customNumber: "07" },
          { customName: "SOUZA", customNumber: "10" },
          { customName: "LIMA", customNumber: "00" },
        ],
      },
      {
        catalogProductId: catProd.id,
        productModel: catProd.name,
        isCustomModel: false,
        fabricType: "Dry Fit Tradicional",
        collarType: "Gola Polo",
        gender: "FEMININO",
        size: "P",
        quantity: 2,
        unitPrice: catProd.basePrice,
        customizationNotes: "Escudo TPU 3D (+R$ 15), Nome, Número",
      },
    ];

    const model2Items = [
      {
        catalogProductId: null,
        productModel: "Regata Basquete Pro",
        isCustomModel: true,
        customModelName: "Regata Basquete Pro",
        fabricType: "Helanca Premium",
        collarType: "Gola Careca",
        gender: "UNISSEX",
        size: "G",
        quantity: 3,
        unitPrice: 42.5,
        customizationNotes: "Nome, Número",
        pieces: [
          { customName: "COSTA", customNumber: "01" },
          { customName: "DIAS", customNumber: "23" },
          { customName: "", customNumber: "" },
        ],
      },
      {
        catalogProductId: null,
        productModel: "Regata Basquete Pro",
        isCustomModel: true,
        customModelName: "Regata Basquete Pro",
        fabricType: "Helanca Premium",
        collarType: "Gola Careca",
        gender: "MASCULINO",
        size: "GG",
        quantity: 2,
        unitPrice: 42.5,
        customizationNotes: "Nome, Número",
      },
    ];

    const resMain = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: hSeller,
      body: JSON.stringify({
        customer: { companyName: `Atlética Multi ${tag}`, contactName: "Fernanda", phone: "11998887766" },
        teamName: `Pedido Multi ${tag}`,
        totalQuantity: 10,
        budgetAmount: 1.0, // valor propositalmente divergente para confirmar recálculo no backend
        briefingText: "Uniforme completo: polo de passeio + regata de jogo.",
        observations: "Observação inicial da ficha.",
        items: [...model1Items, ...model2Items],
      }),
    });
    assert.equal(resMain.status, 201, "Criação da ficha multi-modelagem deve retornar 201");
    const qMain = await resMain.json();

    const expectedSub1 = Number((5 * (catProd.basePrice + 15)).toFixed(2));
    const expectedSub2 = Number((5 * 42.5).toFixed(2));
    const expectedTotal1 = Number((expectedSub1 + expectedSub2).toFixed(2));

    assert.equal(qMain.totalQuantity, 10, "Total de peças deve ser 5 + 5 = 10");
    assert.equal(
      Number(qMain.budgetAmount),
      expectedTotal1,
      `Orçamento recalculado no backend deve ser ${expectedTotal1} (TPU +15 só no modelo 1, Nome/Nº R$ 0)`
    );
    assert.ok(qMain.productsSummary.includes(catProd.name), "Resumo deve conter modelo 1");
    assert.ok(qMain.productsSummary.includes("Regata Basquete Pro"), "Resumo deve conter modelo 2");

    // =========================================================================
    // 4. EDITAR APENAS OBSERVAÇÃO E DEPOIS APENAS 1 MODELAGEM PRESERVANDO A OUTRA
    // =========================================================================
    console.log("  [4/6] Editando observação e depois apenas o modelo 'Outros' preservando o modelo do catálogo...");
    const resEditObs = await fetch(`${baseUrl}/api/quotations/${qMain.id}`, {
      method: "PUT",
      headers: hSeller,
      body: JSON.stringify({
        observations: "Observação atualizada sem mexer nas modelagens.",
      }),
    });
    assert.equal(resEditObs.status, 200);
    const qAfterObs = await resEditObs.json();
    assert.equal(qAfterObs.observations, "Observação atualizada sem mexer nas modelagens.");
    assert.equal(qAfterObs.totalQuantity, 10);
    assert.equal(Number(qAfterObs.budgetAmount), expectedTotal1);
    assert.ok(
      qAfterObs.items.some((i: any) => i.customName === "SILVA" && i.customNumber === "07"),
      "Personalização 07 do modelo 1 deve permanecer intacta"
    );
    assert.ok(
      qAfterObs.items.some((i: any) => i.customName === "COSTA" && i.customNumber === "01"),
      "Personalização 01 do modelo 2 deve permanecer intacta"
    );

    // Agora alterar apenas a Modelagem 2 (de 5 para 6 peças e unitário de 42.50 para 45.00), preservando Modelagem 1
    const updatedModel2Items = [
      { ...model2Items[0], unitPrice: 45.0 },
      { ...model2Items[1], quantity: 3, unitPrice: 45.0 },
    ];
    const resEditModel2 = await fetch(`${baseUrl}/api/quotations/${qMain.id}`, {
      method: "PUT",
      headers: hSeller,
      body: JSON.stringify({
        items: [...model1Items, ...updatedModel2Items],
      }),
    });
    assert.equal(resEditModel2.status, 200);
    const qAfterEditM2 = await resEditModel2.json();
    const expectedSub2After = Number((6 * 45.0).toFixed(2));
    const expectedTotal2 = Number((expectedSub1 + expectedSub2After).toFixed(2));
    assert.equal(qAfterEditM2.totalQuantity, 11, "Total atualizado deve ser 5 + 6 = 11 peças");
    assert.equal(Number(qAfterEditM2.budgetAmount), expectedTotal2, "Novo total recalculado no backend deve bater exatamente");
    assert.ok(
      qAfterEditM2.items.some((i: any) => i.productModel === catProd.name && i.customNumber === "07"),
      "Modelo 1 e personalização 07 devem permanecer intactos após edição do Modelo 2"
    );

    // =========================================================================
    // 5. DESIGN -> APROVAÇÃO DE ARTE -> CONVERSÃO EM OP ÚNICA -> SAC & FICHA UNIVERSAL
    // =========================================================================
    console.log("  [5/6] Fluxo Design -> Arte -> Conversão em OP única -> SAC -> Ficha Universal -> Impressão A4...");
    const resToDesign = await fetch(`${baseUrl}/api/quotations/${qMain.id}/status`, {
      method: "PUT",
      headers: hSeller,
      body: JSON.stringify({ status: "SOLICITACAO_ARTE" }),
    });
    assert.equal(resToDesign.status, 200);

    const resDesignQueue = await fetch(`${baseUrl}/api/design/queue`, { headers: hDesigner });
    assert.equal(resDesignQueue.status, 200);
    const designQueue = await resDesignQueue.json();
    const designCard = designQueue.find((q: any) => q.id === qMain.id);
    assert.ok(designCard, "Ficha deve aparecer na fila do Design");
    assert.ok(
      designCard.items.some((i: any) => i.productModel === catProd.name) &&
        designCard.items.some((i: any) => i.productModel === "Regata Basquete Pro"),
      "Designer deve receber todas as modelagens da ficha"
    );

    // Designer assume e envia arte
    const resClaim = await fetch(`${baseUrl}/api/design/${qMain.id}/claim`, {
      method: "POST",
      headers: hDesigner,
      body: JSON.stringify({}),
    });
    assert.equal(resClaim.status, 200);

    const artFilename = `arte-multi-${tag}.png`;
    createdFiles.push(writeTestPng(getArtworkDir(), artFilename));
    const resSubArt = await fetch(`${baseUrl}/api/design/${qMain.id}/versions`, {
      method: "POST",
      headers: hDesigner,
      body: JSON.stringify({
        previewUrl: `/api/files/artwork/${artFilename}`,
        changeNotes: "Arte contendo as 2 modelagens (Polo + Regata)",
      }),
    });
    assert.equal(resSubArt.status, 201);

    // Vendedor aprova arte
    const resApproveArt = await fetch(`${baseUrl}/api/quotations/${qMain.id}/client-approval`, {
      method: "POST",
      headers: hSeller,
      body: JSON.stringify({
        decision: "APPROVED",
        approvedByPerson: "Fernanda (Cliente)",
        feedbackNotes: "Aprovado para produção das duas modelagens.",
      }),
    });
    assert.equal(resApproveArt.status, 200);

    // Converter em OP única
    const resConvert = await fetch(`${baseUrl}/api/quotations/${qMain.id}/convert-to-op`, {
      method: "POST",
      headers: hSeller,
      body: JSON.stringify({
        promisedDeliveryDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        technicalNotes: "Conferir escudo TPU 3D apenas na Modelagem 1.",
      }),
    });
    assert.equal(resConvert.status, 201, "Conversão da ficha multi-modelagem deve gerar 1 única OP");
    const conv = await resConvert.json();
    const opId = conv.productionOrder.id;
    assert.equal(conv.productionOrder.totalQuantityOrdered, 11);
    assert.equal(conv.initialBatch.quantity, 11);

    // Conferir na fila do SAC
    const resSacQueue = await fetch(`${baseUrl}/api/sac/queue`, { headers: hSac });
    assert.equal(resSacQueue.status, 200);
    const sacQueue = await resSacQueue.json();
    const sacOpCard = sacQueue.find((o: any) => o.id === opId);
    assert.ok(sacOpCard, "OP deve aparecer na fila de revisão do SAC");
    assert.ok(
      sacOpCard.quotation.items.some((i: any) => i.productModel === catProd.name) &&
        sacOpCard.quotation.items.some((i: any) => i.productModel === "Regata Basquete Pro"),
      "SAC deve visualizar ambas as modelagens na mesma OP"
    );

    // Conferir Ficha Universal (Vendedor vs Operador RBAC)
    const resUnivSeller = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}`, {
      headers: hSeller,
    });
    assert.equal(resUnivSeller.status, 200);
    const univSeller = await resUnivSeller.json();
    assert.equal(univSeller.modelGroups.length, 2, "Ficha Universal deve listar 2 modelGroups");
    assert.equal(univSeller.modelGroups[0].modelName, catProd.name);
    assert.equal(univSeller.modelGroups[0].isCustomModel, false);
    assert.equal(univSeller.modelGroups[0].totalQuantity, 5);
    assert.equal(univSeller.modelGroups[0].subtotalAmount, expectedSub1);
    assert.equal(univSeller.modelGroups[1].modelName, "Regata Basquete Pro");
    assert.equal(univSeller.modelGroups[1].isCustomModel, true);
    assert.equal(univSeller.modelGroups[1].totalQuantity, 6);
    assert.equal(univSeller.modelGroups[1].subtotalAmount, expectedSub2After);

    const resUnivOp = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}`, {
      headers: hSac,
    });
    assert.equal(resUnivOp.status, 200);
    const univOp = await resUnivOp.json();
    assert.equal(univOp.modelGroups.length, 2);
    assert.equal(univOp.modelGroups[0].subtotalAmount, undefined, "OPERADOR não deve receber subtotalAmount financeiro");
    assert.equal(univOp.quotation.budgetAmount, undefined, "OPERADOR não deve receber budgetAmount financeiro");

    // Antes da revisão formal no SAC Interno, a impressão já é permitida mas identificada como "ORÇAMENTO"
    const resPrintBeforeSac = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print`, {
      headers: hSeller,
    });
    assert.equal(resPrintBeforeSac.status, 200, "Impressão antes da revisão no SAC deve ser liberada como ORÇAMENTO");
    const printBeforeSac = await resPrintBeforeSac.json();
    assert.equal(printBeforeSac.printSheet.documentTitle, "ORÇAMENTO");
    assert.equal(printBeforeSac.printSheet.order.statusLabel, "ORÇAMENTO");
    assert.equal(printBeforeSac.printSheet.order.stages[2].statusLabel, "Pendente");

    // =========================================================================
    // 6. EDIÇÃO NO SAC PRESERVA MODELAGENS, SINCRONIZA OP E LIBERA IMPRESSÃO APÓS APROVAÇÃO
    // =========================================================================
    console.log("  [6/6] Validando edição no SAC preservando ambas as modelagens, aprovação e liberação da impressão...");
    const sacEditedModel2 = [
      { ...updatedModel2Items[0] },
      { ...updatedModel2Items[1], quantity: 4 }, // 3 + 4 = 7 pcs no modelo 2 -> total 12 pcs
    ];
    const resSacEdit = await fetch(`${baseUrl}/api/quotations/${qMain.id}`, {
      method: "PUT",
      headers: hSac,
      body: JSON.stringify({
        observations: "Ajuste de +1 peça GG na Regata conferido no SAC.",
        items: [...model1Items, ...sacEditedModel2],
      }),
    });
    assert.equal(resSacEdit.status, 200, "Operador SAC deve conseguir editar ficha pendente no SAC");

    const opSynced = await prisma.productionOrder.findUnique({
      where: { id: opId },
      include: { batches: true },
    });
    assert.equal(opSynced?.totalQuantityOrdered, 12, "OP deve sincronizar totalQuantityOrdered para 12");
    assert.equal(opSynced?.batches[0].quantity, 12, "Lote único 1/1 no SAC deve sincronizar quantity para 12");

    // Aprovar formalmente a revisão no SAC Interno com PIN do operador do SAC
    const resSacApprove = await fetch(`${baseUrl}/api/sac/${opId}/approve`, {
      method: "POST",
      headers: hSac,
      body: JSON.stringify({
        pin: "1234",
        notes: "Revisão completa das duas modelagens confirmada.",
      }),
    });
    assert.equal(resSacApprove.status, 200, "Aprovação do SAC deve retornar 200");

    // Após confirmação da revisão, Vendedor dono e Admin conseguem imprimir com as 2 modelagens preservadas
    const resPrintSellerAfterSac = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=true`, {
      headers: hSeller,
    });
    assert.equal(resPrintSellerAfterSac.status, 200, "Vendedor titular deve imprimir após revisão confirmada");
    const printSellerData = await resPrintSellerAfterSac.json();
    assert.equal(printSellerData.modelGroups.length, 2);
    assert.equal(printSellerData.totalQuantityOrdered, 12);
    assert.equal(printSellerData.allPersonalizations.length, 5);
    const pers07 = printSellerData.allPersonalizations.find((p: any) => p.customName === "SILVA");
    const pers01 = printSellerData.allPersonalizations.find((p: any) => p.customName === "COSTA");
    assert.equal(pers07?.customNumber, "07");
    assert.equal(pers07?.modelGroupIndex, 1);
    assert.equal(pers01?.customNumber, "01");
    assert.equal(pers01?.modelGroupIndex, 2);

    const resPrintAfterSac = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=false`, {
      headers: hAdmin,
    });
    assert.equal(resPrintAfterSac.status, 200);
    const printAfterSac = await resPrintAfterSac.json();
    assert.equal(printAfterSac.modelGroups.length, 2, "Ambas as modelagens devem seguir preservadas após edição do SAC");
    assert.equal(printAfterSac.modelGroups[0].totalQuantity, 5);
    assert.equal(printAfterSac.modelGroups[1].totalQuantity, 7);
    assert.equal(printAfterSac.printSheet.items.length, 2);
    assert.equal(printAfterSac.printSheet.totalPieces, 12);
    assert.equal(printAfterSac.printSheet.order.valueIncluded, false);
    assert.equal(printAfterSac.printSheet.order.finalValue, undefined);

    console.log("✔ TODOS OS TESTES DE MÚLTIPLAS MODELAGENS PASSARAM COM 100% DE EXATIDÃO!");
  } finally {
    for (const f of createdFiles) {
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {}
      }
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("❌ Falha na suíte multi-modelagem-quotation.test.ts:", err);
  process.exit(1);
});
