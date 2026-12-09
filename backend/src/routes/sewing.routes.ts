import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { logAudit } from "../utils/audit.js";
import { io } from "../server.js";

export const sewingRouter = Router();

sewingRouter.use(authenticateToken);

const createPartnerSchema = z.object({
  type: z.enum(["INTERNAL", "EXTERNAL"]),
  name: z.string().trim().min(2, "Nome da oficina é obrigatório."),
  documentNumber: z.string().trim().optional().nullable(),
  contactPerson: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  address: z.string().trim().optional().nullable(),
  basePricePerPc: z.coerce.number().min(0, "Preço por peça não pode ser negativo.").default(0.0),
  notes: z.string().trim().optional().nullable(),
});

const updatePartnerSchema = z.object({
  type: z.enum(["INTERNAL", "EXTERNAL"]).optional(),
  name: z.string().trim().min(2, "Nome da oficina é obrigatório.").optional(),
  documentNumber: z.string().trim().optional().nullable(),
  contactPerson: z.string().trim().optional().nullable(),
  phone: z.string().trim().optional().nullable(),
  address: z.string().trim().optional().nullable(),
  basePricePerPc: z.coerce.number().min(0, "Preço por peça não pode ser negativo.").optional(),
  notes: z.string().trim().optional().nullable(),
  isActive: z.boolean().optional(),
});

// GET /api/sewing-partners - Listar oficinas (por padrão apenas ativas; ?includeInactive=true traz todas)
sewingRouter.get("/", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const includeInactive = String(req.query.includeInactive || "").toLowerCase() === "true";
    const partners = await prisma.sewingPartner.findMany({
      where: includeInactive ? undefined : { isActive: true },
      include: {
        _count: {
          select: {
            dispatches: true,
            dispatchManifests: true,
          },
        },
      },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });

    res.json(partners);
  } catch (error) {
    console.error("Erro ao listar oficinas de costura:", error);
    res.status(500).json({ error: "Erro ao listar oficinas." });
  }
});

// POST /api/sewing-partners - Criar oficina (EXCLUSIVO ADMIN)
sewingRouter.post(
  "/",
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const parseResult = createPartnerSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const d = parseResult.data;
      const partner = await prisma.sewingPartner.create({
        data: {
          type: d.type,
          name: d.name,
          documentNumber: d.documentNumber || null,
          contactPerson: d.contactPerson || null,
          phone: d.phone || null,
          address: d.address || null,
          basePricePerPc: d.basePricePerPc,
          notes: d.notes || null,
          isActive: true,
        },
        include: {
          _count: {
            select: {
              dispatches: true,
              dispatchManifests: true,
            },
          },
        },
      });

      await logAudit({
        userId: req.user!.id,
        action: "SEWING_PARTNER_CREATED",
        entityName: "SewingPartner",
        entityId: partner.id,
        newValues: partner,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("sewing_partners_updated", {
        action: "CREATED",
        partnerId: partner.id,
        partnerName: partner.name,
      });

      res.status(201).json(partner);
    } catch (error) {
      console.error("Erro ao criar oficina:", error);
      res.status(500).json({ error: "Erro ao criar parceiro de costura." });
    }
  }
);

// PUT /api/sewing-partners/:id - Editar / reativar oficina (EXCLUSIVO ADMIN)
sewingRouter.put(
  "/:id",
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = updatePartnerSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const existing = await prisma.sewingPartner.findUnique({ where: { id } });
      if (!existing) {
        res.status(404).json({ error: "Oficina de costura não encontrada." });
        return;
      }

      const d = parseResult.data;
      const updated = await prisma.sewingPartner.update({
        where: { id },
        data: {
          type: d.type ?? undefined,
          name: d.name ?? undefined,
          documentNumber: d.documentNumber !== undefined ? d.documentNumber || null : undefined,
          contactPerson: d.contactPerson !== undefined ? d.contactPerson || null : undefined,
          phone: d.phone !== undefined ? d.phone || null : undefined,
          address: d.address !== undefined ? d.address || null : undefined,
          basePricePerPc: d.basePricePerPc !== undefined ? d.basePricePerPc : undefined,
          notes: d.notes !== undefined ? d.notes || null : undefined,
          isActive: d.isActive !== undefined ? d.isActive : undefined,
        },
        include: {
          _count: {
            select: {
              dispatches: true,
              dispatchManifests: true,
            },
          },
        },
      });

      await logAudit({
        userId: req.user!.id,
        action: "SEWING_PARTNER_UPDATED",
        entityName: "SewingPartner",
        entityId: id,
        oldValues: existing,
        newValues: updated,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("sewing_partners_updated", {
        action: "UPDATED",
        partnerId: updated.id,
        partnerName: updated.name,
      });

      res.json(updated);
    } catch (error) {
      console.error("Erro ao atualizar oficina:", error);
      res.status(500).json({ error: "Erro ao atualizar oficina de costura." });
    }
  }
);

// DELETE /api/sewing-partners/:id - Remover oficina de costura (EXCLUSIVO ADMIN)
// - Sem romaneios/remessas vinculados: exclusão permanente do banco.
// - Com romaneios/remessas históricos vinculados a OPs existentes: remove das seleções ativas (isActive=false) preservando a integridade histórica.
sewingRouter.delete(
  "/:id",
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const partner = await prisma.sewingPartner.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              dispatches: true,
              dispatchManifests: true,
              qualityInspections: true,
            },
          },
        },
      });

      if (!partner) {
        res.status(404).json({ error: "Oficina de costura não encontrada." });
        return;
      }

      const hasHistoricalLinks =
        partner._count.dispatches > 0 || partner._count.dispatchManifests > 0;

      if (!hasHistoricalLinks) {
        await prisma.$transaction(async (tx) => {
          if (partner._count.qualityInspections > 0) {
            await tx.qualityInspection.updateMany({
              where: { sewingPartnerId: id },
              data: { sewingPartnerId: null },
            });
          }
          await tx.sewingPartner.delete({ where: { id } });
        });

        await logAudit({
          userId: req.user!.id,
          action: "SEWING_PARTNER_DELETED",
          entityName: "SewingPartner",
          entityId: id,
          oldValues: partner,
          newValues: { deleted: true, permanentlyDeleted: true },
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        });

        io.emit("sewing_partners_updated", {
          action: "DELETED",
          partnerId: id,
          partnerName: partner.name,
        });

        res.json({
          success: true,
          deleted: true,
          deactivated: false,
          id,
          message: `Oficina "${partner.name}" removida permanentemente com sucesso.`,
        });
        return;
      }

      // Possui romaneios/remessas vinculados a OPs existentes: desativa para não corromper históricos
      const updated = await prisma.sewingPartner.update({
        where: { id },
        data: { isActive: false },
      });

      await logAudit({
        userId: req.user!.id,
        action: "SEWING_PARTNER_DEACTIVATED",
        entityName: "SewingPartner",
        entityId: id,
        oldValues: partner,
        newValues: {
          ...updated,
          reason: "Histórico de romaneios/remessas preservado; oficina removida da lista ativa.",
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("sewing_partners_updated", {
        action: "DEACTIVATED",
        partnerId: id,
        partnerName: partner.name,
      });

      res.json({
        success: true,
        deleted: false,
        deactivated: true,
        id,
        message: `Oficina "${partner.name}" removida da lista ativa (o histórico de ${partner._count.dispatchManifests + partner._count.dispatches} romaneio(s)/remessa(s) vinculado(s) a OPs existentes foi preservado).`,
      });
    } catch (error) {
      console.error("Erro ao remover oficina de costura:", error);
      res.status(500).json({ error: "Erro ao remover oficina de costura." });
    }
  }
);
