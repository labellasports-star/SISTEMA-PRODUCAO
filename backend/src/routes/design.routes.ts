import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { canUserAccessSector } from "../utils/sectorAccess.js";
import { logAudit } from "../utils/audit.js";
import { io } from "../server.js";

export const designRouter = Router();

designRouter.use(authenticateToken);

const ARTWORK_INCLUDE = {
  createdBy: { select: { id: true, name: true, avatarUrl: true } },
  versions: {
    orderBy: { versionNumber: "desc" as const },
    include: {
      designer: { select: { id: true, name: true, avatarUrl: true } },
      files: {
        orderBy: { createdAt: "asc" as const },
        include: {
          uploadedBy: { select: { id: true, name: true } },
        },
      },
    },
  },
};

const DANGEROUS_ART_EXTENSIONS = ["EXE", "BAT", "CMD", "SH", "PS1", "MSI", "VBS", "COM", "SCR", "JAR"];

const artworkFileInputSchema = z.object({
  fileRole: z.enum(["PREVIEW", "PRODUCTION", "DETAIL"]).default("PREVIEW"),
  viewLabel: z.string().trim().max(80).optional().nullable(),
  fileName: z.string().min(1, "Nome do arquivo é obrigatório."),
  originalName: z.string().optional().nullable(),
  fileExtension: z.string().optional(),
  fileSize: z.number().int().min(0).optional().nullable(),
  fileUrl: z.string().min(1, "URL do arquivo é obrigatória."),
});

const createNamedArtworkSchema = z.object({
  code: z.string().trim().max(40).optional(),
  name: z.string().trim().min(2, "Informe o nome/identificação da arte (ex.: Arte 01 — Azul).").max(120),
  colorHint: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  changeNotes: z.string().trim().max(1000).optional().nullable(),
  files: z.array(artworkFileInputSchema).min(1, "Anexe ao menos um arquivo (prévia ou arquivo de produção) para esta arte."),
  sendForApproval: z.boolean().optional().default(false),
});

const addNamedArtworkVersionSchema = z.object({
  changeNotes: z.string().trim().max(1000).optional().nullable(),
  files: z.array(artworkFileInputSchema).min(1, "Anexe ao menos um arquivo para a nova versão."),
  sendForApproval: z.boolean().optional().default(false),
});

function inferFileExtension(fileName: string, provided?: string): string {
  const cleanProvided = (provided || "").replace(".", "").trim().toUpperCase();
  if (cleanProvided) return cleanProvided;
  const parts = fileName.split(".");
  return parts.length > 1 ? parts[parts.length - 1].toUpperCase() : "BIN";
}

function validateArtworkFilesExtensions(files: Array<{ fileName?: string; fileExtension?: string }>): string | null {
  for (const f of files) {
    const ext = inferFileExtension(f.fileName || "", f.fileExtension);
    if (DANGEROUS_ART_EXTENSIONS.includes(ext)) {
      return `Extensão .${ext} não é permitida por segurança.`;
    }
  }
  return null;
}

// GET /api/design/queue - Fila de arte com prioridades, modelagens negociadas e múltiplas artes
designRouter.get("/queue", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (req.user!.role === "GESTOR" && !canUserAccessSector(req.user!, "DESIGN")) {
      res.status(403).json({ error: "Acesso negado: Este gestor não possui vínculo com o setor de Design." });
      return;
    }
    const queue = await prisma.quotation.findMany({
      where: {
        OR: [
          {
            status: {
              in: ["SOLICITACAO_ARTE", "DESENVOLVIMENTO_ARTE", "ARTE_EM_ALTERACAO"],
            },
          },
          {
            artworks: { some: { status: "REVISION_REQUESTED" } },
            productionOrder: { sacApprovalStatus: "REJECTED" },
          },
        ],
      },
      include: {
        customer: true,
        seller: { select: { id: true, name: true, phone: true, avatarUrl: true } },
        designer: { select: { id: true, name: true, avatarUrl: true } },
        modelRequirements: { orderBy: { sequenceOrder: "asc" } },
        artworks: {
          orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
          include: ARTWORK_INCLUDE,
        },
        productionGroups: {
          orderBy: { sequenceOrder: "asc" },
          include: { items: { orderBy: { createdAt: "asc" } } },
        },
        items: { orderBy: { createdAt: "asc" } },
        designBrief: {
          include: {
            versions: {
              orderBy: { versionNumber: "desc" },
            },
          },
        },
        attachments: {
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: [{ desiredDeadline: "asc" }, { createdAt: "asc" }],
    });

    res.json(queue);
  } catch (error) {
    console.error("Erro ao listar fila do designer:", error);
    res.status(500).json({ error: "Erro ao buscar fila de artes." });
  }
});

// POST /api/design/:quotationId/claim - Designer assume o desenvolvimento da arte
designRouter.post(
  "/:quotationId/claim",
  requireRole("DESIGNER", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      if (req.user!.role === "GESTOR" && !canUserAccessSector(req.user!, "DESIGN")) {
        res.status(403).json({ error: "Acesso negado: Este gestor não possui vínculo com o setor de Design." });
        return;
      }
      const { quotationId } = req.params;

      const quotation: any = await prisma.quotation.findUnique({
        where: { id: quotationId },
        include: { designBrief: true },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      // Atualizar designer responsável e transicionar status
      const updated = await prisma.quotation.update({
        where: { id: quotationId },
        data: {
          designerId: req.user!.id,
          status: "DESENVOLVIMENTO_ARTE",
          timeline: {
            create: {
              fromStatus: quotation.status,
              toStatus: "DESENVOLVIMENTO_ARTE",
              userId: req.user!.id,
              notes: `Designer ${req.user!.name} assumiu o desenvolvimento da arte.`,
            },
          },
        },
      });

      if (quotation.designBrief) {
        await prisma.designBrief.update({
          where: { id: quotation.designBrief.id },
          data: { status: "IN_PROGRESS" },
        });
      }

      await logAudit({
        userId: req.user!.id,
        action: "DESIGN_CLAIMED",
        entityName: "Quotation",
        entityId: quotationId,
        newValues: { designerId: req.user!.id, status: "DESENVOLVIMENTO_ARTE" },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_PRE_VENDA")
        .to("sector_VENDAS")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("quotation_status_changed", {
          quotationId,
          status: "DESENVOLVIMENTO_ARTE",
        });

      res.json(updated);
    } catch (error) {
      console.error("Erro ao assumir arte:", error);
      res.status(500).json({ error: "Erro ao assumir desenvolvimento da arte." });
    }
  }
);

// POST /api/design/:quotationId/versions - Enviar nova versão da arte desenvolvida
const newVersionSchema = z.object({
  previewUrl: z.string().min(1, "A imagem de prévia (PNG/JPG) é obrigatória para o cliente visualizar."),
  vectorUrl: z.string().optional(),
  changeNotes: z.string().optional(),
});

designRouter.post(
  "/:quotationId/versions",
  requireRole("DESIGNER", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      if (req.user!.role === "GESTOR" && !canUserAccessSector(req.user!, "DESIGN")) {
        res.status(403).json({ error: "Acesso negado: Este gestor não possui vínculo com o setor de Design." });
        return;
      }
      const { quotationId } = req.params;
      const parseResult = newVersionSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const quotation: any = await prisma.quotation.findUnique({
        where: { id: quotationId },
        include: {
          designBrief: {
            include: { versions: { orderBy: { versionNumber: "desc" }, take: 1 } },
          },
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      // Se ainda não existir briefing criado, cria automaticamente
      let briefId = quotation.designBrief?.id;
      if (!briefId) {
        const newBrief = await prisma.designBrief.create({
          data: {
            quotationId,
            briefingText: quotation.observations || "Briefing inicial da arte",
            status: "IN_PROGRESS",
          },
        });
        briefId = newBrief.id;
      }

      const lastVersionNumber = quotation.designBrief?.versions[0]?.versionNumber || 0;
      const nextVersionNumber = lastVersionNumber + 1;

      const createdVersion = await prisma.artworkVersion.create({
        data: {
          designBriefId: briefId,
          versionNumber: nextVersionNumber,
          previewUrl: parseResult.data.previewUrl,
          vectorUrl: parseResult.data.vectorUrl || null,
          changeNotes: parseResult.data.changeNotes || `Versão ${nextVersionNumber} finalizada pelo designer.`,
          designerId: req.user!.id,
          status: "SUBMITTED",
        },
        include: {
          designer: { select: { id: true, name: true, avatarUrl: true } },
        },
      });

      // Transiciona o status do orçamento para AGUARDANDO_APROVACAO_ARTE
      const updatedQuotation = await prisma.quotation.update({
        where: { id: quotationId },
        data: {
          status: "AGUARDANDO_APROVACAO_ARTE",
          timeline: {
            create: {
              fromStatus: quotation.status,
              toStatus: "AGUARDANDO_APROVACAO_ARTE",
              userId: req.user!.id,
              notes: `Arte Versão ${nextVersionNumber} anexada. Encaminhada para apresentação ao cliente.`,
            },
          },
        },
      });

      await logAudit({
        userId: req.user!.id,
        action: "ARTWORK_VERSION_SUBMITTED",
        entityName: "ArtworkVersion",
        entityId: createdVersion.id,
        newValues: { quotationId, versionNumber: nextVersionNumber },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      // Emissão Socket.io restrita aos setores autorizados (Vendas, Design e Gestão)
      const { io } = await import("../server.js");
      io.to("sector_VENDAS")
        .to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("artwork_version_submitted", {
          quotationId,
          quotationNumber: updatedQuotation.quotationNumber,
          teamName: updatedQuotation.teamName,
          versionNumber: nextVersionNumber,
          previewUrl: createdVersion.previewUrl,
          designerName: req.user!.name,
        });

      res.status(201).json(createdVersion);
    } catch (error) {
      console.error("Erro ao enviar versão de arte:", error);
      res.status(500).json({ error: "Erro ao cadastrar versão de arte." });
    }
  }
);

// =========================================================================
// FLUXO MULTI-ARTE: Múltiplas artes nomeadas, múltiplos arquivos e versões
// =========================================================================

// GET /api/design/:quotationId/artworks - Listar todas as artes e histórico de versões da ficha
designRouter.get("/:quotationId/artworks", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { quotationId } = req.params;
    const quotation = await prisma.quotation.findUnique({
      where: { id: quotationId },
      select: { id: true, sellerId: true, status: true },
    });
    if (!quotation) {
      res.status(404).json({ error: "Orçamento não encontrado." });
      return;
    }
    if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
      res.status(403).json({ error: "Acesso negado a esta ficha." });
      return;
    }

    const artworks = await prisma.quotationArtwork.findMany({
      where: { quotationId },
      orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
      include: ARTWORK_INCLUDE,
    });

    res.json(artworks);
  } catch (error) {
    console.error("Erro ao listar artes da ficha:", error);
    res.status(500).json({ error: "Erro ao carregar artes da ficha." });
  }
});

// POST /api/design/:quotationId/artworks - Cadastrar uma nova arte nomeada com prévias e arquivos de produção
designRouter.post(
  "/:quotationId/artworks",
  requireRole("DESIGNER", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      if (req.user!.role === "GESTOR" && !canUserAccessSector(req.user!, "DESIGN")) {
        res.status(403).json({ error: "Acesso negado: Este gestor não possui vínculo com o setor de Design." });
        return;
      }

      const { quotationId } = req.params;
      const parseResult = createNamedArtworkSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const data = parseResult.data;
      const extErr = validateArtworkFilesExtensions(data.files);
      if (extErr) {
        res.status(400).json({ error: extErr });
        return;
      }

      const quotation: any = await prisma.quotation.findUnique({
        where: { id: quotationId },
        include: {
          artworks: { orderBy: { sequenceOrder: "desc" }, take: 1 },
          designBrief: { include: { versions: { orderBy: { versionNumber: "desc" }, take: 1 } } },
          productionOrder: {
            include: { batches: { include: { currentSector: true } } },
          },
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      const isReturnedFromSac = Boolean(
        quotation.productionOrder &&
          quotation.productionOrder.sacApprovalStatus === "REJECTED" &&
          (quotation.productionOrder.batches || []).some(
            (b: any) => b.batchStatus !== "FINISHED" && b.currentSector?.code === "VENDAS"
          )
      );

      if (quotation.status === "CONVERTIDA_VENDA" && !isReturnedFromSac) {
        res.status(400).json({ error: "Não é possível adicionar artes após a conversão da ficha em OP." });
        return;
      }

      const nextSequence = (quotation.artworks?.[0]?.sequenceOrder || 0) + 1;
      const resolvedCode =
        data.code && data.code.trim()
          ? data.code.trim()
          : `Arte ${String(nextSequence).padStart(2, "0")}`;

      const createdArtwork = await prisma.$transaction(async (tx) => {
        const art = await tx.quotationArtwork.create({
          data: {
            quotationId,
            sequenceOrder: nextSequence,
            code: resolvedCode,
            name: data.name,
            colorHint: data.colorHint || null,
            notes: data.notes || null,
            status: "SUBMITTED",
            currentVersionNumber: 1,
            createdById: req.user!.id,
            versions: {
              create: {
                versionNumber: 1,
                changeNotes: data.changeNotes || `Versão inicial da ${resolvedCode} enviada por ${req.user!.name}.`,
                status: "SUBMITTED",
                designerId: req.user!.id,
                files: {
                  create: data.files.map((f) => ({
                    fileRole: f.fileRole,
                    viewLabel: f.viewLabel || null,
                    fileName: f.fileName,
                    originalName: f.originalName || f.fileName,
                    fileExtension: inferFileExtension(f.fileName, f.fileExtension),
                    fileSize: f.fileSize ?? null,
                    fileUrl: f.fileUrl,
                    uploadedById: req.user!.id,
                  })),
                },
              },
            },
          },
          include: ARTWORK_INCLUDE,
        });

        // Garantir DesignBrief e sincronizar prévia inicial para retrocompatibilidade com módulos legados
        let briefId = quotation.designBrief?.id;
        if (!briefId) {
          const newBrief = await tx.designBrief.create({
            data: {
              quotationId,
              briefingText: quotation.observations || "Briefing inicial da arte",
              status: "IN_PROGRESS",
            },
          });
          briefId = newBrief.id;
        }

        const firstPreview = data.files.find((f) => f.fileRole === "PREVIEW") || data.files[0];
        const firstVector = data.files.find((f) => f.fileRole === "PRODUCTION");
        if (!quotation.designBrief?.versions?.length && firstPreview) {
          await tx.artworkVersion.create({
            data: {
              designBriefId: briefId,
              versionNumber: 1,
              previewUrl: firstPreview.fileUrl,
              vectorUrl: firstVector?.fileUrl || null,
              changeNotes: `${resolvedCode} (${data.name}) — ${data.files.length} arquivo(s)`,
              designerId: req.user!.id,
              status: "SUBMITTED",
            },
          });
        }

        const nextQuotationStatus =
          quotation.status === "CONVERTIDA_VENDA"
            ? "CONVERTIDA_VENDA"
            : data.sendForApproval
            ? "AGUARDANDO_APROVACAO_ARTE"
            : quotation.status === "SOLICITACAO_ARTE"
            ? "DESENVOLVIMENTO_ARTE"
            : quotation.status;

        await tx.quotation.update({
          where: { id: quotationId },
          data: {
            designerId: quotation.designerId || req.user!.id,
            status: nextQuotationStatus,
            timeline: {
              create: {
                fromStatus: quotation.status,
                toStatus: nextQuotationStatus,
                userId: req.user!.id,
                notes: `${resolvedCode} — "${data.name}" (v1, ${data.files.length} arquivo(s)) cadastrada por ${req.user!.name}.${
                  data.sendForApproval ? " Encaminhada para aprovação do cliente." : ""
                }`,
              },
            },
          },
        });

        return art;
      });

      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_ARTWORK_CREATED",
        entityName: "QuotationArtwork",
        entityId: createdArtwork.id,
        newValues: {
          quotationId,
          code: createdArtwork.code,
          name: createdArtwork.name,
          filesCount: data.files.length,
          sendForApproval: data.sendForApproval,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.to("sector_VENDAS")
        .to("sector_PRE_VENDA")
        .to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("artwork_version_submitted", {
          quotationId,
          quotationNumber: quotation.quotationNumber,
          teamName: quotation.teamName,
          artworkId: createdArtwork.id,
          artworkCode: createdArtwork.code,
          artworkName: createdArtwork.name,
          versionNumber: 1,
          designerName: req.user!.name,
        });

      res.status(201).json(createdArtwork);
    } catch (error) {
      console.error("Erro ao cadastrar arte nomeada:", error);
      res.status(500).json({ error: "Erro ao cadastrar arte na ficha." });
    }
  }
);

// POST /api/design/:quotationId/artworks/:artworkId/versions - Nova versão (v2, v3...) de uma arte existente preservando histórico
designRouter.post(
  "/:quotationId/artworks/:artworkId/versions",
  requireRole("DESIGNER", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      if (req.user!.role === "GESTOR" && !canUserAccessSector(req.user!, "DESIGN")) {
        res.status(403).json({ error: "Acesso negado: Este gestor não possui vínculo com o setor de Design." });
        return;
      }

      const { quotationId, artworkId } = req.params;
      const parseResult = addNamedArtworkVersionSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const data = parseResult.data;
      const extErr = validateArtworkFilesExtensions(data.files);
      if (extErr) {
        res.status(400).json({ error: extErr });
        return;
      }

      const artwork: any = await prisma.quotationArtwork.findFirst({
        where: { id: artworkId, quotationId },
        include: {
          quotation: {
            include: {
              productionOrder: {
                include: { batches: { include: { currentSector: true } } },
              },
            },
          },
          versions: { orderBy: { versionNumber: "desc" }, take: 1 },
        },
      });

      if (!artwork) {
        res.status(404).json({ error: "Arte não encontrada nesta ficha." });
        return;
      }

      const isReturnedFromSac = Boolean(
        artwork.quotation?.productionOrder &&
          artwork.quotation.productionOrder.sacApprovalStatus === "REJECTED" &&
          (artwork.quotation.productionOrder.batches || []).some(
            (b: any) => b.batchStatus !== "FINISHED" && b.currentSector?.code === "VENDAS"
          )
      );

      if (artwork.quotation.status === "CONVERTIDA_VENDA" && !isReturnedFromSac) {
        res.status(400).json({ error: "Não é possível adicionar novas versões após a conversão em OP." });
        return;
      }

      const nextVersionNumber = (artwork.versions[0]?.versionNumber || artwork.currentVersionNumber || 0) + 1;

      const updatedArtwork = await prisma.$transaction(async (tx) => {
        await tx.quotationArtworkVersion.create({
          data: {
            artworkId: artwork.id,
            versionNumber: nextVersionNumber,
            changeNotes:
              data.changeNotes || `Revisão v${nextVersionNumber} da ${artwork.code} enviada por ${req.user!.name}.`,
            status: "SUBMITTED",
            designerId: req.user!.id,
            files: {
              create: data.files.map((f) => ({
                fileRole: f.fileRole,
                viewLabel: f.viewLabel || null,
                fileName: f.fileName,
                originalName: f.originalName || f.fileName,
                fileExtension: inferFileExtension(f.fileName, f.fileExtension),
                fileSize: f.fileSize ?? null,
                fileUrl: f.fileUrl,
                uploadedById: req.user!.id,
              })),
            },
          },
        });

        // Se a arte estava em alteração ou submetida, atualiza status para SUBMITTED; se já estava APPROVED, mantém registro da versão aprovada anterior até o cliente aprovar a nova!
        const nextArtStatus = artwork.status === "APPROVED" ? "APPROVED" : "SUBMITTED";
        const refreshedArt = await tx.quotationArtwork.update({
          where: { id: artwork.id },
          data: {
            currentVersionNumber: nextVersionNumber,
            status: nextArtStatus,
            revisionNotes: nextArtStatus === "SUBMITTED" ? null : artwork.revisionNotes,
          },
          include: ARTWORK_INCLUDE,
        });

        const nextQuotationStatus =
          artwork.quotation.status === "CONVERTIDA_VENDA"
            ? "CONVERTIDA_VENDA"
            : data.sendForApproval
            ? "AGUARDANDO_APROVACAO_ARTE"
            : artwork.quotation.status;
        await tx.quotation.update({
          where: { id: quotationId },
          data: {
            designerId: artwork.quotation.designerId || req.user!.id,
            status: nextQuotationStatus,
            timeline: {
              create: {
                fromStatus: artwork.quotation.status,
                toStatus: nextQuotationStatus,
                userId: req.user!.id,
                notes: `Nova versão v${nextVersionNumber} de ${artwork.code} ("${artwork.name}") enviada com ${data.files.length} arquivo(s) por ${req.user!.name}.`,
              },
            },
          },
        });

        return refreshedArt;
      });

      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_ARTWORK_VERSION_ADDED",
        entityName: "QuotationArtwork",
        entityId: artwork.id,
        newValues: { quotationId, code: artwork.code, versionNumber: nextVersionNumber, filesCount: data.files.length },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.to("sector_VENDAS")
        .to("sector_PRE_VENDA")
        .to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("artwork_version_submitted", {
          quotationId,
          quotationNumber: artwork.quotation.quotationNumber,
          teamName: artwork.quotation.teamName,
          artworkId: artwork.id,
          artworkCode: artwork.code,
          versionNumber: nextVersionNumber,
          designerName: req.user!.name,
        });

      res.status(201).json(updatedArtwork);
    } catch (error) {
      console.error("Erro ao adicionar versão da arte:", error);
      res.status(500).json({ error: "Erro ao registrar nova versão da arte." });
    }
  }
);

// DELETE /api/design/:quotationId/artworks/:artworkId - Remover arte ainda não aprovada nem vinculada
designRouter.delete(
  "/:quotationId/artworks/:artworkId",
  requireRole("DESIGNER", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { quotationId, artworkId } = req.params;
      const artwork = await prisma.quotationArtwork.findFirst({
        where: { id: artworkId, quotationId },
        include: { productionGroups: true, quotation: true },
      });

      if (!artwork) {
        res.status(404).json({ error: "Arte não encontrada." });
        return;
      }

      if (artwork.status === "APPROVED" || artwork.approvedVersionId) {
        res.status(400).json({ error: "Não é permitido excluir uma arte que já foi aprovada pelo cliente." });
        return;
      }

      if (artwork.productionGroups.length > 0) {
        res.status(400).json({ error: "Não é permitido excluir uma arte vinculada a grupos de produção." });
        return;
      }

      await prisma.quotationArtwork.delete({ where: { id: artwork.id } });
      res.json({ success: true, message: `Arte ${artwork.code} removida com sucesso.` });
    } catch (error) {
      console.error("Erro ao excluir arte:", error);
      res.status(500).json({ error: "Erro ao excluir arte." });
    }
  }
);

// POST /api/design/:quotationId/submit-for-approval - Encaminhar lote de artes da ficha para aprovação do cliente
designRouter.post(
  "/:quotationId/submit-for-approval",
  requireRole("DESIGNER", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      if (req.user!.role === "GESTOR" && !canUserAccessSector(req.user!, "DESIGN")) {
        res.status(403).json({ error: "Acesso negado: Este gestor não possui vínculo com o setor de Design." });
        return;
      }

      const { quotationId } = req.params;
      const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";

      const quotation: any = await prisma.quotation.findUnique({
        where: { id: quotationId },
        include: {
          artworks: { include: ARTWORK_INCLUDE, orderBy: { sequenceOrder: "asc" } },
          designBrief: { include: { versions: true } },
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      const hasMultiArt = Array.isArray(quotation.artworks) && quotation.artworks.length > 0;
      const hasLegacyArt = Array.isArray(quotation.designBrief?.versions) && quotation.designBrief.versions.length > 0;

      if (!hasMultiArt && !hasLegacyArt) {
        res.status(400).json({ error: "Cadastre ao menos uma arte antes de enviar para aprovação do cliente." });
        return;
      }

      const updated = await prisma.quotation.update({
        where: { id: quotationId },
        data: {
          designerId: quotation.designerId || req.user!.id,
          status: "AGUARDANDO_APROVACAO_ARTE",
          timeline: {
            create: {
              fromStatus: quotation.status,
              toStatus: "AGUARDANDO_APROVACAO_ARTE",
              userId: req.user!.id,
              notes:
                notes ||
                `${quotation.artworks.length} arte(s) encaminhada(s) por ${req.user!.name} para apresentação e aprovação do cliente.`,
            },
          },
        },
        include: {
          artworks: { include: ARTWORK_INCLUDE, orderBy: { sequenceOrder: "asc" } },
        },
      });

      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_ARTWORKS_SUBMITTED_FOR_APPROVAL",
        entityName: "Quotation",
        entityId: quotationId,
        newValues: { artworksCount: quotation.artworks.length, status: "AGUARDANDO_APROVACAO_ARTE" },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.to("sector_VENDAS")
        .to("sector_PRE_VENDA")
        .to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("artwork_version_submitted", {
          quotationId,
          quotationNumber: updated.quotationNumber,
          teamName: updated.teamName,
          artworksCount: quotation.artworks.length,
          designerName: req.user!.name,
        });

      res.json({
        success: true,
        message: `${quotation.artworks.length} arte(s) encaminhada(s) para aprovação do cliente.`,
        quotation: updated,
      });
    } catch (error) {
      console.error("Erro ao encaminhar artes para aprovação:", error);
      res.status(500).json({ error: "Erro ao encaminhar artes para aprovação." });
    }
  }
);
