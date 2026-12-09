import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import http from "node:http";
import { hashPin, hashPassword } from "../src/utils/security.js";

test("Campos de Personalização por Peça na Grade de Tamanhos da Pré-Venda", async (t) => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://localhost:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(resolve));
  });

  const timestamp = Date.now();

  // 1. Criar usuários de teste
  const seller = await prisma.user.create({
    data: {
      name: `Vendedor Personalizacao ${timestamp}`,
      email: `vendedor.pers.${timestamp}@labella.com`,
      passwordHash: await hashPassword("senha123"),
      role: "VENDEDOR",
    },
  });

  const manager = await prisma.user.create({
    data: {
      name: `Gestor Personalizacao ${timestamp}`,
      email: `gestor.pers.${timestamp}@labella.com`,
      passwordHash: await hashPassword("senha123"),
      role: "GESTOR",
      signaturePinHash: await hashPin("1234"),
    },
  });

  // Login do Vendedor
  const resLoginSeller = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: seller.email, password: "senha123" }),
  });
  assert.equal(resLoginSeller.status, 200);
  const { token: sellerToken } = await resLoginSeller.json();

  // Obter produto do catálogo
  const catalogProduct = await prisma.catalogProduct.findFirst({
    where: { isActive: true },
  });
  assert.ok(catalogProduct, "Deve existir ao menos um produto no catálogo");

  // TESTE 1: Estado 1 - Sem personalização (nem Nome nem Número)
  await t.test("Estado 1: Sem personalização - orçamento calculado sem acréscimo e sem nomes/números", async () => {
    const res = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        customer: {
          companyName: `Cliente Sem Custom ${timestamp}`,
          contactName: "Carlos",
          phone: "11988887777",
        },
        teamName: "Time Sem Custom",
        productsSummary: catalogProduct.name,
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "UNISSEX",
            size: "G",
            quantity: 10,
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const quot = await res.json();
    assert.equal(quot.totalQuantity, 10);
    assert.equal(quot.items.length, 1);
    assert.equal(quot.items[0].customName, null);
    assert.equal(quot.items[0].customNumber, null);
    assert.equal(quot.budgetAmount, Number((catalogProduct.basePrice * 10).toFixed(2)));
  });

  // TESTE 2: Estado 2 - Apenas 'Nome' marcado (Nome Individual sem acréscimo R$ 0,00)
  await t.test("Estado 2: Apenas Nome marcado - salva nome e preserva número nulo", async () => {
    const res = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        customer: {
          companyName: `Cliente Apenas Nome ${timestamp}`,
          contactName: "Roberto",
          phone: "11988887776",
        },
        teamName: "Time Só Nome",
        productsSummary: catalogProduct.name,
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "MASCULINO",
            size: "M",
            quantity: 10,
            customizationNotes: "Nome Individual",
            pieces: Array.from({ length: 10 }, (_, i) => ({
              customName: `JOGADOR ${i + 1}`,
              customNumber: undefined,
            })),
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const quot = await res.json();
    assert.equal(quot.totalQuantity, 10);
    assert.equal(quot.items.length, 10);
    // Cada peça desdobrada deve ter seu respectivo nome e número nulo
    assert.equal(quot.items[0].customName, "JOGADOR 1");
    assert.equal(quot.items[0].customNumber, null);
    assert.equal(quot.items[9].customName, "JOGADOR 10");
    assert.equal(quot.items[9].customNumber, null);
    // Sem acréscimo de custo
    assert.equal(quot.budgetAmount, Number((catalogProduct.basePrice * 10).toFixed(2)));
  });

  // TESTE 3: Estado 3 - Apenas 'Número' marcado (preservando formato texto '07')
  await t.test("Estado 3: Apenas Número marcado - preserva formato texto como '07' e '00'", async () => {
    const res = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        customer: {
          companyName: `Cliente Apenas Numero ${timestamp}`,
          contactName: "Fernanda",
          phone: "11988887775",
        },
        teamName: "Time Só Numero",
        productsSummary: catalogProduct.name,
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "FEMININO",
            size: "P",
            quantity: 10,
            customizationNotes: "Número Individual",
            pieces: [
              { customNumber: "07" },
              { customNumber: "00" },
              { customNumber: "09" },
              { customNumber: "10" },
              { customNumber: "11" },
              { customNumber: "12" },
              { customNumber: "13" },
              { customNumber: "14" },
              { customNumber: "15" },
              { customNumber: "16" },
            ],
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const quot = await res.json();
    assert.equal(quot.totalQuantity, 10);
    assert.equal(quot.items.length, 10);
    assert.equal(quot.items[0].customNumber, "07");
    assert.equal(quot.items[0].customName, null);
    assert.equal(quot.items[1].customNumber, "00");
    assert.equal(quot.items[2].customNumber, "09");
    assert.equal(quot.budgetAmount, Number((catalogProduct.basePrice * 10).toFixed(2)));
  });

  // TESTE 4: Estado 4 - Ambos marcados (Nome e Número) com duas peças do mesmo tamanho com dados diferentes
  let twoPiecesQuotationId = "";
  await t.test("Estado 4: Duas peças do mesmo tamanho (Unissex G) com dados diferentes e autorização PIN (< 10 pcs)", async () => {
    const res = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        customer: {
          companyName: `Cliente 2 Pecas Custom ${timestamp}`,
          contactName: "Lucas Silva",
          phone: "11988887774",
        },
        teamName: "Dupla Personalizada",
        productsSummary: "Camisa Polo Especial",
        managerPin: "1234",
        managerId: manager.id,
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "UNISSEX",
            size: "G",
            quantity: 2,
            customizationNotes: "Nome Individual, Número Individual",
            pieces: [
              { customName: "SILVA", customNumber: "07" },
              { customName: "SANTOS", customNumber: "10" },
            ],
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const quot = await res.json();
    twoPiecesQuotationId = quot.id;

    assert.equal(quot.totalQuantity, 2);
    assert.equal(quot.items.length, 2);

    // Peça 1: SILVA #07
    assert.equal(quot.items[0].gender, "UNISSEX");
    assert.equal(quot.items[0].size, "G");
    assert.equal(quot.items[0].quantity, 1);
    assert.equal(quot.items[0].customName, "SILVA");
    assert.equal(quot.items[0].customNumber, "07");
    assert.equal(quot.items[0].unitPrice, catalogProduct.basePrice);
    assert.equal(quot.items[0].subtotal, catalogProduct.basePrice);

    // Peça 2: SANTOS #10
    assert.equal(quot.items[1].gender, "UNISSEX");
    assert.equal(quot.items[1].size, "G");
    assert.equal(quot.items[1].quantity, 1);
    assert.equal(quot.items[1].customName, "SANTOS");
    assert.equal(quot.items[1].customNumber, "10");
    assert.equal(quot.items[1].unitPrice, catalogProduct.basePrice);
    assert.equal(quot.items[1].subtotal, catalogProduct.basePrice);

    // Total orçado: 2 * basePrice
    assert.equal(quot.budgetAmount, Number((catalogProduct.basePrice * 2).toFixed(2)));
    assert.equal(quot.minQtyAuthorizedById, manager.id);
  });

  // TESTE 5: Reabrir a ficha para consulta / edição e verificar persistência dos dados
  await t.test("Reabertura da ficha: restaura valores e dados individuais de cada peça", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${twoPiecesQuotationId}`, {
      headers: { Authorization: `Bearer ${sellerToken}` },
    });
    assert.equal(res.status, 200);
    const quot = await res.json();

    assert.equal(quot.totalQuantity, 2);
    assert.equal(quot.items.length, 2);
    assert.equal(quot.items[0].customName, "SILVA");
    assert.equal(quot.items[0].customNumber, "07");
    assert.equal(quot.items[1].customName, "SANTOS");
    assert.equal(quot.items[1].customNumber, "10");
  });

  // TESTE 6: Edição da ficha: alterar dados da Peça 2 e adicionar uma Peça 3
  await t.test("Edição da ficha: altera dados da Peça 2 e adiciona Peça 3", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${twoPiecesQuotationId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        managerPin: "1234",
        managerId: manager.id,
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "UNISSEX",
            size: "G",
            quantity: 3,
            customizationNotes: "Nome Individual, Número Individual",
            pieces: [
              { customName: "SILVA", customNumber: "07" },
              { customName: "OLIVEIRA", customNumber: "99" },
              { customName: "SOUZA", customNumber: "01" },
            ],
          },
        ],
      }),
    });

    assert.equal(res.status, 200);
    const quot = await res.json();
    assert.equal(quot.totalQuantity, 3);
    assert.equal(quot.items.length, 3);
    assert.equal(quot.items[0].customName, "SILVA");
    assert.equal(quot.items[0].customNumber, "07");
    assert.equal(quot.items[1].customName, "OLIVEIRA");
    assert.equal(quot.items[1].customNumber, "99");
    assert.equal(quot.items[2].customName, "SOUZA");
    assert.equal(quot.items[2].customNumber, "01");
    assert.equal(quot.budgetAmount, Number((catalogProduct.basePrice * 3).toFixed(2)));
  });

  // TESTE 7: Ficha Universal consolida a grade e exibe personalizações
  await t.test("Ficha Universal exibe as personalizações individuais e consolida a grade", async () => {
    const res = await fetch(`${baseUrl}/api/universal-sheet/quotation/${twoPiecesQuotationId}`, {
      headers: { Authorization: `Bearer ${sellerToken}` },
    });
    assert.equal(res.status, 200);
    const sheet = await res.json();

    assert.equal(sheet.consolidatedSizeGrid["G"], 3);
    assert.equal(sheet.items.length, 3);
    assert.equal(sheet.items[0].customName, "SILVA");
    assert.equal(sheet.items[0].customNumber, "07");
    assert.equal(sheet.items[1].customName, "OLIVEIRA");
    assert.equal(sheet.items[1].customNumber, "99");
    assert.equal(sheet.items[2].customName, "SOUZA");
    assert.equal(sheet.items[2].customNumber, "01");
  });

  // TESTE 8: Conversão para Ordem de Produção (OP) preserva dados das peças
  await t.test("Conversão para Ordem de Produção (OP) preserva personalizações e grade", async () => {
    // 1. Aprovar arte primeiro para permitir conversão
    await prisma.quotation.update({
      where: { id: twoPiecesQuotationId },
      data: {
        status: "ORCAMENTO_APROVADO",
        isArtworkApproved: true,
        artworkApprovalDate: new Date(),
        artworkApprovedBy: "Cliente Teste",
      },
    });

    const resConv = await fetch(`${baseUrl}/api/quotations/${twoPiecesQuotationId}/convert-to-op`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        promisedDeliveryDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        technicalNotes: "OP com nomes e números personalizados conferidos",
      }),
    });

    assert.equal(resConv.status, 201);
    const convData = await resConv.json();
    assert.ok(convData.productionOrder, "OP deve ter sido criada");
    assert.equal(convData.productionOrder.totalQuantityOrdered, 3);

    // Consultar Ficha Universal da OP
    const resOpSheet = await fetch(`${baseUrl}/api/universal-sheet/order/${convData.productionOrder.opNumber}`, {
      headers: { Authorization: `Bearer ${sellerToken}` },
    });
    assert.equal(resOpSheet.status, 200);
    const opSheet = await resOpSheet.json();

    assert.equal(opSheet.totalQuantityOrdered, 3);
    assert.equal(opSheet.consolidatedSizeGrid["G"], 3);
    assert.equal(opSheet.quotation.items.length, 3);
    assert.equal(opSheet.quotation.items[0].customName, "SILVA");
    assert.equal(opSheet.quotation.items[0].customNumber, "07");
    assert.equal(opSheet.quotation.items[1].customName, "OLIVEIRA");
    assert.equal(opSheet.quotation.items[1].customNumber, "99");
    assert.equal(opSheet.quotation.items[2].customName, "SOUZA");
    assert.equal(opSheet.quotation.items[2].customNumber, "01");
  });
});
