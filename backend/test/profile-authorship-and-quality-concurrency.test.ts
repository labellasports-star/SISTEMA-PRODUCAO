import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { io as ioClient, Socket } from "socket.io-client";
import { prisma } from "../src/prisma.js";
import { server } from "../src/server.js";
import { hashPassword, hashPin } from "../src/utils/security.js";

function assertOk(condition: unknown, msg: string) {
  if (!condition) {
    throw new Error(`FALHA NO TESTE: ${msg}`);
  }
  console.log(`  [PASS] ${msg}`);
}

// PNG 1x1 válido (67 bytes)
const VALID_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64"
);

async function loginAccount(baseUrl: string, email: string, password: string, launchId: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-PCP-Launch-Id": launchId,
    },
    body: JSON.stringify({ email, password, launchId }),
  });
  const data = await res.json();
  return { status: res.status, data };
}

function connectSocket(baseUrl: string, token: string, launchId: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      auth: { token, launchId },
      transports: ["websocket"],
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("Timeout ao conectar Socket.IO"));
    }, 5000);
    socket.on("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitSocketEvent(
  socket: Socket,
  eventName: string,
  predicate: (payload: any) => boolean = () => true,
  timeoutMs = 5000
): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timeout aguardando evento '${eventName}'`));
    }, timeoutMs);
    const handler = (payload: any) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(eventName, handler);
        resolve(payload);
      }
    };
    socket.on(eventName, handler);
  });
}

async function uploadAvatarRequest(
  baseUrl: string,
  headers: Record<string, string>,
  fileBuffer: Buffer,
  fileName: string,
  mimeType: string,
  extraFields?: Record<string, string>
) {
  const formData = new FormData();
  const blob = new Blob([new Uint8Array(fileBuffer)], { type: mimeType });
  formData.append("file", blob, fileName);
  if (extraFields) {
    for (const [k, v] of Object.entries(extraFields)) {
      formData.append(k, v);
    }
  }
  const cleanHeaders: Record<string, string> = { ...headers };
  delete cleanHeaders["Content-Type"];
  const res = await fetch(`${baseUrl}/api/auth/profile/avatar`, {
    method: "POST",
    headers: cleanHeaders,
    body: formData,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function runTests() {
  console.log("=== TESTE DE MEU PERFIL, AUTORIA NO RASTREIO, CONCORRÊNCIA QUALIDADE E SOCKET MÍNIMO ===");
  const tag = Date.now();
  const socketsToClose: Socket[] = [];

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const initialPassword = `Init@${tag}`;
    const newPassword = `Nova@${tag}!`;
    const initialPin = "1234";
    const newPin = "7890";
    const passwordHash = await hashPassword(initialPassword);
    const pinHash = await hashPin(initialPin);

    const secPreDiag = await prisma.sector.findUniqueOrThrow({ where: { code: "PRE_DIAGRAMACAO" } });
    const secDiag = await prisma.sector.findUniqueOrThrow({ where: { code: "DIAGRAMACAO" } });
    const secCostura = await prisma.sector.findUniqueOrThrow({ where: { code: "COSTURA" } });
    const secQualidade = await prisma.sector.findUniqueOrThrow({ where: { code: "QUALIDADE" } });
    const secExpedicao = await prisma.sector.findUniqueOrThrow({ where: { code: "EXPEDICAO" } });

    // Garantir tipo de defeito ativo para teste da Qualidade
    const defectType =
      (await prisma.defectType.findFirst({ where: { isActive: true } })) ||
      (await prisma.defectType.create({
        data: { code: `DEF_${tag}`, name: `Costura Aberta ${tag}`, isActive: true },
      }));

    const adminUser = await prisma.user.create({
      data: {
        name: `Admin Perfil ${tag}`,
        email: `admin.perfil.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "ADMIN",
        isActive: true,
      },
    });

    const gestorUser = await prisma.user.create({
      data: {
        name: `Gestor Rastreio ${tag}`,
        email: `gestor.rastreio.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "GESTOR",
        isActive: true,
      },
    });

    const anaUser = await prisma.user.create({
      data: {
        name: `Ana Operadora ${tag}`,
        email: `ana.op.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secPreDiag.id,
        isActive: true,
      },
    });

    const marcosUser = await prisma.user.create({
      data: {
        name: `Marcos Diagramador ${tag}`,
        email: `marcos.op.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secDiag.id,
        isActive: true,
      },
    });

    const inspetorUser = await prisma.user.create({
      data: {
        name: `Inspetor Qualidade ${tag}`,
        email: `insp.qual.${tag}@fabrica.com`,
        passwordHash,
        signaturePinHash: pinHash,
        role: "OPERADOR",
        sectorId: secQualidade.id,
        isActive: true,
      },
    });

    const makeAuthHeaders = (token: string, launchId: string) => ({
      Authorization: `Bearer ${token}`,
      "X-PCP-Launch-Id": launchId,
      "Content-Type": "application/json",
    });

    const launchAdmin = `launch-admin-${tag}`;
    const launchGestor = `launch-gestor-${tag}`;
    const launchAna = `launch-ana-${tag}`;
    const launchMarcos = `launch-marcos-${tag}`;
    const launchInsp = `launch-insp-${tag}`;

    const loginAdmin = await loginAccount(baseUrl, adminUser.email, initialPassword, launchAdmin);
    const loginGestor = await loginAccount(baseUrl, gestorUser.email, initialPassword, launchGestor);
    const loginAna = await loginAccount(baseUrl, anaUser.email, initialPassword, launchAna);
    const loginMarcos = await loginAccount(baseUrl, marcosUser.email, initialPassword, launchMarcos);
    const loginInsp = await loginAccount(baseUrl, inspetorUser.email, initialPassword, launchInsp);

    assert.equal(loginAdmin.status, 200);
    assert.equal(loginGestor.status, 200);
    assert.equal(loginAna.status, 200);
    assert.equal(loginMarcos.status, 200);
    assert.equal(loginInsp.status, 200);

    const hAdmin = makeAuthHeaders(loginAdmin.data.token, launchAdmin);
    const hGestor = makeAuthHeaders(loginGestor.data.token, launchGestor);
    let hAna = makeAuthHeaders(loginAna.data.token, launchAna);
    const hMarcos = makeAuthHeaders(loginMarcos.data.token, launchMarcos);
    const hInsp = makeAuthHeaders(loginInsp.data.token, launchInsp);

    // =========================================================================
    // BLOCO 1: MEU PERFIL (FOTO, SENHA, PIN, AUDITORIA LIMPA E BLOQUEIO 403)
    // =========================================================================
    console.log("\n[BLOCO 1] Validando Meu Perfil (foto, senha, PIN, auditoria limpa e bloqueio de terceiros)...");

    // 1.1 Upload inválido (arquivo texto disfarçado de PNG) -> 400
    const badAvatar = await uploadAvatarRequest(
      baseUrl,
      hAna,
      Buffer.from("ESTE ARQUIVO NAO E UM PNG REAL"),
      "fake.png",
      "image/png"
    );
    assert.equal(badAvatar.status, 400, "Magic bytes inválidos devem ser bloqueados com 400");

    // 1.2 Upload válido de PNG para Ana
    const okAvatar = await uploadAvatarRequest(
      baseUrl,
      hAna,
      VALID_PNG_BUFFER,
      "ana-avatar.png",
      "image/png"
    );
    assert.equal(okAvatar.status, 200, "Upload de foto válida em Meu Perfil deve retornar 200");
    assert.ok(
      typeof okAvatar.data.avatarUrl === "string" && okAvatar.data.avatarUrl.startsWith("/api/files/avatars/"),
      "avatarUrl deve apontar para /api/files/avatars/"
    );

    // Confirmar que o arquivo foi salvo exclusivamente dentro de test_uploads/avatars (nunca em uploads/)
    const avatarFileName = okAvatar.data.avatarUrl.split("/").pop()!;
    const testUploadsRoot = process.env.TEST_UPLOADS_DIR || path.resolve(process.cwd(), "test_uploads");
    const expectedTestAvatarPath = path.resolve(testUploadsRoot, "avatars", avatarFileName);
    const prodAvatarPath = path.resolve(process.cwd(), "uploads", "avatars", avatarFileName);
    assert.ok(fs.existsSync(expectedTestAvatarPath), "Avatar de teste deve estar em test_uploads/avatars/");
    assert.ok(!fs.existsSync(prodAvatarPath), "Avatar de teste NÃO pode vazar para uploads/avatars/");

    // Outra estação (Marcos autenticado) consegue baixar o avatar; sem autenticação retorna 401
    const unauthAvatarRes = await fetch(`${baseUrl}${okAvatar.data.avatarUrl}`);
    assert.equal(unauthAvatarRes.status, 401, "Acesso sem autenticação ao avatar deve retornar 401");
    const marcosViewAvatar = await fetch(`${baseUrl}${okAvatar.data.avatarUrl}`, { headers: hMarcos });
    assert.equal(marcosViewAvatar.status, 200, "Outro usuário autenticado deve conseguir visualizar a foto de Ana");
    assertOk(true, "Upload de foto de perfil validado com magic bytes, isolamento em test_uploads e exibição entre estações");

    // 1.3 Remoção e novo upload de foto
    const delAvatarRes = await fetch(`${baseUrl}/api/auth/profile/avatar`, {
      method: "DELETE",
      headers: hAna,
    });
    assert.equal(delAvatarRes.status, 200);
    const delAvatarData = await delAvatarRes.json();
    assert.equal(delAvatarData.avatarUrl, null, "Remoção de foto deve limpar avatarUrl para fallback de iniciais");

    const reuploadAvatar = await uploadAvatarRequest(
      baseUrl,
      hAna,
      VALID_PNG_BUFFER,
      "ana-avatar-2.png",
      "image/png"
    );
    assert.equal(reuploadAvatar.status, 200);
    const anaFinalAvatarUrl = reuploadAvatar.data.avatarUrl;
    assertOk(true, "Remoção e substituição de foto de perfil funcionam e retornam para iniciais/nova foto");

    // 1.4 Troca de senha
    const wrongPassRes = await fetch(`${baseUrl}/api/auth/profile/password`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        currentPassword: "SenhaErrada999",
        newPassword,
        confirmPassword: newPassword,
      }),
    });
    assert.equal(wrongPassRes.status, 403, "Troca de senha com senha atual errada deve retornar 403");

    const mismatchPassRes = await fetch(`${baseUrl}/api/auth/profile/password`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        currentPassword: initialPassword,
        newPassword,
        confirmPassword: "OutraSenhaDiferente",
      }),
    });
    assert.equal(mismatchPassRes.status, 400, "Confirmação divergente deve retornar 400");

    const okPassRes = await fetch(`${baseUrl}/api/auth/profile/password`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        currentPassword: initialPassword,
        newPassword,
        confirmPassword: newPassword,
      }),
    });
    assert.equal(okPassRes.status, 200, "Troca de senha válida deve retornar 200");

    // Validar login com senha antiga (falha) e senha nova (sucesso)
    const oldLoginAttempt = await loginAccount(baseUrl, anaUser.email, initialPassword, `launch-ana-old-${tag}`);
    assert.equal(oldLoginAttempt.status, 401, "Senha antiga não pode mais autenticar");
    const newLaunchAna = `launch-ana-new-${tag}`;
    const newLoginAttempt = await loginAccount(baseUrl, anaUser.email, newPassword, newLaunchAna);
    assert.equal(newLoginAttempt.status, 200, "Nova senha deve autenticar imediatamente");
    assert.equal(newLoginAttempt.data.user.avatarUrl, anaFinalAvatarUrl, "Login preserva avatarUrl salvo por conta");
    hAna = makeAuthHeaders(newLoginAttempt.data.token, newLaunchAna);
    assertOk(true, "Troca de senha exigindo senha atual + confirmação validada com sucesso");

    // 1.5 Troca de PIN
    const wrongPinAuthRes = await fetch(`${baseUrl}/api/auth/profile/pin`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        currentPassword: "SenhaErrada!",
        pin: newPin,
        confirmPin: newPin,
      }),
    });
    assert.equal(wrongPinAuthRes.status, 403, "Troca de PIN sem validar senha atual deve retornar 403");

    const badPinFormatRes = await fetch(`${baseUrl}/api/auth/profile/pin`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        currentPassword: newPassword,
        pin: "12a",
        confirmPin: "12a",
      }),
    });
    assert.equal(badPinFormatRes.status, 400, "PIN fora do padrão 4-6 dígitos deve retornar 400");

    const okPinRes = await fetch(`${baseUrl}/api/auth/profile/pin`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        currentPassword: newPassword,
        pin: newPin,
        confirmPin: newPin,
      }),
    });
    assert.equal(okPinRes.status, 200, "Troca de PIN válida deve retornar 200");

    const verifyOldPin = await fetch(`${baseUrl}/api/auth/verify-pin`, {
      method: "POST",
      headers: hAna,
      body: JSON.stringify({ pin: initialPin }),
    });
    assert.equal(verifyOldPin.status, 403, "PIN antigo não pode mais assinar");

    const verifyNewPin = await fetch(`${baseUrl}/api/auth/verify-pin`, {
      method: "POST",
      headers: hAna,
      body: JSON.stringify({ pin: newPin }),
    });
    assert.equal(verifyNewPin.status, 200, "Novo PIN deve validar assinatura operacional");
    assertOk(true, "Troca de PIN com validação de identidade e regras de formato validada");

    // 1.6 Auditoria sem senhas, PINs ou hashes
    const profileAudits = await prisma.auditLog.findMany({
      where: {
        userId: anaUser.id,
        action: {
          in: ["USER_AVATAR_UPDATED", "USER_AVATAR_REMOVED", "USER_PASSWORD_CHANGED", "USER_PIN_UPDATED"],
        },
      },
    });
    const auditActions = new Set(profileAudits.map((a) => a.action));
    assert.ok(auditActions.has("USER_AVATAR_UPDATED"), "Deve auditar USER_AVATAR_UPDATED");
    assert.ok(auditActions.has("USER_AVATAR_REMOVED"), "Deve auditar USER_AVATAR_REMOVED");
    assert.ok(auditActions.has("USER_PASSWORD_CHANGED"), "Deve auditar USER_PASSWORD_CHANGED");
    assert.ok(auditActions.has("USER_PIN_UPDATED"), "Deve auditar USER_PIN_UPDATED");

    const serializedAudits = JSON.stringify(
      profileAudits.map((a) => ({
        action: a.action,
        entityName: a.entityName,
        oldValues: a.oldValues,
        newValues: a.newValues,
        userAgent: a.userAgent,
      }))
    );
    for (const secret of [initialPassword, newPassword, initialPin, newPin, "$2a$", "$2b$"]) {
      assert.ok(
        !serializedAudits.includes(secret),
        `Auditoria NUNCA pode gravar segredo ou hash ('${secret}')`
      );
    }
    assertOk(true, "Trilha de auditoria registra alterações de perfil sem gravar senhas, PINs ou hashes");

    // 1.7 Bloqueio de edição de perfil de outra pessoa
    const crossAvatarRes = await uploadAvatarRequest(
      baseUrl,
      hAna,
      VALID_PNG_BUFFER,
      "hack.png",
      "image/png",
      { targetUserId: marcosUser.id }
    );
    assert.equal(crossAvatarRes.status, 403, "Não é permitido alterar foto de outra conta");

    const crossPassRes = await fetch(`${baseUrl}/api/auth/profile/password`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        userId: marcosUser.id,
        currentPassword: newPassword,
        newPassword: "HackPassword123",
        confirmPassword: "HackPassword123",
      }),
    });
    assert.equal(crossPassRes.status, 403, "Não é permitido alterar senha de outra conta");

    const crossPinRes = await fetch(`${baseUrl}/api/auth/profile/pin`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({
        targetUserId: marcosUser.id,
        currentPassword: newPassword,
        pin: "9999",
        confirmPin: "9999",
      }),
    });
    assert.equal(crossPinRes.status, 403, "Não é permitido alterar PIN de outra conta");

    const crossAdminPutRes = await fetch(`${baseUrl}/api/users/${marcosUser.id}`, {
      method: "PUT",
      headers: hAna,
      body: JSON.stringify({ name: "Invasao" }),
    });
    assert.equal(crossAdminPutRes.status, 403, "Operador não pode editar outro usuário em /api/users/:id");
    assertOk(true, "Tentativas de alterar perfil de terceiros bloqueadas com 403");

    // =========================================================================
    // BLOCO 2: RESPONSÁVEL ATUAL, CONSULTA SEM TRANSFERÊNCIA, HISTÓRICO E SOFT-DELETE
    // =========================================================================
    console.log("\n[BLOCO 2] Validando responsável atual, consulta sem transferência, histórico no Rastreio e conta excluída...");

    const customer = await prisma.customer.create({
      data: {
        companyName: `Cliente Autoria ${tag}`,
        contactName: "Contato Autoria",
        phone: "11988887777",
      },
    });

    const quot = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-AUT-${tag}`,
        customerId: customer.id,
        sellerId: adminUser.id,
        teamName: `Time Autoria ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 15,
        budgetAmount: 1500,
      },
    });

    const op = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-AUT-${tag}`,
        title: `Pedido Autoria ${tag}`,
        productType: "Camisa",
        quotationId: quot.id,
        customerId: customer.id,
        totalQuantityOrdered: 15,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
      },
    });

    const batch = await prisma.opBatch.create({
      data: {
        batchNumber: `${op.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: op.id,
        quantity: 15,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
      },
    });

    // Conectar Sockets das duas estações + Gestor no Rastreio
    const socketGestor = await connectSocket(baseUrl, loginGestor.data.token, launchGestor);
    const socketMarcos = await connectSocket(baseUrl, loginMarcos.data.token, launchMarcos);
    socketsToClose.push(socketGestor, socketMarcos);

    const pTrackStart = waitSocketEvent(
      socketGestor,
      "op_tracking_updated",
      (p) => p.opId === op.id && p.eventType === "BATCH_STARTED"
    );

    // Ana inicia/assume lote no Setor 05
    const anaStartRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/start`, {
      method: "POST",
      headers: hAna,
      body: JSON.stringify({ notes: "Ana iniciou conferência" }),
    });
    assert.equal(anaStartRes.status, 200);
    await pTrackStart;

    // Verificar fila, Ficha Universal e Rastreio mostrando Ana com avatarUrl
    const queuePre = await (
      await fetch(`${baseUrl}/api/production/queue/PRE_DIAGRAMACAO`, { headers: hAna })
    ).json();
    const cardAna = queuePre.batches.find((b: any) => b.id === batch.id);
    assert.equal(cardAna?.assignedOperator?.id, anaUser.id);
    assert.equal(cardAna?.assignedOperator?.avatarUrl, anaFinalAvatarUrl);

    const trackingAfterAna = await (
      await fetch(`${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(op.opNumber)}`, {
        headers: hGestor,
      })
    ).json();
    assert.equal(trackingAfterAna.orders[0].batches[0].assignedOperator?.id, anaUser.id);
    assert.equal(trackingAfterAna.orders[0].batches[0].assignedOperator?.avatarUrl, anaFinalAvatarUrl);

    // Marcos e Gestor abrem a Ficha Universal para consulta -> NÃO pode transferir responsabilidade!
    const sheetConsultGestor = await fetch(`${baseUrl}/api/universal-sheet/orders/${op.id}`, {
      headers: hGestor,
    });
    assert.equal(sheetConsultGestor.status, 200);
    const sheetConsultData = await sheetConsultGestor.json();
    assert.equal(sheetConsultData.batches[0].assignedOperator?.id, anaUser.id);
    assert.equal(sheetConsultData.batches[0].assignedOperator?.avatarUrl, anaFinalAvatarUrl);

    await fetch(`${baseUrl}/api/universal-sheet/by-batch/${batch.id}`, { headers: hAdmin });
    const dbBatchAfterConsult = await prisma.opBatch.findUniqueOrThrow({ where: { id: batch.id } });
    assert.equal(
      dbBatchAfterConsult.assignedOperatorId,
      anaUser.id,
      "Abrir a ficha para consultar NÃO deve transferir responsabilidade"
    );
    assertOk(true, "Ana exibida com foto/nome na fila, Ficha Universal e Rastreio; consulta não transfere responsabilidade");

    // Ana encaminha lote do Setor 05 -> Setor 06 (usando o NOVO PIN!)
    const pMarcosMoved = waitSocketEvent(socketMarcos, "batch_moved", (p) => p.batchId === batch.id);
    const forwardRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/complete-and-forward`, {
      method: "POST",
      headers: hAna,
      body: JSON.stringify({ pin: newPin, notes: "Pré-diagramação concluída por Ana" }),
    });
    assert.equal(forwardRes.status, 200, "Ana deve encaminhar o lote usando o novo PIN");
    await pMarcosMoved;

    // Marcos assume/inicia no Setor 06
    const pTrackMarcosStart = waitSocketEvent(
      socketGestor,
      "op_tracking_updated",
      (p) => p.opId === op.id && p.eventType === "BATCH_STARTED"
    );
    const marcosStartRes = await fetch(`${baseUrl}/api/production/batches/${batch.id}/start`, {
      method: "POST",
      headers: hMarcos,
      body: JSON.stringify({ notes: "Marcos assumiu diagramação" }),
    });
    assert.equal(marcosStartRes.status, 200);
    await pTrackMarcosStart;

    // Verificar fila do Setor 06 e Rastreio: responsável atual = Marcos; histórico mantém autoria de Ana e Marcos!
    const queueDiag = await (
      await fetch(`${baseUrl}/api/production/queue/DIAGRAMACAO`, { headers: hMarcos })
    ).json();
    const cardMarcos = queueDiag.batches.find((b: any) => b.id === batch.id);
    assert.equal(cardMarcos?.assignedOperator?.id, marcosUser.id);
    assert.equal(cardMarcos?.assignedOperator?.avatarUrl, null);

    const trackingAfterMarcos = await (
      await fetch(`${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(op.opNumber)}`, {
        headers: hGestor,
      })
    ).json();
    const trackedOp = trackingAfterMarcos.orders[0];
    assert.equal(trackedOp.batches[0].assignedOperator?.id, marcosUser.id, "Responsável atual passou a ser Marcos");
    assert.equal(trackedOp.lastMovementAuthor?.id, marcosUser.id);

    const anaForwardEvent = trackedOp.history.find(
      (ev: any) => ev.author?.id === anaUser.id && ev.movementType === "FORWARD"
    );
    const marcosStartEvent = trackedOp.history.find(
      (ev: any) => ev.author?.id === marcosUser.id && ev.movementType === "START"
    );
    assert.ok(anaForwardEvent, "Histórico do Rastreio deve conter o encaminhamento feito por Ana");
    assert.equal(anaForwardEvent.author.name, anaUser.name);
    assert.equal(anaForwardEvent.author.avatarUrl, anaFinalAvatarUrl);
    assert.ok(anaForwardEvent.occurredAt, "Evento de Ana deve conter data/hora");

    assert.ok(marcosStartEvent, "Histórico do Rastreio deve conter o início/assunção feito por Marcos");
    assert.equal(marcosStartEvent.author.name, marcosUser.name);
    assert.equal(marcosStartEvent.author.avatarUrl, null);
    assert.ok(marcosStartEvent.occurredAt, "Evento de Marcos deve conter data/hora");
    assertOk(true, "Transferência de responsável e preservação individual de autoria (Ana e Marcos) validadas em tempo real");

    // Soft-delete da conta de Ana pelo Admin -> histórico no Rastreio continua preservando autoria!
    const deleteAnaRes = await fetch(`${baseUrl}/api/users/${anaUser.id}`, {
      method: "DELETE",
      headers: hAdmin,
    });
    assert.equal(deleteAnaRes.status, 200, "Admin deve conseguir excluir conta de Ana via soft-delete");

    const trackingAfterDelete = await (
      await fetch(`${baseUrl}/api/dashboard/tracking?search=${encodeURIComponent(op.opNumber)}`, {
        headers: hGestor,
      })
    ).json();
    const anaEventAfterDelete = trackingAfterDelete.orders[0].history.find(
      (ev: any) => ev.author?.id === anaUser.id && ev.movementType === "FORWARD"
    );
    assert.ok(anaEventAfterDelete, "Evento de Ana deve permanecer após soft-delete da conta");
    assert.equal(anaEventAfterDelete.author.name, anaUser.name);
    assert.equal(anaEventAfterDelete.author.avatarUrl, anaFinalAvatarUrl);
    assert.equal(anaEventAfterDelete.author.isDeleted, true);
    assertOk(true, "Autoria e foto de conta excluída (soft-delete) preservadas no histórico do Rastreio");

    // =========================================================================
    // BLOCO 3: CONCORRÊNCIA NA QUALIDADE + SOCKET.IO MINIMALISTA NA RENUMERAÇÃO
    // =========================================================================
    console.log("\n[BLOCO 3] Validando concorrência na aprovação parcial da Qualidade e Socket.IO minimalista...");

    const quotQual = await prisma.quotation.create({
      data: {
        quotationNumber: `ORC-QUAL-${tag}`,
        customerId: customer.id,
        sellerId: adminUser.id,
        teamName: `Time Qualidade ${tag}`,
        status: "CONVERTIDA_VENDA",
        totalQuantity: 20,
        budgetAmount: 2000,
      },
    });

    const opQual = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-QUAL-${tag}`,
        title: `Pedido Qualidade Concorrente ${tag}`,
        productType: "Camisa",
        quotationId: quotQual.id,
        customerId: customer.id,
        totalQuantityOrdered: 20,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
      },
    });

    const qualBatch = await prisma.opBatch.create({
      data: {
        batchNumber: `${opQual.opNumber} - 1/1`,
        subdivisionCode: "1/1",
        productionOrderId: opQual.id,
        quantity: 20,
        currentSectorId: secQualidade.id,
        batchStatus: "WAITING",
      },
    });

    const inspectionPayload = {
      pin: initialPin,
      result: "APPROVED_PARTIAL",
      totalApproved: 12,
      totalDefective: 8,
      reworkTargetSectorCode: "COSTURA",
      reworkReason: "Defeito de costura concorrente",
      defects: [{ defectTypeId: defectType.id, size: "M", quantity: 8 }],
      notes: "Inspeção concorrente",
    };

    const [qualResA, qualResB] = await Promise.all([
      fetch(`${baseUrl}/api/production/batches/${qualBatch.id}/quality-inspection`, {
        method: "POST",
        headers: hInsp,
        body: JSON.stringify(inspectionPayload),
      }).then(async (r) => ({ status: r.status, data: await r.json() })),
      fetch(`${baseUrl}/api/production/batches/${qualBatch.id}/quality-inspection`, {
        method: "POST",
        headers: hInsp,
        body: JSON.stringify(inspectionPayload),
      }).then(async (r) => ({ status: r.status, data: await r.json() })),
    ]);

    const qualStatuses = [qualResA.status, qualResB.status].sort((a, b) => a - b);
    assert.equal(
      qualStatuses[0],
      201,
      `Exatamente uma aprovação parcial simultânea deve retornar 201 (obtido: ${qualStatuses.join(",")})`
    );
    assert.ok(
      qualStatuses[1] === 400 || qualStatuses[1] === 409,
      `A segunda aprovação simultânea deve ser bloqueada com 400 ou 409 (obtido: ${qualStatuses[1]})`
    );

    const inspectionsCount = await prisma.qualityInspection.count({
      where: { opBatchId: qualBatch.id },
    });
    assert.equal(inspectionsCount, 1, "Deve existir exatamente 1 QualityInspection registrada");

    const opQualBatches = await prisma.opBatch.findMany({
      where: { productionOrderId: opQual.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(opQualBatches.length, 2, "Deve existir exatamente 1 lote principal + 1 sublote de retrabalho");
    const totalQualPieces = opQualBatches.reduce((sum, b) => sum + b.quantity, 0);
    assert.equal(totalQualPieces, 20, "Soma das peças deve continuar exatamente 20 (zero duplicação)");
    assert.equal(opQualBatches[0].currentSectorId, secExpedicao.id);
    assert.equal(opQualBatches[0].quantity, 12);
    assert.equal(opQualBatches[1].currentSectorId, secCostura.id);
    assert.equal(opQualBatches[1].quantity, 8);
    assert.equal(opQualBatches[1].isUnderRework, true);
    assertOk(true, "Duas aprovações parciais simultâneas na Qualidade serializadas sem duplicar peças ou registros");

    // Socket.IO minimalista na renumeração de lotes (não vaza lista/detalhes de lotes de outros setores)
    const opMin = await prisma.productionOrder.create({
      data: {
        opNumber: `OP-MIN-${tag}`,
        title: `Pedido Socket Minimo ${tag}`,
        productType: "Camisa",
        customerId: customer.id,
        totalQuantityOrdered: 30,
        status: "ACTIVE",
        sacApprovalStatus: "APPROVED",
      },
    });
    const minBatch1 = await prisma.opBatch.create({
      data: {
        batchNumber: `${opMin.opNumber} - 1/2`,
        subdivisionCode: "1/2",
        productionOrderId: opMin.id,
        quantity: 20,
        currentSectorId: secPreDiag.id,
        batchStatus: "WAITING",
        createdAt: new Date(Date.now() - 2000),
      },
    });
    await prisma.opBatch.create({
      data: {
        batchNumber: `${opMin.opNumber} - 2/2`,
        subdivisionCode: "2/2",
        parentBatchId: minBatch1.id,
        productionOrderId: opMin.id,
        quantity: 10,
        currentSectorId: secDiag.id,
        batchStatus: "WAITING",
        createdAt: new Date(Date.now() - 1000),
      },
    });

    const pMinimalEvent = waitSocketEvent(
      socketMarcos,
      "op_batches_renumbered",
      (p) => p.opId === opMin.id
    );
    const pTrackingSplit = waitSocketEvent(
      socketGestor,
      "op_tracking_updated",
      (p) => p.opId === opMin.id
    );

    const splitMinRes = await fetch(`${baseUrl}/api/batches/${minBatch1.id}/split`, {
      method: "POST",
      headers: hAdmin,
      body: JSON.stringify({ splitQuantity: 6, pin: initialPin, notes: "Split para validar payload mínimo" }),
    });
    assert.equal(splitMinRes.status, 201);

    const minimalPayload = await pMinimalEvent;
    await pTrackingSplit;

    const payloadKeys = Object.keys(minimalPayload).sort();
    assert.deepEqual(
      payloadKeys,
      ["eventType", "opId", "totalBatches", "updatedAt"],
      `Payload da sala setorial deve ser mínimo (obtido: ${payloadKeys.join(", ")})`
    );
    assert.equal(minimalPayload.batches, undefined);
    assert.equal(minimalPayload.originalBatch, undefined);
    assert.equal(minimalPayload.newBatch, undefined);
    assert.equal(minimalPayload.totalBatches, 3);
    assertOk(true, "Socket.IO envia aviso mínimo na renumeração sem vazar detalhes de outros setores e preserva Rastreio Geral");

    console.log("\n✔ TODOS OS CENÁRIOS DE MEU PERFIL, AUTORIA, QUALIDADE E SOCKET MÍNIMO PASSARAM!");
  } finally {
    for (const s of socketsToClose) {
      try {
        s.disconnect();
      } catch {}
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error("\n❌ FALHA NA SUÍTE profile-authorship-and-quality-concurrency:", err);
  process.exit(1);
});
