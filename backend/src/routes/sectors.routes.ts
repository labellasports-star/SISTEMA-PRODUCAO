import { Router, Response } from "express";
import { prisma } from "../prisma.js";
import { authenticateToken, AuthenticatedRequest } from "../middleware/auth.js";
import { canUserAccessSector, isRestrictedGestor } from "../utils/sectorAccess.js";

export const sectorsRouter = Router();

sectorsRouter.use(authenticateToken);

// GET /api/sectors - Lista todos os 14 setores (ou apenas os setores vinculados para Gestor restrito)
sectorsRouter.get("/", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const restricted = isRestrictedGestor(user);

    const sectors = await prisma.sector.findMany({
      where: restricted ? { id: { in: user.sectorIds || [] } } : undefined,
      orderBy: { sequenceOrder: "asc" },
      include: {
        users: {
          where: { isActive: true, deletedAt: null },
          select: { id: true },
        },
        userSectors: {
          where: { user: { isActive: true, deletedAt: null } },
          select: { userId: true },
        },
        _count: {
          select: {
            currentBatches: true,
          },
        },
      },
    });

    // Buscar detalhamento de status de lotes por setor
    const batchesGrouped = await prisma.opBatch.groupBy({
      by: ["currentSectorId", "batchStatus"],
      _count: { id: true },
    });

    const formattedSectors = sectors.map((s) => {
      const sectorBatches = batchesGrouped.filter((b) => b.currentSectorId === s.id);
      const waitingCount = sectorBatches.find((b) => b.batchStatus === "WAITING")?._count.id || 0;
      const inProgressCount = sectorBatches.find((b) => b.batchStatus === "IN_PROGRESS")?._count.id || 0;
      const reworkCount = sectorBatches.find((b) => b.batchStatus === "REWORK")?._count.id || 0;
      const completedCount = sectorBatches.find((b) => b.batchStatus === "COMPLETED")?._count.id || 0;

      const uniqueUserIds = new Set<string>([
        ...s.users.map((u) => u.id),
        ...s.userSectors.map((us) => us.userId),
      ]);

      return {
        id: s.id,
        sequenceOrder: s.sequenceOrder,
        code: s.code,
        name: s.name,
        description: s.description,
        allowsExternalDispatch: s.allowsExternalDispatch,
        allowsReworkOrigin: s.allowsReworkOrigin,
        isActive: s.isActive,
        activeUsersCount: uniqueUserIds.size,
        totalBatches: s._count.currentBatches,
        metrics: {
          waiting: waitingCount,
          inProgress: inProgressCount,
          rework: reworkCount,
          completed: completedCount,
        },
      };
    });

    res.json(formattedSectors);
  } catch (error) {
    console.error("Erro ao listar setores:", error);
    res.status(500).json({ error: "Erro ao listar setores." });
  }
});

// GET /api/sectors/:id/operators - Operadores alocados a um setor específico
sectorsRouter.get("/:id/operators", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    if (isRestrictedGestor(user)) {
      const targetSector = await prisma.sector.findUnique({
        where: { id },
        select: { id: true, code: true, name: true },
      });
      if (!targetSector) {
        res.status(404).json({ error: "Setor não encontrado." });
        return;
      }
      if (!canUserAccessSector(user, targetSector.code)) {
        res.status(403).json({
          error: `Acesso negado: Você não possui permissão para consultar operadores do setor '${targetSector.code}'.`,
        });
        return;
      }
    }

    const operators = await prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        OR: [
          { sectorId: id },
          { userSectors: { some: { sectorId: id } } },
        ],
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        signaturePinHash: true,
      },
      orderBy: { name: "asc" },
    });

    res.json(
      operators.map((op) => ({
        id: op.id,
        name: op.name,
        email: op.email,
        role: op.role,
        hasPin: !!op.signaturePinHash,
      }))
    );
  } catch (error) {
    console.error("Erro ao listar operadores do setor:", error);
    res.status(500).json({ error: "Erro ao buscar operadores." });
  }
});
