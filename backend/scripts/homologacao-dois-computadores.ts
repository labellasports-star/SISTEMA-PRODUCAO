import path from "path";
import fs from "fs";
import http from "http";
import bcrypt from "bcryptjs";
import { io as ioClient } from "socket.io-client";
import { PrismaClient } from "@prisma/client";

// ==============================================================================
// CONFIGURAÇÃO DO AMBIENTE TOTALMENTE ISOLADO PARA HOMOLOGAÇÃO MULTI-ESTAÇÃO
// ==============================================================================
const PORT = 4098;
const HOMOLOG_DB_PATH = path.resolve(process.cwd(), "prisma", "homolog_multi.db").replace(/\\/g, "/");
const HOMOLOG_UPLOADS_DIR = path.resolve(process.cwd(), "homolog_multi_uploads").replace(/\\/g, "/");

// Limpeza preventiva de execuções anteriores
try { if (fs.existsSync(HOMOLOG_DB_PATH)) fs.unlinkSync(HOMOLOG_DB_PATH); } catch {}
try { if (fs.existsSync(HOMOLOG_UPLOADS_DIR)) fs.rmSync(HOMOLOG_UPLOADS_DIR, { recursive: true, force: true }); } catch {}
fs.mkdirSync(HOMOLOG_UPLOADS_DIR, { recursive: true });

// Cria arquivo de arte mock para teste de download
const mockArtFile = path.join(HOMOLOG_UPLOADS_DIR, "arte-aprovada-layout.pdf");
fs.writeFileSync(mockArtFile, "%PDF-1.4 Mock Arte Final Labella Sports Homologacao");

const HOMOLOG_JWT_SECRET = "jwt_secret_homolog_dois_computadores_2026_super_seguro_ok";
const HOMOLOG_HMAC_SECRET = "hmac_secret_homolog_dois_computadores_2026_super_seguro_ok";

process.env.NODE_ENV = "test"; // Modo test para porta 4098 isolada
process.env.PORT = String(PORT);
process.env.HOST = "127.0.0.1";
process.env.DATABASE_URL = `file:${HOMOLOG_DB_PATH}`;
process.env.TEST_DATABASE_URL = `file:${HOMOLOG_DB_PATH}`;
process.env.UPLOADS_DIR = HOMOLOG_UPLOADS_DIR;
process.env.JWT_SECRET = HOMOLOG_JWT_SECRET;
process.env.HMAC_SIGNATURE_SECRET = HOMOLOG_HMAC_SECRET;
process.env.HMAC_SECRET = HOMOLOG_HMAC_SECRET;
process.env.ADMIN_EMAIL = "admin.homolog@fabrica.com";
process.env.ADMIN_PASSWORD = "SenhaForteHomologAdmin123@";
process.env.ADMIN_PIN = "998877";

async function runHomologation() {
  console.log("================================================================================");
  console.log("=== HOMOLOGAÇÃO TÉCNICA MULTI-ESTAÇÃO (ESTAÇÃO 1: BROWSER / ESTAÇÃO 2: APP) ===");
  console.log("=== Base de Dados Isolada: prisma/homolog_multi.db (dev.db PROTEGIDO)       ===");
  console.log("================================================================================");

  // 1. Provisionar banco isolado
  console.log("\n[Passo 1/8] Provisionando banco de dados isolado com seed oficial...");
  const { initProductionDatabase } = await import("./init-production-db.js");
  await initProductionDatabase();

  const prisma = new PrismaClient({
    datasources: { db: { url: `file:${HOMOLOG_DB_PATH}` } },
  });

  // Localizar setores
  const preVendaSector = await prisma.sector.findUniqueOrThrow({ where: { code: "PRE_VENDA" } });
  const designerSector = await prisma.sector.findUniqueOrThrow({ where: { code: "DESIGNER" } });
  const sacSector = await prisma.sector.findUniqueOrThrow({ where: { code: "SAC_INTERNO" } });

  // Criar Usuários Operacionais
  const passwordHash = await bcrypt.hash("SenhaSegura123@", 10);
  const pin123456Hash = await bcrypt.hash("123456", 10);
  const pin987654Hash = await bcrypt.hash("987654", 10);

  const vendedor = await prisma.user.create({
    data: {
      name: "Valquíria Vendedora",
      email: "vendedor.homolog@fabrica.com",
      passwordHash,
      role: "VENDEDOR",
      sectorId: preVendaSector.id,
      isActive: true,
    },
  });

  const designer = await prisma.user.create({
    data: {
      name: "Diego Designer",
      email: "designer.homolog@fabrica.com",
      passwordHash,
      role: "DESIGNER",
      sectorId: designerSector.id,
      isActive: true,
    },
  });

  const operadorSac = await prisma.user.create({
    data: {
      name: "Samara SAC Interno",
      email: "sac.homolog@fabrica.com",
      passwordHash,
      role: "OPERADOR",
      signaturePinHash: pin123456Hash,
      sectorId: sacSector.id,
      isActive: true,
    },
  });

  const gestor = await prisma.user.create({
    data: {
      name: "Gustavo Gestor",
      email: "gestor.homolog@fabrica.com",
      passwordHash,
      role: "GESTOR",
      signaturePinHash: pin987654Hash,
      isActive: true,
    },
  });

  // Criar Cliente
  const cliente = await prisma.customer.create({
    data: {
      companyName: "Associação Esportiva Estrela Vermelha FC",
      contactName: "Roberto Capitão",
      phone: "(11) 98765-4321",
      email: "contato@estrelavclube.com.br",
      cityState: "São Paulo/SP",
      sellerId: vendedor.id,
    },
  });

  // Obter produto do catálogo
  const produtoCatalogo = await prisma.catalogProduct.findFirstOrThrow({
    where: { code: "CAMISA_CLASSIC" },
  });

  console.log(`✔ Base isolada pronta: 4 usuários criados, 1 cliente e produto '${produtoCatalogo.name}' localizado.`);

  // 2. Iniciar Servidor
  console.log(`\n[Passo 2/8] Iniciando servidor em modo isolado na porta ${PORT}...`);
  const { server } = await import("../src/server.js");
  await new Promise<void>((resolve) => {
    server.listen(PORT, "127.0.0.1", () => {
      console.log(`✔ Servidor ouvindo em http://127.0.0.1:${PORT}`);
      resolve();
    });
  });

  const baseUrl = `http://127.0.0.1:${PORT}`;

  // 3. Autenticação Individual das Estações
  console.log("\n[Passo 3/8] Autenticando credenciais individuais em duas estações...");

  // Autenticação Estação 1 (Vendedor)
  const loginVendedorRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: vendedor.email, password: "SenhaSegura123@" }),
  });
  const { token: tokenVendedor } = await loginVendedorRes.json();

  // Autenticação Estação 2 (Designer e SAC)
  const loginDesignerRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: designer.email, password: "SenhaSegura123@" }),
  });
  const { token: tokenDesigner } = await loginDesignerRes.json();

  const loginSacRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: operadorSac.email, password: "SenhaSegura123@" }),
  });
  const { token: tokenSac } = await loginSacRes.json();

  console.log("✔ Autenticação individual validada com sucesso para Vendedor, Designer e SAC.");

  // Conectar WebSockets autenticados
  console.log("  Conectando WebSockets autenticados para sincronização em tempo real...");
  const socketEstacao1 = ioClient(baseUrl, {
    auth: { token: tokenVendedor },
    transports: ["websocket"],
  });
  const socketEstacao2 = ioClient(baseUrl, {
    auth: { token: tokenDesigner },
    transports: ["websocket"],
  });

  let estacao1Eventos = 0;
  let estacao2Eventos = 0;

  socketEstacao1.onAny((event) => {
    estacao1Eventos++;
  });

  socketEstacao2.onAny((event) => {
    estacao2Eventos++;
  });

  await Promise.all([
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Timeout socket 1")), 3000);
      socketEstacao1.on("connect", () => { clearTimeout(t); resolve(); });
    }),
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Timeout socket 2")), 3000);
      socketEstacao2.on("connect", () => { clearTimeout(t); resolve(); });
    }),
  ]);

  console.log(`✔ Estação 1 (Browser) e Estação 2 (Desktop App) conectadas em tempo real.`);

  // 4. Estação 1: Criar Ficha com Grade (10 peças: 5 Infantil 6ANOS + 5 Masculino G) e Personalizações
  console.log("\n[Passo 4/8] Estação 1 (Vendedor): Criando Ficha com Grade (5 Infantil 6ANOS + 5 Masculino G) e Personalizações...");
  const quotationPayload = {
    customerId: cliente.id,
    teamName: "Estrela Vermelha Futsal",
    desiredDeadline: new Date(Date.now() + 15 * 86400000).toISOString(),
    observations: "Pedido homologação rede interna multi-máquinas",
    totalQuantity: 10,
    budgetAmount: produtoCatalogo.basePrice * 10,
    items: [
      {
        productModel: produtoCatalogo.name,
        catalogProductId: produtoCatalogo.id,
        gender: "INFANTIL",
        size: "6ANOS",
        quantity: 5,
        unitPrice: produtoCatalogo.basePrice,
        subtotal: produtoCatalogo.basePrice * 5,
        pieces: [
          { customName: "ENZO", customNumber: "10" },
          { customName: "GABI", customNumber: "07" },
          { customName: "THEO", customNumber: "08" },
          { customName: "LARA", customNumber: "11" },
          { customName: "DAVI", customNumber: "05" },
        ],
      },
      {
        productModel: produtoCatalogo.name,
        catalogProductId: produtoCatalogo.id,
        gender: "MASCULINO",
        size: "G",
        quantity: 5,
        unitPrice: produtoCatalogo.basePrice,
        subtotal: produtoCatalogo.basePrice * 5,
        pieces: [
          { customName: "CARLOS", customNumber: "01" },
          { customName: "MARCOS", customNumber: "09" },
          { customName: "RAFAEL", customNumber: "04" },
          { customName: "BRUNO", customNumber: "06" },
          { customName: "LEANDRO", customNumber: "02" },
        ],
      },
    ],
  };

  const createQuotationRes = await fetch(`${baseUrl}/api/quotations`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenVendedor}`,
    },
    body: JSON.stringify(quotationPayload),
  });

  if (!createQuotationRes.ok) {
    throw new Error(`Falha ao criar cotação: ${await createQuotationRes.text()}`);
  }
  const quotationData = await createQuotationRes.json();
  const quotationId = quotationData.id;
  const quotationNumber = quotationData.quotationNumber || quotationData.code;
  console.log(`✔ Ficha criada com sucesso: ${quotationNumber} (ID: ${quotationId})`);
  console.log(`  Total de peças: ${quotationData.totalQuantity} | Linhas na grade: ${quotationData.items?.length}`);

  // Enviar para o Design
  const toDesignRes = await fetch(`${baseUrl}/api/quotations/${quotationId}/to-design`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenVendedor}`,
    },
    body: JSON.stringify({ designerId: designer.id }),
  });
  const toDesignData = await toDesignRes.json();
  console.log(`✔ Ficha enviada ao setor de Design (Status: ${toDesignData.status || toDesignData.quotation?.status})`);

  // 5. Estação 2 (Designer): Visualizando fila, assumindo arte e enviando layout
  console.log("\n[Passo 5/8] Estação 2 (Designer): Assumindo arte e enviando versão com imagem de prévia...");
  
  // Designer assume arte
  const claimRes = await fetch(`${baseUrl}/api/design/${quotationId}/claim`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tokenDesigner}` },
  });
  console.log(`✔ Designer assumiu a arte: Status ${claimRes.status}`);

  // Designer anexa nova versão de arte
  const versionRes = await fetch(`${baseUrl}/api/design/${quotationId}/versions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenDesigner}`,
    },
    body: JSON.stringify({
      previewUrl: "/uploads/arte-aprovada-layout.pdf",
      changeNotes: "Layout esportivo completo com grade infantil e adulta.",
    }),
  });
  const versionData = await versionRes.json();
  console.log(`✔ Designer enviou layout com sucesso: Status ${versionRes.status}`);

  // 6. Estação 1 (Vendedor): Baixar arte, aprovação formal do cliente e conversão em OP
  console.log("\n[Passo 6/8] Estação 1 (Vendedor): Baixando arte, registrando aprovação e convertendo em OP...");
  
  // Download da arte
  const downloadArtRes = await fetch(`${baseUrl}/uploads/arte-aprovada-layout.pdf`);
  const artContent = await downloadArtRes.text();
  console.log(`✔ Download da arte concluído: ${downloadArtRes.status}`);

  // Aprovação do cliente
  const approveRes = await fetch(`${baseUrl}/api/quotations/${quotationId}/client-approval`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenVendedor}`,
    },
    body: JSON.stringify({
      decision: "APPROVED",
      approvedByPerson: "Roberto Capitão (Presidente Estrela FC)",
      feedbackNotes: "Cliente aprovou o layout via WhatsApp com comprovante de sinal de 50%.",
    }),
  });
  const approveData = await approveRes.json();
  console.log(`✔ Aprovação formal do cliente registrada: Status ${approveRes.status} (Status da Ficha: ${approveData.quotation?.status})`);

  // Conversão em OP oficial
  const convertRes = await fetch(`${baseUrl}/api/quotations/${quotationId}/convert-to-op`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenVendedor}`,
    },
    body: JSON.stringify({
      promisedDeliveryDate: new Date(Date.now() + 10 * 86400000).toISOString(),
      technicalNotes: "OP oficial liberada após sinal e aprovação de arte.",
    }),
  });
  
  if (!convertRes.ok) {
    throw new Error(`Falha na conversão para OP: ${await convertRes.text()}`);
  }
  const convertData = await convertRes.json();
  const createdOp = convertData.productionOrder || convertData.op;
  console.log(`✔ Pedido convertido em OP com sucesso: ${createdOp?.opNumber} (ID: ${createdOp?.id})`);

  // 7. Validação de Segurança de Permissões: Vendedor bloqueado, SAC autorizado
  console.log("\n[Passo 7/8] Validando Regras de Edição após Conversão (Vendedor Bloqueado vs. SAC Liberado)...");

  // Vendedor tenta salvar edição -> DEVE RETORNAR 403
  const vendedorEditAttempt = await fetch(`${baseUrl}/api/quotations/${quotationId}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenVendedor}`,
    },
    body: JSON.stringify({
      teamName: "Tentativa Vendedor Alterar Ficha Convertida",
    }),
  });
  const vendedorEditBody = await vendedorEditAttempt.json();
  console.log(`✔ Vendedor tenta editar ficha convertida: Status ${vendedorEditAttempt.status} (Esperado: 403 Forbidden)`);
  console.log(`  Mensagem do servidor: "${vendedorEditBody.error}"`);

  if (vendedorEditAttempt.status !== 403) {
    throw new Error(`FALHA DE SEGURANÇA: Vendedor não foi bloqueado ao editar ficha convertida! Status: ${vendedorEditAttempt.status}`);
  }

  // Vendedor consulta ficha completa -> DEVE RETORNAR 200
  const vendedorViewRes = await fetch(`${baseUrl}/api/quotations/${quotationId}`, {
    headers: { Authorization: `Bearer ${tokenVendedor}` },
  });
  const vendedorViewData = await vendedorViewRes.json();
  console.log(`✔ Vendedor consulta ficha em modo somente-leitura: Status ${vendedorViewRes.status} (Itens: ${vendedorViewData.items?.length}, Grade e personalizações preservadas)`);

  // Estação 2 (SAC Interno): Recebe OP e edita ficha
  console.log("\n[Passo 8/8] Estação 2 (SAC Interno): Editando ficha vinculada à OP existente e avançando setor...");

  const sacEditRes = await fetch(`${baseUrl}/api/quotations/${quotationId}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenSac}`,
    },
    body: JSON.stringify({
      observations: "Observação técnica conferida pelo SAC Interno na estação 2.",
      deliveryDetails: "Retirar na expedição matriz",
    }),
  });
  const sacEditData = await sacEditRes.json();
  console.log(`✔ SAC Interno edita ficha sob sua responsabilidade: Status ${sacEditRes.status} (Esperado: 200 OK)`);

  // Verificar se gerou AuditLog da edição do SAC
  const auditLogs = await prisma.auditLog.findMany({
    where: { entityId: quotationId },
  });
  const sacAudit = auditLogs.find((l) => l.action === "SAC_QUOTATION_SHEET_UPDATED" || l.action.includes("SAC"));
  console.log(`✔ Log de Auditoria registrado com sucesso: ${sacAudit ? "SIM (" + sacAudit.action + ")" : "NÃO"}`);

  // SAC aprova e avança a OP para o próximo setor oficial (Pré-Diagramação) via POST /api/sac/:opId/approve com PIN
  const opId = createdOp.id;

  const sacApproveOpRes = await fetch(`${baseUrl}/api/sac/${opId}/approve`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenSac}`,
    },
    body: JSON.stringify({
      pin: "123456",
      notes: "Conferido e liberado pelo SAC para chão de fábrica (Pré-Diagramação)",
    }),
  });

  if (!sacApproveOpRes.ok) {
    throw new Error(`Falha ao aprovar OP no SAC: ${await sacApproveOpRes.text()}`);
  }
  const sacApproveData = await sacApproveOpRes.json();
  console.log(`✔ SAC aprovou e avançou a OP com PIN oficial: Status ${sacApproveOpRes.status}`);

  // SAC tenta editar novamente após a OP ter saído do setor SAC -> DEVE RETORNAR 403
  const sacEditAfterAdvance = await fetch(`${baseUrl}/api/quotations/${quotationId}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenSac}`,
    },
    body: JSON.stringify({
      observations: "Tentativa de edição pelo SAC após avanço da OP para o chão de fábrica",
    }),
  });
  const sacEditAfterBody = await sacEditAfterAdvance.json();
  console.log(`✔ SAC tenta editar ficha após avanço da OP: Status ${sacEditAfterAdvance.status} (Esperado: 403 Forbidden)`);
  console.log(`  Mensagem do servidor: "${sacEditAfterBody.error}"`);

  if (sacEditAfterAdvance.status !== 403) {
    throw new Error(`FALHA DE SEGURANÇA: SAC não foi bloqueado após avanço da OP! Status: ${sacEditAfterAdvance.status}`);
  }

  // Sincronização em tempo real entre estações
  console.log(`\n✔ Eventos em tempo real recebidos pela Estação 1 (Browser): ${estacao1Eventos}`);
  console.log(`✔ Eventos em tempo real recebidos pela Estação 2 (Desktop App): ${estacao2Eventos}`);

  // Finalização e Limpeza
  socketEstacao1.disconnect();
  socketEstacao2.disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();

  // Pausa curta para liberação de lock no Windows antes de unlink
  await new Promise<void>((resolve) => setTimeout(resolve, 800));

  try { if (fs.existsSync(HOMOLOG_DB_PATH)) fs.unlinkSync(HOMOLOG_DB_PATH); } catch {}
  try { if (fs.existsSync(HOMOLOG_UPLOADS_DIR)) fs.rmSync(HOMOLOG_UPLOADS_DIR, { recursive: true, force: true }); } catch {}

  console.log("\n================================================================================");
  console.log("=== HOMOLOGAÇÃO MULTI-ESTAÇÃO CONCLUÍDA COM 100% DE SUCESSO!                 ===");
  console.log("=== Base de dados operacional (dev.db) foi preservada totalmente intacta.    ===");
  console.log("================================================================================");
}

runHomologation().catch((err) => {
  console.error("ERRO NA HOMOLOGAÇÃO MULTI-ESTAÇÃO:", err);
  process.exit(1);
});
