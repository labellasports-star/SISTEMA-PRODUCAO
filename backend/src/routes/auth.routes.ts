import express, { Router, Response } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { comparePassword, generateToken, hashPassword, hashPin, verifyPin, verifyToken } from "../utils/security.js";
import {
  createLaunchBoundSession,
  markSessionWindowUnloading,
  revokeSession,
} from "../utils/sessionManager.js";
import { logAudit } from "../utils/audit.js";
import { extractUserSectors } from "../utils/sectorAccess.js";
import { authenticateToken, AuthenticatedRequest } from "../middleware/auth.js";
import { getPublishedVersionInfo } from "../utils/appVersion.js";
import { getAvatarsDir } from "../utils/storageConfig.js";
import { io } from "../server.js";

export const authRouter = Router();

const ALLOWED_AVATAR_EXTS = new Set(["png", "jpg", "jpeg", "webp"]);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

function validateAvatarMagicBytes(filePath: string, ext: string): boolean {
  try {
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(12);
    fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);

    const lower = ext.toLowerCase();
    if (lower === "png") {
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    }
    if (lower === "jpg" || lower === "jpeg") {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    if (lower === "webp") {
      return (
        buf[0] === 0x52 &&
        buf[1] === 0x49 &&
        buf[2] === 0x46 &&
        buf[3] === 0x46 &&
        buf[8] === 0x57 &&
        buf[9] === 0x45 &&
        buf[10] === 0x42 &&
        buf[11] === 0x50
      );
    }
    return false;
  } catch {
    return false;
  }
}

const avatarStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = getAvatarsDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const userId = (req as AuthenticatedRequest).user?.id || "user";
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, "") || ".png";
    cb(null, `avatar-${userId.slice(0, 8)}-${crypto.randomUUID()}${ext}`);
  },
});

const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: MAX_AVATAR_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(".", "").toLowerCase();
    if (!ALLOWED_AVATAR_EXTS.has(ext)) {
      return cb(new Error("Formato de imagem inválido. Envie apenas PNG, JPG, JPEG ou WEBP."));
    }
    cb(null, true);
  },
});

function removeStoredAvatarSafely(avatarUrl?: string | null) {
  if (!avatarUrl || !avatarUrl.startsWith("/api/files/avatars/")) return;
  const filename = path.basename(avatarUrl);
  if (!filename) return;
  const target = path.join(getAvatarsDir(), filename);
  if (fs.existsSync(target)) {
    try {
      fs.unlinkSync(target);
    } catch {
      // ignora erro de remoção de arquivo antigo
    }
  }
}

function rejectOtherUserTarget(req: AuthenticatedRequest, res: Response): boolean {
  const attemptedId =
    (req.body && (req.body.userId || req.body.targetUserId || req.body.id)) ||
    (req.query && (req.query.userId || req.query.targetUserId));
  if (attemptedId && String(attemptedId).trim() !== req.user?.id) {
    res.status(403).json({
      error: "Acesso negado: Você só pode alterar os dados do seu próprio perfil.",
    });
    return true;
  }
  return false;
}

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

    // Validação obrigatória de versão na entrada: se o cliente enviou uma versão/bundle anterior
    // à revisão publicada no servidor, bloqueia o login (HTTP 426) exigindo atualização imediata.
    const clientWebVersion =
      typeof req.headers["x-pcp-web-version"] === "string"
        ? req.headers["x-pcp-web-version"].trim()
        : "";
    const clientWebBundle =
      typeof req.headers["x-pcp-web-bundle"] === "string"
        ? req.headers["x-pcp-web-bundle"].trim()
        : "";

    const publishedVersion = getPublishedVersionInfo();
    const versionMismatch =
      Boolean(clientWebVersion) &&
      clientWebVersion.toLowerCase() !== publishedVersion.webVersion.toLowerCase();
    const bundleMismatch =
      publishedVersion.enforceBundleMatch &&
      Boolean(clientWebBundle) &&
      Boolean(publishedVersion.webBundleFile) &&
      clientWebBundle !== publishedVersion.webBundleFile;

    if (versionMismatch || bundleMismatch) {
      res.status(426).json({
        code: "UPDATE_REQUIRED",
        error:
          "Uma nova alteração do PCP Industrial foi publicada. Atualize o sistema agora para conseguir entrar.",
        requiredWebVersion: publishedVersion.webVersion,
        currentWebVersion: clientWebVersion || null,
        requiredWebBundle: publishedVersion.webBundleFile,
        currentWebBundle: clientWebBundle || null,
        publishedAt: publishedVersion.publishedAt,
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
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
      res.status(401).json({ error: "Credenciais inválidas ou usuário inativo." });
      return;
    }

    const { sectors, sectorIds, sectorCodes, hasRestrictedSectors } = extractUserSectors(user);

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
        sectors,
        sectorIds,
        sectorCodes,
        hasRestrictedSectors,
        hasPin: !!user.signaturePinHash,
        themePreference: user.themePreference === "LIGHT" ? "LIGHT" : "DARK",
        avatarUrl: user.avatarUrl || null,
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
  const published = getPublishedVersionInfo();
  res.json({
    user: req.user,
    sessionId: req.sessionId || null,
    launchId: req.launchId || null,
    serverWebVersion: published.webVersion,
    serverWebBundle: published.webBundleFile,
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

// PATCH /api/auth/preferences (e alias PUT /api/auth/preferences, PUT /api/auth/theme)
// Persiste a preferência de tema (DARK ou LIGHT) por conta de usuário no banco
const themePreferenceSchema = z.object({
  themePreference: z.enum(["DARK", "LIGHT"], {
    errorMap: () => ({ message: "Tema inválido. Escolha 'DARK' ou 'LIGHT'." }),
  }),
});

authRouter.patch(
  "/preferences",
  authenticateToken,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const parseResult = themePreferenceSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const userId = req.user!.id;
      const { themePreference } = parseResult.data;

      await prisma.user.update({
        where: { id: userId },
        data: { themePreference },
      });

      await logAudit({
        userId,
        action: "USER_THEME_UPDATED",
        entityName: "User",
        entityId: userId,
        oldValues: { themePreference: req.user!.themePreference || "DARK" },
        newValues: { themePreference },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json({
        success: true,
        themePreference,
        user: {
          ...req.user!,
          themePreference,
        },
      });
    } catch (error) {
      console.error("Erro ao salvar preferência de tema:", error);
      res.status(500).json({ error: "Erro interno ao salvar preferência de tema." });
    }
  }
);

authRouter.put(
  ["/preferences", "/theme"],
  authenticateToken,
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const parseResult = themePreferenceSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const userId = req.user!.id;
      const { themePreference } = parseResult.data;

      await prisma.user.update({
        where: { id: userId },
        data: { themePreference },
      });

      await logAudit({
        userId,
        action: "USER_THEME_UPDATED",
        entityName: "User",
        entityId: userId,
        oldValues: { themePreference: req.user!.themePreference || "DARK" },
        newValues: { themePreference },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json({
        success: true,
        themePreference,
        user: {
          ...req.user!,
          themePreference,
        },
      });
    } catch (error) {
      console.error("Erro ao salvar preferência de tema:", error);
      res.status(500).json({ error: "Erro interno ao salvar preferência de tema." });
    }
  }
);

// =============================================================================
// MEU PERFIL (ACESSÍVEL A TODO USUÁRIO AUTENTICADO — APENAS PARA A PRÓPRIA CONTA)
// =============================================================================

// GET /api/auth/profile
authRouter.get("/profile", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ error: "Não autenticado." });
    return;
  }
  res.json({ user: req.user });
});

// POST /api/auth/profile/avatar - Upload seguro da foto do próprio usuário
authRouter.post("/profile/avatar", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (rejectOtherUserTarget(req, res)) return;
  const user = req.user!;

  avatarUpload.single("file")(req, res, async (err) => {
    if (err) {
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({ error: "A imagem de perfil deve ter no máximo 5 MB." });
        return;
      }
      res.status(400).json({ error: err.message || "Falha ao enviar foto de perfil." });
      return;
    }

    if (rejectOtherUserTarget(req, res)) {
      if (req.file && fs.existsSync(req.file.path)) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {}
      }
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: "Selecione uma imagem (PNG, JPG ou WEBP) para atualizar sua foto." });
      return;
    }

    const ext = path.extname(req.file.originalname).replace(".", "").toLowerCase();
    if (!validateAvatarMagicBytes(req.file.path, ext)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {}
      res.status(400).json({
        error: "Arquivo inválido: o conteúdo enviado não corresponde a uma imagem PNG, JPG ou WEBP válida.",
      });
      return;
    }

    try {
      const dbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { id: true, avatarUrl: true },
      });

      const newAvatarUrl = `/api/files/avatars/${req.file.filename}`;
      await prisma.user.update({
        where: { id: user.id },
        data: { avatarUrl: newAvatarUrl },
      });

      if (dbUser?.avatarUrl && dbUser.avatarUrl !== newAvatarUrl) {
        removeStoredAvatarSafely(dbUser.avatarUrl);
      }

      await logAudit({
        userId: user.id,
        action: "USER_AVATAR_UPDATED",
        entityName: "User",
        entityId: user.id,
        newValues: { hasAvatar: true, changedBySelf: true },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      // Aviso leve para outras estações atualizarem o avatar exibido sem F5
      io.emit("user_profile_updated", {
        userId: user.id,
        updatedAt: new Date().toISOString(),
      });

      res.status(200).json({
        success: true,
        message: "Foto de perfil atualizada com sucesso!",
        avatarUrl: newAvatarUrl,
        user: {
          ...user,
          avatarUrl: newAvatarUrl,
        },
      });
    } catch (updateErr) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {}
      console.error("Erro ao atualizar foto de perfil:", updateErr);
      res.status(500).json({ error: "Erro interno ao salvar foto de perfil." });
    }
  });
});

// DELETE /api/auth/profile/avatar - Remove a foto do próprio usuário (volta para iniciais)
authRouter.delete("/profile/avatar", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (rejectOtherUserTarget(req, res)) return;
  try {
    const user = req.user!;
    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, avatarUrl: true },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { avatarUrl: null },
    });

    if (dbUser?.avatarUrl) {
      removeStoredAvatarSafely(dbUser.avatarUrl);
    }

    await logAudit({
      userId: user.id,
      action: "USER_AVATAR_REMOVED",
      entityName: "User",
      entityId: user.id,
      newValues: { hasAvatar: false, changedBySelf: true },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    io.emit("user_profile_updated", {
      userId: user.id,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      success: true,
      message: "Foto de perfil removida. Suas iniciais serão exibidas no sistema.",
      avatarUrl: null,
      user: {
        ...user,
        avatarUrl: null,
      },
    });
  } catch (error) {
    console.error("Erro ao remover foto de perfil:", error);
    res.status(500).json({ error: "Erro interno ao remover foto de perfil." });
  }
});

// PUT /api/auth/profile/password (e alias POST /api/auth/change-password)
const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Informe sua senha atual."),
    newPassword: z.string().min(6, "A nova senha deve conter no mínimo 6 caracteres."),
    confirmPassword: z.string().min(1, "Confirme a nova senha."),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "A confirmação da nova senha não confere.",
    path: ["confirmPassword"],
  });

async function handleChangeOwnPassword(req: AuthenticatedRequest, res: Response): Promise<void> {
  if (rejectOtherUserTarget(req, res)) return;
  try {
    const parseResult = changePasswordSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const { currentPassword, newPassword } = parseResult.data;
    const userId = req.user!.id;

    if (currentPassword === newPassword) {
      res.status(400).json({ error: "A nova senha deve ser diferente da senha atual." });
      return;
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, isActive: true, deletedAt: true },
    });

    if (!dbUser || !dbUser.isActive || dbUser.deletedAt) {
      res.status(401).json({ error: "Conta não encontrada ou inativa." });
      return;
    }

    const currentValid = await comparePassword(currentPassword, dbUser.passwordHash);
    if (!currentValid) {
      res.status(403).json({ error: "Senha atual incorreta. Alteração não autorizada." });
      return;
    }

    const newHash = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newHash },
    });

    // Auditoria sem gravar senhas ou hashes
    await logAudit({
      userId,
      action: "USER_PASSWORD_CHANGED",
      entityName: "User",
      entityId: userId,
      newValues: { changedBySelf: true, credentialsRedacted: true },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.json({
      success: true,
      message: "Senha de login alterada com sucesso!",
    });
  } catch (error) {
    console.error("Erro ao alterar senha do próprio perfil:", error);
    res.status(500).json({ error: "Erro interno ao alterar senha." });
  }
}

authRouter.put("/profile/password", authenticateToken, handleChangeOwnPassword);
authRouter.post("/change-password", authenticateToken, handleChangeOwnPassword);

// PUT /api/auth/profile/pin - Troca/cadastro do próprio PIN com validação obrigatória de identidade (senha atual)
const changeProfilePinSchema = z
  .object({
    currentPassword: z.string().min(1, "Informe sua senha atual de login para confirmar sua identidade."),
    pin: z.string().regex(/^\d{4,6}$/, "O PIN deve conter de 4 a 6 dígitos numéricos."),
    confirmPin: z.string().min(1, "Confirme o novo PIN."),
  })
  .refine((data) => data.pin === data.confirmPin, {
    message: "A confirmação do PIN não confere.",
    path: ["confirmPin"],
  });

authRouter.put("/profile/pin", authenticateToken, async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (rejectOtherUserTarget(req, res)) return;
  try {
    const parseResult = changeProfilePinSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const { currentPassword, pin } = parseResult.data;
    const userId = req.user!.id;

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true, signaturePinHash: true, isActive: true, deletedAt: true },
    });

    if (!dbUser || !dbUser.isActive || dbUser.deletedAt) {
      res.status(401).json({ error: "Conta não encontrada ou inativa." });
      return;
    }

    const identityValid = await comparePassword(currentPassword, dbUser.passwordHash);
    if (!identityValid) {
      res.status(403).json({
        error: "Senha atual incorreta. Confirme sua identidade para cadastrar ou alterar o PIN.",
      });
      return;
    }

    const pinHash = await hashPin(pin);
    await prisma.user.update({
      where: { id: userId },
      data: { signaturePinHash: pinHash },
    });

    // Auditoria sem gravar PIN ou hash
    await logAudit({
      userId,
      action: "USER_PIN_UPDATED",
      entityName: "User",
      entityId: userId,
      newValues: {
        changedBySelf: true,
        hadPreviousPin: Boolean(dbUser.signaturePinHash),
        credentialsRedacted: true,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.json({
      success: true,
      message: dbUser.signaturePinHash
        ? "PIN de assinatura atualizado com sucesso!"
        : "PIN de assinatura cadastrado com sucesso!",
      user: {
        ...req.user!,
        hasPin: true,
      },
    });
  } catch (error) {
    console.error("Erro ao atualizar PIN do próprio perfil:", error);
    res.status(500).json({ error: "Erro interno ao atualizar PIN." });
  }
});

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
