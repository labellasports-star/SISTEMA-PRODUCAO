import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { canUserAccessAnySector, isRestrictedGestor } from "../utils/sectorAccess.js";
import { generateDigitalSignature } from "../utils/security.js";
import { logAudit } from "../utils/audit.js";
import { emitOpTrackingUpdate } from "../utils/trackingEvents.js";
import { buildProductsSummaryFromItems } from "./quotations.routes.js";
import { buildFullOpAllocations, serializeBatchComposition } from "../utils/batchComposition.js";
import { computeModelRequirementBalances, resolveArtworkVersionFiles } from "../utils/multiArtWorkflow.js";
import { parseCalendarDateToUtcNoon } from "../utils/dateUtils.js";
import { inferCatalogProductBehavior } from "./catalog.routes.js";
import { io } from "../server.js";

export const conversionRouter = Router();

conversionRouter.use(authenticateToken);

const convertSchema = z.object({
  promisedDeliveryDate: z.string().min(1, "Prazo final de entrega acordado é obrigatório."),
  finalNegotiatedAmount: z.number().min(0).optional(),
  technicalNotes: z.string().optional(),
});

// Gera número sequencial de OP único atômico: OP - 2001, OP - 2002, OP - 2003...
export async function generateNextOpNumber(tx?: any): Promise<string> {
  const db = tx || prisma;
  const allOps = await db.productionOrder.findMany({
    select: { opNumber: true },
  });

  let maxSequence = 2000;
  for (const op of allOps) {
    if (op.opNumber) {
      const match = op.opNumber.match(/^OP\s*-\s*(\d+)$/i);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (!isNaN(parsed) && parsed > maxSequence) {
          maxSequence = parsed;
        }
      }
    }
  }

  let nextSequence = maxSequence + 1;
  let candidate = `OP - ${nextSequence}`;

  while (await db.productionOrder.findUnique({ where: { opNumber: candidate } })) {
    nextSequence++;
    candidate = `OP - ${nextSequence}`;
  }

  return candidate;
}

// POST /api/quotations/:id/convert-to-op
conversionRouter.post(
  "/:id/convert-to-op",
  requireRole("VENDEDOR", "ADMIN", "GESTOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = convertSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const quotation: any = await prisma.quotation.findUnique({
        where: { id },
        include: {
          customer: true,
          modelRequirements: { orderBy: { sequenceOrder: "asc" } },
          artworks: {
            orderBy: { sequenceOrder: "asc" },
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                include: { files: { orderBy: { createdAt: "asc" } } },
              },
            },
          },
          productionGroups: {
            orderBy: { sequenceOrder: "asc" },
            include: { items: { orderBy: { createdAt: "asc" } } },
          },
          items: { orderBy: { createdAt: "asc" } },
          designBrief: {
            include: { versions: { orderBy: { versionNumber: "desc" } } },
          },
          productionOrder: true,
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      // Validação de isolamento horizontal: apenas o vendedor responsável ou gestão autorizada/admin podem converter
      if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
        res.status(403).json({
          error: "Acesso negado: Você não é o vendedor responsável por esta ficha.",
        });
        return;
      }
      if (req.user!.role === "GESTOR" && isRestrictedGestor(req.user) && !canUserAccessAnySector(req.user, ["PRE_VENDA", "VENDAS"])) {
        res.status(403).json({
          error: "Acesso negado: Este gestor não possui vínculo com os setores de Pré-Venda ou Vendas para converter pedidos em OP.",
        });
        return;
      }

      // REGRA DE NEGÓCIO 1: Prevenção de duplicação de OP
      if (quotation.productionOrder || quotation.status === "CONVERTIDA_VENDA") {
        res.status(409).json({
          error: `Este orçamento já foi convertido anteriormente na OP ${quotation.productionOrder?.opNumber || ""}.`,
        });
        return;
      }

      // REGRA DE NEGÓCIO 2: Bloqueio de conversão sem aprovação de arte
      if (!quotation.isArtworkApproved) {
        res.status(400).json({
          error: "Conversão bloqueada: A arte deste pedido precisa ser formalmente aprovada pelo cliente antes de gerar a OP.",
        });
        return;
      }

      // REGRA DE NEGÓCIO 3: Autorização obrigatória por PIN para pedidos abaixo de 10 peças
      if (quotation.totalQuantity < 10) {
        if (!quotation.minQtyAuthorizedById || quotation.minQtyApprovedQuantity !== quotation.totalQuantity) {
          res.status(400).json({
            error: `Conversão bloqueada: Esta ficha possui quantidade abaixo de 10 peças (${quotation.totalQuantity} peças) e não possui autorização por PIN de gestor/administrador válida para esta quantidade.`,
          });
          return;
        }
      }

      // REGRA DE NEGÓCIO 4 (FLUXO MULTI-ARTE / GRUPOS DE PRODUÇÃO):
      // Validar que os grupos de produção batem exatamente com as modelagens negociadas e que cada personalização pertence ao grupo correto
      const modelReqs: any[] = Array.isArray(quotation.modelRequirements) ? quotation.modelRequirements : [];
      const prodGroups: any[] = Array.isArray(quotation.productionGroups) ? quotation.productionGroups : [];
      const multiArts: any[] = Array.isArray(quotation.artworks) ? quotation.artworks : [];

      if (modelReqs.length > 0 || prodGroups.length > 0) {
        const approvedMultiArts = multiArts.filter((a) => a.status === "APPROVED");
        if (multiArts.length > 0 && approvedMultiArts.length === 0) {
          res.status(400).json({
            error: "Conversão bloqueada: Nenhuma arte foi aprovada pelo cliente nesta ficha.",
          });
          return;
        }

        if (prodGroups.length === 0 || !Array.isArray(quotation.items) || quotation.items.length === 0) {
          res.status(400).json({
            error:
              "Conversão bloqueada: Monte os grupos de produção (modelagem, cor, arte aprovada, grade e personalizações) antes de converter em OP.",
          });
          return;
        }

        const balances = computeModelRequirementBalances(modelReqs, prodGroups);
        if (modelReqs.length > 0 && !balances.allBalanced) {
          res.status(400).json({
            error: `Conversão bloqueada: A distribuição dos grupos de produção não bate com as quantidades negociadas. ${balances.issues.join(" ")}`,
          });
          return;
        }

        const validGroupIds = new Set(prodGroups.map((g) => g.id));
        const approvedArtIds = new Set(approvedMultiArts.map((a) => a.id));
        let sumItemsQty = 0;

        for (const g of prodGroups) {
          if (!g.colorName || !String(g.colorName).trim()) {
            res.status(400).json({
              error: `Conversão bloqueada: O grupo "${g.productModel}" está sem cor definida.`,
            });
            return;
          }
          if (multiArts.length > 0 && (!g.artworkId || !approvedArtIds.has(g.artworkId))) {
            res.status(400).json({
              error: `Conversão bloqueada: O grupo "${g.productModel} · ${g.colorName}" precisa estar vinculado a uma arte aprovada.`,
            });
            return;
          }
        }

        for (const it of quotation.items) {
          sumItemsQty += Number(it.quantity || 0);
          if (!it.productionGroupId || !validGroupIds.has(it.productionGroupId)) {
            res.status(400).json({
              error: `Conversão bloqueada: Existe peça/personalização (${it.productModel} ${it.size}${
                it.customName ? ` - ${it.customName}` : ""
              }) fora de um grupo de produção válido.`,
            });
            return;
          }
        }

        if (modelReqs.length > 0 && sumItemsQty !== balances.totalNegotiated) {
          res.status(400).json({
            error: `Conversão bloqueada: A soma das peças na grade (${sumItemsQty}) difere da quantidade total negociada (${balances.totalNegotiated}).`,
          });
          return;
        }
      }

      const firstApprovedMultiArt = multiArts.find((a) => a.status === "APPROVED") || null;
      const firstApprovedMultiArtPreview = firstApprovedMultiArt
        ? resolveArtworkVersionFiles(firstApprovedMultiArt).primaryPreviewUrl
        : null;
      const allVersions = quotation.designBrief?.versions || [];
      const approvedVersion = allVersions.find((v: any) => v.status === "APPROVED") || allVersions[0];
      const approvedArtworkUrl =
        firstApprovedMultiArtPreview || approvedVersion?.previewUrl || approvedVersion?.vectorUrl || "";
      const resolvedProductType =
        (quotation.productsSummary && String(quotation.productsSummary).trim()) ||
        buildProductsSummaryFromItems(quotation.items || []) ||
        "Uniformes Personalizados";

      // Obter os setores 03 (Vendas) e 04 (SAC Interno)
      const vendasSector = await prisma.sector.findUnique({ where: { code: "VENDAS" } });
      const sacSector = await prisma.sector.findUnique({ where: { code: "SAC_INTERNO" } });

      if (!vendasSector || !sacSector) {
        res.status(500).json({ error: "Setores fabris Vendas ou SAC Interno não cadastrados no banco." });
        return;
      }

      const opNumber = await generateNextOpNumber();
      const finalAmount = Number((parseResult.data.finalNegotiatedAmount ?? quotation.budgetAmount ?? 0).toFixed(2));
      const discountAmt = Number((quotation.discountAmount || 0).toFixed(2));
      const subtotalAmt = Number((finalAmount + discountAmt).toFixed(2));
      const depositAmt = Number(Math.min(finalAmount, quotation.depositAmount || 0).toFixed(2));
      const promisedDate = parseCalendarDateToUtcNoon(parseResult.data.promisedDeliveryDate);
      if (!promisedDate) {
        res.status(400).json({ error: "Data prevista de entrega inválida." });
        return;
      }

      // Classificar itens por rota fabril (passa pelo Infesto vs pula Infesto -> Calandra)
      const catalogIds = Array.from(
        new Set((quotation.items || []).map((it: any) => it.catalogProductId).filter(Boolean))
      ) as string[];
      const catalogProducts =
        catalogIds.length > 0
          ? await prisma.catalogProduct.findMany({
              where: { id: { in: catalogIds } },
              select: { id: true, code: true, name: true, requiresGenderAndGrid: true, requiresInfesto: true },
            })
          : [];
      const catalogMap = new Map(catalogProducts.map((p) => [p.id, p]));

      const infestoItems: any[] = [];
      const skipInfestoItems: any[] = [];
      for (const it of quotation.items || []) {
        const catProd = it.catalogProductId ? catalogMap.get(it.catalogProductId) : null;
        const behavior = inferCatalogProductBehavior(catProd || { name: it.customModelName || it.productModel });
        if (behavior.requiresInfesto) {
          infestoItems.push(it);
        } else {
          skipInfestoItems.push(it);
        }
      }

      const routeBuckets: Array<{ skipInfesto: boolean; items: any[]; quantity: number }> = [];
      if (infestoItems.length > 0 && skipInfestoItems.length > 0) {
        routeBuckets.push({
          skipInfesto: false,
          items: infestoItems,
          quantity: infestoItems.reduce((s, it) => s + Number(it.quantity || 0), 0),
        });
        routeBuckets.push({
          skipInfesto: true,
          items: skipInfestoItems,
          quantity: skipInfestoItems.reduce((s, it) => s + Number(it.quantity || 0), 0),
        });
      } else if (skipInfestoItems.length > 0) {
        routeBuckets.push({
          skipInfesto: true,
          items: skipInfestoItems,
          quantity: quotation.totalQuantity,
        });
      } else {
        routeBuckets.push({
          skipInfesto: false,
          items: quotation.items || [],
          quantity: quotation.totalQuantity,
        });
      }

      // Executar transação atômica completa com prevenção de concorrência e idempotência
      const result = await prisma.$transaction(async (tx) => {
        // Validação atômica sob lock transacional para impedir conversões duplicadas ou simultâneas
        const fresh = await tx.quotation.findUnique({
          where: { id: quotation.id },
          include: { productionOrder: true },
        });

        if (fresh?.productionOrder || fresh?.status === "CONVERTIDA_VENDA") {
          const err: any = new Error(
            `Este orçamento já foi convertido anteriormente na OP ${fresh?.productionOrder?.opNumber || ""}.`
          );
          err.code = "ALREADY_CONVERTED";
          throw err;
        }

        // 1. Criar a Ordem de Produção Principal
        const op = await tx.productionOrder.create({
          data: {
            opNumber,
            customerId: quotation.customerId,
            quotationId: quotation.id,
            title: `${quotation.teamName} - ${quotation.totalQuantity} pcs`,
            productType: resolvedProductType,
            totalQuantityOrdered: quotation.totalQuantity,
            totalQuantityDone: 0,
            priority: "NORMAL",
            status: "ACTIVE",
            promisedDeliveryDate: promisedDate,
            subtotalAmount: subtotalAmt,
            discountAmount: discountAmt,
            finalValue: finalAmount,
            depositAmount: depositAmt,
            depositConfirmed: Boolean(quotation.depositConfirmed && depositAmt > 0),
            depositConfirmedAt: quotation.depositConfirmedAt || null,
            depositConfirmedById: quotation.depositConfirmedById || null,
            depositConfirmedByName: quotation.depositConfirmedByName || null,
            remainingPaid: Boolean(quotation.remainingPaid),
            remainingPaidAt: quotation.remainingPaidAt || null,
            remainingPaidById: quotation.remainingPaidById || null,
            remainingPaidByName: quotation.remainingPaidByName || null,
            technicalNotes: parseResult.data.technicalNotes || quotation.observations,
            artworkUrl: approvedArtworkUrl,
            sacApprovalStatus: "PENDING_REVIEW",
          },
        });

        // 2. Criar os lotes iniciais da OP separados por rota (1/1 se rota única; 1/2 e 2/2 se pedido misto Infesto + Direto Calandra)
        const totalBuckets = routeBuckets.length;
        const createdBatches: any[] = [];
        for (let idx = 0; idx < totalBuckets; idx++) {
          const bucket = routeBuckets[idx];
          const subCode = `${idx + 1}/${totalBuckets}`;
          const bNumber = `${opNumber} - ${subCode}`;
          const compJson =
            bucket.items.length > 0
              ? serializeBatchComposition(buildFullOpAllocations(bucket.items), bucket.items)
              : null;
          const itemsSnapJson =
            bucket.items.length > 0
              ? JSON.stringify(
                  bucket.items.map((it: any) => ({
                    quotationItemId: it.id,
                    productModel: it.isCustomModel && it.customModelName ? it.customModelName : it.productModel,
                    colorName: it.colorName || null,
                    gender: it.gender,
                    size: it.size,
                    quantity: it.quantity,
                    customName: it.customName || null,
                    customNumber: it.customNumber || null,
                  }))
                )
              : null;

          const createdBatch = await tx.opBatch.create({
            data: {
              batchNumber: bNumber,
              subdivisionCode: subCode,
              productionOrderId: op.id,
              quantity: bucket.quantity,
              sizeGridJson: compJson,
              itemsSnapshotJson: itemsSnapJson,
              skipInfesto: bucket.skipInfesto,
              currentSectorId: sacSector.id,
              batchStatus: "WAITING",
            },
          });

          const nowIso = new Date().toISOString();
          const signatureHash = generateDigitalSignature({
            batchId: createdBatch.id,
            operatorId: req.user!.id,
            fromSectorId: vendasSector.id,
            toSectorId: sacSector.id,
            timestamp: nowIso,
          });

          await tx.opMovement.create({
            data: {
              opBatchId: createdBatch.id,
              fromSectorId: vendasSector.id,
              toSectorId: sacSector.id,
              operatorId: req.user!.id,
              receivedAt: new Date(),
              startedAt: new Date(),
              finishedAt: new Date(),
              digitalSignatureHash: signatureHash,
              signerPinVerified: true,
              notes:
                totalBuckets > 1
                  ? `OP gerada a partir do orçamento ${quotation.quotationNumber} (${subCode} — rota ${
                      bucket.skipInfesto ? "sem Infesto: Impressão → Calandra" : "completa: inclui Infesto"
                    }). Encaminhada para conferência do SAC Interno.`
                  : `OP gerada a partir do orçamento ${quotation.quotationNumber}. Encaminhada para conferência técnica do SAC Interno.`,
              movementType: "FORWARD",
            },
          });

          createdBatches.push(createdBatch);
        }

        // 4. Atualizar o Orçamento para CONVERTIDA_VENDA
        await tx.quotation.update({
          where: { id: quotation.id },
          data: {
            status: "CONVERTIDA_VENDA",
            budgetAmount: finalAmount,
            timeline: {
              create: {
                fromStatus: quotation.status,
                toStatus: "CONVERTIDA_VENDA",
                userId: req.user!.id,
                notes:
                  totalBuckets > 1
                    ? `Orçamento convertido na OP oficial ${opNumber} com ${totalBuckets} lotes separados por rota fabril (com e sem Infesto).`
                    : `Orçamento convertido com sucesso na OP oficial ${opNumber}.`,
              },
            },
          },
        });

        return { op, batch: createdBatches[0], batches: createdBatches };
      });

      // Registrar auditoria
      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_CONVERTED_TO_OP",
        entityName: "ProductionOrder",
        entityId: result.op.id,
        newValues: {
          opNumber: result.op.opNumber,
          quotationId: quotation.id,
          totalQuantity: quotation.totalQuantity,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      // Notificar em tempo real o painel do SAC Interno via WebSocket
      io.to("sector_SAC_INTERNO").emit("new_op_received", {
        opId: result.op.id,
        opNumber: result.op.opNumber,
        batchNumber: result.batch.batchNumber,
        teamName: quotation.teamName,
        totalQuantity: quotation.totalQuantity,
      });

      emitOpTrackingUpdate(io, {
        opId: result.op.id,
        opNumber: result.op.opNumber,
        batchId: result.batch.id,
        batchNumber: result.batch.batchNumber,
        eventType: "OP_CREATED",
        fromSectorCode: "VENDAS",
        toSectorCode: "SAC_INTERNO",
        batchStatus: "WAITING",
        opStatus: result.op.status,
      });

      res.status(201).json({
        success: true,
        message: `Orçamento convertido com sucesso! OP ${opNumber} gerada e enviada para o SAC Interno.`,
        productionOrder: result.op,
        initialBatch: result.batch,
      });
    } catch (error: any) {
      if (error?.code === "ALREADY_CONVERTED" || error?.code === "P2002") {
        res.status(409).json({
          error: error.message || "Este orçamento já foi convertido anteriormente em Ordem de Produção.",
        });
        return;
      }
      console.error("Erro na conversão para OP:", error);
      res.status(500).json({ error: "Erro interno ao converter pedido em Ordem de Produção." });
    }
  }
);
