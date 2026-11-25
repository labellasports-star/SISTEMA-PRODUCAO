import express, { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { comparePassword, generateToken, hashPin, verifyPin, verifyToken } from "../utils/security.js";
import {
  createLaunchBoundSession,
  markSessionWindowUnloading,
  revokeSession,
} from "../utils/sessionManager.js";
import { logAudit } from "../utils/audit.js";
import { authenticateToken, AuthenticatedRequest } from "../middleware/auth.js";

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().email("E-mail em formato inválido."),
  password: z.string().min(1, "A senha é obrigatória."),
  launchId: z.string().max(128).optional().nullable(),
});

// POST /api/auth/login
authRouter.post("/login", async (req, res): Promise<void> => {
  try {
    const parseResult = loginSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const { email, password, launchId: bodyLaunchId } = parseResult.data;
    const headerLaunchId =
      typeof req.headers["x-pcp-launch-id"] === "string" ? req.headers["x-pcp-launch-id"] : null;
    const effectiveLaunchId = bodyLaunchId || headerLaunchId || null;

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { sector: true },
    });

    if (!user || !user.isActive) {
      res.status(401).json({ error: "Credenciais inválidas ou usuário inativo." });
      return;
    }

    const passwordMatch = await comparePassword(password, user.passwordHash);
    if (!passwordMatch) {
      res.status(401).json({ error: "Credenciais inválidas." });
      return;
    }

    const session = createLaunchBoundSession({
      userId: user.id,
      launchId: effectiveLaunchId,
    });

    const tokenPayload: Record<string, any> = {
      userId: user.id,
      sid: session.sessionId,
    };
    if (session.launchId) {
      tokenPayload.lid = session.launchId;
    }

    const token = generateToken(tokenPayload);

    await logAudit({
      userId: user.id,
      action: "USER_LOGIN_SUCCESS",
      entityName: "User",
      entityId: user.id,
      newValues: {
        email: user.email,
        role: user.role,
        sector: user.sector?.name,
        sessionId: session.sessionId,
        launchBound: Boolean(session.launchId),
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.json({
      token,
      sessionId: session.sessionId,
      launchId: session.launchId,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        sectorId: user.sectorId,
        sectorName: user.sector?.name || null,
        sectorCode: user.sector?.code || null,
        sector: user.sector
          ? {
              id: user.sector.id,
              name: user.sector.name,
              code: user.sector.code,
              sequenceOrder: user.sector.sequenceOrder,
            }
          : undefined,
        hasPin: !!user.signaturePinHash,
      },
    });
  } catch (error) {
    console.error("Erro no login:", error);
    res.status(500).json({ error: "Erro interno ao processar autenticação." });
  }
});

// GET /api/auth/me
authRouter.get("/me", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: "Não autenticado." });
    return;
  }
  res.json({
    user: req.user,
    sessionId: req.sessionId || null,
    launchId: req.launchId || null,
  });
});

// POST /api/auth/refresh
// Renovação transparente da sessão enquanto a janela do PCP permanecer aberta e o acesso estiver ativo
authRouter.post("/refresh", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: "Não autenticado." });
    return;
  }

  const tokenPayload: Record<string, any> = {
    userId: req.user.id,
  };
  if (req.sessionId) {
    tokenPayload.sid = req.sessionId;
  }
  if (req.launchId) {
    tokenPayload.lid = req.launchId;
  }

  const renewedToken = generateToken(tokenPayload);
  res.json({
    token: renewedToken,
    sessionId: req.sessionId || null,
    launchId: req.launchId || null,
    user: req.user,
  });
});

// POST /api/auth/logout
// Invalida imediatamente a sessão no servidor e desconecta os sockets vinculados
authRouter.post("/logout", async (req, res): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    const rawToken =
      (authHeader && authHeader.split(" ")[1]) ||
      (req.body && typeof req.body.token === "string" ? req.body.token : null);

    if (rawToken) {
      const payload = verifyToken(rawToken) as { userId?: string; sid?: string };
      if (payload.sid) {
        revokeSession(payload.sid, "Sessão encerrada pelo botão Sair.");
      }
      if (payload.userId) {
        await logAudit({
          userId: payload.userId,
          action: "USER_LOGOUT",
          entityName: "User",
          entityId: payload.userId,
          newValues: { sessionId: payload.sid || null },
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        });
      }
    }
  } catch {
    // Mesmo que o token já esteja expirado, responde com sucesso limpando o cliente
  }

  res.json({ success: true });
});

// POST /api/auth/window-unload
// Recebe sendBeacon ao fechar/recarregar a janela. Mantém F5 ativo dentro do intervalo curto de reload,
// mas invalida tentativas posteriores de restauração de abas/janelas fechadas.
authRouter.post(
  "/window-unload",
  express.text({ type: "*/*" }),
  async (req, res): Promise<void> => {
    try {
      let token: string | null = null;
      if (typeof req.body === "string" && req.body.trim()) {
        try {
          const parsed = JSON.parse(req.body);
          token = parsed?.token || null;
        } catch {
          token = req.body.trim();
        }
      } else if (req.body && typeof req.body === "object") {
        token = (req.body as any).token || null;
      }

      if (!token && req.headers.authorization) {
        token = req.headers.authorization.split(" ")[1] || null;
      }

      if (token) {
        const payload = verifyToken(token) as { sid?: string };
        if (payload?.sid) {
          markSessionWindowUnloading(payload.sid);
        }
      }
    } catch {
      // Silencioso para sendBeacon
    }
    res.status(204).end();
  }
);

// POST /api/auth/verify-pin
const pinSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/, "O PIN deve conter de 4 a 6 dígitos numéricos."),
});

authRouter.post("/verify-pin", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const parseResult = pinSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const userId = req.user!.id;
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user || !user.signaturePinHash) {
      res.status(400).json({
        error: "Este usuário ainda não possui um PIN de assinatura cadastrado. Cadastre o PIN antes de assinar.",
      });
      return;
    }

    const isPinValid = await verifyPin(parseResult.data.pin, user.signaturePinHash);
    if (!isPinValid) {
      res.status(403).json({ error: "PIN de assinatura incorreto. Verifique e tente novamente." });
      return;
    }

    res.json({ success: true, message: "PIN de assinatura verificado com sucesso." });
  } catch (error) {
    console.error("Erro ao validar PIN:", error);
    res.status(500).json({ error: "Erro interno ao verificar PIN." });
  }
});

// POST /api/auth/set-pin
authRouter.post("/set-pin", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const parseResult = pinSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const userId = req.user!.id;
    const pinHash = await hashPin(parseResult.data.pin);

    await prisma.user.update({
      where: { id: userId },
      data: { signaturePinHash: pinHash },
    });

    await logAudit({
      userId,
      action: "USER_PIN_UPDATED",
      entityName: "User",
      entityId: userId,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.json({ success: true, message: "PIN individual cadastrado com sucesso!" });
  } catch (error) {
    console.error("Erro ao cadastrar PIN:", error);
    res.status(500).json({ error: "Erro interno ao cadastrar PIN." });
  }
});
