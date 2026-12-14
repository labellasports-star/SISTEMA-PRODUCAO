import { Router, Response } from "express";
import crypto from "crypto";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { logAudit } from "../utils/audit.js";
import { assertAndVerifyUserPin } from "../utils/security.js";
import {
  canGestorAccessProductionOrder,
  canUserAccessSector,
  isBatchInAuthorizedSector,
  isRestrictedGestor,
} from "../utils/sectorAccess.js";
import {
  applyCanonicalBatchNumberingInMemory,
  emitOpBatchRenumberingRealtime,
  getCanonicalDisplayForBatch,
  getNextBatchCreatedAt,
  renumberOpBatchesInTx,
  resolveOpBatchByIdentifier,
  runWithSqliteRetry,
  withOpBatchLock,
} from "../utils/batchNumbering.js";
import {
  validateSplitAllocations,
  validateSubdivisionAllocations,
} from "../utils/batchComposition.js";
import { permanentlyDeleteProductionOrder } from "../utils/permanentOrderDelete.js";
import { io } from "../server.js";

export const batchesRouter = Router();

batchesRouter.use(["/production-orders", "/production/orders", "/batches"], authenticateToken);

const createBatchSchema = z.object({
  quantity: z.number().int().min(1, "A quantidade do lote deve ser no mínimo 1 peça."),
  sectorCode: z.string().optional().default("SAC_INTERNO"),
  notes: z.string().optional(),
});

const allocationItemSchema = z.object({
  quotationItemId: z.string().min(1, "Identificador do item da ficha é obrigatório."),
  quantity: z.number().int().min(1, "A quantidade alocada do item deve ser no mínimo 1 peça."),
});

const splitBatchSchema = z.object({
  splitQuantity: z.number().int().min(1, "A quantidade desmembrada deve ser de no mínimo 1 peça."),
  pin: z.string().min(4, "PIN de 4 a 8 dígitos é obrigatório.").optional(),
  notes: z.string().optional(),
  allocations: z.array(allocationItemSchema).optional(),
});

const subdivideOpSchema = z.object({
  subdivisions: z
    .array(
      z.object({
        quantity: z.number().int().min(1, "Cada sublote deve ter no mínimo 1 peça."),
        notes: z.string().optional(),
        sizeGrid: z.record(z.string(), z.number().int().min(0)).optional(),
        allocations: z.array(allocationItemSchema).optional(),
      })
    )
    .min(2, "A OP deve ser desmembrada em no mínimo 2 sublotes."),
  pin: z.string().min(4, "PIN de 4 a 8 dígitos é obrigatório."),
  notes: z.string().optional(),
});

const updateBatchSchema = z.object({
  quantity: z.number().int().min(1, "A quantidade deve ser de no mínimo 1 peça."),
});

// Listar lotes de uma Ordem de Produção
batchesRouter.get(
  ["/production-orders/:opId/batches", "/batches/production-orders/:opId/batches"],
  async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { opId } = req.params;
    const op = await prisma.productionOrder.findUnique({
      where: { id: opId },
      include: {
        batches: {
          include: {
            currentSector: true,
            assignedOperator: { select: { id: true, name: true, role: true, avatarUrl: true } },
          },
          orderBy: { batchNumber: "asc" },
        },
      },
    });

    if (!op) {
      return res.status(404).json({ error: "Ordem de Produção não encontrada." });
    }

    if (req.user!.role === "GESTOR" && isRestrictedGestor(req.user)) {
      if (!canGestorAccessProductionOrder(req.user, op.batches)) {
        return res.status(403).json({
          error: "Acesso negado: Esta Ordem de Produção não possui lotes nos setores vinculados ao seu perfil de Gestor.",
        });
      }
    }

    const canonicalBatches = applyCanonicalBatchNumberingInMemory(op.opNumber, op.batches);
    const totalAllocated = canonicalBatches.reduce((sum, b) => sum + b.quantity, 0);

    return res.json({
      opId: op.id,
      opNumber: op.opNumber,
      totalQuantityOrdered: op.totalQuantityOrdered,
      totalAllocatedInBatches: totalAllocated,
      remainingUnallocated: op.totalQuantityOrdered - totalAllocated,
      batches: canonicalBatches,
    });
  } catch (err: any) {
    console.error("Erro ao consultar lotes da OP:", err);
    return res.status(500).json({ error: "Erro interno ao buscar lotes." });
  }
});

// Resolver lote por ID, batchNumber atual, QR code antigo, manifestNumber ou batchNumber anterior
batchesRouter.get(
  "/batches/resolve/:identifier",
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { identifier } = req.params;
      const user = req.user!;
      const resolved = await resolveOpBatchByIdentifier(identifier);

      if (!resolved) {
        return res.status(404).json({ error: "Lote não encontrado para o código informado." });
      }

      if (user.role === "GESTOR" && isRestrictedGestor(user)) {
        if (!isBatchInAuthorizedSector(user, resolved)) {
          return res.status(403).json({
            error: "Acesso negado: Este lote não está posicionado em nenhum dos setores vinculados ao seu perfil de Gestor.",
          });
        }
      }

      const opNumber = resolved.productionOrder?.opNumber || "";
      const canonical =
        opNumber && resolved.productionOrder?.batches
          ? getCanonicalDisplayForBatch(opNumber, resolved.id, resolved.productionOrder.batches)
          : null;

      return res.json({
        batch: {
          ...resolved,
          batchNumber: canonical?.batchNumber || resolved.batchNumber,
          subdivisionCode: canonical?.subdivisionCode || resolved.subdivisionCode,
        },
        opId: resolved.productionOrderId,
        opNumber,
        totalBatchesInOp: canonical?.total || resolved.productionOrder?.batches?.length || 1,
      });
    } catch (err: any) {
      console.error("Erro ao resolver lote por código/QR:", err);
      return res.status(500).json({ error: "Erro interno ao resolver identificador de lote." });
    }
  }
);

// Criar novo lote com validação estrita de soma <= totalQuantityOrdered
batchesRouter.post(
  ["/production-orders/:opId/batches", "/batches/production-orders/:opId/batches"],
  requireRole("GESTOR", "ADMIN", "VENDEDOR", "OPERADOR"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { opId } = req.params;
      const parseResult = createBatchSchema.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({
          error: "Dados inválidos.",
          details: parseResult.error.flatten().fieldErrors,
        });
      }

      const { quantity, sectorCode, notes } = parseResult.data;

      if (req.user!.role === "GESTOR" && isRestrictedGestor(req.user)) {
        if (!canUserAccessSector(req.user, sectorCode)) {
          return res.status(403).json({
            error: `Acesso negado: Você não possui permissão para criar lotes no setor '${sectorCode}'.`,
          });
        }
      }

      // Execução serializada por OP e transacional para concorrência segura
      const result = await withOpBatchLock(opId, () =>
        runWithSqliteRetry(() =>
          prisma.$transaction(async (tx) => {
            const op = await tx.productionOrder.findUnique({
              where: { id: opId },
              include: { batches: true },
            });

            if (!op) {
              throw new Error("NOT_FOUND: Ordem de Produção não encontrada.");
            }

            const currentSum = op.batches.reduce((sum, b) => sum + b.quantity, 0);
            const projectedSum = currentSum + quantity;

            if (projectedSum > op.totalQuantityOrdered) {
              throw new Error(
                `EXCEEDS_CAPACITY: A soma dos lotes (${projectedSum} pcs) excede o total autorizado na OP (${op.totalQuantityOrdered} pcs). Saldo disponível: ${
                  op.totalQuantityOrdered - currentSum
                } pcs.`
              );
            }

            let targetSector = await tx.sector.findUnique({ where: { code: sectorCode } });
            if (!targetSector) {
              targetSector = await tx.sector.findUnique({ where: { code: "SAC_INTERNO" } });
            }
            if (!targetSector) {
              throw new Error("SECTOR_NOT_FOUND: Setor inicial do lote não encontrado.");
            }

            const createdBatch = await tx.opBatch.create({
              data: {
                batchNumber: `__pending__${crypto.randomUUID()}`,
                productionOrderId: op.id,
                quantity,
                currentSectorId: targetSector.id,
                batchStatus: "WAITING",
                createdAt: getNextBatchCreatedAt(op.batches),
              },
            });

            const renumberedBatches = await renumberOpBatchesInTx(tx, op.id);
            const newBatch =
              renumberedBatches.find((b) => b.id === createdBatch.id) || renumberedBatches[renumberedBatches.length - 1];

            return { op, newBatch, allBatches: renumberedBatches, currentSum, projectedSum };
          })
        )
      );

      // Registrar auditoria
      await logAudit({
        userId: req.user?.id,
        action: "CREATE_BATCH",
        entityName: "OpBatch",
        entityId: result.newBatch.id,
        newValues: {
          batchNumber: result.newBatch.batchNumber,
          subdivisionCode: result.newBatch.subdivisionCode,
          quantity: result.newBatch.quantity,
          opNumber: result.op.opNumber,
          totalBatchesInOp: result.allBatches.length,
          notes,
        },
      });

      // Notificação em tempo real para TODOS os setores onde existem lotes da OP + Rastreio Geral
      const currentSectorCode = result.newBatch.currentSector?.code;
      let targetEmitter = io
        .to("sector_SAC_INTERNO")
        .to("sector_VENDAS")
        .to("sector_ADMIN")
        .to("sector_GESTAO");

      if (currentSectorCode) {
        targetEmitter = targetEmitter.to(`sector_${currentSectorCode}`);
      }

      targetEmitter.emit("batch_created", {
        opId: result.op.id,
        opNumber: result.op.opNumber,
        batch: result.newBatch,
        batches: result.allBatches,
      });

      emitOpBatchRenumberingRealtime(io, {
        opId: result.op.id,
        opNumber: result.op.opNumber,
        batches: result.allBatches,
        eventType: "BATCH_SPLIT",
        newBatch: result.newBatch,
      });

      return res.status(201).json({
        message: "Lote criado com sucesso.",
        batch: result.newBatch,
        batches: result.allBatches,
        totalAllocated: result.projectedSum,
        totalAuthorized: result.op.totalQuantityOrdered,
      });
    } catch (err: any) {
      if (err.message?.startsWith("NOT_FOUND")) {
        return res.status(404).json({ error: err.message.replace("NOT_FOUND: ", "") });
      }
      if (err.message?.startsWith("EXCEEDS_CAPACITY")) {
        return res.status(400).json({ error: err.message.replace("EXCEEDS_CAPACITY: ", "") });
      }
      if (err.message?.startsWith("SECTOR_NOT_FOUND")) {
        return res.status(400).json({ error: err.message.replace("SECTOR_NOT_FOUND: ", "") });
      }
      console.error("Erro ao criar lote:", err);
      return res.status(500).json({ error: "Erro interno ao processar criação de lote." });
    }
  }
);

// Desmembrar/Fracionar um lote existente
batchesRouter.post(
  "/batches/:batchId/split",
  requireRole("GESTOR", "ADMIN", "OPERADOR"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { batchId } = req.params;
      const parseResult = splitBatchSchema.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({
          error: "Dados inválidos.",
          details: parseResult.error.flatten().fieldErrors,
        });
      }

      const { splitQuantity, pin, notes, allocations } = parseResult.data;

      if (pin) {
        const pinCheck = await assertAndVerifyUserPin(req.user!.id, pin);
        if (!pinCheck.success) {
          return res.status(pinCheck.status).json({ error: pinCheck.error });
        }
      }

      const batchLookup = await prisma.opBatch.findUnique({
        where: { id: batchId },
        select: { id: true, productionOrderId: true },
      });

      if (!batchLookup) {
        return res.status(404).json({ error: "Lote de origem não encontrado." });
      }

      const result = await withOpBatchLock(batchLookup.productionOrderId, () =>
        runWithSqliteRetry(() =>
          prisma.$transaction(async (tx) => {
            const sourceBatch = await tx.opBatch.findUnique({
              where: { id: batchId },
              include: {
                currentSector: true,
                productionOrder: {
                  include: {
                    batches: true,
                    quotation: {
                      include: {
                        items: { orderBy: { createdAt: "asc" } },
                      },
                    },
                  },
                },
              },
            });

            if (!sourceBatch) {
              throw new Error("NOT_FOUND: Lote de origem não encontrado.");
            }

            // RBAC: Operador ou Gestor com setores restritos só pode fracionar lote posicionado em setor autorizado
            if (
              sourceBatch.currentSector?.code &&
              !canUserAccessSector(req.user!, sourceBatch.currentSector.code)
            ) {
              throw new Error(
                `FORBIDDEN_SECTOR: Acesso negado: Você não possui permissão para fracionar lotes posicionados no setor '${sourceBatch.currentSector?.code || sourceBatch.currentSectorId}'.`
              );
            }

            if (splitQuantity >= sourceBatch.quantity) {
              throw new Error(
                `INVALID_SPLIT: A quantidade a desmembrar (${splitQuantity}) deve ser estritamente menor que a quantidade do lote atual (${sourceBatch.quantity}).`
              );
            }

            const remainingQty = sourceBatch.quantity - splitQuantity;
            const previousSourceQty = sourceBatch.quantity;

            // Resolver composição exata dos lotes quando o operador informou as peças separadas;
            // sem seleção explícita de peças, limpamos a composição para nunca atribuir peças por estimativa.
            let updatedSourceCompositionJson: string | null = null;
            let newBatchCompositionJson: string | null = null;
            if (Array.isArray(allocations) && allocations.length > 0) {
              const splitValidation = validateSplitAllocations({
                sourceBatch,
                allBatches: sourceBatch.productionOrder.batches,
                quotationItems: sourceBatch.productionOrder.quotation?.items || [],
                splitQuantity,
                requestedAllocations: allocations,
              });
              if (!splitValidation.ok || !splitValidation.remainingJson || !splitValidation.movedJson) {
                throw new Error(`INVALID_SPLIT: ${splitValidation.error || "Alocação inválida."}`);
              }
              updatedSourceCompositionJson = splitValidation.remainingJson;
              newBatchCompositionJson = splitValidation.movedJson;
            }

            // Atualizar quantidade e composição do lote de origem (preservando ID, histórico e QR codes)
            await tx.opBatch.update({
              where: { id: sourceBatch.id },
              data: {
                quantity: remainingQty,
                sizeGridJson: updatedSourceCompositionJson,
              },
            });

            // Criar novo sublote preservando ordem estrita de criação
            const createdNewBatch = await tx.opBatch.create({
              data: {
                batchNumber: `__pending__${crypto.randomUUID()}`,
                productionOrderId: sourceBatch.productionOrderId,
                quantity: splitQuantity,
                sizeGridJson: newBatchCompositionJson,
                currentSectorId: sourceBatch.currentSectorId,
                batchStatus: sourceBatch.batchStatus,
                skipInfesto: Boolean((sourceBatch as any).skipInfesto),
                parentBatchId: sourceBatch.id,
                createdAt: getNextBatchCreatedAt(sourceBatch.productionOrder.batches),
              },
            });

            // Renumerar TODOS os lotes da OP no padrão posição/total (1/2 e 2/2, 1/3, 2/3 e 3/3, ...)
            const allBatches = await renumberOpBatchesInTx(tx, sourceBatch.productionOrderId);
            const updatedSource =
              allBatches.find((b) => b.id === sourceBatch.id) || allBatches[0];
            const newBatch =
              allBatches.find((b) => b.id === createdNewBatch.id) || allBatches[allBatches.length - 1];

            return {
              updatedSource,
              newBatch,
              allBatches,
              previousSourceQty,
              op: sourceBatch.productionOrder,
            };
          })
        )
      );

      await logAudit({
        userId: req.user?.id,
        action: "SPLIT_BATCH",
        entityName: "OpBatch",
        entityId: result.newBatch.id,
        oldValues: { sourceBatchId: batchId, previousQty: result.previousSourceQty },
        newValues: {
          sourceBatchId: batchId,
          sourceBatchNumber: result.updatedSource.batchNumber,
          sourceRemainingQty: result.updatedSource.quantity,
          newBatchId: result.newBatch.id,
          newBatchNumber: result.newBatch.batchNumber,
          newSubdivisionCode: result.newBatch.subdivisionCode,
          totalBatchesInOp: result.allBatches.length,
          splitQuantity,
          notes,
        },
      });

      emitOpBatchRenumberingRealtime(io, {
        opId: result.op.id,
        opNumber: result.op.opNumber,
        batches: result.allBatches,
        eventType: "BATCH_SPLIT",
        originalBatch: result.updatedSource,
        newBatch: result.newBatch,
      });

      return res.status(201).json({
        message: "Lote desmembrado com sucesso.",
        originalBatch: result.updatedSource,
        newBatch: result.newBatch,
        batches: result.allBatches,
      });
    } catch (err: any) {
      if (err.message?.startsWith("FORBIDDEN_SECTOR")) {
        return res.status(403).json({ error: err.message.replace("FORBIDDEN_SECTOR: ", "") });
      }
      if (err.message?.startsWith("NOT_FOUND")) {
        return res.status(404).json({ error: err.message.replace("NOT_FOUND: ", "") });
      }
      if (err.message?.startsWith("INVALID_SPLIT")) {
        return res.status(400).json({ error: err.message.replace("INVALID_SPLIT: ", "") });
      }
      console.error("Erro ao fracionar lote:", err);
      return res.status(500).json({ error: "Erro interno ao processar fracionamento do lote." });
    }
  }
);

// Atualizar quantidade de um lote (com validação estrita da soma da OP)
batchesRouter.put(
  "/batches/:batchId",
  requireRole("GESTOR", "ADMIN"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { batchId } = req.params;
      const parseResult = updateBatchSchema.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({
          error: "Dados inválidos.",
          details: parseResult.error.flatten().fieldErrors,
        });
      }

      const { quantity } = parseResult.data;

      const result = await prisma.$transaction(async (tx) => {
        const batch = await tx.opBatch.findUnique({
          where: { id: batchId },
          include: {
            currentSector: true,
            productionOrder: {
              include: { batches: true },
            },
          },
        });

        if (!batch) {
          throw new Error("NOT_FOUND: Lote não encontrado.");
        }

        if (req.user!.role === "GESTOR" && isRestrictedGestor(req.user)) {
          if (!isBatchInAuthorizedSector(req.user, batch)) {
            throw new Error(
              `FORBIDDEN_SECTOR: Acesso negado: Você não possui permissão para alterar lotes posicionados no setor '${batch.currentSector?.code || batch.currentSectorId}'.`
            );
          }
        }

        const op = batch.productionOrder;
        const otherBatchesSum = op.batches
          .filter((b) => b.id !== batch.id)
          .reduce((sum, b) => sum + b.quantity, 0);

        const projectedSum = otherBatchesSum + quantity;

        if (projectedSum > op.totalQuantityOrdered) {
          throw new Error(
            `EXCEEDS_CAPACITY: A nova quantidade (${quantity}) faria o total da OP atingir ${projectedSum} pcs, excedendo o limite de ${op.totalQuantityOrdered} pcs.`
          );
        }

        const updated = await tx.opBatch.update({
          where: { id: batchId },
          data: {
            quantity,
            sizeGridJson: quantity !== batch.quantity ? null : batch.sizeGridJson,
          },
        });

        return { updated, op, projectedSum };
      });

      await logAudit({
        userId: req.user?.id,
        action: "UPDATE_BATCH_QUANTITY",
        entityName: "OpBatch",
        entityId: batchId,
        newValues: { quantity, totalAllocated: result.projectedSum },
      });

      return res.json({
        message: "Quantidade do lote atualizada com sucesso.",
        batch: result.updated,
        totalAllocated: result.projectedSum,
      });
    } catch (err: any) {
      if (err.message?.startsWith("FORBIDDEN_SECTOR")) {
        return res.status(403).json({ error: err.message.replace("FORBIDDEN_SECTOR: ", "") });
      }
      if (err.message?.startsWith("NOT_FOUND")) {
        return res.status(404).json({ error: err.message.replace("NOT_FOUND: ", "") });
      }
      if (err.message?.startsWith("EXCEEDS_CAPACITY")) {
        return res.status(400).json({ error: err.message.replace("EXCEEDS_CAPACITY: ", "") });
      }
      console.error("Erro ao atualizar lote:", err);
      return res.status(500).json({ error: "Erro interno ao atualizar lote." });
    }
  }
);

// Desmembrar/Subdividir uma OP inteira em N sublotes (ex: OP - 2001 - 1/5, OP - 2001 - 2/5, etc.)
batchesRouter.post(
  ["/production-orders/:opId/subdivide", "/batches/production-orders/:opId/subdivide"],
  requireRole("GESTOR", "ADMIN"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { opId } = req.params;
      const parseResult = subdivideOpSchema.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({
          error: "Dados de desmembramento inválidos.",
          details: parseResult.error.flatten().fieldErrors,
        });
      }

      const { subdivisions, pin, notes } = parseResult.data;

      // 1. Validar PIN do usuário
      const pinCheck = await assertAndVerifyUserPin(req.user!.id, pin);
      if (!pinCheck.success) {
        return res.status(pinCheck.status).json({ error: pinCheck.error });
      }

      // 2. Buscar OP e verificar quantidades
      const op = await prisma.productionOrder.findUnique({
        where: { id: opId },
        include: {
          batches: {
            include: { currentSector: true },
            orderBy: { createdAt: "asc" },
          },
          quotation: {
            include: {
              items: { orderBy: { createdAt: "asc" } },
            },
          },
        },
      });

      if (!op) {
        return res.status(404).json({ error: "Ordem de Produção não encontrada." });
      }

      if (req.user!.role === "GESTOR" && isRestrictedGestor(req.user)) {
        if (!canGestorAccessProductionOrder(req.user, op.batches)) {
          return res.status(403).json({
            error: "Acesso negado: Esta Ordem de Produção não possui lotes nos setores vinculados ao seu perfil de Gestor.",
          });
        }
      }

      const totalSubdivided = subdivisions.reduce((sum, item) => sum + item.quantity, 0);
      if (totalSubdivided !== op.totalQuantityOrdered) {
        return res.status(400).json({
          error: `A soma das quantidades dos sublotes (${totalSubdivided} pcs) deve ser exatamente igual ao total encomendado na OP (${op.totalQuantityOrdered} pcs).`,
        });
      }

      // Validar vínculos explícitos de modelagens/personalizações por sublote quando informados
      const partsWithAlloc = subdivisions.filter((p) => Array.isArray(p.allocations) && p.allocations.length > 0);
      let validatedCompositionsJson: string[] | null = null;
      if (partsWithAlloc.length > 0) {
        if (partsWithAlloc.length !== subdivisions.length) {
          return res.status(400).json({
            error: "Ao informar a composição por peças/modelagens, todos os sublotes devem informar suas peças alocadas.",
          });
        }
        const subValidation = validateSubdivisionAllocations({
          quotationItems: op.quotation?.items || [],
          subdivisions,
        });
        if (!subValidation.ok || !subValidation.compositionsJson) {
          return res.status(400).json({ error: subValidation.error || "Distribuição de sublotes inválida." });
        }
        validatedCompositionsJson = subValidation.compositionsJson;
      }

      const totalParts = subdivisions.length;

      // 3. Execução serializada por OP e transacional para conservação e rastreabilidade estrita
      const result = await withOpBatchLock(op.id, () =>
        runWithSqliteRetry(() =>
          prisma.$transaction(async (tx) => {
            const freshOp = await tx.productionOrder.findUnique({
              where: { id: op.id },
              include: {
                batches: {
                  include: { currentSector: true },
                  orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                },
              },
            });

            if (!freshOp) {
              throw new Error("Ordem de Produção não encontrada.");
            }

            const existingBatches = freshOp.batches;
            const initialBatch = existingBatches[0];

            // VALIDAÇÃO TRANSACIONAL ESTRITA:
            // A divisão da OP inteira (/subdivide) SÓ é permitida enquanto existir um único lote
            // com o saldo integral do pedido. Validado DENTRO da mesma transação sob lock por OP
            // para impedir duplicação em clique duplo ou solicitações simultâneas.
            if (freshOp.status === "CANCELLED") {
              throw new Error("INVALID_SUBDIVIDE: Não é possível desmembrar uma Ordem de Produção cancelada.");
            }

            if (!initialBatch || existingBatches.length === 0) {
              throw new Error(
                "ALREADY_SUBDIVIDED: Esta OP não possui um lote único íntegro para divisão completa."
              );
            }

            if (existingBatches.length > 1) {
              const existingCodes = applyCanonicalBatchNumberingInMemory(freshOp.opNumber, existingBatches)
                .map((b) => b.subdivisionCode || b.batchNumber)
                .join(", ");
              throw new Error(
                `ALREADY_SUBDIVIDED: Esta OP já está dividida em ${existingBatches.length} lotes (${existingCodes}). Para realizar uma nova divisão sem duplicar peças, selecione o lote específico que deseja fracionar.`
              );
            }

            if (initialBatch.quantity !== freshOp.totalQuantityOrdered) {
              throw new Error(
                `ALREADY_SUBDIVIDED: A divisão da OP inteira só é permitida enquanto existir um único lote com o saldo integral do pedido (${freshOp.totalQuantityOrdered} peças). O lote atual possui ${initialBatch.quantity} peças; selecione o lote para fracionar.`
              );
            }

            // Reaproveita o lote inicial como parte 1/N preservando seu ID, histórico e QR codes
            const part1 = subdivisions[0];
            await tx.opBatch.update({
              where: { id: initialBatch.id },
              data: {
                quantity: part1.quantity,
                sizeGridJson: validatedCompositionsJson
                  ? validatedCompositionsJson[0]
                  : part1.sizeGrid
                  ? JSON.stringify(part1.sizeGrid)
                  : null,
              },
            });

            let createdRef: Array<{ createdAt?: Date | string | null }> = [...existingBatches];
            for (let i = 1; i < totalParts; i++) {
              const part = subdivisions[i];
              const nextCreatedAt = getNextBatchCreatedAt(createdRef);
              await tx.opBatch.create({
                data: {
                  batchNumber: `__pending__${crypto.randomUUID()}`,
                  parentBatchId: initialBatch.id,
                  productionOrderId: freshOp.id,
                  quantity: part.quantity,
                  sizeGridJson: validatedCompositionsJson
                    ? validatedCompositionsJson[i]
                    : part.sizeGrid
                    ? JSON.stringify(part.sizeGrid)
                    : null,
                  currentSectorId: initialBatch.currentSectorId,
                  batchStatus: initialBatch.batchStatus,
                  createdAt: nextCreatedAt,
                },
              });
              createdRef.push({ createdAt: nextCreatedAt });
            }

            const renumbered = await renumberOpBatchesInTx(tx, freshOp.id);
            const finalSum = renumbered.reduce((acc, b) => acc + b.quantity, 0);
            if (finalSum !== freshOp.totalQuantityOrdered) {
              throw new Error(
                `CONSERVATION_ERROR: Falha na conservação de peças após o desmembramento (soma=${finalSum}, total da OP=${freshOp.totalQuantityOrdered}). Operação revertida.`
              );
            }
            return { op: freshOp, createdBatches: renumbered };
          })
        )
      );

      // 4. Registrar em auditoria
      await logAudit({
        userId: req.user!.id,
        action: "SUBDIVIDE_OP_BATCHES",
        entityName: "ProductionOrder",
        entityId: op.id,
        newValues: {
          opNumber: op.opNumber,
          totalParts: result.createdBatches.length,
          totalQuantity: op.totalQuantityOrdered,
          sublots: result.createdBatches.map((b) => ({
            id: b.id,
            batchNumber: b.batchNumber,
            subdivisionCode: b.subdivisionCode,
            quantity: b.quantity,
          })),
          notes,
        },
      });

      // 5. Emitir eventos Socket.io para todos os setores onde existam lotes da OP + Rastreio Geral
      emitOpBatchRenumberingRealtime(io, {
        opId: op.id,
        opNumber: op.opNumber,
        batches: result.createdBatches,
        eventType: "OP_SUBDIVIDED",
        emitSubdividedEvent: true,
      });

      return res.status(201).json({
        success: true,
        message: `OP ${op.opNumber} desmembrada com sucesso em ${result.createdBatches.length} sublotes.`,
        opNumber: op.opNumber,
        totalQuantityOrdered: op.totalQuantityOrdered,
        totalParts: result.createdBatches.length,
        batches: result.createdBatches,
      });
    } catch (err: any) {
      if (err.message?.startsWith("ALREADY_SUBDIVIDED")) {
        return res.status(409).json({
          code: "ALREADY_SUBDIVIDED",
          error: err.message.replace("ALREADY_SUBDIVIDED: ", ""),
        });
      }
      if (err.message?.startsWith("INVALID_SUBDIVIDE")) {
        return res.status(400).json({ error: err.message.replace("INVALID_SUBDIVIDE: ", "") });
      }
      console.error("Erro ao desmembrar OP:", err);
      return res.status(500).json({ error: err.message || "Erro interno ao desmembrar OP." });
    }
  }
);

const adminUpdateOpSchema = z.object({
  title: z.string().trim().min(2, "Título da OP deve ter ao menos 2 caracteres.").optional(),
  productType: z.string().trim().min(1).optional(),
  priority: z.enum(["BAIXA", "NORMAL", "ALTA", "URGENTE"]).optional(),
  promisedDeliveryDate: z.string().optional().nullable(),
  technicalNotes: z.string().optional().nullable(),
  customer: z
    .object({
      companyName: z.string().trim().min(1).optional(),
      contactName: z.string().trim().min(1).optional(),
      phone: z.string().trim().min(1).optional(),
      email: z.string().trim().optional().nullable(),
    })
    .optional(),
});

// -----------------------------------------------------------------------------
// PUT /api/production-orders/:opId (alias: /api/production/orders/:opId)
// Edição administrativa direta da ficha da OP em QUALQUER setor (EXCLUSIVO ADMIN)
// -----------------------------------------------------------------------------
batchesRouter.put(
  ["/production-orders/:opId", "/production/orders/:opId"],
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { opId } = req.params;
      const parseResult = adminUpdateOpSchema.safeParse(req.body);
      if (!parseResult.success) {
        return res.status(400).json({ error: parseResult.error.errors[0].message });
      }

      const op = await prisma.productionOrder.findFirst({
        where: { OR: [{ id: opId }, { opNumber: opId }] },
        include: {
          customer: true,
          quotation: true,
          batches: { include: { currentSector: true } },
        },
      });

      if (!op) {
        return res.status(404).json({ error: "Ordem de Produção não encontrada." });
      }

      const data = parseResult.data;
      const parsedDate =
        data.promisedDeliveryDate === undefined
          ? undefined
          : data.promisedDeliveryDate && data.promisedDeliveryDate.trim()
          ? new Date(data.promisedDeliveryDate)
          : null;

      if (parsedDate && Number.isNaN(parsedDate.getTime())) {
        return res.status(400).json({ error: "Data de prazo de entrega inválida." });
      }

      const updatedOp = await prisma.$transaction(async (tx) => {
        if (data.customer && op.customerId) {
          await tx.customer.update({
            where: { id: op.customerId },
            data: {
              companyName: data.customer.companyName ?? undefined,
              contactName: data.customer.contactName ?? undefined,
              phone: data.customer.phone ?? undefined,
              email:
                data.customer.email !== undefined
                  ? data.customer.email && data.customer.email.trim()
                    ? data.customer.email.trim()
                    : null
                  : undefined,
            },
          });
        }

        const nextOp = await tx.productionOrder.update({
          where: { id: op.id },
          data: {
            title: data.title ?? undefined,
            productType: data.productType ?? undefined,
            priority: data.priority ?? undefined,
            promisedDeliveryDate: parsedDate,
            technicalNotes:
              data.technicalNotes !== undefined ? data.technicalNotes || null : undefined,
          },
          include: {
            customer: true,
            batches: { include: { currentSector: true } },
          },
        });

        if (op.quotationId) {
          await tx.quotation.update({
            where: { id: op.quotationId },
            data: {
              desiredDeadline: parsedDate === null ? null : parsedDate,
              observations:
                data.technicalNotes !== undefined ? data.technicalNotes || null : undefined,
              timeline: {
                create: {
                  fromStatus: op.quotation?.status || "CONVERTIDA_VENDA",
                  toStatus: op.quotation?.status || "CONVERTIDA_VENDA",
                  userId: req.user!.id,
                  notes: `Ficha da OP ${op.opNumber} editada pelo Administrador ${req.user!.name}.`,
                },
              },
            },
          });
        }

        return nextOp;
      });

      await logAudit({
        userId: req.user!.id,
        action: "ADMIN_OP_UPDATED",
        entityName: "ProductionOrder",
        entityId: op.id,
        oldValues: {
          opNumber: op.opNumber,
          title: op.title,
          productType: op.productType,
          priority: op.priority,
          promisedDeliveryDate: op.promisedDeliveryDate,
          technicalNotes: op.technicalNotes,
        },
        newValues: {
          opNumber: updatedOp.opNumber,
          title: updatedOp.title,
          productType: updatedOp.productType,
          priority: updatedOp.priority,
          promisedDeliveryDate: updatedOp.promisedDeliveryDate,
          technicalNotes: updatedOp.technicalNotes,
          updatedBy: req.user!.name,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      const rtPayload = {
        opId: updatedOp.id,
        opNumber: updatedOp.opNumber,
        type: "SHEET_EDITED_BY_ADMIN",
        updatedBy: req.user!.name,
      };
      io.emit("op_status_changed", rtPayload);
      io.emit("batch_moved", rtPayload);
      io.emit("op_tracking_updated", rtPayload);

      return res.json({
        success: true,
        message: `Ficha da OP ${updatedOp.opNumber} atualizada com sucesso.`,
        productionOrder: updatedOp,
      });
    } catch (err: any) {
      console.error("Erro ao atualizar OP como administrador:", err);
      return res.status(500).json({ error: "Erro interno ao atualizar a Ordem de Produção." });
    }
  }
);

// -----------------------------------------------------------------------------
// DELETE /api/production-orders/:opId (alias: /api/production/orders/:opId)
// Exclusão PERMANENTE de qualquer OP independente do setor (EXCLUSIVO ADMIN)
// -----------------------------------------------------------------------------
batchesRouter.delete(
  ["/production-orders/:opId", "/production/orders/:opId"],
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { opId } = req.params;
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : null;

      const result = await permanentlyDeleteProductionOrder({
        opIdOrNumber: opId,
        adminUser: {
          id: req.user!.id,
          name: req.user!.name,
          role: req.user!.role,
        },
        reason,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      if (!result) {
        return res.status(404).json({ error: "Ordem de Produção não encontrada." });
      }

      return res.json({
        success: true,
        permanentlyDeleted: true,
        message: `OP ${result.opNumber} excluída permanentemente do sistema.`,
        ...result,
      });
    } catch (err: any) {
      console.error("Erro ao excluir OP permanentemente:", err);
      return res.status(500).json({ error: "Erro interno ao excluir permanentemente a Ordem de Produção." });
    }
  }
);
