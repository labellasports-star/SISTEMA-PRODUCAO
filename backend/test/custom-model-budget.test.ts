import "./setup.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import { hashPassword, generateToken } from "../src/utils/security.js";

let server: http.Server;
let baseUrl: string;

test.before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("Cálculo Automático do Orçamento para Catálogo Administrado, Bloqueio de 'Outros' e Multi-Produtos", async (t) => {
  const timestamp = Date.now();
  const passwordHash = await hashPassword("SenhaForte123@");

  const sectorVendas = await prisma.sector.findUnique({ where: { code: "VENDAS" } });
  assert.ok(sectorVendas, "Setor VENDAS deve existir");

  const seller = await prisma.user.create({
    data: {
      name: `Vendedor Teste ${timestamp}`,
      email: `vendedor.calc.${timestamp}@labella.com`,
      passwordHash,
      role: "VENDEDOR",
      sectorId: sectorVendas.id,
      isActive: true,
    },
  });

  const sellerToken = generateToken({
    userId: seller.id,
    email: seller.email,
    role: seller.role,
  });

  const activeProducts = await prisma.catalogProduct.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
  });
  assert.ok(activeProducts.length >= 2, "Deve haver ao menos 2 produtos ativos no catálogo de teste");
  const catalogProduct =
    activeProducts.find((p) => p.code === "CAMISA_CLASSIC") ||
    activeProducts.find((p) => (p.availableCustomizations || "").includes("Escudo TPU 3D")) ||
    activeProducts[0];
  const secondProduct = activeProducts.find((p) => p.id !== catalogProduct.id) || activeProducts[1];

  await t.test("1.1. Bloqueia modelagem avulsa 'Outros' em POST /api/catalog/calculate-budget", async () => {
    const res = await fetch(`${baseUrl}/api/catalog/calculate-budget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            isCustomModel: true,
            customModelName: "Camisa Retrô Especial",
            unitPrice: "38,90",
            quantity: 50,
          },
        ],
      }),
    });
    assert.equal(res.status, 400);
  });

  await t.test("1.2. Calcular 50 peças com opcionais: TPU 3D (+15) e Nome/Número (+0)", async () => {
    const res = await fetch(`${baseUrl}/api/catalog/calculate-budget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [
          {
            catalogProductId: catalogProduct.id,
            quantity: 50,
            customizations: ["Escudo TPU 3D", "Nome", "Número"],
          },
        ],
      }),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    const expectedUnit = Number((catalogProduct.basePrice + 15.0).toFixed(2));
    const expectedTotal = Number((expectedUnit * 50).toFixed(2));
    assert.equal(data.items[0].basePrice, catalogProduct.basePrice);
    assert.equal(data.items[0].customizationTotalPerUnit, 15.0);
    assert.equal(data.items[0].unitPrice, expectedUnit);
    assert.equal(data.items[0].subtotal, expectedTotal);
    assert.equal(data.finalTotal, expectedTotal);
  });

  await t.test("1.3. Rejeitar modelagem inexistente em calculate-budget e POST /api/quotations", async () => {
    const resMissing = await fetch(`${baseUrl}/api/catalog/calculate-budget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ catalogProductId: "inexistente-id", quantity: 10 }],
      }),
    });
    assert.equal(resMissing.status, 400);

    const resOutrosPost = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        customer: { companyName: "Bloq", contactName: "Ana", phone: "11999998888" },
        teamName: "Bloq Outros",
        items: [
          {
            isCustomModel: true,
            customModelName: "Avulso",
            productModel: "Outros",
            gender: "UNISSEX",
            size: "G",
            unitPrice: 50,
            quantity: 10,
          },
        ],
      }),
    });
    assert.equal(resOutrosPost.status, 400);
  });

  let quotationId = "";

  await t.test("2. Criar pré-venda com modelagem ativa do catálogo + tecido/gola 'Outros'", async () => {
    const expectedTotal = Number((catalogProduct.basePrice * 50).toFixed(2));
    const res = await fetch(`${baseUrl}/api/quotations`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        customer: {
          companyName: `Atlética Engenharia ${timestamp}`,
          contactName: "Lucas Mendes",
          phone: "(11) 98888-7777",
        },
        teamName: "Lobos da Engenharia",
        totalQuantity: 50,
        budgetAmount: 1.0,
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "UNISSEX",
            size: "G",
            quantity: 50,
            isCustomFabric: true,
            customFabricName: "Tecido Especial Dry Mesh",
            fabricType: "Tecido Especial Dry Mesh",
            isCustomCollar: true,
            customCollarName: "Gola Especial Y",
            collarType: "Gola Especial Y",
            customizationNotes: "Nome Individual, Número Individual",
          },
        ],
      }),
    });

    assert.equal(res.status, 201);
    const created = await res.json();
    quotationId = created.id;
    assert.equal(created.totalQuantity, 50);
    assert.equal(created.budgetAmount, expectedTotal);
    assert.equal(created.items[0].isCustomModel, false);
    assert.equal(created.items[0].isCustomFabric, true);
    assert.equal(created.items[0].isCustomCollar, true);
  });

  await t.test("3. Multi-produtos ativos do catálogo somados no mesmo orçamento", async () => {
    const qty1 = 15;
    const qty2 = 25;
    const sub1 = Number((catalogProduct.basePrice * qty1).toFixed(2));
    const sub2 = Number((secondProduct.basePrice * qty2).toFixed(2));
    const totalExpected = Number((sub1 + sub2).toFixed(2));

    const res = await fetch(`${baseUrl}/api/quotations/${quotationId}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        items: [
          {
            catalogProductId: catalogProduct.id,
            productModel: catalogProduct.name,
            gender: "UNISSEX",
            size: "G",
            quantity: qty1,
          },
          {
            catalogProductId: secondProduct.id,
            productModel: secondProduct.name,
            gender: "UNISSEX",
            size: "G",
            quantity: qty2,
          },
        ],
      }),
    });

    assert.equal(res.status, 200);
    const updated = await res.json();
    assert.equal(updated.totalQuantity, qty1 + qty2);
    assert.equal(updated.budgetAmount, totalExpected);
    assert.equal(updated.items.length, 2);
  });
});
