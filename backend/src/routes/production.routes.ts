import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, AuthenticatedRequest } from "../middleware/auth.js";
import { verifyPin, generateDigitalSignature, assertAndVerifyUserPin } from "../utils/security.js";
import { canUserAccessSector } from "../utils/sectorAccess.js";
import { logAudit } from "../utils/audit.js";
import { emitOpTrackingUpdate } from "../utils/trackingEvents.js";
import {
  applyCanonicalBatchNumberingInMemory,
  getCanonicalDisplayForBatch,
  resolveOpBatchByIdentifier,
} from "../utils/batchNumbering.js";
import { resolveBatchSizeGridForOperation } from "../utils/batchComposition.js";
import { parseMovementNotes } from "../utils/movementFormatter.js";
import { io } from "../server.js";

export const productionRouter = Router();

// Todas as rotas de produção exigem autenticação
productionRouter.use(authenticateToken);

// Sequência oficial completa dos 14 setores industriais
export const SECTOR_SEQUENCE = [
  "PRE_VENDA",         // 01
  "DESIGNER",          // 02
  "VENDAS",            // 03
  "SAC_INTERNO",       // 04
  "PRE_DIAGRAMACAO",   // 05
  "DIAGRAMACAO",       // 06
  "IMPRESSAO",         // 07
  "INFESTO",           // 08
  "CALANDRA",          // 09
  "SEPARACAO",         // 10
  "DESPACHE_OFICINA",  // 11
  "COSTURA",           // 12
  "QUALIDADE",         // 13
  "EXPEDICAO",         // 14
];

// Helper para obter o índice na sequência oficial dos 14 setores
export function getSectorSequenceIndex(code: string): number {
  return SECTOR_SEQUENCE.indexOf(code);
}

export const NEXT_SECTOR_MAP: Record<string, string> = {
  PRE_DIAGRAMACAO: "DIAGRAMACAO",
  DIAGRAMACAO: "IMPRESSAO",
  IMPRESSAO: "INFESTO",
  INFESTO: "CALANDRA",
  CALANDRA: "SEPARACAO",
  SEPARACAO: "DESPACHE_OFICINA",
  DESPACHE_OFICINA: "COSTURA",
  COSTURA: "QUALIDADE",
  QUALIDADE: "EXPEDICAO",
};

// Esquemas de validação Zod
const startBatchSchema = z.object({
  pin: z.string().min(4, "PIN de 4 a 8 dígitos é obrigatório.").optional(),
  notes: z.string().optional(),
});

const attachDiagramSchema = z.object({
  fileName: z.string().min(1, "Nome do arquivo é obrigatório."),
  fileUrl: z.string().min(1, "URL ou caminho do arquivo é obrigatório."),
  fileVersion: z.number().int().min(1).default(1),
  notes: z.string().optional(),
});

const completeBatchSchema = z.object({
  pin: z.string().min(4, "PIN de 4 a 6 dígitos é obrigatório."),
  notes: z.string().optional(),

  // Parâmetros específicos por setor
  // 06. Diagramação
  diagramFileUrl: z.string().optional(),
  diagramFileName: z.string().optional(),
  diagramVersion: z.number().optional(),

  // 07. Impressão
  machine: z.string().optional(),
  quantityPlanned: z.number().int().optional(),
  quantityProduced: z.number().int().min(1).optional(),
  quantityLost: z.number().int().min(0).default(0),

  // 08. Infesto
  quantityReceived: z.number().int().optional(),
  quantityPrepared: z.number().int().optional(),
  lossesOrDivergences: z.number().int().min(0).default(0),

  // 09. Calandra
  temperature: z.string().optional(), // Ex: "205°C"
  speedOrTime: z.string().optional(), // Ex: "1.8 m/min" ou "30s"
  quantityProcessed: z.number().int().optional(),

  // 10. Separação
  quantitySeparated: z.number().int().optional(),
  missingOrDivergences: z.number().int().min(0).default(0),
  integrityVerified: z.boolean().optional(),

  // Retrabalho (quando aplicável)
  reworkQuantity: z.number().int().optional(),
});

const returnBatchSchema = z.object({
  pin: z.string().min(4, "PIN de assinatura é obrigatório."),
  targetSectorCode: z.string().min(2, "Setor de destino da devolução é obrigatório."),
  reason: z.string().min(5, "Motivo detalhado da devolução/retrabalho é obrigatório."),
});

// -----------------------------------------------------------------------------
// 1. GET /api/production/queue/:sectorCode
// Consulta da fila operacional do setor com validação estrita de RBAC
// -----------------------------------------------------------------------------
productionRouter.get("/queue/:sectorCode", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { sectorCode } = req.params;
    const user = req.user!;

    // RBAC: Operadores e Gestores com setores vinculados só podem consultar filas de seus setores autorizados
    if (!canUserAccessSector(user, sectorCode)) {
      return res.status(403).json({
        error: `Acesso negado: Você não possui permissão para visualizar a fila do setor '${sectorCode}'.`,
      });
    }

    const sector = await prisma.sector.findUnique({ where: { code: sectorCode } });
    if (!sector) {
      return res.status(404).json({ error: `Setor '${sectorCode}' não cadastrado no sistema.` });
    }

    const batches = await prisma.opBatch.findMany({
      where: { currentSectorId: sector.id },
      include: {
        productionOrder: {
          include: {
            customer: true,
            quotation: {
              include: {
                items: true,
                attachments: true,
                designBrief: {
                  include: {
                    versions: { orderBy: { versionNumber: "desc" } },
                  },
                },
              },
            },
            batches: {
              include: { currentSector: true },
            },
          },
        },
        currentSector: true,
        assignedOperator: { select: { id: true, name: true, email: true, role: true, avatarUrl: true } },
        dispatchManifests: {
          orderBy: { createdAt: "desc" },
          include: {
            sewingPartner: true,
            receipts: {
              orderBy: { receiptNumber: "asc" },
            },
          },
        },
        packageVolumes: {
          orderBy: { volumeNumber: "asc" },
        },
        deliveryManifests: {
          orderBy: { createdAt: "desc" },
        },
        movements: {
          orderBy: { createdAt: "desc" },
          take: 5,
          include: {
            fromSector: true,
            toSector: true,
            operator: { select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true } },
          },
        },
      },
      orderBy: [
        { productionOrder: { priority: "desc" } },
        { createdAt: "asc" },
      ],
    });

    const normalizedBatches = batches.map((b) => {
      const opBatches = b.productionOrder?.batches || [];
      const opNumber = b.productionOrder?.opNumber || "";
      const canonical = getCanonicalDisplayForBatch(opNumber, b.id, opBatches);
      const normalizedOpBatches = applyCanonicalBatchNumberingInMemory(opNumber, opBatches);
      const quotationItems = b.productionOrder?.quotation?.items || [];
      const opGrid = resolveBatchSizeGridForOperation(b, opBatches, quotationItems);

      // Diagnóstico explícito de pendências para avanço no Setor 12 (Costura -> Qualidade)
      let costuraGateStatus: any = undefined;
      if (sector.code === "COSTURA" || sector.sequenceOrder === 12) {
        if (b.isUnderRework) {
          costuraGateStatus = {
            canForwardToQuality: b.quantity > 0,
            gateCode: "READY_REWORK",
            pendingReason:
              b.quantity > 0
                ? null
                : "Lote de retrabalho com quantidade zerada. Contate o Administrador.",
            totalSent: b.quantity,
            totalOk: b.quantity,
            totalMissing: 0,
            totalDamaged: 0,
            remainingToReceive: 0,
            isReceiptClosed: true,
          };
        } else {
          const latestManifest = (b.dispatchManifests || [])[0] || null;
          if (!latestManifest) {
            costuraGateStatus = {
              canForwardToQuality: false,
              gateCode: "MISSING_MANIFEST",
              pendingReason:
                "Nenhum romaneio de envio para oficina vinculado a este lote. Verifique o Despache (Setor 11).",
              totalSent: b.quantity,
              totalOk: 0,
              totalMissing: 0,
              totalDamaged: 0,
              remainingToReceive: b.quantity,
              isReceiptClosed: false,
            };
          } else {
            const recs = latestManifest.receipts || [];
            const totalOk = recs.reduce((s, r) => s + Number(r.totalReceivedOk || 0), 0);
            const totalMissing = recs.reduce((s, r) => s + Number(r.totalMissing || 0), 0);
            const totalDamaged = recs.reduce((s, r) => s + Number(r.totalDamaged || 0), 0);
            const totalAccounted = totalOk + totalMissing + totalDamaged;
            const remainingToReceive = Math.max(0, Number(latestManifest.totalQuantity || 0) - totalAccounted);

            if (!latestManifest.isReceiptClosed) {
              costuraGateStatus = {
                canForwardToQuality: false,
                gateCode: "PENDING_RECEIPT",
                pendingReason: `Faltam ${remainingToReceive} peça(s) para conferir no recebimento da oficina (${totalAccounted}/${latestManifest.totalQuantity} conferidas). Complete o recebimento ou encerre com divergência.`,
                totalSent: latestManifest.totalQuantity,
                totalOk,
                totalMissing,
                totalDamaged,
                remainingToReceive,
                isReceiptClosed: false,
              };
            } else if (totalOk <= 0) {
              costuraGateStatus = {
                canForwardToQuality: false,
                gateCode: "ZERO_OK_RECEIVED",
                pendingReason: `Romaneio ${latestManifest.manifestNumber} encerrado sem nenhuma peça em conformidade (OK = 0; Faltantes = ${totalMissing}, Danificadas = ${totalDamaged}). Não há peças aptas para avançar à Qualidade.`,
                totalSent: latestManifest.totalQuantity,
                totalOk,
                totalMissing,
                totalDamaged,
                remainingToReceive,
                isReceiptClosed: true,
              };
            } else {
              costuraGateStatus = {
                canForwardToQuality: true,
                gateCode: "READY_MANIFEST",
                pendingReason: null,
                totalSent: latestManifest.totalQuantity,
                totalOk,
                totalMissing,
                totalDamaged,
                remainingToReceive,
                isReceiptClosed: true,
              };
            }
          }
        }
      }

      return {
        ...b,
        batchNumber: canonical?.batchNumber || b.batchNumber,
        subdivisionCode: canonical?.subdivisionCode || b.subdivisionCode,
        compositionStatus: opGrid.status,
        resolvedSizeGrid: opGrid.sizeGrid,
        resolvedItems: opGrid.items,
        costuraGateStatus,
        productionOrder: b.productionOrder
          ? {
              ...b.productionOrder,
              batches: normalizedOpBatches,
            }
          : b.productionOrder,
      };
    });

    return res.json({
      sector: { id: sector.id, code: sector.code, name: sector.name, sequenceOrder: sector.sequenceOrder },
      totalBatches: normalizedBatches.length,
      waitingCount: normalizedBatches.filter((b) => b.batchStatus === "WAITING" || b.batchStatus === "PENDING").length,
      inProgressCount: normalizedBatches.filter((b) => b.batchStatus === "IN_PROGRESS").length,
      completedCount: normalizedBatches.filter((b) => b.batchStatus === "COMPLETED").length,
      reworkCount: normalizedBatches.filter((b) => b.isUnderRework || b.batchStatus === "REWORK").length,
      batches: normalizedBatches,
    });
  } catch (err: any) {
    console.error("Erro ao consultar fila de produção:", err);
    return res.status(500).json({ error: "Erro interno ao carregar fila de produção." });
  }
});

// -----------------------------------------------------------------------------
// 2. POST /api/production/batches/:batchId/start
// Operador assume e inicia a execução do lote no setor
// -----------------------------------------------------------------------------
productionRouter.post("/batches/:batchId/start", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { batchId } = req.params;
    const user = req.user!;
    const parseResult = startBatchSchema.safeParse(req.body);

    const batch = await prisma.opBatch.findUnique({
      where: { id: batchId },
      include: { currentSector: true, productionOrder: true },
    });

    if (!batch) {
      return res.status(404).json({ error: "Lote de produção não encontrado." });
    }

    // RBAC: Apenas ADMIN, GESTOR autorizado para o setor ou OPERADOR alocado no setor atual do lote podem iniciar
    if (user.role !== "ADMIN" && user.role !== "GESTOR" && user.role !== "OPERADOR") {
      return res.status(403).json({
        error: `Acesso negado: O perfil '${user.role}' não possui permissão para iniciar lotes de produção no chão de fábrica.`,
      });
    }
    if (!canUserAccessSector(user, batch.currentSector.code)) {
      return res.status(403).json({
        error: `Acesso negado: Você não possui permissão para iniciar lotes no setor '${batch.currentSector.code}'.`,
      });
    }

    const isTakeover = batch.batchStatus === "IN_PROGRESS";
    if (isTakeover && batch.assignedOperatorId === user.id) {
      return res.status(400).json({ error: "Este lote já está em andamento sob sua responsabilidade." });
    }

    if (parseResult.data?.pin) {
      const pinResult = await assertAndVerifyUserPin(user.id, parseResult.data.pin);
      if (!pinResult.success) {
        return res.status(pinResult.status).json({ error: pinResult.error });
      }
    }

    const nowIso = new Date().toISOString();
    const startSignatureHash = generateDigitalSignature({
      batchId: batch.id,
      operatorId: user.id,
      fromSectorId: batch.currentSectorId,
      toSectorId: batch.currentSectorId,
      timestamp: nowIso,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const updatedBatch = await tx.opBatch.update({
        where: { id: batchId },
        data: {
          batchStatus: "IN_PROGRESS",
          assignedOperatorId: user.id,
        },
        include: {
          currentSector: true,
          assignedOperator: { select: { id: true, name: true, role: true, avatarUrl: true } },
        },
      });

      await tx.opMovement.create({
        data: {
          opBatchId: batch.id,
          fromSectorId: batch.currentSectorId,
          toSectorId: batch.currentSectorId,
          operatorId: user.id,
          movementType: isTakeover ? "TAKEOVER" : "START",
          receivedAt: batch.updatedAt,
          startedAt: new Date(),
          finishedAt: new Date(),
          digitalSignatureHash: startSignatureHash,
          signerPinVerified: Boolean(parseResult.data?.pin),
          notes:
            parseResult.data?.notes ||
            (isTakeover
              ? `Assumiu a responsabilidade do lote em ${batch.currentSector.name}.`
              : `Assumiu e iniciou a etapa em ${batch.currentSector.name}.`),
        },
      });

      return updatedBatch;
    });

    await logAudit({
      userId: user.id,
      action: isTakeover ? "PRODUCTION_BATCH_TAKEN_OVER" : "PRODUCTION_BATCH_STARTED",
      entityName: "OpBatch",
      entityId: batch.id,
      newValues: {
        batchNumber: batch.batchNumber,
        sector: batch.currentSector.code,
        previousOperatorId: batch.assignedOperatorId || null,
        notes: parseResult.data?.notes,
      },
    });

    // Emissão Socket.io direcionada
    io.to(`sector_${batch.currentSector.code}`)
      .to("sector_ADMIN")
      .to("sector_GESTAO")
      .emit("batch_started", {
        opId: batch.productionOrderId,
        batchId: updated.id,
        sectorCode: updated.currentSector.code,
        operatorId: user.id,
        operatorName: user.name,
      });

    emitOpTrackingUpdate(io, {
      opId: batch.productionOrderId,
      opNumber: batch.productionOrder.opNumber,
      batchId: updated.id,
      batchNumber: updated.batchNumber,
      eventType: "BATCH_STARTED",
      fromSectorCode: updated.currentSector.code,
      toSectorCode: updated.currentSector.code,
      toSectorName: updated.currentSector.name,
      batchStatus: "IN_PROGRESS",
      operatorId: user.id,
      operatorName: user.name,
    });

    return res.json({
      message: isTakeover
        ? `Responsabilidade do lote ${batch.batchNumber} assumida por ${user.name}.`
        : `Lote ${batch.batchNumber} iniciado com sucesso por ${user.name}.`,
      batch: updated,
    });
  } catch (err: any) {
    console.error("Erro ao iniciar lote:", err);
    return res.status(500).json({ error: "Erro interno ao iniciar lote." });
  }
});

// -----------------------------------------------------------------------------
// 3. POST /api/production/batches/:batchId/attach-diagram
// Setor 06 (Diagramação): Registrar e anexar arquivo de produção (encaixe/mapa)
// -----------------------------------------------------------------------------
productionRouter.post(
  "/batches/:batchId/attach-diagram",
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { batchId } = req.params;
      const user = req.user!;
      const parseResult = attachDiagramSchema.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({
          error: "Dados inválidos.",
          details: parseResult.error.flatten().fieldErrors,
        });
      }

      const batch = await prisma.opBatch.findUnique({
        where: { id: batchId },
        include: { currentSector: true, productionOrder: true },
      });

      if (!batch) {
        return res.status(404).json({ error: "Lote não encontrado." });
      }

      if (batch.currentSector.code !== "DIAGRAMACAO" && user.role !== "ADMIN" && user.role !== "GESTOR") {
        return res.status(400).json({
          error: "Anexação de arquivos de diagramação permitida apenas no setor de Diagramação.",
        });
      }
      if (!canUserAccessSector(user, "DIAGRAMACAO")) {
        return res.status(403).json({
          error: "Acesso negado: Você não possui vínculo com o setor de Diagramação.",
        });
      }

      const { fileName, fileUrl, fileVersion, notes } = parseResult.data;
      const fileExt = fileName.includes(".")
        ? fileName.split(".").pop()!.toUpperCase()
        : "PDF";

      // Anexar como anexo formal de produção se houver quotationId vinculado
      let attachment = null;
      if (batch.productionOrder.quotationId) {
        attachment = await prisma.quotationAttachment.create({
          data: {
            quotationId: batch.productionOrder.quotationId,
            fileName: `[DIAGRAMACAO_V${fileVersion}] ${fileName}`,
            fileType: "ARTWORK_VECTOR",
            fileExtension: fileExt,
            fileUrl,
            uploadedById: user.id,
          },
        });
      } else {
        attachment = {
          id: `virtual-${Date.now()}`,
          fileName: `[DIAGRAMACAO_V${fileVersion}] ${fileName}`,
          fileType: "ARTWORK_VECTOR",
          fileExtension: fileExt,
          fileUrl,
        };
      }

      await logAudit({
        userId: user.id,
        action: "DIAGRAM_FILE_ATTACHED",
        entityName: "OpBatch",
        entityId: batch.id,
        newValues: {
          batchNumber: batch.batchNumber,
          fileName,
          fileUrl,
          fileVersion,
          notes,
        },
      });

      return res.status(201).json({
        message: "Arquivo de diagramação anexado com sucesso.",
        attachment,
      });
    } catch (err: any) {
      console.error("Erro ao anexar arquivo de diagramação:", err);
      return res.status(500).json({ error: "Erro interno ao registrar arquivo de diagramação." });
    }
  }
);

// -----------------------------------------------------------------------------
// 4. POST /api/production/batches/:batchId/complete-and-forward
// Conclusão da etapa do setor com assinatura PIN e encaminhamento ao próximo setor
// -----------------------------------------------------------------------------
productionRouter.post(
  "/batches/:batchId/complete-and-forward",
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { batchId } = req.params;
      const user = req.user!;
      const parseResult = completeBatchSchema.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({
          error: "Dados inválidos.",
          details: parseResult.error.flatten().fieldErrors,
        });
      }

      const { pin, notes, ...sectorMetrics } = parseResult.data;

      // 1. Consulta do lote e setor atual
      const batch = await prisma.opBatch.findUnique({
        where: { id: batchId },
        include: {
          currentSector: true,
          productionOrder: {
            include: {
              quotation: {
                include: { attachments: true },
              },
            },
          },
        },
      });

      if (!batch) {
        return res.status(404).json({ error: "Lote de produção não encontrado." });
      }

      const currentSectorCode = batch.currentSector.code;

      // 2. RBAC: Apenas ADMIN, GESTOR autorizado para o setor ou OPERADOR do próprio setor podem concluir
      if (user.role !== "ADMIN" && user.role !== "GESTOR" && user.role !== "OPERADOR") {
        return res.status(403).json({
          error: `Acesso negado: O perfil '${user.role}' não possui permissão para concluir operações industriais de chão de fábrica.`,
        });
      }
      if (!canUserAccessSector(user, currentSectorCode)) {
        return res.status(403).json({
          error: `Acesso negado: Você não possui permissão para concluir operações no setor '${currentSectorCode}'.`,
        });
      }

      // 3. Validação estrita do PIN de assinatura individual do operador
      const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
      if (!dbUser || !dbUser.signaturePinHash) {
        return res.status(403).json({
          error: "Usuário não possui PIN de assinatura digital cadastrado. Cadastre seu PIN no perfil.",
        });
      }

      const isPinValid = await verifyPin(pin, dbUser.signaturePinHash);
      if (!isPinValid) {
        return res.status(403).json({ error: "PIN de assinatura incorreto. Operação negada." });
      }

      // 4. Validações técnicas específicas por setor
      // Setor 06 (Diagramação): Bloqueio de avanço se não houver arquivo de diagramação
      if (currentSectorCode === "DIAGRAMACAO") {
        const hasDiagramFile =
          Boolean(sectorMetrics.diagramFileUrl) ||
          batch.productionOrder.quotation?.attachments?.some((a) =>
            a.fileName.includes("[DIAGRAMACAO") || a.fileType === "ARTWORK_VECTOR"
          );

        if (!hasDiagramFile) {
          return res.status(400).json({
            error:
              "Bloqueio de avanço: É obrigatório anexar e registrar os arquivos de diagramação antes de encaminhar para a Impressão.",
          });
        }
      }

      // Setor 07 (Impressão): Validação de máquina e quantidades
      if (currentSectorCode === "IMPRESSAO") {
        if (!sectorMetrics.machine) {
          return res.status(400).json({ error: "É obrigatório registrar a máquina/plotter utilizada na Impressão." });
        }
      }

      // Setor 09 (Calandra): Validação de parâmetros térmicos (temperatura e velocidade/tempo)
      if (currentSectorCode === "CALANDRA") {
        if (!sectorMetrics.machine || !sectorMetrics.temperature || !sectorMetrics.speedOrTime) {
          return res.status(400).json({
            error: "É obrigatório registrar a máquina, temperatura e velocidade/tempo do processo de termotransferência da Calandra.",
          });
        }
      }

      // Setor 10 (Separação): Validação de conferência de integridade
      if (currentSectorCode === "SEPARACAO") {
        if (!sectorMetrics.integrityVerified) {
          return res.status(400).json({
            error: "É obrigatório confirmar a conferência de identificação e integridade dos materiais antes de finalizar a Separação.",
          });
        }
      }

      // Setor 12 (Costura): Validação de fechamento do recebimento da oficina
      let costuraApprovedQuantity: number | null = null;
      let costuraAdjustedSizeGridJson: string | undefined = undefined;
      let costuraAdjustedItemsSnapshotJson: string | undefined = undefined;
      if (currentSectorCode === "COSTURA" || batch.currentSector.sequenceOrder === 12) {
        if (batch.isUnderRework) {
          // Lote em retrabalho vindo da Qualidade: não requer novo romaneio de oficina externa
          const reworkQty = sectorMetrics.reworkQuantity !== undefined ? Number(sectorMetrics.reworkQuantity) : batch.quantity;
          if (reworkQty <= 0) {
            return res.status(400).json({
              error: "Avanço bloqueado: Quantidade retrabalhada deve ser maior que zero.",
            });
          }
          costuraApprovedQuantity = reworkQty;
        } else {
          const lastManifest = await prisma.dispatchManifest.findFirst({
            where: { opBatchId: batch.id },
            orderBy: { createdAt: "desc" },
            include: {
              receipts: {
                include: { items: true },
              },
            },
          });

          if (!lastManifest || !lastManifest.isReceiptClosed) {
            return res.status(400).json({
              error: "Avanço bloqueado: O lote não pode avançar para a Qualidade sem que o recebimento da oficina esteja concluído e fechado.",
            });
          }

          costuraApprovedQuantity = lastManifest.receipts.reduce((sum, r) => sum + r.totalReceivedOk, 0);
          if (costuraApprovedQuantity <= 0) {
            return res.status(400).json({
              error: "Avanço bloqueado: Nenhuma peça foi recebida com conformidade (OK) para prosseguir para a Qualidade.",
            });
          }

          // Se houve peças faltantes ou danificadas, ajusta composição/grade do lote para bater com as peças OK que seguem
          if (costuraApprovedQuantity < batch.quantity) {
            const okBySize: Record<string, number> = {};
            const okReturnedPieces: any[] = [];
            for (const rec of lastManifest.receipts) {
              for (const it of rec.items || []) {
                if (it.quantityReceivedOk > 0) {
                  okBySize[it.size] = (okBySize[it.size] || 0) + it.quantityReceivedOk;
                }
              }
              if ((rec as any).returnedPiecesJson) {
                try {
                  const rp = JSON.parse((rec as any).returnedPiecesJson);
                  if (Array.isArray(rp)) {
                    for (const p of rp) {
                      if (p.status === "OK") okReturnedPieces.push(p);
                    }
                  }
                } catch {}
              }
            }
            if (Object.keys(okBySize).length > 0) {
              costuraAdjustedSizeGridJson = JSON.stringify(okBySize);
              if (okReturnedPieces.length === costuraApprovedQuantity) {
                costuraAdjustedItemsSnapshotJson = JSON.stringify(
                  okReturnedPieces.map((p) => ({
                    productModel: p.productModel || "Peça",
                    colorName: p.colorName || null,
                    artworkCode: p.artworkCode || null,
                    fabric: p.fabric || null,
                    collar: p.collar || null,
                    printPosition: p.printPosition || null,
                    gender: p.gender || null,
                    size: p.size,
                    quantity: 1,
                    customName: p.customName || null,
                    customNumber: p.customNumber || null,
                    isLegacyGridOnly: false,
                  }))
                );
              } else {
                // Romaneio legado apenas com grade: não atribuir nomes, cores ou artes por estimativa
                costuraAdjustedItemsSnapshotJson = JSON.stringify(
                  Object.entries(okBySize).map(([sz, qty]) => ({
                    productModel: batch.productionOrder?.productType || "Peça",
                    colorName: null,
                    artworkCode: null,
                    gender: null,
                    size: sz,
                    quantity: qty,
                    customName: null,
                    customNumber: null,
                    isLegacyGridOnly: true,
                    limitationNote: "Composição por grade (romaneio legado sem identificação individual de peças).",
                  }))
                );
              }
            }
          }
        }
      }

      // 5. Determinação do próximo setor (respeitando rota sem Infesto: Impressão -> Calandra)
      let nextSectorCode = NEXT_SECTOR_MAP[currentSectorCode];
      let skippedInfesto = false;
      if (currentSectorCode === "IMPRESSAO" && (batch as any).skipInfesto) {
        nextSectorCode = "CALANDRA";
        skippedInfesto = true;
      }
      let destinationSector = null;

      if (nextSectorCode) {
        destinationSector = await prisma.sector.findFirst({
          where: {
            OR: [
              { code: nextSectorCode },
              { sequenceOrder: getSectorSequenceIndex(nextSectorCode) + 1 },
            ],
          },
        });
        if (!destinationSector) {
          return res.status(500).json({ error: `Setor de destino '${nextSectorCode}' não encontrado.` });
        }
      }

      // 6. Execução transacional segura da movimentação (com trava contra avanço duplo concorrente)
      const nowIso = new Date().toISOString();
      const result = await prisma.$transaction(async (tx) => {
        const freshBatch = await tx.opBatch.findUnique({
          where: { id: batch.id },
          select: { id: true, currentSectorId: true, quantity: true },
        });
        if (!freshBatch || freshBatch.currentSectorId !== batch.currentSectorId) {
          const conflictErr: any = new Error(
            `Este lote (${batch.batchNumber}) já foi movimentado para outro setor.`
          );
          conflictErr.code = "BATCH_ALREADY_MOVED";
          throw conflictErr;
        }

        // Gerar Assinatura Digital HMAC-SHA-256 no servidor
        const signatureHash = generateDigitalSignature({
          batchId: batch.id,
          operatorId: user.id,
          fromSectorId: batch.currentSectorId,
          toSectorId: destinationSector ? destinationSector.id : batch.currentSectorId,
          timestamp: nowIso,
        });

        const structuredNotes = JSON.stringify({
          notes: skippedInfesto
            ? `${notes ? `${notes} · ` : ""}Rota direta Impressão → Calandra (produto dispensa Infesto).`
            : notes || null,
          sectorMetrics,
          operatorName: user.name,
          completedSector: currentSectorCode,
          skippedInfesto,
        });

        // Registrar a movimentação
        const movement = await tx.opMovement.create({
          data: {
            opBatchId: batch.id,
            fromSectorId: batch.currentSectorId,
            toSectorId: destinationSector ? destinationSector.id : batch.currentSectorId,
            operatorId: user.id,
            movementType: "FORWARD",
            receivedAt: batch.updatedAt,
            startedAt: batch.updatedAt,
            finishedAt: new Date(),
            digitalSignatureHash: signatureHash,
            signerPinVerified: true,
            notes: structuredNotes,
          },
          include: {
            fromSector: true,
            toSector: true,
            operator: { select: { id: true, name: true, role: true } },
          },
        });

        // Atualizar o lote
        const isEndOfStage3 = currentSectorCode === "SEPARACAO" && !destinationSector;
        const isDespacheDest = destinationSector?.code === "DESPACHE_OFICINA" || destinationSector?.sequenceOrder === 11;
        const isQualidadeDest = destinationSector?.code === "QUALIDADE" || destinationSector?.sequenceOrder === 13;
        const isExpedicaoDest = destinationSector?.code === "EXPEDICAO" || destinationSector?.sequenceOrder === 14;
        const targetStatus = (isDespacheDest || isQualidadeDest || isExpedicaoDest)
          ? "PENDING"
          : isEndOfStage3
          ? "COMPLETED"
          : "WAITING";

        const updatedBatch = await tx.opBatch.update({
          where: { id: batch.id },
          data: {
            currentSectorId: destinationSector ? destinationSector.id : batch.currentSectorId,
            batchStatus: targetStatus,
            quantity: costuraApprovedQuantity !== null ? costuraApprovedQuantity : batch.quantity,
            ...(costuraAdjustedSizeGridJson !== undefined ? { sizeGridJson: costuraAdjustedSizeGridJson } : {}),
            ...(costuraAdjustedItemsSnapshotJson !== undefined ? { itemsSnapshotJson: costuraAdjustedItemsSnapshotJson } : {}),
            assignedOperatorId: null,
            isUnderRework: false,
            reworkReason: null,
          },
          include: {
            currentSector: true,
            productionOrder: true,
          },
        });

        return { movement, updatedBatch, destinationSector, isEndOfStage3 };
      });

      // 7. Auditoria append-only
      await logAudit({
        userId: user.id,
        action: "BATCH_SECTOR_FORWARD",
        entityName: "OpBatch",
        entityId: batch.id,
        newValues: {
          batchNumber: batch.batchNumber,
          fromSector: currentSectorCode,
          toSector: nextSectorCode || "SEPARACAO_CONCLUIDA",
          signatureHash: result.movement.digitalSignatureHash,
          sectorMetrics,
        },
      });

      // 8. Emissão Socket.io direcionada
      let eventEmitter = io
        .to(`sector_${currentSectorCode}`)
        .to("sector_ADMIN")
        .to("sector_GESTAO");

      if (nextSectorCode) {
        eventEmitter = eventEmitter.to(`sector_${nextSectorCode}`);
      }

      eventEmitter.emit("batch_moved", {
        opId: batch.productionOrderId,
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        fromSectorCode: currentSectorCode,
        toSectorCode: nextSectorCode || "SEPARACAO_CONCLUIDA",
        operatorName: user.name,
      });

      emitOpTrackingUpdate(io, {
        opId: batch.productionOrderId,
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        eventType: "BATCH_MOVED",
        fromSectorCode: currentSectorCode,
        toSectorCode: nextSectorCode || currentSectorCode,
        batchStatus: result.updatedBatch?.batchStatus || "WAITING",
        isUnderRework: Boolean(result.updatedBatch?.isUnderRework),
      });

      return res.json({
        message: result.isEndOfStage3
          ? `Lote ${batch.batchNumber} concluído com sucesso na Separação (Etapa 3 finalizada com sucesso)!`
          : `Lote ${batch.batchNumber} concluído em ${currentSectorCode} e encaminhado para ${nextSectorCode}.`,
        batch: result.updatedBatch,
        movement: result.movement,
      });
    } catch (err: any) {
      if (err?.code === "BATCH_ALREADY_MOVED") {
        return res.status(409).json({ error: err.message });
      }
      console.error("Erro ao concluir etapa de produção:", err);
      return res.status(500).json({ error: "Erro interno ao processar conclusão do setor." });
    }
  }
);

// -----------------------------------------------------------------------------
// 5. POST /api/production/batches/:batchId/return
// Devolução com motivo para setor anterior (com assinatura digital PIN)
// -----------------------------------------------------------------------------
productionRouter.post("/batches/:batchId/return", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { batchId } = req.params;
    const user = req.user!;
    const parseResult = returnBatchSchema.safeParse(req.body);

    if (!parseResult.success) {
      return res.status(400).json({
        error: "Dados inválidos.",
        details: parseResult.error.flatten().fieldErrors,
      });
    }

    const { pin, targetSectorCode, reason } = parseResult.data;

    // 1. Consulta de lote e setores
    const batch = await prisma.opBatch.findUnique({
      where: { id: batchId },
      include: { currentSector: true, productionOrder: true },
    });

    if (!batch) {
      return res.status(404).json({ error: "Lote não encontrado." });
    }

    const currentSectorCode = batch.currentSector.code;

    // 2. RBAC: Apenas ADMIN, GESTOR autorizado para o setor ou OPERADOR do próprio setor podem devolver lotes
    if (user.role !== "ADMIN" && user.role !== "GESTOR" && user.role !== "OPERADOR") {
      return res.status(403).json({
        error: `Acesso negado: O perfil '${user.role}' não possui permissão para devolver lotes de produção.`,
      });
    }
    if (!canUserAccessSector(user, currentSectorCode)) {
      return res.status(403).json({
        error: `Acesso negado: Você não possui permissão para devolver lotes do setor '${currentSectorCode}'.`,
      });
    }

    // 3. Validar PIN do operador
    const pinCheck = await assertAndVerifyUserPin(user.id, pin);
    if (!pinCheck.success) {
      return res.status(pinCheck.status).json({ error: pinCheck.error });
    }

    // Validação de sequência e sentido: deve pertencer aos 14 setores e não pode devolver para frente
    const currentIdx = getSectorSequenceIndex(currentSectorCode);
    const targetIdx = getSectorSequenceIndex(targetSectorCode);

    if (currentIdx === -1 || targetIdx === -1) {
      return res.status(400).json({
        error: `Devolução inválida: O setor atual ('${currentSectorCode}') ou o de destino ('${targetSectorCode}') não pertence à sequência oficial de produção.`,
      });
    }

    if (targetIdx >= currentIdx) {
      return res.status(400).json({
        error: `Devolução inválida: O setor de destino '${targetSectorCode}' não precede o setor atual '${currentSectorCode}'. A devolução só é permitida para setores anteriores no fluxo produtivo.`,
      });
    }

    const targetSector = await prisma.sector.findUnique({
      where: { code: targetSectorCode },
    });

    if (!targetSector) {
      return res.status(404).json({ error: `Setor de destino '${targetSectorCode}' não encontrado.` });
    }

    const nowIso = new Date().toISOString();
    const result = await prisma.$transaction(async (tx) => {
      const signatureHash = generateDigitalSignature({
        batchId: batch.id,
        operatorId: user.id,
        fromSectorId: batch.currentSectorId,
        toSectorId: targetSector.id,
        timestamp: nowIso,
      });

      const movement = await tx.opMovement.create({
        data: {
          opBatchId: batch.id,
          fromSectorId: batch.currentSectorId,
          toSectorId: targetSector.id,
          operatorId: user.id,
          movementType: "REWORK_RETURN",
          receivedAt: batch.updatedAt,
          finishedAt: new Date(),
          digitalSignatureHash: signatureHash,
          signerPinVerified: true,
          notes: `Devolvido de ${currentSectorCode} para ${targetSectorCode}. Motivo: ${reason}`,
        },
        include: {
          fromSector: true,
          toSector: true,
          operator: { select: { id: true, name: true, role: true } },
        },
      });

      const updatedBatch = await tx.opBatch.update({
        where: { id: batch.id },
        data: {
          currentSectorId: targetSector.id,
          batchStatus: "WAITING",
          assignedOperatorId: null,
          isUnderRework: true,
          reworkOriginSectorId: batch.currentSectorId,
          reworkReason: reason,
        },
        include: {
          currentSector: true,
          productionOrder: true,
        },
      });

      return { movement, updatedBatch };
    });

    await logAudit({
      userId: user.id,
      action: "BATCH_SECTOR_RETURNED",
      entityName: "OpBatch",
      entityId: batch.id,
      newValues: {
        batchNumber: batch.batchNumber,
        fromSector: currentSectorCode,
        toSector: targetSectorCode,
        reason,
        signatureHash: result.movement.digitalSignatureHash,
      },
    });

    // Notificar salas envolvidas
    io.to(`sector_${currentSectorCode}`)
      .to(`sector_${targetSectorCode}`)
      .to("sector_ADMIN")
      .to("sector_GESTAO")
      .emit("batch_returned", {
        opId: batch.productionOrderId,
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        fromSectorCode: currentSectorCode,
        toSectorCode: targetSectorCode,
        reason,
        operatorName: user.name,
      });

    emitOpTrackingUpdate(io, {
      opId: batch.productionOrderId,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      eventType: "BATCH_RETURNED",
      fromSectorCode: currentSectorCode,
      toSectorCode: targetSectorCode,
      batchStatus: "REWORK",
      isUnderRework: true,
    });

    return res.json({
      message: `Lote ${batch.batchNumber} devolvido para ${targetSectorCode} com sucesso.`,
      batch: result.updatedBatch,
      movement: result.movement,
    });
  } catch (err: any) {
    console.error("Erro ao devolver lote:", err);
    return res.status(500).json({ error: "Erro interno ao processar devolução." });
  }
});

// -----------------------------------------------------------------------------
// 6. GET /api/production/batches/:batchId/history
// Histórico completo de rastreabilidade e assinaturas daquele lote
// -----------------------------------------------------------------------------
productionRouter.get("/batches/:batchId/history", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { batchId } = req.params;

    const resolvedBatch = await resolveOpBatchByIdentifier(batchId);
    if (!resolvedBatch) {
      return res.status(404).json({ error: "Lote não encontrado." });
    }

    const batch = await prisma.opBatch.findUnique({
      where: { id: resolvedBatch.id },
      include: {
        currentSector: true,
        assignedOperator: { select: { id: true, name: true, role: true, avatarUrl: true } },
        productionOrder: {
          include: {
            customer: true,
            batches: {
              select: {
                id: true,
                batchNumber: true,
                subdivisionCode: true,
                parentBatchId: true,
                createdAt: true,
              },
            },
          },
        },
        movements: {
          orderBy: { createdAt: "asc" },
          include: {
            fromSector: true,
            toSector: true,
            operator: { select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true } },
          },
        },
      },
    });

    if (!batch) {
      return res.status(404).json({ error: "Lote não encontrado." });
    }

    const user = req.user!;
    if (
      user.role === "GESTOR" &&
      batch.currentSector?.code &&
      !canUserAccessSector(user, batch.currentSector.code)
    ) {
      return res.status(403).json({
        error: `Acesso negado: Você não possui permissão para consultar o histórico de lotes posicionados no setor '${batch.currentSector.code}'.`,
      });
    }

    const canonical = getCanonicalDisplayForBatch(
      batch.productionOrder.opNumber,
      batch.id,
      batch.productionOrder.batches || []
    );

    const enrichedMovements = (batch.movements || []).map((m) => ({
      ...m,
      parsedDetails: parseMovementNotes(m.notes, {
        fromSectorCode: m.fromSector?.code,
        toSectorCode: m.toSector?.code,
        movementType: m.movementType,
        reworkDefectType: m.reworkDefectType,
        reworkQuantity: m.reworkQuantity,
      }),
    }));

    return res.json({
      batchId: batch.id,
      batchNumber: canonical?.batchNumber || batch.batchNumber,
      subdivisionCode: canonical?.subdivisionCode || batch.subdivisionCode,
      quantity: batch.quantity,
      currentSector: batch.currentSector,
      assignedOperator: batch.assignedOperator || null,
      status: batch.batchStatus,
      isUnderRework: batch.isUnderRework,
      reworkReason: batch.reworkReason,
      opNumber: batch.productionOrder.opNumber,
      customerName: batch.productionOrder.customer.companyName,
      movements: enrichedMovements,
    });
  } catch (err: any) {
    console.error("Erro ao consultar histórico do lote:", err);
    return res.status(500).json({ error: "Erro interno ao consultar histórico." });
  }
});
