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
  console.log(`\n=== SUÍTE: CATÁLOGO ADMINISTRADO (EXCLUSIVO ADMIN) + 3 MODELAGENS × 8 ARTES ===`);

  const tag = Date.now().toString().slice(-6);
  const pwdHash = await hashPassword("SenhaCatalog123@");
  const pinHash = await hashPin("1234");

  const sectors = await prisma.sector.findMany();
  const byCode = new Map(sectors.map((s) => [s.code, s]));
  const secPreVenda = byCode.get("PRE_VENDA")!;
  const secVendas = byCode.get("VENDAS")!;
  const secDesign = byCode.get("DESIGNER")!;
  const secSac = byCode.get("SAC_INTERNO")!;

  const [adminUser, gestorUser, sellerUser, vendasOpUser, designerUser, sacUser] = await Promise.all([
    prisma.user.create({
      data: {
        name: `Admin Catalog ${tag}`,
        email: `admin.cat.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        name: `Gestor Catalog ${tag}`,
        email: `gestor.cat.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
      },
    }),
    prisma.user.create({
      data: {
        name: `Vendedor PreVenda ${tag}`,
        email: `vendedor.cat.${tag}@labella.test`,
        passwordHash: pwdHash,
        role: "VENDEDOR",
        sectorId: secPreVenda.id,
        userSectors: { create: [{ sectorId: secPreVenda.id }] },
      },
    }),
    prisma.user.create({
      data: {
        name: `Operador Vendas ${tag}`,
        email: `vendas.cat.${tag}@labella.test`,
        passwordHash: pwdHash,
        role: "OPERADOR",
        sectorId: secVendas.id,
        userSectors: { create: [{ sectorId: secVendas.id }] },
      },
    }),
    prisma.user.create({
      data: {
        name: `Designer Catalog ${tag}`,
        email: `designer.cat.${tag}@labella.test`,
        passwordHash: pwdHash,
        role: "DESIGNER",
        sectorId: secDesign.id,
        userSectors: { create: [{ sectorId: secDesign.id }] },
      },
    }),
    prisma.user.create({
      data: {
        name: `SAC Catalog ${tag}`,
        email: `sac.cat.${tag}@labella.test`,
        passwordHash: pwdHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secSac.id,
        userSectors: { create: [{ sectorId: secSac.id }] },
      },
    }),
  ]);

  const adminLaunch = `cat_admin_${tag}`;
  const gestorLaunch = `cat_gestor_${tag}`;
  const sellerLaunch = `cat_seller_${tag}`;
  const vendasLaunch = `cat_vendas_${tag}`;
  const designerLaunch = `cat_designer_${tag}`;
  const sacLaunch = `cat_sac_${tag}`;

  const [adminToken, gestorToken, sellerToken, vendasToken, designerToken, sacToken] = await Promise.all([
    login(baseUrl, adminUser.email, "SenhaCatalog123@", adminLaunch),
    login(baseUrl, gestorUser.email, "SenhaCatalog123@", gestorLaunch),
    login(baseUrl, sellerUser.email, "SenhaCatalog123@", sellerLaunch),
    login(baseUrl, vendasOpUser.email, "SenhaCatalog123@", vendasLaunch),
    login(baseUrl, designerUser.email, "SenhaCatalog123@", designerLaunch),
    login(baseUrl, sacUser.email, "SenhaCatalog123@", sacLaunch),
  ]);

  const categoriesRes = await fetch(`${baseUrl}/api/catalog/categories`);
  const categoriesData = await categoriesRes.json();
  assert.equal(categoriesRes.status, 200);
  assert.ok(categoriesData.categories.length >= 1, "Deve existir ao menos 1 categoria");
  const catId = categoriesData.categories[0].id;

  // =========================================================================
  // 1. RBAC ESTRITO: APENAS ADMIN PODE GERENCIAR MODELAGENS
  // =========================================================================
  console.log("[1/6] Validando acesso negado (403) para Pré-Venda, Vendas, Gestor e Designer na API de catálogo...");

  for (const [label, tok, lId] of [
    ["VENDEDOR (Pré-Venda)", sellerToken, sellerLaunch],
    ["OPERADOR (Vendas)", vendasToken, vendasLaunch],
    ["GESTOR", gestorToken, gestorLaunch],
    ["DESIGNER", designerToken, designerLaunch],
  ] as const) {
    const postRes = await fetch(`${baseUrl}/api/catalog/products`, {
      method: "POST",
      headers: authHeaders(tok, lId),
      body: JSON.stringify({
        categoryId: catId,
        code: `BLOQ_${tag}`,
        name: "Tentativa Não Autorizada",
        basePrice: 50,
      }),
    });
    assert.equal(postRes.status, 403, `${label} não pode cadastrar modelagem (esperado 403, veio ${postRes.status})`);

    const adminListRes = await fetch(`${baseUrl}/api/catalog/admin/products`, {
      headers: authHeaders(tok, lId),
    });
    assert.equal(adminListRes.status, 403, `${label} não pode acessar listagem administrativa do catálogo`);
  }

  // =========================================================================
  // 2. ADMIN CADASTRA, EDITA, DESATIVA E REATIVA MODELAGENS
  // =========================================================================
  console.log("[2/6] Validando CRUD completo do Administrador (cadastrar, editar, desativar, reativar)...");

  const createM1 = await fetch(`${baseUrl}/api/catalog/products`, {
    method: "POST",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({
      categoryId: catId,
      code: `CAMISA_PRIME_ADM_${tag}`,
      name: `Camisa Prime Labella ${tag}`,
      description: "Modelagem oficial cadastrada pelo Administrador",
      basePrice: "62,00",
      minQuantity: 10,
      availableFabrics: ["Dry Fit Colmeia", "Dry Fit Tradicional"],
      availableCollars: ["Gola Careca", "Gola V", "Gola Polo"],
      availableGenders: ["MASCULINO", "FEMININO", "UNISSEX"],
    }),
  });
  const m1Data = await createM1.json();
  assert.equal(createM1.status, 201, `Admin deve conseguir cadastrar modelagem: ${JSON.stringify(m1Data)}`);
  const model1 = m1Data.product;
  assert.equal(model1.basePrice, 62);
  assert.equal(model1.isActive, true);

  // Editar preço para R$ 65,00
  const editM1 = await fetch(`${baseUrl}/api/catalog/products/${model1.id}`, {
    method: "PUT",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({ basePrice: "65,00" }),
  });
  const editM1Data = await editM1.json();
  assert.equal(editM1.status, 200);
  assert.equal(editM1Data.product.basePrice, 65);

  // Cadastrar Modelagem 2 e Modelagem 3 (para cenário 3 modelagens × 8 artes)
  const createM2 = await fetch(`${baseUrl}/api/catalog/products`, {
    method: "POST",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({
      categoryId: catId,
      code: `REGATA_PRO_ADM_${tag}`,
      name: `Regata Pro Labella ${tag}`,
      basePrice: "48,00",
      availableFabrics: ["Dry Fit Colmeia", "Dry Fit Tradicional"],
      availableCollars: ["Gola Careca", "Gola V"],
    }),
  });
  const model2 = (await createM2.json()).product;
  assert.equal(createM2.status, 201);

  const createM3 = await fetch(`${baseUrl}/api/catalog/products`, {
    method: "POST",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({
      categoryId: catId,
      code: `CALCAO_DRY_ADM_${tag}`,
      name: `Calção Sublimado Labella ${tag}`,
      basePrice: "40,00",
      availableFabrics: ["Helanca Premium", "Dry Fit Tradicional"],
      availableCollars: [],
    }),
  });
  const model3 = (await createM3.json()).product;
  assert.equal(createM3.status, 201);

  // Cadastrar uma modelagem desativada para provar que Pré-Venda/Vendas não conseguem selecioná-la
  const createDisabled = await fetch(`${baseUrl}/api/catalog/products`, {
    method: "POST",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({
      categoryId: catId,
      code: `DESATIVADA_${tag}`,
      name: `Modelagem Desativada ${tag}`,
      basePrice: "55,00",
      isActive: false,
    }),
  });
  const disabledModel = (await createDisabled.json()).product;
  assert.equal(createDisabled.status, 201);
  assert.equal(disabledModel.isActive, false);

  // Vendedor NÃO pode desativar/editar
  const sellerToggleBlocked = await fetch(`${baseUrl}/api/catalog/products/${model1.id}/status`, {
    method: "PATCH",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(sellerToggleBlocked.status, 403);

  // Pré-Venda e Vendas consultam catálogo ativo: veem model1/2/3 e NÃO veem disabledModel
  const activeCatRes = await fetch(`${baseUrl}/api/catalog/products`, {
    headers: authHeaders(sellerToken, sellerLaunch),
  });
  const activeCat = await activeCatRes.json();
  assert.equal(activeCatRes.status, 200);
  assert.ok(activeCat.products.some((p: any) => p.id === model1.id));
  assert.ok(!activeCat.products.some((p: any) => p.id === disabledModel.id), "Modelagem desativada não pode aparecer na seleção");

  // =========================================================================
  // 3. VALIDAÇÃO BACKEND: BLOQUEAR "OUTROS", INEXISTENTE E DESATIVADA; PRESERVAR "OUTROS" PARA TECIDO E GOLA
  // =========================================================================
  console.log("[3/6] Validando bloqueio de modelagem 'Outros', inexistente e desativada + preservação de 'Outros' em tecido/gola...");

  // 3.1. Pré-Venda/Vendas calculando orçamento com modelagem ativa funciona
  const calcOk = await fetch(`${baseUrl}/api/catalog/calculate-budget`, {
    method: "POST",
    headers: authHeaders(vendasToken, vendasLaunch),
    body: JSON.stringify({
      items: [{ catalogProductId: model1.id, quantity: 20, customizations: ["Escudo TPU 3D"] }],
    }),
  });
  const calcOkData = await calcOk.json();
  assert.equal(calcOk.status, 200);
  assert.equal(calcOkData.finalTotal, 1600); // 20 * (65 + 15)

  // 3.2. Bloquear "Outros" em calculate-budget e POST /api/quotations
  const calcOutros = await fetch(`${baseUrl}/api/catalog/calculate-budget`, {
    method: "POST",
    headers: authHeaders(vendasToken, vendasLaunch),
    body: JSON.stringify({
      items: [{ isCustomModel: true, customModelName: "Avulsa", unitPrice: 50, quantity: 10 }],
    }),
  });
  assert.equal(calcOutros.status, 400, "calculate-budget deve bloquear modelagem avulsa 'Outros'");

  const createOutros = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: { companyName: "Teste Bloq", contactName: "Ana", phone: "(11) 99999-0000" },
      teamName: "Bloq Outros",
      modelRequirements: [
        { isCustomModel: true, productModel: "Outros", customModelName: "Avulsa", negotiatedQuantity: 10, unitPrice: 50 },
      ],
    }),
  });
  assert.equal(createOutros.status, 400, "Nova ficha não pode aceitar modelagem avulsa 'Outros'");

  // 3.3. Bloquear modelagem inexistente
  const createMissing = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: { companyName: "Teste Bloq", contactName: "Ana", phone: "(11) 99999-0000" },
      teamName: "Bloq Inexistente",
      modelRequirements: [
        { catalogProductId: "00000000-0000-0000-0000-000000009999", productModel: "Fantasma", negotiatedQuantity: 10 },
      ],
    }),
  });
  assert.equal(createMissing.status, 400, "Nova ficha não pode aceitar modelagem inexistente");

  // 3.4. Bloquear modelagem desativada
  const createDisabledQ = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: { companyName: "Teste Bloq", contactName: "Ana", phone: "(11) 99999-0000" },
      teamName: "Bloq Desativada",
      modelRequirements: [
        { catalogProductId: disabledModel.id, productModel: disabledModel.name, negotiatedQuantity: 10 },
      ],
    }),
  });
  assert.equal(createDisabledQ.status, 400, "Nova ficha não pode aceitar modelagem desativada");

  // 3.5. PRESERVAR "Outros" para TECIDO e GOLA em ficha com modelagem ativa!
  const createCustomFabricCollar = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: { companyName: "Clube Tecido Especial", contactName: "Beto", phone: "(11) 98888-2222" },
      teamName: "Time Tecido e Gola Outros",
      items: [
        {
          catalogProductId: model1.id,
          productModel: model1.name,
          gender: "MASCULINO",
          size: "G",
          quantity: 12,
          isCustomFabric: true,
          customFabricName: "Malha Jacquard Importada 160g",
          fabricType: "Malha Jacquard Importada 160g",
          isCustomCollar: true,
          customCollarName: "Gola Retilínea Dupla Especial",
          collarType: "Gola Retilínea Dupla Especial",
        },
      ],
    }),
  });
  const customFcData = await createCustomFabricCollar.json();
  assert.equal(createCustomFabricCollar.status, 201, `Outros para tecido/gola deve continuar funcionando: ${JSON.stringify(customFcData)}`);
  assert.equal(customFcData.items[0].isCustomFabric, true);
  assert.equal(customFcData.items[0].customFabricName, "Malha Jacquard Importada 160g");
  assert.equal(customFcData.items[0].isCustomCollar, true);
  assert.equal(customFcData.items[0].customCollarName, "Gola Retilínea Dupla Especial");

  // =========================================================================
  // 4. REATIVAR MODELAGEM FAZ ELA APARECER IMEDIATAMENTE; DESATIVAR PRESERVA VÍNCULO EXISTENTE
  // =========================================================================
  console.log("[4/6] Validando reativação imediata e preservação de vínculos após desativação...");

  const reactivateRes = await fetch(`${baseUrl}/api/catalog/products/${disabledModel.id}/status`, {
    method: "PATCH",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({ isActive: true }),
  });
  assert.equal(reactivateRes.status, 200);

  const activeAfterReactivate = await (await fetch(`${baseUrl}/api/catalog/products`)).json();
  assert.ok(activeAfterReactivate.products.some((p: any) => p.id === disabledModel.id));

  // Desativar de volta
  await fetch(`${baseUrl}/api/catalog/products/${disabledModel.id}/status`, {
    method: "PATCH",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({ isActive: false }),
  });

  // =========================================================================
  // 5. CENÁRIO COMPLETO 3 MODELAGENS (CADASTRADAS PELO ADMIN) × 8 ARTES ATÉ A IMPRESSÃO A4
  // =========================================================================
  console.log("[5/6] Executando cenário 3 modelagens cadastradas pelo Admin × 8 artes até impressão A4...");

  const qRes = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      customer: { companyName: "Atlética Validada Admin", contactName: "Fernanda", phone: "(11) 97777-3333" },
      teamName: `Copa 3x8 Catálogo Admin ${tag}`,
      briefingText: "3 modelagens oficiais cadastradas pelo Admin e 8 artes distintas.",
      modelRequirements: [
        { catalogProductId: model1.id, productModel: model1.name, negotiatedQuantity: 20 },
        { catalogProductId: model2.id, productModel: model2.name, negotiatedQuantity: 12 },
        { catalogProductId: model3.id, productModel: model3.name, negotiatedQuantity: 8 },
      ],
    }),
  });
  const qData = await qRes.json();
  assert.equal(qRes.status, 201, `Criação simplificada 3x8 falhou: ${JSON.stringify(qData)}`);
  assert.equal(qData.totalQuantity, 40);
  // 20*65 + 12*48 + 8*40 = 1300 + 576 + 320 = 2196
  assert.equal(Number(qData.budgetAmount), 2196);

  const req1 = qData.modelRequirements[0];
  const req2 = qData.modelRequirements[1];
  const req3 = qData.modelRequirements[2];

  // Aceite + solicitar arte
  const accRes = await fetch(`${baseUrl}/api/quotations/${qData.id}/accept-and-request-art`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      desiredDeadline: "2026-12-28T12:00:00.000Z",
      acceptedBy: "Fernanda",
      requestArt: true,
    }),
  });
  assert.equal(accRes.status, 200);

  // Designer assume e envia 8 artes
  const claimRes = await fetch(`${baseUrl}/api/design/${qData.id}/claim`, {
    method: "POST",
    headers: authHeaders(designerToken, designerLaunch),
  });
  assert.equal(claimRes.status, 200);

  const pngBuf = makeSamplePngBuffer();
  const createdArts: any[] = [];
  for (let i = 1; i <= 8; i++) {
    const code = `Arte 0${i}`;
    const up = await uploadFile(baseUrl, designerToken, designerLaunch, "artwork", `adm-arte-0${i}.png`, pngBuf, "image/png");
    const artRes = await fetch(`${baseUrl}/api/design/${qData.id}/artworks`, {
      method: "POST",
      headers: authHeaders(designerToken, designerLaunch),
      body: JSON.stringify({
        code,
        name: `${code} — Variante ${i}`,
        colorHint: i <= 3 || i === 8 ? "Azul-marinho" : i <= 5 ? "Preta" : i === 6 ? "Branca" : "Vermelha",
        files: [
          {
            fileRole: "PREVIEW",
            viewLabel: "Frente",
            fileName: up.fileName,
            originalName: up.originalName,
            fileExtension: "PNG",
            fileSize: up.fileSize,
            fileUrl: up.fileUrl,
          },
        ],
      }),
    });
    const artData = await artRes.json();
    assert.equal(artRes.status, 201);
    createdArts.push(artData.artwork || artData);
  }

  await fetch(`${baseUrl}/api/design/${qData.id}/submit-for-approval`, {
    method: "POST",
    headers: authHeaders(designerToken, designerLaunch),
    body: JSON.stringify({ notes: "8 artes prontas" }),
  });

  // Aprovar todas as 8 artes lado a lado
  const approveRes = await fetch(`${baseUrl}/api/quotations/${qData.id}/client-approval`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      approvedByPerson: "Fernanda",
      feedbackNotes: "Todas as 8 artes aprovadas.",
      approvedArtworks: createdArts.map((a) => ({ artworkId: a.id, versionId: a.versions[0].id })),
    }),
  });
  assert.equal(approveRes.status, 200);

  // Montar os 8 grupos de produção (incluindo RAFAEL · 07 na Arte 03 e Arte 05 preta separada!)
  const saveGroupsRes = await fetch(`${baseUrl}/api/quotations/${qData.id}/production-groups`, {
    method: "PUT",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({
      groups: [
        {
          modelRequirementId: req1.id,
          catalogProductId: model1.id,
          productModel: model1.name,
          colorName: "Azul-marinho",
          artworkId: createdArts[0].id,
          fabricType: "Dry Fit Colmeia",
          collarType: "Gola Careca",
          printPosition: "Frente e Costas",
          grade: [{ gender: "MASCULINO", size: "M", quantity: 5, pieces: [{ customName: "LUCAS", customNumber: "04" }] }],
        },
        {
          modelRequirementId: req1.id,
          catalogProductId: model1.id,
          productModel: model1.name,
          colorName: "Azul-marinho",
          artworkId: createdArts[1].id,
          fabricType: "Dry Fit Colmeia",
          collarType: "Gola V",
          printPosition: "Frente e Costas",
          grade: [{ gender: "MASCULINO", size: "GG", quantity: 3, pieces: [{ customName: "BRUNO", customNumber: "01" }] }],
        },
        {
          modelRequirementId: req1.id,
          catalogProductId: model1.id,
          productModel: model1.name,
          colorName: "Azul-marinho",
          artworkId: createdArts[2].id,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola Careca",
          printPosition: "Frente e Costas",
          optionals: "Escudo TPU 3D (+R$ 15)",
          grade: [{ gender: "MASCULINO", size: "G", quantity: 4, pieces: [{ customName: "RAFAEL", customNumber: "07" }] }],
        },
        {
          modelRequirementId: req1.id,
          catalogProductId: model1.id,
          productModel: model1.name,
          colorName: "Preta",
          artworkId: createdArts[3].id,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola V",
          printPosition: "Frente e Costas",
          grade: [{ gender: "MASCULINO", size: "M", quantity: 4 }],
        },
        {
          modelRequirementId: req1.id,
          catalogProductId: model1.id,
          productModel: model1.name,
          colorName: "Preta",
          artworkId: createdArts[4].id,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola Polo",
          printPosition: "Frente e Costas",
          grade: [{ gender: "FEMININO", size: "P", quantity: 4, pieces: [{ customName: "JULIANA", customNumber: "02" }] }],
        },
        {
          modelRequirementId: req2.id,
          catalogProductId: model2.id,
          productModel: model2.name,
          colorName: "Branca",
          artworkId: createdArts[5].id,
          fabricType: "Dry Fit Colmeia",
          collarType: "Gola Careca",
          printPosition: "Frente e Costas",
          grade: [{ gender: "MASCULINO", size: "G", quantity: 6 }],
        },
        {
          modelRequirementId: req2.id,
          catalogProductId: model2.id,
          productModel: model2.name,
          colorName: "Vermelha",
          artworkId: createdArts[6].id,
          fabricType: "Dry Fit Tradicional",
          collarType: "Gola V",
          printPosition: "Frente",
          grade: [{ gender: "UNISSEX", size: "M", quantity: 6 }],
        },
        {
          modelRequirementId: req3.id,
          catalogProductId: model3.id,
          productModel: model3.name,
          colorName: "Azul-marinho",
          artworkId: createdArts[7].id,
          fabricType: "Helanca Premium",
          collarType: "Sem Gola",
          printPosition: "Perna Direita",
          grade: [{ gender: "MASCULINO", size: "M", quantity: 8, pieces: [{ customNumber: "07" }] }],
        },
      ],
    }),
  });
  const saveGroupsData = await saveGroupsRes.json();
  assert.equal(saveGroupsRes.status, 200, `Salvar grupos falhou: ${JSON.stringify(saveGroupsData)}`);
  assert.equal(saveGroupsData.modelBalances.allBalanced, true);

  // Converter em OP
  const convRes = await fetch(`${baseUrl}/api/quotations/${qData.id}/convert-to-op`, {
    method: "POST",
    headers: authHeaders(sellerToken, sellerLaunch),
    body: JSON.stringify({ promisedDeliveryDate: "2026-12-28T12:00:00.000Z" }),
  });
  const convData = await convRes.json();
  assert.equal(convRes.status, 201, `Conversão OP falhou: ${JSON.stringify(convData)}`);
  const opId = convData.productionOrder.id;

  // SAC aprova e imprime ficha A4 agrupada
  const sacApprove = await fetch(`${baseUrl}/api/sac/${opId}/approve`, {
    method: "POST",
    headers: authHeaders(sacToken, sacLaunch),
    body: JSON.stringify({ pin: "1234", notes: "Revisado SAC" }),
  });
  assert.equal(sacApprove.status, 200);

  const printRes = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=true`, {
    headers: authHeaders(sellerToken, sellerLaunch),
  });
  const printData = await printRes.json();
  assert.equal(printRes.status, 200);
  assert.equal(printData.printSheet.documentTitle, "PEDIDO APROVADO");
  assert.equal(printData.printSheet.hasStructuredGroups, true);
  assert.equal(printData.printSheet.modelSections.length, 3);
  assert.equal(printData.printSheet.flatGroups.length, 8);
  const g3 = printData.printSheet.flatGroups.find((g: any) => g.artworkCode === "Arte 03");
  assert.ok(g3, "Arte 03 deve estar presente");
  assert.ok(
    g3.personalizations.some((p: any) => p.customName === "RAFAEL" && p.customNumber === "07"),
    "RAFAEL · 07 deve estar vinculado à Arte 03"
  );

  // =========================================================================
  // 6. DESATIVAR MODELAGEM JÁ VINCULADA PRESERVA LEITURA E IMPRESSÃO DA OP EXISTENTE
  // =========================================================================
  console.log("[6/6] Validando que desativar modelagem já usada preserva vínculos, leitura e impressão da OP...");

  const deactM1 = await fetch(`${baseUrl}/api/catalog/products/${model1.id}/status`, {
    method: "PATCH",
    headers: authHeaders(adminToken, adminLaunch),
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(deactM1.status, 200);

  const printAfterDeact = await fetch(`${baseUrl}/api/universal-sheet/orders/${opId}/print?includeValue=false`, {
    headers: authHeaders(sellerToken, sellerLaunch),
  });
  assert.equal(printAfterDeact.status, 200, "OP existente continua imprimindo após desativação da modelagem");

  const adminAfterDeact = await (
    await fetch(`${baseUrl}/api/catalog/admin/products`, { headers: authHeaders(adminToken, adminLaunch) })
  ).json();
  const m1Entry = adminAfterDeact.products.find((p: any) => p.id === model1.id);
  assert.ok(m1Entry && m1Entry.isActive === false && m1Entry.usage.totalLinks > 0, "Vínculos históricos devem ser preservados");

  console.log("✔ TODOS OS 6 BLOCOS DO CATÁLOGO ADMINISTRADO + 3×8 PASSARAM 100%!");
  await prisma.$disconnect();
  server.close();
  process.exit(0);
}

run().catch(async (err) => {
  console.error("❌ ERRO NA SUÍTE CATÁLOGO ADMINISTRADO:", err);
  try {
    await prisma.$disconnect();
  } catch {}
  server.close();
  process.exit(1);
});
