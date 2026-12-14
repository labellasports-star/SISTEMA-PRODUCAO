import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import fs from "fs";
import { Server as SocketIOServer } from "socket.io";
import cors from "cors";
import dotenv from "dotenv";
import { authRouter } from "./routes/auth.routes.js";
import { usersRouter } from "./routes/users.routes.js";
import { sectorsRouter } from "./routes/sectors.routes.js";
import { sewingRouter } from "./routes/sewing.routes.js";
import { auditRouter } from "./routes/audit.routes.js";
import { customersRouter } from "./routes/customers.routes.js";
import { quotationsRouter } from "./routes/quotations.routes.js";
import { designRouter } from "./routes/design.routes.js";
import { approvalRouter } from "./routes/approval.routes.js";
import { conversionRouter } from "./routes/conversion.routes.js";
import { sacRouter } from "./routes/sac.routes.js";
import { filesRouter } from "./routes/files.routes.js";
import { batchesRouter } from "./routes/batches.routes.js";
import { productionRouter } from "./routes/production.routes.js";
import { dispatchRouter } from "./routes/dispatch.routes.js";
import { costuraRouter } from "./routes/costura.routes.js";
import { qualityRouter } from "./routes/quality.routes.js";
import { expedicaoRouter } from "./routes/expedicao.routes.js";
import { dashboardRouter } from "./routes/dashboard.routes.js";
import { universalSheetRouter } from "./routes/universalSheet.routes.js";
import { catalogRouter } from "./routes/catalog.routes.js";

import { verifyToken } from "./utils/security.js";
import { bindSocketServerForSessions, validateAndTouchSession } from "./utils/sessionManager.js";
import { getPublishedVersionInfo, resolveInstallerBinaryPath } from "./utils/appVersion.js";
import {
  canUserAccessSector,
  extractUserSectors,
  getSocketRoomNamesForSector,
  isRestrictedGestor,
} from "./utils/sectorAccess.js";
import { TRACKING_SOCKET_ROOM } from "./utils/trackingEvents.js";
import { normalizeAllLegacyOpBatches } from "./utils/batchNumbering.js";
import { ensureSqliteWalMode, prisma } from "./prisma.js";

dotenv.config();

const app = express();
const server = http.createServer(app);

// Timeout expandido para permitir uploads de arquivos pesados (até 3GB)
server.timeout = 30 * 60 * 1000; // 30 minutos
server.keepAliveTimeout = 65000;

// Configuração do Socket.io para comunicação em tempo real no chão de fábrica
export const io = new SocketIOServer(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST", "PUT", "DELETE"],
  },
});

bindSocketServerForSessions(io);

// Middleware de autenticação obrigatória no handshake do Socket.io (vinculado à mesma sessão da API)
io.use(async (socket, next) => {
  try {
    const rawToken =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.replace("Bearer ", "");

    if (!rawToken) {
      return next(
        new Error("AUTHENTICATION_ERROR: Token de autenticação não fornecido no handshake.")
      );
    }

    const payload = verifyToken(rawToken) as {
      userId: string;
      sid?: string;
      lid?: string;
      iat?: number;
    };

    const clientLaunchId =
      typeof socket.handshake.auth?.launchId === "string" ? socket.handshake.auth.launchId : null;

    const sessionCheck = validateAndTouchSession({
      sessionId: payload.sid,
      userId: payload.userId,
      tokenIssuedAtSec: payload.iat,
      expectedLaunchId: clientLaunchId,
    });

    if (!sessionCheck.valid) {
      return next(
        new Error(`AUTHENTICATION_ERROR: ${sessionCheck.reason || "Sessão inválida ou encerrada."}`)
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      include: {
        sector: true,
        userSectors: {
          include: {
            sector: {
              select: { id: true, name: true, code: true, sequenceOrder: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive || user.deletedAt) {
      return next(
        new Error("AUTHENTICATION_ERROR: Usuário inativo, excluído ou não cadastrado.")
      );
    }

    const { sectors, sectorIds, sectorCodes, hasRestrictedSectors } = extractUserSectors(user);

    socket.data.sessionId = payload.sid;
    socket.data.launchId = payload.lid || clientLaunchId || null;
    // Armazenar os dados autenticados do usuário de forma confiável
    socket.data.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sectorId: user.sectorId,
      sectorCode: user.sector?.code || null,
      sectorName: user.sector?.name || null,
      sector: user.sector
        ? {
            id: user.sector.id,
            name: user.sector.name,
            code: user.sector.code,
            sequenceOrder: user.sector.sequenceOrder,
          }
        : undefined,
      sectors,
      sectorIds,
      sectorCodes,
      hasRestrictedSectors,
      avatarUrl: user.avatarUrl || null,
    };

    next();
  } catch (err: any) {
    return next(
      new Error(`AUTHENTICATION_ERROR: Token inválido ou expirado (${err.message}).`)
    );
  }
});

io.on("connection", (socket) => {
  const user = socket.data.user;
  console.log(`[Socket.io] Usuário autenticado conectado: ${user.name} (${user.role}) - Socket ID: ${socket.id}`);

  // Ingressar automaticamente na sala individual do usuário
  socket.join(`user_${user.id}`);

  if (user.role === "ADMIN") {
    socket.join("sector_ADMIN");
    socket.join("sector_GESTAO");
    socket.join(TRACKING_SOCKET_ROOM);
    if (user.sectorCode) {
      for (const room of getSocketRoomNamesForSector(user.sectorCode)) {
        socket.join(room);
      }
    }
  } else if (user.role === "GESTOR") {
    // Todos os Gestores (gerais ou restritos) recebem eventos somente-leitura de rastreio geral
    socket.join(TRACKING_SOCKET_ROOM);
    if (isRestrictedGestor(user)) {
      // Gestor vinculado a setores específicos: ingressa apenas nas salas operacionais de seus setores
      // (NÃO ingressa em sector_ADMIN nem sector_GESTAO)
      for (const code of user.sectorCodes || []) {
        for (const room of getSocketRoomNamesForSector(code)) {
          socket.join(room);
        }
      }
      console.log(
        `[Socket.io] Gestor ${user.name} ingressou nas salas vinculadas: ${(user.sectorCodes || []).join(", ")} + ${TRACKING_SOCKET_ROOM}`
      );
    } else {
      // Gestor geral / legado sem vínculos explícitos: preserva acesso amplo
      socket.join("sector_ADMIN");
      socket.join("sector_GESTAO");
      if (user.sectorCode) {
        for (const room of getSocketRoomNamesForSector(user.sectorCode)) {
          socket.join(room);
        }
      }
    }
  } else if (user.sectorCode) {
    // Operadores, Vendedores e Designers ingressam automaticamente na sala do seu setor
    for (const room of getSocketRoomNamesForSector(user.sectorCode)) {
      socket.join(room);
    }
    if (user.role === "VENDEDOR") {
      socket.join("sector_PRE_VENDA");
      socket.join("sector_VENDAS");
    }
    console.log(`[Socket.io] Usuário ${user.name} ingressou na sala sector_${user.sectorCode}`);
  }

  // Operadores, gestores e telas solicitam ingresso em sala de setor com validação estrita
  socket.on("join_sector", async (sectorCode: string) => {
    const cleanCode = (sectorCode || "").trim().toUpperCase();
    if (!cleanCode) return;

    if (!canUserAccessSector(user, cleanCode)) {
      console.warn(
        `[Socket.io Security] Acesso negado: Usuário ${user.name} (${user.role}, Setores: ${
          user.sectorCodes?.length ? user.sectorCodes.join(",") : user.sectorCode || "Nenhum"
        }) tentou ingressar na sala não autorizada 'sector_${cleanCode}'.`
      );
      socket.emit("sector_access_denied", {
        error: `Acesso negado: Você não possui autorização para ingressar na sala do setor ${cleanCode}.`,
      });
      return;
    }

    // Para ADMIN e GESTOR geral, valida se o código corresponde a um setor existente no banco
    if (user.role === "ADMIN" || (user.role === "GESTOR" && !isRestrictedGestor(user))) {
      const lookupCodes =
        cleanCode === "DESIGN" || cleanCode === "DESIGNER"
          ? ["DESIGN", "DESIGNER"]
          : cleanCode === "DESPACHE" || cleanCode === "DESPACHE_OFICINA"
          ? ["DESPACHE", "DESPACHE_OFICINA"]
          : [cleanCode];
      const sector = await prisma.sector.findFirst({ where: { code: { in: lookupCodes } } });
      if (!sector) {
        socket.emit("sector_access_denied", { error: `Setor '${cleanCode}' inexistente no sistema.` });
        return;
      }
    }

    for (const room of getSocketRoomNamesForSector(cleanCode)) {
      socket.join(room);
    }
    socket.emit("sector_joined", { sectorCode: cleanCode });
    console.log(`[Socket.io Security] Usuário ${user.name} (${user.role}) confirmado na sala sector_${cleanCode}`);
  });

  socket.on("disconnect", () => {
    console.log(`[Socket.io] Cliente desconectado: ${socket.id} (${user.name})`);
  });
});

app.use(cors());
app.use(express.json());

// Middleware de Restrição à Sub-rede Interna Autorizada da Fábrica (Defesa em Profundidade)
// Em produção, restringe estritamente à sub-rede 192.168.15.0/24 e loopback (ou lista explícita em ALLOWED_SUBNET_PREFIXES)
const ALLOWED_IP_PREFIXES: string[] = process.env.ALLOWED_SUBNET_PREFIXES
  ? process.env.ALLOWED_SUBNET_PREFIXES.split(",").map((s) => s.trim()).filter(Boolean)
  : process.env.NODE_ENV === "production"
  ? ["127.0.0.1", "::1", "::ffff:127.0.0.1", "192.168.15.", "::ffff:192.168.15."]
  : [
      "127.0.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "192.168.15.",
      "::ffff:192.168.15.",
      "10.",
      "::ffff:10.",
      "172.16.",
      "192.168.",
    ];

app.use((req, res, next) => {
  const remoteIp = req.socket.remoteAddress || req.ip || "";
  const isAllowed = ALLOWED_IP_PREFIXES.some((prefix) => remoteIp.includes(prefix));

  if (!isAllowed && process.env.NODE_ENV !== "test") {
    console.warn(`[Segurança de Rede] Conexão bloqueada de IP não autorizado fora da rede fabril: ${remoteIp}`);
    return res.status(403).json({
      error: "Acesso bloqueado: Conexão restrita exclusivamente à sub-rede interna autorizada da Labella Sports (192.168.15.0/24).",
      clientIp: remoteIp,
    });
  }
  next();
});

// Detecção dinâmica de build estático do frontend (SPA) para produção / rede local
const candidateDistDirs = [
  ...(process.env.PCP_FRONTEND_DIST_DIR ? [path.resolve(process.env.PCP_FRONTEND_DIST_DIR)] : []),
  path.resolve(process.cwd(), "frontend", "dist"),
  path.resolve(process.cwd(), "..", "frontend", "dist"),
];
const frontendDistPath = candidateDistDirs.find((dir) =>
  fs.existsSync(path.join(dir, "index.html"))
);

if (frontendDistPath) {
  app.use(
    express.static(frontendDistPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith("index.html")) {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
        }
      },
    })
  );
}

// Request logger simples (mascarando tokens JWT de query string para não vazar credenciais em logs)
app.use((req, _res, next) => {
  const safeUrl = (req.url || "").replace(/([?&]token=)[^&]+/gi, "$1***");
  console.log(`[${new Date().toISOString()}] ${req.method} ${safeUrl}`);
  next();
});

// Health check para monitoramento de rede e status da fábrica
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    system: "PCP Industrial - Fábrica de Uniformes",
    serverIp: "192.168.15.15",
    port: 4000,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

// Endpoint de versão publicada para verificação obrigatória na abertura do aplicativo Windows
app.get("/api/app-version", (req, res) => {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  const clientDesktopHeader =
    typeof req.headers["x-pcp-desktop-version"] === "string"
      ? req.headers["x-pcp-desktop-version"]
      : typeof req.query.clientDesktop === "string"
      ? req.query.clientDesktop
      : null;
  const rawQueryT = typeof req.query._t === "string" ? req.query._t : null;
  res.json(
    getPublishedVersionInfo({
      clientDesktopVersion: clientDesktopHeader,
      rawQueryT,
    })
  );
});

// Endpoint para download do instalador Windows pelas estações
app.get(["/download/instalador", "/api/download/installer"], (_req, res) => {
  const installerPath = resolveInstallerBinaryPath();
  if (installerPath) {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    return res.download(installerPath, "Instalador-PCP-Labella-Sports.exe");
  }
  return res.status(404).json({
    error: "Instalador em fase de compilação ou ainda não gerado neste servidor.",
  });
});

// Endpoint para identificação de rede do servidor central
app.get("/api/server-info", (_req, res) => {
  res.json({
    system: "PCP Industrial - Fábrica de Uniformes Labella Sports",
    status: "online",
    serverIp: "192.168.15.15",
    port: 4000,
    networkUrl: "http://192.168.15.15:4000",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Rota raiz amigável quando o build do frontend não estiver presente
if (!frontendDistPath) {
  app.get("/", (req, res) => {
    if (req.accepts("html")) {
      return res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="refresh" content="2;url=http://localhost:5173">
  <title>PCP Industrial Labella Sports - Backend Online</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; box-sizing: border-box; }
    .card { background: #1e293b; padding: 2.5rem; border-radius: 1rem; border: 1px solid #334155; text-align: center; max-width: 520px; box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5); }
    .badge { background: #10b981; color: #022c22; font-weight: bold; padding: 0.35rem 0.85rem; border-radius: 9999px; font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.05em; display: inline-block; margin-bottom: 1.25rem; }
    h1 { margin: 0 0 0.75rem 0; font-size: 1.5rem; color: #ffffff; }
    p { color: #94a3b8; font-size: 0.95rem; line-height: 1.6; margin-bottom: 1.5rem; }
    a.btn { display: inline-block; background: #2563eb; color: #ffffff; padding: 0.85rem 1.75rem; border-radius: 0.5rem; text-decoration: none; font-weight: 600; font-size: 1rem; transition: background 0.2s; box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.4); }
    a.btn:hover { background: #1d4ed8; }
    .footer { margin-top: 1.5rem; font-size: 0.82rem; color: #64748b; }
    .footer strong { color: #cbd5e1; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">● Backend Online (Porta 4000)</div>
    <h1>API PCP Industrial Labella Sports</h1>
    <p>O servidor backend da fábrica está <strong>100% online e operando</strong>. A interface visual do sistema roda na porta <strong>5173</strong>. Clique no botão abaixo para acessar:</p>
    <a href="http://localhost:5173" class="btn">Acessar Sistema Visual (Porta 5173) &rarr;</a>
    <div class="footer">Redirecionando automaticamente em 2 segundos...<br/>Acesso Celular / LAN: <strong>http://192.168.1.35:5173</strong></div>
  </div>
</body>
</html>`);
    }
    res.json({
      system: "PCP Industrial - Fábrica de Uniformes Labella Sports",
      status: "online",
      message: "Servidor backend operando normalmente na porta 4000.",
      frontendUrl: "http://localhost:5173",
      healthCheck: "/api/health",
    });
  });
}

app.get("/api", (_req, res) => {
  res.json({
    system: "PCP Industrial - Fábrica de Uniformes Labella Sports",
    status: "online",
    version: "2.0.0",
    modules: [
      "auth",
      "users",
      "sectors",
      "customers",
      "quotations",
      "production",
      "design",
      "batches",
      "dashboard",
      "universal-sheet",
      "catalog"
    ]
  });
});

// Rotas da API
app.use("/api/auth", authRouter);
app.use("/api/users", usersRouter);
app.use("/api/sectors", sectorsRouter);
app.use("/api/sewing-partners", sewingRouter);
app.use("/api/audit-logs", auditRouter);
app.use("/api/customers", customersRouter);
app.use("/api/quotations", quotationsRouter);
app.use("/api/quotations", approvalRouter);
app.use("/api/quotations", conversionRouter);
app.use("/api/design", designRouter);
app.use("/api/sac", sacRouter);
app.use("/api/files", filesRouter);
app.use("/api/production", productionRouter);
app.use("/api/production", dispatchRouter);
app.use("/api/production", costuraRouter);
app.use("/api/production", qualityRouter);
app.use("/api/production", expedicaoRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/universal-sheet", universalSheetRouter);
app.use("/api/catalog", catalogRouter);
app.use("/api", batchesRouter);

// Fallback SPA: qualquer navegação fora de /api entrega o index.html compilado do React
if (frontendDistPath) {
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/socket.io")) {
      return next();
    }
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.sendFile(path.join(frontendDistPath, "index.html"));
  });
}

// Tratamento de rotas inexistentes da API
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Endpoint não encontrado." });
});

// Tratamento geral de rotas inexistentes
app.use((_req, res) => {
  if (frontendDistPath) {
    return res.sendFile(path.join(frontendDistPath, "index.html"));
  }
  res.status(404).json({ error: "Endpoint não encontrado." });
});

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || "0.0.0.0";

// Exportar app para testes
export { app, server };

export function startServer(port = PORT, host = HOST) {
  if (process.env.NODE_ENV !== "test") {
    ensureSqliteWalMode(prisma)
      .then((walInfo) => {
        console.log(
          `[SQLite] Modo de journal confirmado: ${walInfo.journalMode.toUpperCase()} (busy_timeout=${walInfo.busyTimeoutMs}ms)`
        );
      })
      .catch((err) => {
        console.error("[SQLite] Aviso ao configurar modo WAL no boot:", err);
      });
    normalizeAllLegacyOpBatches()
      .then((stats) => {
        if (stats.updatedOrders > 0) {
          console.log(
            `[BatchNumbering] Normalização retroativa aplicada em ${stats.updatedOrders} OP(s) (${stats.updatedBatches} lote(s) atualizados para posição/total).`
          );
        }
      })
      .catch((err) => {
        console.error("[BatchNumbering] Aviso ao normalizar lotes legados no boot:", err);
      });
  }
  return server.listen(port, host, () => {
    console.log(`=======================================================`);
    console.log(` SISTEMA DE GESTÃO DE PRODUÇÃO E PCP INDUSTRIAL`);
    console.log(` Servidor rodando em: http://${host}:${port}`);
    console.log(` Acesso LAN: Conecte via IP local da máquina na porta ${port}`);
    console.log(` Modo de Operação: ${process.env.NODE_ENV || "development"}`);
    console.log(`=======================================================`);
  });
}

// Inicia apenas se executado diretamente como processo principal do servidor
const isMain =
  process.argv[1] &&
  (process.argv[1].endsWith("server.ts") ||
    process.argv[1].endsWith("server.js") ||
    process.argv[1].endsWith("index.js") ||
    process.argv[1].endsWith("start-prod.ts") ||
    process.argv[1].endsWith("start-prod.js"));

if (isMain && process.env.NODE_ENV !== "test") {
  startServer();
}
