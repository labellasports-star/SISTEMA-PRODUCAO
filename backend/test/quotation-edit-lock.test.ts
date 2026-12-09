import test from "node:test";
import assert from "node:assert/strict";
import { app } from "../src/server.js";
import { prisma } from "../src/prisma.js";
import http from "node:http";
import { hashPin, hashPassword } from "../src/utils/security.js";

test("Bloqueio de Edição da Ficha Comercial e Controle de Edição no SAC Interno", async (t) => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://localhost:${port}`;

  t.after(async () => {
    await new Promise<void>((resolve) => server.close(resolve));
  });

  const timestamp = Date.now();

  // Obter setores
  const sacSector = await prisma.sector.findUnique({ where: { code: "SAC_INTERNO" } });
  assert.ok(sacSector, "Setor SAC_INTERNO deve existir");

  const costuraSector = await prisma.sector.findUnique({ where: { code: "COSTURA" } });
  assert.ok(costuraSector, "Setor COSTURA deve existir");

  // 1. Criar Usuários
  const seller = await prisma.user.create({
    data: {
      name: `Vendedor Edit Lock ${timestamp}`,
      email: `vendedor.lock.${timestamp}@labella.com`,
      passwordHash: await hashPassword("senha123"),
      role: "VENDEDOR",
    },
  });

  const sacOperator = await prisma.user.create({
    data: {
      name: `Operador SAC ${timestamp}`,
      email: `sac.lock.${timestamp}@labella.com`,
      passwordHash: await hashPassword("senha123"),
      role: "OPERADOR",
      sectorId: sacSector.id,
      signaturePinHash: await hashPin("1234"),
    },
  });

  const costuraOperator = await prisma.user.create({
    data: {
      name: `Operador Costura ${timestamp}`,
      email: `costura.lock.${timestamp}@labella.com`,
      passwordHash: await hashPassword("senha123"),
      role: "OPERADOR",
      sectorId: costuraSector.id,
      signaturePinHash: await hashPin("1234"),
    },
  });

  // Login dos Usuários
  async function login(email: string) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "senha123" }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    return data.token;
  }

  const sellerToken = await login(seller.email);
  const sacToken = await login(sacOperator.email);
  const costuraToken = await login(costuraOperator.email);

  // Criar uma cotação em Pré-Venda
  const resCreate = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sellerToken}`,
    },
    body: JSON.stringify({
      customer: {
        companyName: `Cliente Teste Lock ${timestamp}`,
        contactName: "Roberto",
        phone: "11988889999",
      },
      teamName: "Time Lock Teste",
      productsSummary: "Camisas Promocionais",
      totalQuantity: 15,
      budgetAmount: 1500,
      desiredDeadline: "2026-12-10",
      observations: "Observacao inicial",
      items: [
        {
          productModel: "Camisa Classic Dry Fit",
          gender: "MASCULINO",
          size: "G",
          quantity: 15,
          unitPrice: 100,
          subtotal: 1500,
        },
      ],
    }),
  });
  assert.equal(resCreate.status, 201);
  const quotation = await resCreate.json();

  // TESTE 1: Vendedor consegue editar a ficha antes do encaminhamento / conversão
  await t.test("1. Vendedor consegue editar sua própria ficha em modo pré-venda (antes da conversão)", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${quotation.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        teamName: "Time Lock Teste - Atualizado pelo Vendedor",
        observations: "Observacao editada pelo vendedor antes da OP",
      }),
    });

    assert.equal(res.status, 200);
    const updated = await res.json();
    assert.equal(updated.teamName, "Time Lock Teste - Atualizado pelo Vendedor");
    assert.equal(updated.observations, "Observacao editada pelo vendedor antes da OP");
  });

  // TESTE 2: Operador do SAC não pode editar orçamento em pré-venda (antes de ser OP)
  await t.test("2. Operador do SAC é impedido de editar ficha em fase de pré-venda", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${quotation.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sacToken}`,
      },
      body: JSON.stringify({
        teamName: "Tentativa de alteracao pelo SAC antes da OP",
      }),
    });

    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /Operadores não possuem permissão para editar orçamentos na fase de pré-venda/i);
  });

  // Preparar conversão: aprovar arte e converter em OP
  await prisma.quotation.update({
    where: { id: quotation.id },
    data: {
      status: "ORCAMENTO_APROVADO",
      isArtworkApproved: true,
      artworkApprovalDate: new Date(),
    },
  });

  const resConvert = await fetch(`${baseUrl}/api/quotations/${quotation.id}/convert-to-op`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sellerToken}`,
    },
    body: JSON.stringify({
      promisedDeliveryDate: "2026-12-15",
      technicalNotes: "Aprovado com cliente",
    }),
  });
  assert.equal(resConvert.status, 201);
  const conversionData = await resConvert.json();
  const opId = conversionData.productionOrder.id;

  // TESTE 3: Vendedor é BLOQUEADO ao tentar editar após conversão em OP
  await t.test("3. Vendedor é bloqueado pelo backend ao tentar salvar ficha convertida em OP", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${quotation.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sellerToken}`,
      },
      body: JSON.stringify({
        teamName: "Tentativa Vendedor Apos Conversao",
      }),
    });

    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(
      body.error,
      /A edição da ficha pelo vendedor está bloqueada porque o pedido já foi convertido em Ordem de Produção/i
    );
  });

  // TESTE 4: Operador de outro setor (COSTURA) é BLOQUEADO
  await t.test("4. Operador de outro setor fabril (COSTURA) é bloqueado ao tentar editar no SAC", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${quotation.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${costuraToken}`,
      },
      body: JSON.stringify({
        teamName: "Tentativa Costura",
      }),
    });

    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /Operadores do setor 'COSTURA' não possuem permissão para editar fichas no SAC Interno/i);
  });

  // TESTE 5: Operador autorizado do SAC Interno consegue editar ficha e registra auditoria e campos modificados
  await t.test("5. Operador autorizado do SAC Interno edita a ficha enquanto a OP estiver sob sua responsabilidade e grava auditoria", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${quotation.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sacToken}`,
      },
      body: JSON.stringify({
        teamName: "Time Conferido e Ajustado pelo SAC",
        observations: "Observação técnica de conferência do SAC Interno",
        items: [
          {
            productModel: "Camisa Classic Dry Fit",
            gender: "MASCULINO",
            size: "GG",
            quantity: 15,
            unitPrice: 100,
            subtotal: 1500,
          },
        ],
      }),
    });

    assert.equal(res.status, 200);
    const updated = await res.json();
    assert.equal(updated.teamName, "Time Conferido e Ajustado pelo SAC");
    assert.equal(updated.observations, "Observação técnica de conferência do SAC Interno");
    assert.equal(updated.items[0].size, "GG");

    // Verificar histórico / timeline
    const timelineEntry = await prisma.quotationTimeline.findFirst({
      where: { quotationId: quotation.id },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(timelineEntry, "Timeline deve possuir registro da alteração");
    assert.match(timelineEntry.notes || "", /Ficha alterada por Operador SAC/i);
    assert.match(timelineEntry.notes || "", /Campos modificados/i);
    assert.match(timelineEntry.notes || "", /Nome do Time\/Projeto/i);
    assert.match(timelineEntry.notes || "", /Grade e Tamanhos/i);

    // Verificar audit log
    const audit = await prisma.auditLog.findFirst({
      where: {
        entityId: quotation.id,
        action: "SAC_QUOTATION_SHEET_UPDATED",
      },
      orderBy: { createdAt: "desc" },
    });
    assert.ok(audit, "Deve existir registro de auditoria SAC_QUOTATION_SHEET_UPDATED");
  });

  // Avançar OP para fora do SAC Interno (aprovação SAC para Pré-Diagramação)
  const resApproveSac = await fetch(`${baseUrl}/api/sac/${opId}/approve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${sacToken}`,
    },
    body: JSON.stringify({
      pin: "1234",
      notes: "Aprovado tecnicamente no SAC Interno",
    }),
  });
  assert.equal(resApproveSac.status, 200);

  // TESTE 6: SAC perde a opção e é BLOQUEADO de editar a ficha quando o pedido avança para os próximos setores
  await t.test("6. SAC Interno perde permissão de editar a ficha quando o pedido avança para os próximos setores fabris", async () => {
    const res = await fetch(`${baseUrl}/api/quotations/${quotation.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sacToken}`,
      },
      body: JSON.stringify({
        teamName: "Tentativa SAC Apos Avanco",
      }),
    });

    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(
      body.error,
      /A edição da ficha pelo SAC Interno não é mais permitida pois o pedido já foi aprovado ou avançou para os próximos setores fabris/i
    );
  });
});
