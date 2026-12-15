import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { hashPassword, hashPin } from "../utils/security.js";
import { revokeAllUserSessions } from "../utils/sessionManager.js";
import { extractUserSectors } from "../utils/sectorAccess.js";
import { logAudit } from "../utils/audit.js";
import { authenticateToken, requireAdmin, AuthenticatedRequest } from "../middleware/auth.js";

export const usersRouter = Router();

// Todas as rotas de usuários exigem autenticação de Administrador
usersRouter.use(authenticateToken);
usersRouter.use(requireAdmin);

const createUserSchema = z.object({
  name: z.string().min(2, "Nome deve conter no mínimo 2 caracteres."),
  email: z.string().email("E-mail em formato inválido."),
  password: z.string().min(6, "A senha deve conter no mínimo 6 caracteres."),
  role: z.enum(["ADMIN", "GESTOR", "OPERADOR", "VENDEDOR", "DESIGNER"]),
  sectorId: z.string().uuid("ID do setor inválido.").nullable().optional(),
  sectorIds: z.array(z.string().uuid("ID do setor inválido.")).optional(),
  signaturePin: z.string().regex(/^\d{4,8}$/, "O PIN deve conter de 4 a 8 dígitos.").optional(),
  phone: z.string().optional(),
});

const updateUserSchema = z.object({
  name: z.string().min(2).optional(),
  role: z.enum(["ADMIN", "GESTOR", "OPERADOR", "VENDEDOR", "DESIGNER"]).optional(),
  sectorId: z.string().uuid().nullable().optional(),
  sectorIds: z.array(z.string().uuid("ID do setor inválido.")).optional(),
  password: z.string().min(6).optional(),
  signaturePin: z.string().regex(/^\d{4,8}$/).optional(),
  phone: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

const USER_WITH_SECTORS_INCLUDE = {
  sector: {
    select: { id: true, name: true, code: true, sequenceOrder: true },
  },
  userSectors: {
    include: {
      sector: {
        select: { id: true, name: true, code: true, sequenceOrder: true },
      },
    },
  },
};

function serializeUser(u: any) {
  const { sectors, sectorIds, sectorCodes, hasRestrictedSectors } = extractUserSectors(u);
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    sectorId: u.sectorId,
    sector: u.sector,
    sectors,
    sectorIds,
    sectorCodes,
    hasRestrictedSectors,
    isActive: u.isActive,
    phone: u.phone,
    hasPin: !!u.signaturePinHash,
    avatarUrl: u.avatarUrl || null,
    createdAt: u.createdAt,
  };
}

async function validateSectorIds(ids: string[]): Promise<{ valid: boolean; uniqueIds: string[]; error?: string }> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { valid: true, uniqueIds: [] };
  }
  const found = await prisma.sector.findMany({
    where: { id: { in: uniqueIds } },
    select: { id: true },
  });
  if (found.length !== uniqueIds.length) {
    return { valid: false, uniqueIds: [], error: "Um ou mais setores informados não foram encontrados." };
  }
  return { valid: true, uniqueIds };
}

// GET /api/users - Listar usuários ativos/inativos não excluídos
usersRouter.get("/", async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const users = await prisma.user.findMany({
      where: { deletedAt: null },
      include: USER_WITH_SECTORS_INCLUDE,
      orderBy: { name: "asc" },
    });

    res.json(users.map(serializeUser));
  } catch (error) {
    console.error("Erro ao listar usuários:", error);
    res.status(500).json({ error: "Erro ao buscar usuários." });
  }
});

// POST /api/users - Criar usuário
usersRouter.post("/", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const parseResult = createUserSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const data = parseResult.data;
    const normalizedEmail = data.email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing && !existing.deletedAt) {
      res.status(409).json({
        error: "Já existe um usuário cadastrado com este e-mail.",
      });
      return;
    }

    // Se houver registro antigo excluído logicamente com o mesmo e-mail, remove ou libera o e-mail
    if (existing && existing.deletedAt) {
      try {
        await prisma.userSector.deleteMany({ where: { userId: existing.id } });
        await prisma.user.delete({ where: { id: existing.id } });
      } catch {
        await prisma.user.update({
          where: { id: existing.id },
          data: {
            email: `deleted+${existing.id}+${Date.now()}@deleted.local`,
            isActive: false,
          },
        });
      }
    }

    let sectorId = data.sectorId || null;
    let gestorSectorIds: string[] = [];

    if (data.role === "GESTOR") {
      if (Array.isArray(data.sectorIds)) {
        const validation = await validateSectorIds(data.sectorIds);
        if (!validation.valid) {
          res.status(400).json({ error: validation.error });
          return;
        }
        gestorSectorIds = validation.uniqueIds;
        sectorId = gestorSectorIds.length > 0 ? gestorSectorIds[0] : null;
      } else if (sectorId) {
        const validation = await validateSectorIds([sectorId]);
        if (!validation.valid) {
          res.status(400).json({ error: validation.error });
          return;
        }
        gestorSectorIds = validation.uniqueIds;
      }
    } else if (!sectorId) {
      if (data.role === "VENDEDOR") {
        const s =
          (await prisma.sector.findUnique({ where: { code: "VENDAS" } })) ||
          (await prisma.sector.findFirst({ where: { sequenceOrder: 3 } }));
        sectorId = s?.id || null;
      } else if (data.role === "DESIGNER") {
        const s =
          (await prisma.sector.findUnique({ where: { code: "DESIGNER" } })) ||
          (await prisma.sector.findUnique({ where: { code: "DESIGN" } })) ||
          (await prisma.sector.findFirst({ where: { sequenceOrder: 2 } }));
        sectorId = s?.id || null;
      }
    }

    const passwordHash = await hashPassword(data.password);
    const signaturePinHash = data.signaturePin ? await hashPin(data.signaturePin) : null;

    const newUser = await prisma.user.create({
      data: {
        name: data.name.trim(),
        email: normalizedEmail,
        passwordHash,
        signaturePinHash,
        role: data.role,
        sectorId,
        phone: data.phone || null,
        isActive: true,
        ...(data.role === "GESTOR" && gestorSectorIds.length > 0
          ? {
              userSectors: {
                create: gestorSectorIds.map((sid) => ({ sectorId: sid })),
              },
            }
          : {}),
      },
      include: USER_WITH_SECTORS_INCLUDE,
    });

    const serialized = serializeUser(newUser);

    await logAudit({
      userId: req.user!.id,
      action: "USER_CREATED",
      entityName: "User",
      entityId: newUser.id,
      newValues: {
        name: newUser.name,
        email: newUser.email,
        role: newUser.role,
        sectorId: newUser.sectorId,
        sectorIds: serialized.sectorIds,
        sectorCodes: serialized.sectorCodes,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.status(201).json(serialized);
  } catch (error) {
    console.error("Erro ao criar usuário:", error);
    res.status(500).json({ error: "Erro ao criar usuário." });
  }
});

// PUT /api/users/:id - Atualizar usuário (incluindo vínculos multi-setor de GESTOR)
usersRouter.put("/:id", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const parseResult = updateUserSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const existingUser = await prisma.user.findUnique({
      where: { id },
      include: USER_WITH_SECTORS_INCLUDE,
    });

    if (!existingUser || existingUser.deletedAt) {
      res.status(404).json({ error: "Usuário não encontrado." });
      return;
    }

    const nextRole = parseResult.data.role ?? existingUser.role;
    const nextIsActive = parseResult.data.isActive ?? existingUser.isActive;

    // Impede desativar ou rebaixar o único administrador ativo do sistema
    if (existingUser.role === "ADMIN" && existingUser.isActive && (nextRole !== "ADMIN" || !nextIsActive)) {
      const otherActiveAdmins = await prisma.user.count({
        where: {
          role: "ADMIN",
          isActive: true,
          deletedAt: null,
          id: { not: existingUser.id },
        },
      });
      if (otherActiveAdmins === 0) {
        res.status(400).json({
          error: "Não é possível desativar ou alterar o perfil do único administrador ativo do sistema.",
        });
        return;
      }
    }

    const updateData: any = {};
    if (parseResult.data.name !== undefined) updateData.name = parseResult.data.name.trim();
    if (parseResult.data.role !== undefined) updateData.role = parseResult.data.role;
    if (parseResult.data.phone !== undefined) updateData.phone = parseResult.data.phone;
    if (parseResult.data.isActive !== undefined) updateData.isActive = parseResult.data.isActive;

    if (parseResult.data.password) {
      updateData.passwordHash = await hashPassword(parseResult.data.password);
    }
    if (parseResult.data.signaturePin) {
      updateData.signaturePinHash = await hashPin(parseResult.data.signaturePin);
    }

    let shouldReplaceUserSectors = false;
    let nextGestorSectorIds: string[] = [];

    if (nextRole === "GESTOR") {
      if (parseResult.data.sectorIds !== undefined) {
        const validation = await validateSectorIds(parseResult.data.sectorIds);
        if (!validation.valid) {
          res.status(400).json({ error: validation.error });
          return;
        }
        shouldReplaceUserSectors = true;
        nextGestorSectorIds = validation.uniqueIds;
        updateData.sectorId = nextGestorSectorIds.length > 0 ? nextGestorSectorIds[0] : null;
      } else if (parseResult.data.sectorId !== undefined) {
        updateData.sectorId = parseResult.data.sectorId;
      }
    } else {
      // Outros perfis mantêm setor único e não possuem vínculos multi-setor
      if (existingUser.userSectors.length > 0) {
        shouldReplaceUserSectors = true;
        nextGestorSectorIds = [];
      }
      if (parseResult.data.sectorId !== undefined) {
        updateData.sectorId = parseResult.data.sectorId;
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (shouldReplaceUserSectors) {
        await tx.userSector.deleteMany({ where: { userId: id } });
        if (nextGestorSectorIds.length > 0) {
          for (const sid of nextGestorSectorIds) {
            await tx.userSector.create({
              data: { userId: id, sectorId: sid },
            });
          }
        }
      }

      return tx.user.update({
        where: { id },
        data: updateData,
        include: USER_WITH_SECTORS_INCLUDE,
      });
    });

    const oldSerialized = serializeUser(existingUser);
    const newSerialized = serializeUser(updated);

    const sectorsChanged =
      JSON.stringify(oldSerialized.sectorIds) !== JSON.stringify(newSerialized.sectorIds) ||
      oldSerialized.role !== newSerialized.role;

    // Se o acesso foi revogado (usuário desativado) ou a senha foi alterada, derruba imediatamente as sessões ativas
    if (parseResult.data.isActive === false || Boolean(parseResult.data.password)) {
      revokeAllUserSessions(
        id,
        parseResult.data.isActive === false
          ? "Conta desativada pelo administrador."
          : "Credenciais atualizadas pelo administrador; faça login novamente."
      );
    } else if (sectorsChanged) {
      // Quando os vínculos de setor ou perfil mudam, encerra a sessão ativa para que o usuário
      // recarregue suas permissões e salas do Socket.IO imediatamente sem vazamento de escopo
      revokeAllUserSessions(
        id,
        "Suas permissões de perfil ou setores foram atualizadas pelo administrador. Faça login novamente."
      );
    }

    await logAudit({
      userId: req.user!.id,
      action: "USER_UPDATED",
      entityName: "User",
      entityId: id,
      oldValues: {
        name: existingUser.name,
        role: existingUser.role,
        isActive: existingUser.isActive,
        sectorId: existingUser.sectorId,
        sectorIds: oldSerialized.sectorIds,
      },
      newValues: {
        name: updated.name,
        role: updated.role,
        isActive: updated.isActive,
        sectorId: updated.sectorId,
        sectorIds: newSerialized.sectorIds,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.json(newSerialized);
  } catch (error) {
    console.error("Erro ao atualizar usuário:", error);
    res.status(500).json({ error: "Erro ao atualizar usuário." });
  }
});

// DELETE /api/users/:id - Exclusão lógica auditada pelo Administrador
// Preserva todos os vínculos históricos (pedidos, assinaturas, auditorias), bloqueia novos logins
// e revoga imediatamente todas as sessões ativas (API e Socket.IO).
usersRouter.delete("/:id", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const actor = req.user!;

    const existingUser = await prisma.user.findUnique({
      where: { id },
      include: USER_WITH_SECTORS_INCLUDE,
    });

    if (!existingUser || existingUser.deletedAt) {
      res.status(404).json({ error: "Usuário não encontrado ou já excluído." });
      return;
    }

    // 1. Impedir o administrador de excluir a própria conta
    if (existingUser.id === actor.id) {
      res.status(400).json({
        error: "Você não pode excluir a própria conta de administrador.",
      });
      return;
    }

    // 2. Impedir deixar o sistema sem ao menos um administrador ativo
    if (existingUser.role === "ADMIN" && existingUser.isActive) {
      const otherActiveAdmins = await prisma.user.count({
        where: {
          role: "ADMIN",
          isActive: true,
          deletedAt: null,
          id: { not: existingUser.id },
        },
      });
      if (otherActiveAdmins === 0) {
        res.status(400).json({
          error: "Não é possível excluir o único administrador ativo do sistema.",
        });
        return;
      }
    }

    const oldSerialized = serializeUser(existingUser);
    const deletedAt = new Date();
    let permanentlyDeleted = false;

    await prisma.userSector.deleteMany({ where: { userId: id } });

    try {
      await prisma.user.delete({ where: { id } });
      permanentlyDeleted = true;
    } catch {
      // Se houver vínculos históricos imutáveis (movimentações/pedidos), inativa e libera o e-mail imediatamente
      await prisma.user.update({
        where: { id },
        data: {
          email: `deleted+${existingUser.id}+${Date.now()}@deleted.local`,
          isActive: false,
          deletedAt,
          deletedById: actor.id,
        },
      });
    }

    // 3. Revogar imediatamente todas as sessões ativas (API + Socket.IO em outras estações)
    revokeAllUserSessions(
      id,
      "Sua conta foi excluída pelo administrador. O acesso foi revogado imediatamente."
    );

    // 4. Registrar auditoria imutável indicando quem excluiu e quando
    await logAudit({
      userId: actor.id,
      action: "USER_DELETED",
      entityName: "User",
      entityId: id,
      oldValues: {
        name: existingUser.name,
        email: existingUser.email,
        role: existingUser.role,
        isActive: existingUser.isActive,
        sectorId: existingUser.sectorId,
        sectorIds: oldSerialized.sectorIds,
      },
      newValues: {
        permanentlyDeleted,
        isActive: false,
        deletedAt: deletedAt.toISOString(),
        deletedById: actor.id,
        deletedByName: actor.name,
        deletedByEmail: actor.email,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.json({
      success: true,
      permanentlyDeleted,
      message: `Usuário ${existingUser.name} (${existingUser.email}) excluído permanentemente com sucesso.`,
      deletedUser: {
        id: existingUser.id,
        name: existingUser.name,
        email: existingUser.email,
        deletedAt: deletedAt.toISOString(),
        deletedById: actor.id,
      },
    });
  } catch (error) {
    console.error("Erro ao excluir usuário:", error);
    res.status(500).json({ error: "Erro ao excluir usuário." });
  }
});
