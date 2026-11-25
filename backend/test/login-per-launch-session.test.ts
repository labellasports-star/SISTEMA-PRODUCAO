import assert from "node:assert";
import { io as createClientSocket } from "socket.io-client";
import { server } from "../src/server.js";

async function runTests() {
  console.log("===============================================================================");
  console.log("=== SUÍTE DE TESTES — LOGIN POR ABERTURA, RENOVAÇÃO, LOGOUT E REVOGAÇÃO ===");
  console.log("===============================================================================");

  await new Promise<void>((resolve) => {
    if (server.listening) return resolve();
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Login vinculado ao launchId da Abertura #1
    const launch1 = "launch_abertura_001";
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-PCP-Launch-Id": launch1,
      },
      body: JSON.stringify({
        email: "vendedor@fabrica.com",
        password: "senhaSegura123",
        launchId: launch1,
      }),
    });
    assert.strictEqual(loginRes.status, 200, "Login na Abertura #1 deve retornar 200");
    const loginData = await loginRes.json();
    assert.ok(loginData.token, "Deve emitir token");
    assert.ok(loginData.sessionId, "Deve emitir sessionId");
    assert.strictEqual(loginData.launchId, launch1, "Deve vincular ao launchId da abertura");
    console.log("✔ [TEST 1 APROVADO] Login cria sessão vinculada ao launchId da abertura.");

    // 2. API e Socket.IO compartilham a mesma sessão na Abertura #1
    const meRes1 = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${loginData.token}`,
        "X-PCP-Launch-Id": launch1,
      },
    });
    assert.strictEqual(meRes1.status, 200, "GET /api/auth/me na mesma abertura deve retornar 200");

    const socket1 = createClientSocket(baseUrl, {
      auth: { token: loginData.token, launchId: launch1 },
      transports: ["websocket"],
      reconnection: false,
    });
    await new Promise<void>((resolve, reject) => {
      socket1.once("connect", () => resolve());
      socket1.once("connect_error", (err) => reject(err));
    });
    console.log("✔ [TEST 2 APROVADO] API e Socket.IO autenticam com a mesma sessão da abertura.");

    // 3. Rejeita reutilização do token em uma nova abertura (launchId diferente)
    const launch2 = "launch_abertura_002_nova_janela";
    const crossLaunchRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${loginData.token}`,
        "X-PCP-Launch-Id": launch2,
      },
    });
    assert.strictEqual(
      crossLaunchRes.status,
      401,
      "Token de abertura anterior deve ser recusado com 401 em nova abertura"
    );

    const crossSocket = createClientSocket(baseUrl, {
      auth: { token: loginData.token, launchId: launch2 },
      transports: ["websocket"],
      reconnection: false,
    });
    const crossSocketErr = await new Promise<Error>((resolve) => {
      crossSocket.once("connect_error", (err) => resolve(err));
    });
    assert.ok(
      crossSocketErr.message.includes("AUTHENTICATION_ERROR"),
      "Socket.IO também deve recusar token de outra abertura"
    );
    crossSocket.close();
    console.log("✔ [TEST 3 APROVADO] Reutilização de sessão entre aberturas distintas é bloqueada na API e no Socket.IO.");

    // 4. Simulação de F5 (reload): window-unload seguido imediatamente de /api/auth/me mantém a sessão ativa
    const unloadF5 = await fetch(`${baseUrl}/api/auth/window-unload`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ token: loginData.token, launchId: launch1 }),
    });
    assert.strictEqual(unloadF5.status, 204);

    const meAfterF5 = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${loginData.token}`,
        "X-PCP-Launch-Id": launch1,
      },
    });
    assert.strictEqual(meAfterF5.status, 200, "Atualizar com F5 na mesma janela preserva a sessão");
    console.log("✔ [TEST 4 APROVADO] Atualização com F5 na mesma janela preserva a sessão sem pedir novo login.");

    // 5. Renovação transparente durante o uso normal (/api/auth/refresh)
    const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${loginData.token}`,
        "X-PCP-Launch-Id": launch1,
      },
    });
    assert.strictEqual(refreshRes.status, 200, "Renovação transparente deve retornar 200");
    const refreshData = await refreshRes.json();
    assert.ok(refreshData.token, "Deve emitir token renovado");
    assert.strictEqual(refreshData.sessionId, loginData.sessionId, "Mantém a mesma sessionId");
    console.log("✔ [TEST 5 APROVADO] Renovação transparente mantém a mesma sessão ativa durante o uso.");

    // 6. Ação explícita “Sair” (/api/auth/logout) invalida imediatamente na API e desconecta o Socket.IO
    const revokedSocketPromise = new Promise<string>((resolve) => {
      socket1.once("session_revoked", (p) => resolve(p?.reason || "revoked"));
      socket1.once("disconnect", () => resolve("disconnected"));
    });

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${refreshData.token}`,
        "X-PCP-Launch-Id": launch1,
      },
      body: JSON.stringify({ token: refreshData.token }),
    });
    assert.strictEqual(logoutRes.status, 200);
    await revokedSocketPromise;

    const meAfterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${refreshData.token}`,
        "X-PCP-Launch-Id": launch1,
      },
    });
    assert.strictEqual(meAfterLogout.status, 401, "Após clicar em Sair, o token deve ser recusado com 401");
    socket1.close();
    console.log("✔ [TEST 6 APROVADO] Botão 'Sair' revoga imediatamente a sessão na API e desconecta o Socket.IO.");

    // 7. Revogação administrativa de acesso (desativar conta) derruba imediatamente a sessão ativa
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@fabrica.com", password: "admin123" }),
    });
    const adminData = await adminLoginRes.json();

    const sacLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sac@fabrica.com", password: "senhaSegura123", launchId: "launch_sac_01" }),
    });
    const sacData = await sacLoginRes.json();

    const sacSocket = createClientSocket(baseUrl, {
      auth: { token: sacData.token, launchId: "launch_sac_01" },
      transports: ["websocket"],
      reconnection: false,
    });
    await new Promise<void>((resolve, reject) => {
      sacSocket.once("connect", () => resolve());
      sacSocket.once("connect_error", reject);
    });

    const sacRevokedEvent = new Promise<string>((resolve) => {
      sacSocket.once("session_revoked", (p) => resolve(p?.reason || "revoked"));
    });

    // Admin desativa temporariamente o usuário SAC
    const disableRes = await fetch(`${baseUrl}/api/users/${sacData.user.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({ isActive: false }),
    });
    assert.strictEqual(disableRes.status, 200);
    await sacRevokedEvent;

    const sacMeAfterRevoke = await fetch(`${baseUrl}/api/auth/me`, {
      headers: {
        Authorization: `Bearer ${sacData.token}`,
        "X-PCP-Launch-Id": "launch_sac_01",
      },
    });
    assert.strictEqual(sacMeAfterRevoke.status, 401, "Sessão de usuário revogado deve retornar 401");

    // Reativa o usuário SAC no test.db para não impactar as suítes seguintes
    await fetch(`${baseUrl}/api/users/${sacData.user.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({ isActive: true }),
    });
    sacSocket.close();
    console.log("✔ [TEST 7 APROVADO] Revogação de acesso pelo Administrador encerra imediatamente API e Socket.IO.");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

runTests().catch((err) => {
  console.error("Falha nos testes de login por abertura:", err);
  process.exit(1);
});
