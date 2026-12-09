import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { canUserAccessAnySector, isRestrictedGestor } from "../utils/sectorAccess.js";
import { logAudit } from "../utils/audit.js";
import { resolveArtworkVersionFiles } from "../utils/multiArtWorkflow.js";

export const approvalRouter = Router();

approvalRouter.use(authenticateToken);

const approvedArtworkSelectionSchema = z.object({
  artworkId: z.string().min(1),
  versionId: z.string().optional(),
  notes: z.string().optional(),
});

const revisionArtworkSelectionSchema = z.object({
  artworkId: z.string().min(1),
  notes: z.string().min(2, "Informe o ajuste desejado para a arte selecionada."),
});

const clientApprovalSchema = z.object({
  decision: z.enum(["APPROVED", "REVISION_REQUESTED"]).optional(),
  approvedByPerson: z.string().optional(),
  feedbackNotes: z.string().min(3, "Observações do cliente são obrigatórias para formalização."),
  approvedArtworks: z.array(approvedArtworkSelectionSchema).optional(),
  revisionArtworks: z.array(revisionArtworkSelectionSchema).optional(),
});

// POST /api/quotations/:id/client-approval
approvalRouter.post(
  "/:id/client-approval",
  requireRole("VENDEDOR", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = clientApprovalSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const quotation: any = await prisma.quotation.findUnique({
        where: { id },
        include: {
          customer: true,
          designer: { select: { id: true, name: true } },
          artworks: {
            orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                include: {
                  designer: { select: { id: true, name: true } },
                  files: { orderBy: { createdAt: "asc" } },
                },
              },
            },
          },
          designBrief: {
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                take: 1,
                include: { designer: { select: { id: true, name: true } } },
              },
            },
          },
          productionOrder: {
            include: {
              batches: { include: { currentSector: true } },
            },
          },
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      // Validação de isolamento horizontal
      if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
        res.status(403).json({
          error: "Acesso negado: Você não é o vendedor responsável por esta ficha.",
        });
        return;
      }
      if (
        req.user!.role === "GESTOR" &&
        isRestrictedGestor(req.user) &&
        !canUserAccessAnySector(req.user, ["PRE_VENDA", "VENDAS"])
      ) {
        res.status(403).json({
          error: "Acesso negado: Este gestor não possui vínculo com os setores de Pré-Venda ou Vendas.",
        });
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
        res.status(400).json({
          error: "Esta ficha já foi convertida em Ordem de Produção (OP) e não pode mais alterar aprovação de artes.",
        });
        return;
      }

      const { decision, approvedByPerson, feedbackNotes, approvedArtworks, revisionArtworks } = parseResult.data;
      const multiArtworks: any[] = Array.isArray(quotation.artworks) ? quotation.artworks : [];
      const hasMultiArt = multiArtworks.length > 0;
      const isMultiArtPayload =
        (Array.isArray(approvedArtworks) && approvedArtworks.length > 0) ||
        (Array.isArray(revisionArtworks) && revisionArtworks.length > 0);

      // Permitir decisão multi-arte em AGUARDANDO_APROVACAO_ARTE, ORCAMENTO_APROVADO ou OP devolvida pelo SAC
      const allowedStatuses = isReturnedFromSac
        ? ["CONVERTIDA_VENDA", "AGUARDANDO_APROVACAO_ARTE", "ORCAMENTO_APROVADO"]
        : hasMultiArt
        ? ["AGUARDANDO_APROVACAO_ARTE", "ORCAMENTO_APROVADO"]
        : ["AGUARDANDO_APROVACAO_ARTE"];

      if (!allowedStatuses.includes(quotation.status)) {
        res.status(400).json({
          error: `Transição inválida: A ficha está no status '${quotation.status}', mas deve estar em 'AGUARDANDO_APROVACAO_ARTE' para registrar a decisão do cliente.`,
        });
        return;
      }

      // =========================================================================
      // FLUXO MULTI-ARTE (1 ou mais artes aprovadas com versão exata + revisões parciais preservando aprovadas)
      // =========================================================================
      if (hasMultiArt && (isMultiArtPayload || decision)) {
        const approverName = approvedByPerson?.trim() || quotation.customer?.contactName || "Cliente";
        const artworkMap = new Map<string, any>(multiArtworks.map((a) => [a.id, a]));

        let effectiveApproved = Array.isArray(approvedArtworks) ? [...approvedArtworks] : [];
        let effectiveRevision = Array.isArray(revisionArtworks) ? [...revisionArtworks] : [];

        // Se o chamador usou o formato simples (decision sem arrays) em ficha multi-arte:
        if (!isMultiArtPayload && decision === "APPROVED") {
          effectiveApproved = multiArtworks
            .filter((a) => a.status !== "APPROVED")
            .map((a) => ({ artworkId: a.id, versionId: a.versions?.[0]?.id }));
          if (effectiveApproved.length === 0) {
            effectiveApproved = multiArtworks.map((a) => ({ artworkId: a.id, versionId: a.versions?.[0]?.id }));
          }
        } else if (!isMultiArtPayload && decision === "REVISION_REQUESTED") {
          // Marca somente as artes ainda não aprovadas para ajuste, preservando as que já foram aprovadas!
          const nonApproved = multiArtworks.filter((a) => a.status !== "APPROVED");
          const targets = nonApproved.length > 0 ? nonApproved : multiArtworks;
          effectiveRevision = targets.map((a) => ({ artworkId: a.id, notes: feedbackNotes }));
        }

        if (effectiveApproved.length === 0 && effectiveRevision.length === 0) {
          res.status(400).json({
            error: "Selecione pelo menos uma arte para aprovar ou para solicitar ajuste.",
          });
          return;
        }

        // Impedir que a mesma arte esteja nos dois arrays simultaneamente
        const approvedIdSet = new Set(effectiveApproved.map((a) => a.artworkId));
        for (const rev of effectiveRevision) {
          if (approvedIdSet.has(rev.artworkId)) {
            res.status(400).json({
              error: "A mesma arte não pode ser marcada simultaneamente como aprovada e para ajuste.",
            });
            return;
          }
        }

        // Validar todas as artes e versões selecionadas antes de persistir
        const resolvedApprovals: Array<{ artwork: any; version: any; notes?: string }> = [];
        for (const sel of effectiveApproved) {
          const art = artworkMap.get(sel.artworkId);
          if (!art) {
            res.status(400).json({ error: `Arte selecionada (${sel.artworkId}) não pertence a esta ficha.` });
            return;
          }
          const ver = sel.versionId
            ? (art.versions || []).find((v: any) => v.id === sel.versionId)
            : (art.versions || [])[0];
          if (!ver) {
            res.status(400).json({
              error: `Versão não encontrada para a arte ${art.code} (${art.name}).`,
            });
            return;
          }
          resolvedApprovals.push({ artwork: art, version: ver, notes: sel.notes });
        }

        const resolvedRevisions: Array<{ artwork: any; version: any | null; notes: string }> = [];
        for (const rev of effectiveRevision) {
          const art = artworkMap.get(rev.artworkId);
          if (!art) {
            res.status(400).json({ error: `Arte selecionada para ajuste (${rev.artworkId}) não pertence a esta ficha.` });
            return;
          }
          resolvedRevisions.push({
            artwork: art,
            version: (art.versions || [])[0] || null,
            notes: rev.notes || feedbackNotes,
          });
        }

        const now = new Date();
        const result = await prisma.$transaction(async (tx) => {
          // 1. Registrar aprovações com versão exata (preservando aprovações já existentes em outras artes!)
          for (const item of resolvedApprovals) {
            await tx.quotationArtworkVersion.update({
              where: { id: item.version.id },
              data: { status: "APPROVED" },
            });
            await tx.quotationArtwork.update({
              where: { id: item.artwork.id },
              data: {
                status: "APPROVED",
                approvedVersionId: item.version.id,
                approvedVersionNumber: item.version.versionNumber,
                approvedAt: now,
                approvedBy: approverName,
                approvalNotes: item.notes || feedbackNotes,
                revisionNotes: null,
              },
            });
          }

          // 2. Registrar solicitações de ajuste apenas nas artes marcadas para revisão (sem apagar aprovações de outras artes!)
          for (const rev of resolvedRevisions) {
            if (rev.version) {
              await tx.quotationArtworkVersion.update({
                where: { id: rev.version.id },
                data: { status: "REVISION_REQUESTED" },
              });
            }
            await tx.quotationArtwork.update({
              where: { id: rev.artwork.id },
              data: {
                status: "REVISION_REQUESTED",
                revisionNotes: rev.notes,
                // Preserva approvedVersionId se havia uma versão anterior aprovada? Não, se o usuário explicitamente mandou esta arte específica para ajuste, limpa só a desta arte; as OUTRAS artes aprovadas permanecem 100% intactas!
              },
            });
          }

          // 3. Reconsultar todas as artes para saber quantas estão aprovadas no total
          const allAfter = await tx.quotationArtwork.findMany({
            where: { quotationId: id },
            orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                include: { files: { orderBy: { createdAt: "asc" } } },
              },
            },
          });

          const totalApprovedCount = allAfter.filter((a) => a.status === "APPROVED").length;
          const hasAnyApproved = totalApprovedCount > 0;
          const hasNewRevisionRequests = resolvedRevisions.length > 0;

          // Sincronizar versão legada se existir
          const legacyLatest = quotation.designBrief?.versions?.[0];
          if (legacyLatest) {
            await tx.artworkVersion.update({
              where: { id: legacyLatest.id },
              data: { status: hasAnyApproved && !hasNewRevisionRequests ? "APPROVED" : hasNewRevisionRequests ? "REVISION_REQUESTED" : "SUBMITTED" },
            });
          }

          const nextStatus = isReturnedFromSac
            ? "CONVERTIDA_VENDA"
            : hasNewRevisionRequests
            ? "ARTE_EM_ALTERACAO"
            : hasAnyApproved
            ? "ORCAMENTO_APROVADO"
            : quotation.status;

          const timelineParts: string[] = [];
          if (resolvedApprovals.length > 0) {
            const approvedList = resolvedApprovals
              .map((a) => `${a.artwork.code} — ${a.artwork.name} (v${a.version.versionNumber})`)
              .join("; ");
            timelineParts.push(`Aprovadas por ${approverName}: ${approvedList}`);
          }
          if (resolvedRevisions.length > 0) {
            const revList = resolvedRevisions
              .map((r) => `${r.artwork.code} (${r.notes})`)
              .join("; ");
            timelineParts.push(`Enviadas para ajuste (aprovadas preservadas): ${revList}`);
          }
          timelineParts.push(`Parecer: ${feedbackNotes}`);

          const updatedQuotation = await tx.quotation.update({
            where: { id },
            data: {
              isArtworkApproved: hasAnyApproved,
              artworkApprovalDate: hasAnyApproved ? (quotation.artworkApprovalDate || now) : null,
              artworkApprovedBy: hasAnyApproved ? approverName : quotation.artworkApprovedBy,
              artworkApprovalNotes: feedbackNotes,
              status: nextStatus,
              timeline: {
                create: {
                  fromStatus: quotation.status,
                  toStatus: nextStatus,
                  userId: req.user!.id,
                  notes: timelineParts.join(" | "),
                },
              },
            },
            include: {
              artworks: {
                orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
                include: {
                  versions: {
                    orderBy: { versionNumber: "desc" },
                    include: {
                      designer: { select: { id: true, name: true, avatarUrl: true } },
                      files: { orderBy: { createdAt: "asc" } },
                    },
                  },
                },
              },
            },
          });

          if (isReturnedFromSac && quotation.productionOrder && hasAnyApproved) {
            const firstApprovedPreview = allAfter
              .filter((a) => a.status === "APPROVED")
              .map((a) => resolveArtworkVersionFiles(a, a.approvedVersionId).primaryPreviewUrl)
              .find(Boolean);
            if (firstApprovedPreview) {
              await tx.productionOrder.update({
                where: { id: quotation.productionOrder.id },
                data: { artworkUrl: firstApprovedPreview },
              });
            }
          }

          return { updatedQuotation, totalApprovedCount, hasNewRevisionRequests };
        });

        await logAudit({
          userId: req.user!.id,
          action: result.hasNewRevisionRequests ? "ARTWORK_PARTIAL_OR_REVISION_UPDATED" : "ARTWORK_APPROVED_BY_CLIENT",
          entityName: "Quotation",
          entityId: id,
          newValues: {
            approvedArtworks: resolvedApprovals.map((a) => ({
              artworkId: a.artwork.id,
              code: a.artwork.code,
              versionId: a.version.id,
              versionNumber: a.version.versionNumber,
            })),
            revisionArtworks: resolvedRevisions.map((r) => ({
              artworkId: r.artwork.id,
              code: r.artwork.code,
              notes: r.notes,
            })),
            totalApprovedCount: result.totalApprovedCount,
            status: result.updatedQuotation.status,
            approvedBy: approverName,
            feedbackNotes,
          },
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        });

        const { io } = await import("../server.js");
        io.to("sector_VENDAS")
          .to("sector_PRE_VENDA")
          .to("sector_DESIGN")
          .to("sector_DESIGNER")
          .to("sector_ADMIN")
          .to("sector_GESTAO")
          .emit("client_approval_updated", {
            quotationId: id,
            quotationNumber: result.updatedQuotation.quotationNumber,
            decision: result.hasNewRevisionRequests ? "REVISION_REQUESTED" : "APPROVED",
            isArtworkApproved: result.updatedQuotation.isArtworkApproved,
            approvedCount: result.totalApprovedCount,
            status: result.updatedQuotation.status,
            approvedByPerson: approverName,
          });

        res.json({
          success: true,
          message: result.hasNewRevisionRequests
            ? `Ajustes solicitados em ${resolvedRevisions.length} arte(s). ${result.totalApprovedCount} arte(s) aprovada(s) preservada(s).`
            : `${resolvedApprovals.length} arte(s) aprovada(s) com versão exata registrada! Total de ${result.totalApprovedCount} arte(s) aprovada(s).`,
          quotation: result.updatedQuotation,
        });
        return;
      }

      // =========================================================================
      // FLUXO LEGADO (DesignBrief -> ArtworkVersion única) — 100% preservado
      // =========================================================================
      const latestVersion = quotation.designBrief?.versions[0];
      if (!latestVersion) {
        res.status(400).json({
          error: "Não é possível decidir sobre a arte sem que o designer tenha anexado ao menos uma versão.",
        });
        return;
      }

      if (decision === "APPROVED") {
        await prisma.artworkVersion.update({
          where: { id: latestVersion.id },
          data: { status: "APPROVED" },
        });

        const approverName = approvedByPerson || quotation.customer?.contactName || "Cliente";

        const updated = await prisma.quotation.update({
          where: { id },
          data: {
            isArtworkApproved: true,
            artworkApprovalDate: new Date(),
            artworkApprovedBy: approverName,
            artworkApprovalNotes: feedbackNotes,
            status: "ORCAMENTO_APROVADO",
            timeline: {
              create: {
                fromStatus: quotation.status,
                toStatus: "ORCAMENTO_APROVADO",
                userId: req.user!.id,
                notes: `Arte (v${latestVersion.versionNumber}) aprovada pelo cliente (${approverName}). Parecer: ${feedbackNotes}`,
              },
            },
          },
        });

        await logAudit({
          userId: req.user!.id,
          action: "ARTWORK_APPROVED_BY_CLIENT",
          entityName: "Quotation",
          entityId: id,
          newValues: {
            versionNumber: latestVersion.versionNumber,
            isArtworkApproved: true,
            approvedBy: approverName,
            feedbackNotes,
          },
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        });

        const { io } = await import("../server.js");
        io.to("sector_VENDAS")
          .to("sector_DESIGN")
          .to("sector_DESIGNER")
          .to("sector_ADMIN")
          .to("sector_GESTAO")
          .emit("client_approval_updated", {
            quotationId: id,
            quotationNumber: updated.quotationNumber,
            versionNumber: latestVersion.versionNumber,
            decision: "APPROVED",
            isArtworkApproved: true,
            status: updated.status,
            approvedByPerson: approverName,
          });

        res.json({
          success: true,
          message: `Arte v${latestVersion.versionNumber} aprovada com sucesso! Pronto para conferência e encaminhamento.`,
          quotation: updated,
        });
      } else {
        await prisma.artworkVersion.update({
          where: { id: latestVersion.id },
          data: { status: "REVISION_REQUESTED" },
        });

        const designerName = quotation.designer?.name || latestVersion.designer?.name || "Designer";

        const updated = await prisma.quotation.update({
          where: { id },
          data: {
            isArtworkApproved: false,
            artworkApprovalNotes: feedbackNotes,
            status: "ARTE_EM_ALTERACAO",
            timeline: {
              create: {
                fromStatus: quotation.status,
                toStatus: "ARTE_EM_ALTERACAO",
                userId: req.user!.id,
                notes: `Cliente solicitou alterações na arte (v${latestVersion.versionNumber}): ${feedbackNotes}. Retornado para a fila do designer ${designerName}.`,
              },
            },
          },
        });

        await logAudit({
          userId: req.user!.id,
          action: "ARTWORK_REVISION_REQUESTED",
          entityName: "Quotation",
          entityId: id,
          newValues: {
            versionNumber: latestVersion.versionNumber,
            feedbackNotes,
            status: "ARTE_EM_ALTERACAO",
            designerId: quotation.designerId,
          },
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        });

        const { io } = await import("../server.js");
        io.to("sector_VENDAS")
          .to("sector_DESIGN")
          .to("sector_DESIGNER")
          .to("sector_ADMIN")
          .to("sector_GESTAO")
          .emit("client_approval_updated", {
            quotationId: id,
            quotationNumber: updated.quotationNumber,
            versionNumber: latestVersion.versionNumber,
            decision: "REVISION_REQUESTED",
            isArtworkApproved: false,
            status: updated.status,
            feedbackNotes,
          });

        res.json({
          success: true,
          message: `Alterações solicitadas na arte v${latestVersion.versionNumber} registradas e devolvidas para o designer ${designerName}.`,
          quotation: updated,
        });
      }
    } catch (error) {
      console.error("Erro ao registrar aprovação do cliente:", error);
      res.status(500).json({ error: "Erro ao processar aprovação do cliente." });
    }
  }
);
