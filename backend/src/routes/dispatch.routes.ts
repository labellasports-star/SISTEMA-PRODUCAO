import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, AuthenticatedRequest } from "../middleware/auth.js";
import { verifyPin, generateDigitalSignature } from "../utils/security.js";
import { canUserAccessAnySector, canUserAccessSector, isRestrictedGestor } from "../utils/sectorAccess.js";
import { logAudit } from "../utils/audit.js";
import { emitOpTrackingUpdate } from "../utils/trackingEvents.js";
import { getCanonicalDisplayForBatch, resolveOpBatchByIdentifier } from "../utils/batchNumbering.js";
import { resolveBatchSizeGridForOperation } from "../utils/batchComposition.js";
import {
  parseCalendarDateToUtcNoon,
  toCalendarDateString,
  formatCalendarDateBR,
  formatTimestampBR,
} from "../utils/dateUtils.js";
import { generateXlsxBuffer } from "../utils/xlsxGenerator.js";
import { io } from "../server.js";

export const dispatchRouter = Router();

dispatchRouter.use(authenticateToken);

// Função auxiliar para geração atômica de número de Romaneio: RE-YYYY-00001
export async function generateNextManifestNumber(): Promise<string> {
  const currentYear = new Date().getFullYear();
  const prefix = `RE-${currentYear}-`;

  const allManifests = await prisma.dispatchManifest.findMany({
    where: { manifestNumber: { startsWith: prefix } },
    select: { manifestNumber: true },
  });

  let maxSequence = 0;
  for (const m of allManifests) {
    if (m.manifestNumber) {
      const parts = m.manifestNumber.split("-");
      if (parts.length === 3) {
        const parsed = parseInt(parts[2], 10);
        if (!isNaN(parsed) && parsed > maxSequence) {
          maxSequence = parsed;
        }
      }
    }
  }

  let nextSequence = maxSequence + 1;
  let candidate = `${prefix}${nextSequence.toString().padStart(5, "0")}`;

  while (await prisma.dispatchManifest.findUnique({ where: { manifestNumber: candidate } })) {
    nextSequence++;
    candidate = `${prefix}${nextSequence.toString().padStart(5, "0")}`;
  }

  return candidate;
}

const dispatchBatchSchema = z.object({
  sewingPartnerId: z.string().uuid("ID da oficina de costura inválido."),
  expectedReturnDate: z.string().min(1, "Data prevista de retorno é obrigatória."),
  sizeGridBreakdown: z.record(z.string(), z.number().int().min(0)).optional(),
  pin: z.string().min(4, "PIN de 4 a 6 dígitos é obrigatório."),
  notes: z.string().optional(),
});

// -----------------------------------------------------------------------------
// 1. POST /api/production/batches/:batchId/dispatch
// Despacho de lote do Setor 11 (DESPACHE_OFICINA) para Setor 12 (COSTURA)
// -----------------------------------------------------------------------------
dispatchRouter.post("/batches/:batchId/dispatch", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { batchId } = req.params;
    const user = req.user!;
    const parseResult = dispatchBatchSchema.safeParse(req.body);

    if (!parseResult.success) {
      return res.status(400).json({
        error: "Dados de despache inválidos.",
        details: parseResult.error.flatten().fieldErrors,
      });
    }

    const { sewingPartnerId, expectedReturnDate, sizeGridBreakdown: rawSizeGrid, pin, notes } = parseResult.data;

    // 1. Consulta do lote (incluindo itens e lotes da OP para resolução automática da grade real)
    const batch = await prisma.opBatch.findUnique({
      where: { id: batchId },
      include: {
        currentSector: true,
        productionOrder: {
          include: {
            customer: true,
            batches: { select: { id: true, quantity: true } },
            quotation: {
              include: {
                items: { orderBy: { createdAt: "asc" } },
              },
            },
          },
        },
      },
    });

    if (!batch) {
      return res.status(404).json({ error: "Lote de produção não encontrado." });
    }

    const currentSectorCode = batch.currentSector.code;
    const isDespacheSector =
      currentSectorCode === "DESPACHE_OFICINA" ||
      batch.currentSector.sequenceOrder === 11;

    if (!isDespacheSector) {
      return res.status(400).json({
        error: `Despache para oficina permitido apenas no setor 'Despache para Oficina' (Setor 11). O lote encontra-se em '${currentSectorCode}'.`,
      });
    }

    // 2. RBAC estrito: Apenas operadores do setor de Despache, GESTOR autorizado ou ADMIN
    if (user.role !== "ADMIN" && user.role !== "GESTOR" && user.role !== "OPERADOR") {
      return res.status(403).json({
        error: `Acesso negado: O perfil '${user.role}' não possui permissão para despachar lotes de produção.`,
      });
    }
    if (!canUserAccessSector(user, "DESPACHE_OFICINA")) {
      return res.status(403).json({
        error: `Acesso negado: Você não possui permissão para realizar despaches no setor 'Despache para Oficina'.`,
      });
    }

    // 3. Validação do PIN de assinatura digital do operador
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

    // 4. Validação da Oficina de Costura
    const partner = await prisma.sewingPartner.findUnique({
      where: { id: sewingPartnerId },
    });

    if (!partner || !partner.isActive) {
      return res.status(400).json({
        error: "Oficina de costura não encontrada ou inativa no sistema.",
      });
    }

    // 5. Validação da Data Prevista de Retorno (calendário em America/Sao_Paulo, >= hoje)
    const returnDate = parseCalendarDateToUtcNoon(expectedReturnDate);
    const todaySaoPaulo = toCalendarDateString(new Date(Date.now() - 3 * 3600 * 1000));
    const returnYmd = toCalendarDateString(returnDate);
    if (!returnDate || !returnYmd || returnYmd < todaySaoPaulo) {
      return res.status(400).json({
        error: "O prazo acordado de retorno deve ser uma data igual ou posterior a hoje.",
      });
    }

    // 6. Resolução e validação das quantidades por tamanho/peça (coerência com o lote)
    let sizeGridBreakdown: Record<string, number> = {};
    const resolvedOpGrid = resolveBatchSizeGridForOperation(
      batch,
      batch.productionOrder.batches || [],
      batch.productionOrder.quotation?.items || []
    );
    if (rawSizeGrid && Object.keys(rawSizeGrid).length > 0) {
      for (const [sz, qty] of Object.entries(rawSizeGrid)) {
        const cleanSz = String(sz).trim();
        if (cleanSz && Number(qty) > 0) {
          sizeGridBreakdown[cleanSz] = (sizeGridBreakdown[cleanSz] || 0) + Number(qty);
        }
      }
    } else if (resolvedOpGrid.status !== "INCOMPLETE" && Object.keys(resolvedOpGrid.sizeGrid).length > 0) {
      sizeGridBreakdown = resolvedOpGrid.sizeGrid;
    }

    const totalGrid = Object.values(sizeGridBreakdown).reduce((sum, qty) => sum + qty, 0);
    if (totalGrid !== batch.quantity) {
      return res.status(400).json({
        error: `A soma das quantidades da grade (${totalGrid} peças) diverge da quantidade total do lote (${batch.quantity} peças).`,
      });
    }

    // Snapshot exato das peças enviadas neste lote para preservar reimpressões do romaneio
    const sentItemsSnapshot =
      resolvedOpGrid.items && resolvedOpGrid.items.length > 0
        ? resolvedOpGrid.items.map((it: any) => ({
            description: [
              it.productModel || batch.productionOrder.productType,
              it.colorName || null,
              it.artworkCode || null,
              it.size && it.size !== "UNICO" ? `Tam. ${it.size}` : null,
              it.customName || it.customNumber
                ? `${it.customName || ""}${it.customNumber ? ` #${it.customNumber}` : ""}`.trim()
                : null,
            ]
              .filter(Boolean)
              .join(" · "),
            productModel: it.productModel || batch.productionOrder.productType,
            colorName: it.colorName || null,
            artworkCode: it.artworkCode || null,
            fabric: it.fabric || null,
            collar: it.collar || null,
            printPosition: it.printPosition || null,
            gender: it.gender || null,
            size: it.size || "UNICO",
            quantity: Number(it.quantity || 0),
            customName: it.customName || null,
            customNumber: it.customNumber || null,
            isLegacyGridOnly: false,
          }))
        : Object.entries(sizeGridBreakdown).map(([sz, qty]) => ({
            description: `${batch.productionOrder.productType}${sz !== "UNICO" ? ` · Tam. ${sz}` : ""}`,
            productModel: batch.productionOrder.productType,
            colorName: null,
            artworkCode: null,
            fabric: null,
            collar: null,
            printPosition: null,
            gender: null,
            size: sz,
            quantity: qty,
            customName: null,
            customNumber: null,
            isLegacyGridOnly: true,
          }));

    // 7. Determinação do Setor de Destino (Setor 12: COSTURA)
    const nextSector = await prisma.sector.findUnique({
      where: { code: "COSTURA" },
    });

    if (!nextSector) {
      return res.status(500).json({ error: "Setor de destino (Costura) não configurado no sistema." });
    }

    // 8. Geração do número de Romaneio atômico
    const manifestNumber = await generateNextManifestNumber();

    // 9. Assinatura Digital HMAC-SHA-256
    const nowIso = new Date().toISOString();
    const signatureHash = generateDigitalSignature({
      batchId: batch.id,
      operatorId: user.id,
      fromSectorId: batch.currentSectorId,
      toSectorId: nextSector.id,
      timestamp: nowIso,
    });

    // 10. Payload estruturado para QR Code com identificador estável (manifestNumber) e URL direta do PCP
    const qrPayload = JSON.stringify({
      url: `/?romaneio=${encodeURIComponent(manifestNumber)}`,
      manifestNumber,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      opNumber: batch.productionOrder.opNumber,
      customerName: batch.productionOrder.customer?.companyName || "Cliente",
      partnerName: partner.name,
      totalQuantity: batch.quantity,
      expectedReturnDate: returnYmd,
      signatureHash: signatureHash.substring(0, 16),
      issuedAt: nowIso,
    });

    // 11. Transação segura atômica
    const result = await prisma.$transaction(async (tx) => {
      // Criação do Romaneio de Envio com snapshot das peças enviadas
      const manifest = await tx.dispatchManifest.create({
        data: {
          manifestNumber,
          opBatchId: batch.id,
          productionOrderId: batch.productionOrderId,
          sewingPartnerId: partner.id,
          totalQuantity: batch.quantity,
          sizeGridBreakdown: JSON.stringify(sizeGridBreakdown),
          sentItemsSnapshotJson: JSON.stringify(sentItemsSnapshot),
          expectedReturnDate: returnDate,
          createdById: user.id,
          digitalSignatureHash: signatureHash,
          qrPayload,
          notes: notes || null,
        },
        include: {
          sewingPartner: true,
          createdBy: { select: { id: true, name: true, role: true } },
          productionOrder: { include: { customer: true } },
        },
      });

      // Registro de movimentação física com assinatura HMAC
      const movement = await tx.opMovement.create({
        data: {
          opBatchId: batch.id,
          fromSectorId: batch.currentSectorId,
          toSectorId: nextSector.id,
          operatorId: user.id,
          movementType: "FORWARD",
          receivedAt: batch.updatedAt,
          startedAt: batch.updatedAt,
          finishedAt: new Date(),
          digitalSignatureHash: signatureHash,
          signerPinVerified: true,
          notes: JSON.stringify({
            manifestNumber,
            sewingPartner: partner.name,
            expectedReturnDate: returnDate.toISOString(),
            sizeGrid: sizeGridBreakdown,
            notes: notes || null,
          }),
        },
        include: {
          fromSector: true,
          toSector: true,
          operator: { select: { id: true, name: true, role: true } },
        },
      });

      // Atualização do lote para o Setor 12 (Costura)
      const updatedBatch = await tx.opBatch.update({
        where: { id: batch.id },
        data: {
          currentSectorId: nextSector.id,
          batchStatus: "WAITING",
          assignedOperatorId: null,
          isUnderRework: false,
          reworkReason: null,
        },
        include: {
          currentSector: true,
          productionOrder: true,
        },
      });

      // Sincronizar registro de remessa legado SewingDispatch
      await tx.sewingDispatch.create({
        data: {
          dispatchNumber: manifestNumber.replace("RE-", "REM-"),
          opBatchId: batch.id,
          sewingPartnerId: partner.id,
          quantitySent: batch.quantity,
          expectedReturnDate: returnDate,
          pricePerPiece: partner.basePricePerPc,
          totalPrice: partner.basePricePerPc * batch.quantity,
          status: "SENT",
          notes: notes || null,
        },
      });

      return { manifest, movement, updatedBatch };
    });

    // 12. Auditoria append-only
    await logAudit({
      userId: user.id,
      action: "BATCH_DISPATCHED_TO_SEWING",
      entityName: "DispatchManifest",
      entityId: result.manifest.id,
      newValues: {
        manifestNumber: result.manifest.manifestNumber,
        batchNumber: batch.batchNumber,
        partnerName: partner.name,
        totalQuantity: batch.quantity,
        expectedReturnDate: returnDate.toISOString(),
        signatureHash,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    // 13. Notificação via Socket.io para origem (Setor 11), destino (Setor 12) e gestão
    const dispatchEventPayload = {
      manifestNumber: result.manifest.manifestNumber,
      opId: batch.productionOrderId,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      opNumber: batch.productionOrder.opNumber,
      fromSectorCode: "DESPACHE_OFICINA",
      toSectorCode: "COSTURA",
      partnerName: partner.name,
      totalQuantity: batch.quantity,
      dispatchedBy: user.name,
    };

    const dispatchEmitter = io
      .to("sector_DESPACHE_OFICINA")
      .to("sector_COSTURA")
      .to("sector_ADMIN")
      .to("sector_GESTAO");

    dispatchEmitter.emit("batch_dispatched", dispatchEventPayload);
    dispatchEmitter.emit("batch_moved", dispatchEventPayload);

    emitOpTrackingUpdate(io, {
      opId: batch.productionOrderId,
      opNumber: batch.productionOrder.opNumber,
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      eventType: "BATCH_DISPATCHED",
      fromSectorCode: "DESPACHE_OFICINA",
      toSectorCode: "COSTURA",
      batchStatus: "WAITING",
    });

    return res.status(201).json({
      message: `Lote ${batch.batchNumber} despachado com sucesso para ${partner.name}! Romaneio ${result.manifest.manifestNumber} gerado.`,
      manifest: result.manifest,
      batch: result.updatedBatch,
      movement: result.movement,
    });
  } catch (err: any) {
    console.error("Erro ao processar despache para oficina:", err);
    return res.status(500).json({ error: "Erro interno ao processar despache para oficina." });
  }
});

// -----------------------------------------------------------------------------
// 2. GET /api/production/dispatch/manifests/:id
// Consulta de Romaneio por ID ou número estável (ex: RE-2026-00001) para QR Code
// -----------------------------------------------------------------------------
dispatchRouter.get("/dispatch/manifests/:id", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const user = req.user!;
    if (user.role === "OPERADOR" && !canUserAccessAnySector(user, ["DESPACHE_OFICINA", "COSTURA"])) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui permissão para consultar romaneios de envio.",
      });
    }
    if (user.role === "GESTOR" && isRestrictedGestor(user) && !canUserAccessAnySector(user, ["DESPACHE_OFICINA", "COSTURA"])) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui vínculo com os setores de Despache ou Costura para consultar romaneios de envio.",
      });
    }
    if (!["ADMIN", "GESTOR", "OPERADOR"].includes(user.role)) {
      return res.status(403).json({
        error: "Acesso negado: Perfil sem permissão para consultar romaneios de oficina.",
      });
    }

    const manifest = await prisma.dispatchManifest.findFirst({
      where: {
        OR: [{ id }, { manifestNumber: id }],
      },
      include: {
        sewingPartner: true,
        createdBy: { select: { id: true, name: true, role: true, email: true } },
        lastReprintBy: { select: { id: true, name: true, role: true } },
        receipts: {
          include: {
            items: true,
            operator: { select: { id: true, name: true, role: true } },
          },
          orderBy: { receiptNumber: "asc" },
        },
        opBatch: {
          include: {
            currentSector: true,
          },
        },
        productionOrder: {
          include: {
            customer: true,
            quotation: { select: { quotationNumber: true, teamName: true } },
          },
        },
      },
    });

    if (!manifest) {
      return res.status(404).json({ error: "Romaneio de envio não encontrado." });
    }

    return res.json(manifest);
  } catch (err: any) {
    console.error("Erro ao consultar romaneio:", err);
    return res.status(500).json({ error: "Erro consultar romaneio." });
  }
});

// -----------------------------------------------------------------------------
// 2.1 RELATÓRIO DE ENVIOS PARA OFICINAS, FECHAMENTO DE PERÍODO E EXPORTAÇÃO XLSX
// -----------------------------------------------------------------------------

function hasDispatchReportAccess(user: AuthenticatedRequest["user"]): boolean {
  if (!user) return false;
  if (!["ADMIN", "GESTOR", "OPERADOR"].includes(user.role)) return false;
  if (user.role === "OPERADOR" || (user.role === "GESTOR" && isRestrictedGestor(user))) {
    return canUserAccessAnySector(user, ["DESPACHE_OFICINA", "COSTURA"]);
  }
  return true;
}

async function buildDispatchReportData(options?: {
  sewingPartnerId?: string;
  afterDate?: Date | null;
  beforeOrAtDate?: Date | null;
}) {
  const where: any = {};
  if (options?.sewingPartnerId) {
    where.sewingPartnerId = options.sewingPartnerId;
  }
  if (options?.beforeOrAtDate) {
    where.createdAt = { lte: options.beforeOrAtDate };
  }
  if (options?.afterDate) {
    where.OR = [
      { createdAt: { gt: options.afterDate } },
      { isReceiptClosed: false },
      {
        receipts: {
          some: {
            receivedAt: {
              gt: options.afterDate,
              ...(options.beforeOrAtDate ? { lte: options.beforeOrAtDate } : {}),
            },
          },
        },
      },
    ];
  }

  const manifests = await prisma.dispatchManifest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      sewingPartner: true,
      opBatch: true,
      productionOrder: true,
      receipts: {
        orderBy: { receivedAt: "asc" },
        include: {
          items: true,
          operator: { select: { name: true } },
        },
      },
    },
  });

  const items: any[] = [];
  const summaryRows: any[][] = [];
  const partialRows: any[][] = [];

  for (const m of manifests) {
    let sentDesc = m.productionOrder?.productType || "Peças";
    if ((m as any).sentItemsSnapshotJson) {
      try {
        const snap = JSON.parse((m as any).sentItemsSnapshotJson);
        if (Array.isArray(snap) && snap.length > 0) {
          sentDesc = snap
            .map((it: any) => `${it.quantity}x ${it.description || it.productModel}`)
            .join(" | ");
        }
      } catch {}
    } else {
      try {
        const grid = JSON.parse(m.sizeGridBreakdown || "{}");
        const parts = Object.entries(grid).map(([sz, q]) => `${sz}:${q}`);
        if (parts.length > 0) sentDesc = `${sentDesc} (${parts.join(", ")})`;
      } catch {}
    }

    const effectiveReceipts = options?.beforeOrAtDate
      ? m.receipts.filter((r) => new Date(r.receivedAt) <= options.beforeOrAtDate!)
      : m.receipts;

    const okSum = effectiveReceipts.reduce((s, r) => s + Number(r.totalReceivedOk || 0), 0);
    const missingSum = effectiveReceipts.reduce((s, r) => s + Number(r.totalMissing || 0), 0);
    const damagedSum = effectiveReceipts.reduce((s, r) => s + Number(r.totalDamaged || 0), 0);
    const pendingBalance = Math.max(0, Number(m.totalQuantity || 0) - (okSum + missingSum + damagedSum));
    const latestReceipt = effectiveReceipts.length > 0 ? effectiveReceipts[effectiveReceipts.length - 1] : null;
    const lastReturnDate = latestReceipt ? formatTimestampBR(latestReceipt.receivedAt) : "";
    const isCarryOver = Boolean(options?.afterDate && new Date(m.createdAt) <= options.afterDate);
    const noteWithCarryOver = isCarryOver
      ? [m.notes, "[Remessa de período anterior: saldo pendente / devolução]"].filter(Boolean).join(" ")
      : m.notes || "";

    const sentDateFormatted = formatTimestampBR(m.createdAt);
    const expectedReturnFormatted = formatCalendarDateBR(m.expectedReturnDate, "");

    items.push({
      manifestId: m.id,
      manifestNumber: m.manifestNumber,
      opNumber: m.productionOrder?.opNumber || "",
      subdivisionCode: m.opBatch?.subdivisionCode || m.opBatch?.batchNumber || "",
      sewingPartnerId: m.sewingPartnerId,
      sewingPartnerName: m.sewingPartner?.name || "",
      sentAt: m.createdAt,
      sentAtFormatted: sentDateFormatted,
      expectedReturnDate: m.expectedReturnDate,
      expectedReturnFormatted,
      realReturnAt: latestReceipt?.receivedAt || null,
      realReturnFormatted: lastReturnDate,
      sentDescription: sentDesc,
      totalQuantity: Number(m.totalQuantity || 0),
      okSum,
      missingSum,
      damagedSum,
      pendingBalance,
      receiptStatus: m.receiptStatus || "PENDING",
      isCarryOver,
      notes: noteWithCarryOver,
    });

    summaryRows.push([
      m.productionOrder?.opNumber || "",
      m.opBatch?.subdivisionCode || m.opBatch?.batchNumber || "",
      m.manifestNumber,
      m.sewingPartner?.name || "",
      sentDateFormatted,
      expectedReturnFormatted,
      lastReturnDate,
      sentDesc,
      Number(m.totalQuantity || 0),
      okSum,
      missingSum,
      damagedSum,
      pendingBalance,
      m.receiptStatus || "PENDING",
      noteWithCarryOver,
    ]);

    for (const r of effectiveReceipts) {
      const sizeDetail = (r.items || [])
        .map((it) => `${it.size}: OK ${it.quantityReceivedOk}/Falt ${it.quantityMissing}/Danif ${it.quantityDamaged}`)
        .join(" | ");
      partialRows.push([
        m.productionOrder?.opNumber || "",
        m.opBatch?.subdivisionCode || m.opBatch?.batchNumber || "",
        m.manifestNumber,
        m.sewingPartner?.name || "",
        `#${r.receiptNumber}`,
        formatTimestampBR(r.receivedAt),
        r.operator?.name || "",
        Number(r.totalReceivedOk || 0),
        Number(r.totalMissing || 0),
        Number(r.totalDamaged || 0),
        sizeDetail,
        r.notes || "",
      ]);
    }
  }

  return { items, summaryRows, partialRows };
}

dispatchRouter.get("/dispatch/report", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    if (!hasDispatchReportAccess(user)) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui vínculo com Despache ou Costura para visualizar este relatório.",
      });
    }

    const sewingPartnerId = typeof req.query.sewingPartnerId === "string" ? req.query.sewingPartnerId : undefined;
    const closingId = typeof req.query.closingId === "string" ? req.query.closingId : undefined;

    const closedReports = await prisma.dispatchReportClosing.findMany({
      where: { reportType: "OFICINAS_DESPACHE" },
      orderBy: { closedAt: "desc" },
      select: {
        id: true,
        periodStartAt: true,
        closedAt: true,
        closedByName: true,
        totalManifests: true,
        totalPieces: true,
        notes: true,
      },
    });

    if (closingId) {
      const target = await prisma.dispatchReportClosing.findUnique({ where: { id: closingId } });
      if (!target) {
        return res.status(404).json({ error: "Relatório fechado não encontrado." });
      }
      if (target.reportType !== "OFICINAS_DESPACHE") {
        return res.status(403).json({
          error: "Acesso negado: Este fechamento pertence a outro tipo de relatório e não pode ser consultado por esta rota.",
        });
      }
      let snap: any = { items: [], summaryRows: [], partialRows: [] };
      try {
        snap = JSON.parse(target.snapshotJson || "{}");
      } catch {}
      const filteredItems = sewingPartnerId
        ? (snap.items || []).filter((it: any) => it.sewingPartnerId === sewingPartnerId)
        : snap.items || [];
      return res.json({
        activePeriodStart: target.periodStartAt,
        viewingClosing: {
          id: target.id,
          closedAt: target.closedAt,
          closedByName: target.closedByName,
          totalManifests: target.totalManifests,
          totalPieces: target.totalPieces,
          notes: target.notes,
        },
        items: filteredItems,
        closedReports,
      });
    }

    const latestClosing = closedReports[0] || null;
    const { items } = await buildDispatchReportData({
      sewingPartnerId,
      afterDate: latestClosing?.closedAt || null,
    });

    return res.json({
      activePeriodStart: latestClosing?.closedAt || null,
      viewingClosing: null,
      items,
      closedReports,
    });
  } catch (err: any) {
    console.error("Erro ao consultar relatório de envios para oficinas:", err);
    return res.status(500).json({ error: "Erro interno ao consultar relatório de oficinas." });
  }
});

dispatchRouter.post("/dispatch/report/close", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    if (!hasDispatchReportAccess(user)) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui permissão para fechar o relatório de oficinas.",
      });
    }

    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() || null : null;
    const latestClosing = await prisma.dispatchReportClosing.findFirst({
      where: { reportType: "OFICINAS_DESPACHE" },
      orderBy: { closedAt: "desc" },
    });

    const now = new Date();
    const { items, summaryRows, partialRows } = await buildDispatchReportData({
      afterDate: latestClosing?.closedAt || null,
      beforeOrAtDate: now,
    });

    const totalPieces = items
      .filter((it) => !it.isCarryOver)
      .reduce((sum, it) => sum + Number(it.totalQuantity || 0), 0);

    const closing = await prisma.dispatchReportClosing.create({
      data: {
        reportType: "OFICINAS_DESPACHE",
        periodStartAt: latestClosing?.closedAt || null,
        closedAt: now,
        closedById: user.id,
        closedByName: user.name,
        totalManifests: items.length,
        totalPieces,
        notes,
        snapshotJson: JSON.stringify({ items, summaryRows, partialRows }),
      },
    });

    await logAudit({
      userId: user.id,
      action: "DISPATCH_REPORT_CLOSED",
      entityName: "DispatchReportClosing",
      entityId: closing.id,
      newValues: {
        totalManifests: closing.totalManifests,
        totalPieces: closing.totalPieces,
        closedAt: closing.closedAt,
        notes,
      },
    });

    return res.status(201).json({
      message: `Relatório fechado com sucesso (${closing.totalManifests} remessa(s), ${closing.totalPieces} peça(s)). A visualização atual agora exibirá apenas novos envios após ${now.toLocaleString("pt-BR")}.`,
      closing: {
        id: closing.id,
        periodStartAt: closing.periodStartAt,
        closedAt: closing.closedAt,
        closedByName: closing.closedByName,
        totalManifests: closing.totalManifests,
        totalPieces: closing.totalPieces,
        notes: closing.notes,
      },
      activePeriodStart: closing.closedAt,
    });
  } catch (err: any) {
    console.error("Erro ao fechar relatório de oficinas:", err);
    return res.status(500).json({ error: "Erro interno ao fechar relatório de oficinas." });
  }
});

dispatchRouter.get("/dispatch/export-xlsx", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    if (!hasDispatchReportAccess(user)) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui vínculo com Despache ou Costura para exportar esta planilha.",
      });
    }

    const sewingPartnerId = typeof req.query.sewingPartnerId === "string" ? req.query.sewingPartnerId : undefined;
    const closingId = typeof req.query.closingId === "string" ? req.query.closingId : undefined;

    let summaryRows: any[][] = [];
    let partialRows: any[][] = [];

    if (closingId) {
      const target = await prisma.dispatchReportClosing.findUnique({ where: { id: closingId } });
      if (!target) {
        return res.status(404).json({ error: "Relatório fechado não encontrado." });
      }
      if (target.reportType !== "OFICINAS_DESPACHE") {
        return res.status(403).json({
          error: "Acesso negado: Este fechamento pertence a outro tipo de relatório e não pode ser exportado por esta rota.",
        });
      }
      const snap = JSON.parse(target.snapshotJson || "{}");
      summaryRows = Array.isArray(snap.summaryRows) ? snap.summaryRows : [];
      partialRows = Array.isArray(snap.partialRows) ? snap.partialRows : [];
      if (sewingPartnerId && Array.isArray(snap.items)) {
        const allowedManifests = new Set(
          snap.items.filter((it: any) => it.sewingPartnerId === sewingPartnerId).map((it: any) => it.manifestNumber)
        );
        summaryRows = summaryRows.filter((row: any[]) => allowedManifests.has(row[2]));
        partialRows = partialRows.filter((row: any[]) => allowedManifests.has(row[2]));
      }
    } else {
      const latestClosing = await prisma.dispatchReportClosing.findFirst({
        where: { reportType: "OFICINAS_DESPACHE" },
        orderBy: { closedAt: "desc" },
      });
      const built = await buildDispatchReportData({
        sewingPartnerId,
        afterDate: latestClosing?.closedAt || null,
      });
      summaryRows = built.summaryRows;
      partialRows = built.partialRows;
    }

    const xlsxBuffer = generateXlsxBuffer([
      {
        name: "Envios e Resumo",
        headers: [
          "OP",
          "Lote",
          "Romaneio",
          "Oficina",
          "Data de Envio",
          "Previsão de Retorno",
          "Data Real de Devolução",
          "Peças Enviadas",
          "Qtd. Enviada",
          "Recebidas OK",
          "Faltantes",
          "Danificadas",
          "Saldo Pendente",
          "Status",
          "Observações",
        ],
        rows: summaryRows,
        colWidths: [14, 12, 16, 26, 20, 18, 20, 44, 14, 14, 12, 12, 15, 22, 28],
      },
      {
        name: "Devoluções Parciais",
        headers: [
          "OP",
          "Lote",
          "Romaneio",
          "Oficina",
          "Recebimento",
          "Data Real da Devolução",
          "Conferente",
          "Recebidas OK",
          "Faltantes",
          "Danificadas",
          "Detalhamento por Tamanho",
          "Observações",
        ],
        rows: partialRows,
        colWidths: [14, 12, 16, 26, 14, 20, 22, 14, 12, 12, 40, 28],
      },
    ]);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="oficinas-envios-devolucoes.xlsx"');
    return res.send(xlsxBuffer);
  } catch (err: any) {
    console.error("Erro ao exportar planilha XLSX de oficinas:", err);
    return res.status(500).json({ error: "Erro interno ao gerar planilha XLSX." });
  }
});

// -----------------------------------------------------------------------------
// 3. GET /api/production/dispatch/manifests/by-batch/:batchId
// Consulta do Romaneio de Envio ativo pelo ID do lote
// -----------------------------------------------------------------------------
dispatchRouter.get("/dispatch/manifests/by-batch/:batchId", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { batchId } = req.params;
    const user = req.user!;
    if (user.role === "GESTOR" && isRestrictedGestor(user) && !canUserAccessAnySector(user, ["DESPACHE_OFICINA", "COSTURA"])) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui vínculo com os setores de Despache ou Costura para consultar romaneios de envio.",
      });
    }

    const resolvedBatch = await resolveOpBatchByIdentifier(batchId);
    const targetBatchId = resolvedBatch?.id || batchId;

    const manifest = await prisma.dispatchManifest.findFirst({
      where: { opBatchId: targetBatchId },
      orderBy: { createdAt: "desc" },
      include: {
        sewingPartner: true,
        createdBy: { select: { id: true, name: true, role: true } },
        lastReprintBy: { select: { id: true, name: true, role: true } },
        opBatch: {
          include: { currentSector: true },
        },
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
      },
    });

    if (!manifest) {
      return res.status(404).json({ error: "Nenhum romaneio de envio encontrado para este lote." });
    }

    const canonical =
      manifest.opBatch && manifest.productionOrder
        ? getCanonicalDisplayForBatch(
            manifest.productionOrder.opNumber,
            manifest.opBatch.id,
            manifest.productionOrder.batches
          )
        : null;

    return res.json({
      ...manifest,
      opBatch: manifest.opBatch
        ? {
            ...manifest.opBatch,
            batchNumber: canonical?.batchNumber || manifest.opBatch.batchNumber,
            subdivisionCode: canonical?.subdivisionCode || manifest.opBatch.subdivisionCode,
          }
        : manifest.opBatch,
    });
  } catch (err: any) {
    console.error("Erro ao consultar romaneio por lote:", err);
    return res.status(500).json({ error: "Erro ao buscar romaneio do lote." });
  }
});

// -----------------------------------------------------------------------------
// 4. POST /api/production/dispatch/manifests/:id/reprint
// Reimpressão com registro em AuditLog e preservação do número original
// -----------------------------------------------------------------------------
const reprintSchema = z.object({
  reason: z.string().optional(),
});

dispatchRouter.post("/dispatch/manifests/:id/reprint", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const user = req.user!;
    const parseResult = reprintSchema.safeParse(req.body);
    const reason = parseResult.success && parseResult.data.reason ? parseResult.data.reason : "Reimpressão solicitada";

    // RBAC: Despache, Costura, Gestor autorizado ou Admin
    if (user.role === "GESTOR" && isRestrictedGestor(user)) {
      if (!canUserAccessAnySector(user, ["DESPACHE_OFICINA", "COSTURA"])) {
        return res.status(403).json({
          error: "Acesso negado: Você não possui vínculo com os setores de Despache ou Costura para reimprimir romaneios de envio.",
        });
      }
    } else if (user.role !== "ADMIN" && user.role !== "GESTOR") {
      const isDespacheOp =
        user.role === "OPERADOR" &&
        (user.sectorCode === "DESPACHE_OFICINA" || user.sectorCode === "COSTURA");
      if (!isDespacheOp) {
        return res.status(403).json({
          error: "Acesso negado: Você não possui permissão para reimprimir romaneios de envio.",
        });
      }
    }

    const manifest = await prisma.dispatchManifest.findUnique({
      where: { id },
    });

    if (!manifest) {
      return res.status(404).json({ error: "Romaneio de envio não encontrado." });
    }

    const updated = await prisma.dispatchManifest.update({
      where: { id },
      data: {
        reprintCount: manifest.reprintCount + 1,
        lastReprintAt: new Date(),
        lastReprintById: user.id,
      },
      include: {
        sewingPartner: true,
        createdBy: { select: { id: true, name: true } },
        lastReprintBy: { select: { id: true, name: true } },
        productionOrder: { include: { customer: true } },
      },
    });

    await logAudit({
      userId: user.id,
      action: "MANIFEST_REPRINTED",
      entityName: "DispatchManifest",
      entityId: manifest.id,
      oldValues: { reprintCount: manifest.reprintCount },
      newValues: {
        manifestNumber: manifest.manifestNumber,
        reprintCount: updated.reprintCount,
        reason,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    return res.json({
      message: `Reimpressão do Romaneio ${manifest.manifestNumber} registrada com sucesso. Total de reimpressões: ${updated.reprintCount}.`,
      manifest: updated,
    });
  } catch (err: any) {
    console.error("Erro ao registrar reimpressão do romaneio:", err);
    return res.status(500).json({ error: "Erro interno ao processar reimpressão." });
  }
});

// -----------------------------------------------------------------------------
// 5. GET /api/production/dispatch/manifests/:id/qr-code
// Obtenção do payload de QR Code para renderização no cliente
// -----------------------------------------------------------------------------
dispatchRouter.get("/dispatch/manifests/:id/qr-code", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const user = req.user!;
    if (user.role === "GESTOR" && isRestrictedGestor(user) && !canUserAccessAnySector(user, ["DESPACHE_OFICINA", "COSTURA"])) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui vínculo com os setores de Despache ou Costura para consultar QR Code de romaneios.",
      });
    }

    const manifest = await prisma.dispatchManifest.findUnique({
      where: { id },
      select: { manifestNumber: true, qrPayload: true, digitalSignatureHash: true },
    });

    if (!manifest) {
      return res.status(404).json({ error: "Romaneio de envio não encontrado." });
    }

    return res.json({
      manifestNumber: manifest.manifestNumber,
      qrPayload: manifest.qrPayload,
      digitalSignatureHash: manifest.digitalSignatureHash,
    });
  } catch (err: any) {
    console.error("Erro ao consultar QR Code do romaneio:", err);
    return res.status(500).json({ error: "Erro ao gerar dados de QR Code." });
  }
});
