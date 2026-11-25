import assert from "node:assert";

const BASE_URL = "http://192.168.15.15:4000";

async function login(email: string, password = "senhaSegura123") {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`Falha no login de ${email}: ${res.statusText}`);
  }
  const data = await res.json();
  return { token: data.token, user: data.user };
}

async function request(endpoint: string, options: RequestInit = {}, token?: string) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function runLANValidation() {
  console.log("===============================================================================");
  console.log(" VALIDACAO MULTIUSUARIO EM REDE LOCAL - PCP INDUSTRIAL LABELLA SPORTS");
  console.log(` Endereco Central: ${BASE_URL}`);
  console.log("===============================================================================");

  // 1. Health Check pela rede
  console.log("\n[1/10] Verificando conectividade do Servidor Central pela LAN (192.168.15.15)...");
  const health = await request("/api/health");
  assert.strictEqual(health.ok, true, "Health check deve retornar HTTP 200");
  assert.strictEqual(health.data.status, "ok");
  console.log(`✔ Servidor Online: ${health.data.system} (Uptime: ${health.data.uptimeSeconds}s)`);

  // 2. Login de duas estacoes simultaneas
  console.log("\n[2/10] Autenticando Estacao 1 (Vendedor) e Estacao 2 (Designer & SAC)...");
  const station1Vendedor = await login("vendedor@fabrica.com");
  const station2Designer = await login("designer@fabrica.com");
  const station2SAC = await login("sac@fabrica.com");

  console.log(`✔ Estacao 1 autenticada: ${station1Vendedor.user.name} (${station1Vendedor.user.role})`);
  console.log(`✔ Estacao 2 autenticada: ${station2Designer.user.name} (${station2Designer.user.role})`);
  console.log(`✔ Estacao 2 autenticada: ${station2SAC.user.name} (${station2SAC.user.role}, Setor: ${station2SAC.user.sectorId})`);

  // Garante PIN para Paula SAC caso nao possua
  await request("/api/auth/set-pin", {
    method: "POST",
    body: JSON.stringify({ pin: "1234" }),
  }, station2SAC.token);

  // 3. Estacao 1 cria ficha com grade, genero e personalizacoes
  console.log("\n[3/10] Estacao 1: Criando Ficha de Pre-Venda com Grade, Genero e Personalizacao...");
  const quotationPayload = {
    customer: {
      companyName: "Gremio Esportivo Rede Local 2026",
      contactName: "Carlos Diretor",
      phone: "(11) 98765-4321",
    },
    teamName: "Gremio Esportivo Rede Local 2026",
    briefingText: "Ficha criada pela Estacao 1 para validacao de rede e grade multipeca",
    items: [
      {
        productModel: "Camiseta Dry Fit LAN",
        isCustomModel: true,
        customModelName: "Camiseta Dry Fit LAN",
        gender: "MASCULINO",
        size: "M",
        quantity: 2,
        customName: "LUCAS",
        customNumber: "10",
        unitPrice: 85.0,
      },
      {
        productModel: "Camiseta Dry Fit LAN",
        isCustomModel: true,
        customModelName: "Camiseta Dry Fit LAN",
        gender: "MASCULINO",
        size: "G",
        quantity: 2,
        customName: "MARCOS",
        customNumber: "07",
        unitPrice: 85.0,
      },
      {
        productModel: "Camiseta Dry Fit LAN",
        isCustomModel: true,
        customModelName: "Camiseta Dry Fit LAN",
        gender: "FEMININO",
        size: "P",
        quantity: 3,
        customName: "ANA",
        customNumber: "05",
        unitPrice: 85.0,
      },
      {
        productModel: "Camiseta Dry Fit LAN",
        isCustomModel: true,
        customModelName: "Camiseta Dry Fit LAN",
        gender: "INFANTIL",
        size: "8ANOS",
        quantity: 3,
        customName: "LEO",
        customNumber: "09",
        unitPrice: 85.0,
      },
    ],
  };

  const createRes = await request("/api/quotations", {
    method: "POST",
    body: JSON.stringify(quotationPayload),
  }, station1Vendedor.token);

  assert.strictEqual(createRes.ok, true, `Erro ao criar cotacao: ${JSON.stringify(createRes.data)}`);
  const quotation = createRes.data;
  console.log(`✔ Ficha criada na Estacao 1: ${quotation.code || quotation.quotationNumber} (ID: ${quotation.id})`);
  assert.strictEqual(quotation.items.length, 4, "Deve conter 4 linhas de grade");
  const totalPieces = quotation.items.reduce((s: number, i: any) => s + i.quantity, 0);
  assert.strictEqual(totalPieces, 10, "Total deve ser exatamente 10 pecas");
  console.log(`✔ Total de pecas calculado: ${totalPieces} pecas`);

  // 4. Estacao 1 envia ficha para o setor de Design
  console.log("\n[4/10] Estacao 1: Encaminhando Ficha para o setor de Design (SOLICITACAO_ARTE)...");
  const sendToDesign = await request(`/api/quotations/${quotation.id}/status`, {
    method: "PUT",
    body: JSON.stringify({ status: "SOLICITACAO_ARTE" }),
  }, station1Vendedor.token);
  assert.strictEqual(sendToDesign.ok, true, `Falha ao encaminhar: ${JSON.stringify(sendToDesign.data)}`);
  console.log(`✔ Ficha encaminhada ao Design com status: ${sendToDesign.data.status}`);

  // 5. Estacao 2 (Designer) recebe e assume a ficha
  console.log("\n[5/10] Estacao 2 (Designer): Consultando fila de Design e assumindo ficha...");
  const designQueue = await request("/api/design/queue", {}, station2Designer.token);
  assert.strictEqual(designQueue.ok, true, "Designer deve carregar fila");
  const foundInDesign = designQueue.data.find((q: any) => q.id === quotation.id);
  assert.ok(foundInDesign, "A ficha deve constar na fila de Design da Estacao 2");
  console.log(`✔ Estacao 2 encontrou ficha ${foundInDesign.quotationNumber} na fila de Design com ${foundInDesign.items.length} itens`);

  // Designer assume
  const claimRes = await request(`/api/design/${quotation.id}/claim`, {
    method: "POST",
  }, station2Designer.token);
  assert.strictEqual(claimRes.ok, true, "Falha ao assumir arte");
  console.log(`✔ Estacao 2: Designer assumiu arte (Status: ${claimRes.data.status})`);

  // Designer entrega versão da arte
  console.log("✔ Estacao 2: Designer anexa layout de arte e envia versao para aprovacao...");
  const versionRes = await request(`/api/design/${quotation.id}/versions`, {
    method: "POST",
    body: JSON.stringify({
      previewUrl: "/uploads/artwork/layout_mock_lan.png",
      vectorUrl: "/uploads/artwork/layout_mock_lan.pdf",
      changeNotes: "Arte frontal e dorsal desenvolvida na Estacao 2 para grade completa",
    }),
  }, station2Designer.token);
  assert.strictEqual(versionRes.ok, true, `Falha ao enviar versao: ${JSON.stringify(versionRes.data)}`);
  console.log(`✔ Versao da arte enviada com sucesso (Status: ${versionRes.data.status})`);

  // 6. Estacao 1 (Vendedor) aprova e converte em OP
  console.log("\n[6/10] Estacao 1 (Vendedor): Registrando aprovacao formal do cliente...");
  const approveRes = await request(`/api/quotations/${quotation.id}/client-approval`, {
    method: "POST",
    body: JSON.stringify({
      decision: "APPROVED",
      feedbackNotes: "Cliente aprovou o layout de arte sem ressalvas via Estacao 1",
    }),
  }, station1Vendedor.token);
  assert.strictEqual(approveRes.ok, true, `Falha na aprovacao: ${JSON.stringify(approveRes.data)}`);
  console.log(`✔ Aprovacao registrada (Status da ficha: ${approveRes.data.status})`);

  console.log("✔ Estacao 1: Convertendo Ficha em Ordem de Producao (OP) para o SAC...");
  const convertRes = await request(`/api/quotations/${quotation.id}/convert-to-op`, {
    method: "POST",
    body: JSON.stringify({
      promisedDeliveryDate: "2026-12-20",
      technicalNotes: "Produzir conforme grade e personalizacoes aprovadas",
    }),
  }, station1Vendedor.token);
  assert.strictEqual(convertRes.ok, true, `Falha na conversao em OP: ${JSON.stringify(convertRes.data)}`);
  const op = convertRes.data.productionOrder || convertRes.data;
  console.log(`✔ OP Gerada com Sucesso: ${op.opNumber} (Status: ${op.status})`);

  // 7. Estacao 1 (Vendedor): Confirmar que edicao da ficha esta bloqueada
  console.log("\n[7/10] Estacao 1: Testando bloqueio estrito de edicao para o Vendedor apos conversao...");
  const vendorEditAttempt = await request(`/api/quotations/${quotation.id}`, {
    method: "PUT",
    body: JSON.stringify({
      notes: "Tentativa de alteracao indevida pelo vendedor apos encaminhamento",
    }),
  }, station1Vendedor.token);

  assert.strictEqual(
    vendorEditAttempt.status,
    403,
    "Tentativa de edicao pelo vendedor deve retornar 403 Forbidden"
  );
  console.log(`✔ Bloqueio confirmado para o Vendedor (HTTP 403): ${vendorEditAttempt.data.error}`);

  // 8. Estacao 2 (SAC Interno): Recebe a OP com grade completa e faz alteracao autorizada
  console.log("\n[8/10] Estacao 2 (SAC Interno): Recebendo OP no setor de SAC e verificando grade...");
  const sacOrders = await request("/api/sac/queue", {}, station2SAC.token);
  assert.strictEqual(sacOrders.ok, true, `SAC deve listar fila: ${JSON.stringify(sacOrders.data)}`);
  const sacOrder = (sacOrders.data || []).find(
    (o: any) => o.id === op.id || o.quotationId === quotation.id
  );
  assert.ok(sacOrder, "SAC deve encontrar a OP na sua fila de responsabilidade");
  console.log(`✔ SAC recebeu OP ${sacOrder.opNumber} com ${sacOrder.totalQuantity} pecas`);

  console.log("✔ Estacao 2 (SAC): Editando ficha pelo painel do SAC com registro de auditoria...");
  const sacEditRes = await request(`/api/quotations/${quotation.id}`, {
    method: "PUT",
    body: JSON.stringify({
      observations: "Observacao validada e corrigida pelo SAC Interno na Estacao 2",
    }),
  }, station2SAC.token);
  assert.strictEqual(sacEditRes.ok, true, `SAC deve conseguir editar: ${JSON.stringify(sacEditRes.data)}`);
  console.log(`✔ Edicao pelo SAC realizada com sucesso`);

  // 9. Estacao 2: SAC avanca o pedido para o setor seguinte
  console.log("\n[9/10] Estacao 2 (SAC): Aprovando OP com PIN e avancando para Pre-Diagramacao...");
  const advanceRes = await request(`/api/sac/${op.id}/approve`, {
    method: "POST",
    body: JSON.stringify({
      pin: "1234",
      notes: "Aprovado pelo SAC na Estacao 2 com grade conferida",
    }),
  }, station2SAC.token);
  assert.strictEqual(advanceRes.ok, true, `Falha ao aprovar OP no SAC: ${JSON.stringify(advanceRes.data)}`);
  console.log(`✔ OP aprovada pelo SAC e encaminhada ao setor 05`);

  // Confirmar que SAC perde poder de edicao apos avancar
  const sacPostAdvanceEdit = await request(`/api/quotations/${quotation.id}`, {
    method: "PUT",
    body: JSON.stringify({ observations: "Tentativa de edicao pelo SAC apos pedido sair do setor" }),
  }, station2SAC.token);
  assert.strictEqual(sacPostAdvanceEdit.status, 403, "SAC deve perder permissao de editar apos OP avancar");
  console.log(`✔ Bloqueio confirmado para o SAC apos avanco (HTTP 403): ${sacPostAdvanceEdit.data.error}`);

  // 10. Confirmar historico e integridade nos dois computadores
  console.log("\n[10/10] Verificando sincronizacao de historico e dados entre ambas as estacoes...");
  const finalCheckVendedor = await request(`/api/quotations/${quotation.id}`, {}, station1Vendedor.token);
  const finalCheckSAC = await request(`/api/quotations/${quotation.id}`, {}, station2SAC.token);

  assert.strictEqual(finalCheckVendedor.data.quotationNumber, finalCheckSAC.data.quotationNumber);
  assert.strictEqual(finalCheckVendedor.data.totalQuantity, finalCheckSAC.data.totalQuantity);
  assert.strictEqual(finalCheckVendedor.data.items.length, finalCheckSAC.data.items.length);
  assert.strictEqual(finalCheckVendedor.data.status, "CONVERTIDA_VENDA");

  console.log("✔ Dados identicos em ambas as estacoes:");
  console.log(`  - Ficha: ${finalCheckVendedor.data.quotationNumber}`);
  console.log(`  - Total de Pecas: ${finalCheckVendedor.data.totalQuantity}`);
  console.log(`  - Linhas de Grade: ${finalCheckVendedor.data.items.length}`);
  console.log(`  - Status Final: ${finalCheckVendedor.data.status}`);

  console.log("\n===============================================================================");
  console.log("✔ TODAS AS 10 ETAPAS DE VALIDACAO ENTRE COMPUTADORES PASSARAM COM 100% DE SUCESSO!");
  console.log("===============================================================================\n");
}

runLANValidation().catch((err) => {
  console.error("❌ ERRO NA VALIDACAO DE REDE:", err);
  process.exit(1);
});
