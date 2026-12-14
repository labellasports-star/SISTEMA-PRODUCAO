import { Router, Response } from "express";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import {
  canGestorAccessProductionOrder,
  canUserAccessSector,
  getAllowedNormalizedSectorCodes,
  getOpPrintEligibility,
  isBatchInAuthorizedSector,
  isRestrictedGestor,
  normalizeSectorCode,
} from "../utils/sectorAccess.js";
import { applyCanonicalBatchNumberingInMemory } from "../utils/batchNumbering.js";

export const dashboardRouter = Router();

const FULL_ROUTE_SEQUENCES = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const NO_INFESTO_ROUTE_SEQUENCES = [4, 5, 6, 7, 9, 10, 11, 12, 13, 14];

function computeOrderRouteProgress(order: {
  status?: string;
  totalQuantityOrdered: number;
  totalQuantityDelivered?: number;
  batches?: Array<{
    quantity: number;
    batchStatus: string;
    isUnderRework?: boolean;
    skipInfesto?: boolean;
    currentSector?: { sequenceOrder?: number | null; code?: string | null } | null;
  }>;
}): { percentDone: number; percentDelivered: number } {
  const batches = Array.isArray(order.batches) ? order.batches : [];
  const totalQty =
    batches.reduce((sum, b) => sum + Number(b.quantity || 0), 0) ||
    Number(order.totalQuantityOrdered || 0);

  if (totalQty <= 0) {
    return { percentDone: 0, percentDelivered: 0 };
  }

  const deliveredQty = batches
    .filter((b) => b.batchStatus === "DELIVERED" && !b.isUnderRework)
    .reduce((sum, b) => sum + Number(b.quantity || 0), 0);

  const effectiveDeliveredQty =
    deliveredQty > 0 ? deliveredQty : Number(order.totalQuantityDelivered || 0);
  const percentDelivered = Math.min(100, Math.round((effectiveDeliveredQty / totalQty) * 100));

  if (order.status === "COMPLETED" && batches.every((b) => b.batchStatus === "DELIVERED" && !b.isUnderRework)) {
    return { percentDone: 100, percentDelivered: 100 };
  }

  let weightedProgressSum = 0;
  for (const batch of batches) {
    const qty = Number(batch.quantity || 0);
    if (qty <= 0) continue;

    const route = batch.skipInfesto ? NO_INFESTO_ROUTE_SEQUENCES : FULL_ROUTE_SEQUENCES;
    const totalSteps = route.length;

    if (batch.batchStatus === "DELIVERED" && !batch.isUnderRework) {
      weightedProgressSum += qty * 1;
      continue;
    }

    const seq = Number(batch.currentSector?.sequenceOrder ?? 4);
    let idx = route.indexOf(seq);
    if (idx < 0) {
      idx = route.findIndex((s) => s >= seq);
      if (idx < 0) idx = totalSteps - 1;
    }

    let completedSteps = Math.max(0, idx);
    if (batch.isUnderRework) {
      completedSteps = Math.max(0, completedSteps - 1);
    }

    weightedProgressSum += qty * (completedSteps / totalSteps);
  }

  const percentDone = Math.min(100, Math.max(0, Math.round((weightedProgressSum / totalQty) * 100)));
  return { percentDone, percentDelivered };
}

// Endpoint protegido para Administrador e Gestores
dashboardRouter.use(authenticateToken);
dashboardRouter.use(requireRole("ADMIN", "GESTOR"));

interface TimelinePoint {
  key: string;
  label: string;
  ordersCompleted: number;
  piecesDelivered: number;
}

/**
 * GET /api/dashboard/overview
 * Parâmetros de query:
 *   - period: "days" | "weeks" | "months" | "years" (padrão: "days")
 *   - range: número opcional de períodos retroativos
 */
dashboardRouter.get("/overview", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const period = (req.query.period as string) || "days";
    const requestedSectorRaw =
      typeof req.query.sectorCode === "string" && req.query.sectorCode.trim()
        ? req.query.sectorCode.trim().toUpperCase()
        : null;

    // Restrição estrita por setor para Gestores vinculados (mesma regra de filas e Socket.IO)
    if (requestedSectorRaw && !canUserAccessSector(user, requestedSectorRaw)) {
      return res.status(403).json({
        error: `Acesso negado: Você não possui permissão para consultar o painel gerencial do setor '${requestedSectorRaw}'.`,
      });
    }

    const restricted = isRestrictedGestor(user);
    const allowedNormalizedCodes = requestedSectorRaw
      ? [normalizeSectorCode(requestedSectorRaw)]
      : restricted
      ? getAllowedNormalizedSectorCodes(user) || []
      : null;

    const now = new Date();

    // 1. Definir intervalo de tempo e pontos da timeline
    const timelineMap = new Map<string, TimelinePoint>();
    let startDate: Date;

    if (period === "weeks") {
      // Últimas 12 semanas
      const numWeeks = 12;
      startDate = new Date(now.getTime() - numWeeks * 7 * 24 * 60 * 60 * 1000);
      for (let i = numWeeks - 1; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 7 * 24 * 60 * 60 * 1000);
        // Ano e número aproximado da semana
        const weekNum = getWeekNumber(d);
        const key = `${d.getFullYear()}-W${String(weekNum).padStart(2, "0")}`;
        const label = `Sem ${weekNum}`;
        if (!timelineMap.has(key)) {
          timelineMap.set(key, { key, label, ordersCompleted: 0, piecesDelivered: 0 });
        }
      }
    } else if (period === "months") {
      // Últimos 12 meses
      const numMonths = 12;
      startDate = new Date(now.getFullYear(), now.getMonth() - numMonths + 1, 1);
      for (let i = numMonths - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const monthNames = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
        const label = `${monthNames[d.getMonth()]}/${String(d.getFullYear()).slice(2)}`;
        timelineMap.set(key, { key, label, ordersCompleted: 0, piecesDelivered: 0 });
      }
    } else if (period === "years") {
      // Últimos 4 anos
      const numYears = 4;
      startDate = new Date(now.getFullYear() - numYears + 1, 0, 1);
      for (let i = numYears - 1; i >= 0; i--) {
        const yr = now.getFullYear() - i;
        const key = `${yr}`;
        const label = `${yr}`;
        timelineMap.set(key, { key, label, ordersCompleted: 0, piecesDelivered: 0 });
      }
    } else {
      // "days" - Últimos 14 dias
      const numDays = 14;
      startDate = new Date(now.getTime() - (numDays - 1) * 24 * 60 * 60 * 1000);
      startDate.setHours(0, 0, 0, 0);
      for (let i = numDays - 1; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        const key = d.toISOString().slice(0, 10); // YYYY-MM-DD
        const label = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
        timelineMap.set(key, { key, label, ordersCompleted: 0, piecesDelivered: 0 });
      }
    }

    // 2. Carregar setores permitidos no escopo da consulta
    const rawSectors = await prisma.sector.findMany({
      orderBy: { sequenceOrder: "asc" },
      select: { id: true, sequenceOrder: true, code: true, name: true },
    });

    const allSectors =
      allowedNormalizedCodes === null
        ? rawSectors
        : rawSectors.filter((sec) => allowedNormalizedCodes.includes(normalizeSectorCode(sec.code)));

    const allowedSectorIdSet = new Set(allSectors.map((sec) => sec.id));

    // 3. Buscar OPs ativas e lotes em andamento (filtrados estritamente aos setores permitidos)
    const rawActiveOrders = await prisma.productionOrder.findMany({
      where:
        allowedNormalizedCodes === null
          ? { status: "ACTIVE" }
          : {
              status: "ACTIVE",
              batches: {
                some: {
                  currentSectorId: { in: Array.from(allowedSectorIdSet) },
                  batchStatus: { not: "DELIVERED" },
                },
              },
            },
      include: {
        customer: { select: { id: true, companyName: true, contactName: true, phone: true } },
        sacReviewedBy: {
          select: {
            id: true,
            name: true,
            role: true,
            sector: { select: { code: true } },
            userSectors: { select: { sector: { select: { code: true } } } },
          },
        },
        quotation: { select: { sellerId: true } },
        batches: {
          include: {
            currentSector: { select: { id: true, code: true, name: true, sequenceOrder: true } },
            reworkOriginSector: { select: { id: true, code: true, name: true } },
          },
        },
      },
      orderBy: [
        { priority: "desc" },
        { promisedDeliveryDate: "asc" },
      ],
    });

    const activeOrders = rawActiveOrders.map((order) => {
      const canonicalAll = applyCanonicalBatchNumberingInMemory(order.opNumber, order.batches);
      const scopedBatches =
        allowedNormalizedCodes === null
          ? canonicalAll
          : canonicalAll.filter((b) => allowedSectorIdSet.has(b.currentSectorId));
      return {
        ...order,
        batches: scopedBatches,
      };
    });

    // 4. Buscar OPs concluídas no período (para Gestor restrito, apenas se possuir acesso à EXPEDICAO)
    const canViewCompletedDeliveries =
      allowedNormalizedCodes === null || allowedNormalizedCodes.includes("EXPEDICAO");

    const completedOrdersInPeriod = canViewCompletedDeliveries
      ? await prisma.productionOrder.findMany({
          where: {
            status: "COMPLETED",
            updatedAt: { gte: startDate },
          },
          include: {
            customer: { select: { id: true, companyName: true } },
            deliveryManifests: {
              select: { manifestNumber: true, createdAt: true, deliveredAt: true, totalQuantity: true },
            },
          },
          orderBy: { updatedAt: "desc" },
        })
      : [];

    // Total histórico de OPs concluídas
    const totalHistoricalCompletedCount = canViewCompletedDeliveries
      ? await prisma.productionOrder.count({
          where: { status: "COMPLETED" },
        })
      : 0;

    // 4. Preencher dados da timeline com as OPs concluídas
    let totalPiecesDeliveredPeriod = 0;
    let totalLeadTimeDays = 0;
    let completedWithLeadTimeCount = 0;

    for (const order of completedOrdersInPeriod) {
      const compDate = new Date(order.updatedAt);
      let key = "";

      if (period === "weeks") {
        const weekNum = getWeekNumber(compDate);
        key = `${compDate.getFullYear()}-W${String(weekNum).padStart(2, "0")}`;
      } else if (period === "months") {
        key = `${compDate.getFullYear()}-${String(compDate.getMonth() + 1).padStart(2, "0")}`;
      } else if (period === "years") {
        key = `${compDate.getFullYear()}`;
      } else {
        key = compDate.toISOString().slice(0, 10);
      }

      const deliveredPcs = order.totalQuantityDelivered || order.totalQuantityDone || order.totalQuantityOrdered;
      totalPiecesDeliveredPeriod += deliveredPcs;

      // Calcular lead time em dias
      const leadTime = Math.max(0, Math.round((compDate.getTime() - new Date(order.createdAt).getTime()) / (1000 * 60 * 60 * 24)));
      totalLeadTimeDays += leadTime;
      completedWithLeadTimeCount++;

      const point = timelineMap.get(key);
      if (point) {
        point.ordersCompleted += 1;
        point.piecesDelivered += deliveredPcs;
      }
    }

    const avgLeadTimeDays = completedWithLeadTimeCount > 0
      ? Math.round((totalLeadTimeDays / completedWithLeadTimeCount) * 10) / 10
      : 0;

    // 5. Mapa de Carga e Gargalos dos setores no escopo autorizado
    // Contagem de lotes e peças por setor
    const sectorStatsMap = new Map<string, { batchesCount: number; piecesCount: number; reworkBatchesCount: number }>();
    for (const sec of allSectors) {
      sectorStatsMap.set(sec.id, { batchesCount: 0, piecesCount: 0, reworkBatchesCount: 0 });
    }

    let totalPiecesInProduction = 0;
    let totalReworkBatchesCount = 0;
    let totalReworkPiecesCount = 0;

    // 6. Pipeline de Produção Formatado e Detecção de Riscos
    interface RiskAlert {
      id: string;
      severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
      type: "DEADLINE_EXPIRED" | "DEADLINE_NEAR" | "REWORK_ACTIVE" | "SECTOR_BOTTLENECK" | "SAC_REJECTED";
      title: string;
      description: string;
      opId: string;
      opNumber: string;
      customerName: string;
      batchNumber?: string;
      sectorName?: string;
      daysRemaining?: number;
      createdAt: string;
    }

    const riskAlerts: RiskAlert[] = [];

    const pipelineOrders = activeOrders.map((order) => {
      let opPiecesInProd = 0;
      let hasRework = false;
      const sectorsInvolvedSet = new Set<string>();

      for (const b of order.batches) {
        if (b.batchStatus !== "DELIVERED") {
          opPiecesInProd += b.quantity;
          totalPiecesInProduction += b.quantity;

          const secStats = sectorStatsMap.get(b.currentSectorId);
          if (secStats) {
            secStats.batchesCount += 1;
            secStats.piecesCount += b.quantity;
            if (b.isUnderRework) {
              secStats.reworkBatchesCount += 1;
            }
          }

          if (b.currentSector) {
            sectorsInvolvedSet.add(b.currentSector.name);
          }

          if (b.isUnderRework) {
            hasRework = true;
            totalReworkBatchesCount++;
            totalReworkPiecesCount += b.quantity;

            // Alerta de Retrabalho Ativo
            riskAlerts.push({
              id: `risk-rework-${b.id}`,
              severity: "HIGH",
              type: "REWORK_ACTIVE",
              title: `Lote em Retrabalho: ${b.batchNumber}`,
              description: `Lote de ${b.quantity} peças retornado para ${b.currentSector?.name || "Setor"}. Motivo: ${b.reworkReason || "Não especificado"}.`,
              opId: order.id,
              opNumber: order.opNumber,
              customerName: order.customer.companyName,
              batchNumber: b.batchNumber,
              sectorName: b.currentSector?.name,
              createdAt: b.updatedAt.toISOString(),
            });
          }
        }
      }

      // Cálculos de prazo e vencimento
      let daysRemaining: number | null = null;
      let deadlineStatus: "ON_TIME" | "WARNING" | "EXPIRED" = "ON_TIME";

      if (order.promisedDeliveryDate) {
        const diffMs = new Date(order.promisedDeliveryDate).getTime() - now.getTime();
        daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

        if (daysRemaining < 0) {
          deadlineStatus = "EXPIRED";
          riskAlerts.push({
            id: `risk-expired-${order.id}`,
            severity: "CRITICAL",
            type: "DEADLINE_EXPIRED",
            title: `Prazo Estourado: ${order.opNumber}`,
            description: `Atrasado há ${Math.abs(daysRemaining)} dia(s) (Prometido: ${formatDateBR(new Date(order.promisedDeliveryDate))}). Cliente: ${order.customer.companyName}.`,
            opId: order.id,
            opNumber: order.opNumber,
            customerName: order.customer.companyName,
            daysRemaining,
            createdAt: order.updatedAt.toISOString(),
          });
        } else if (daysRemaining <= 2) {
          deadlineStatus = "WARNING";
          // Se ainda não estiver na Expedição (Setor 14)
          const allInExpedicao = order.batches.every(
            (b) => b.currentSector?.code === "EXPEDICAO" || b.batchStatus === "DELIVERED"
          );
          if (!allInExpedicao) {
            riskAlerts.push({
              id: `risk-near-${order.id}`,
              severity: "HIGH",
              type: "DEADLINE_NEAR",
              title: `Prazo Crítico Próximo: ${order.opNumber}`,
              description: `Vence em ${daysRemaining === 0 ? "menos de 24h" : `${daysRemaining} dia(s)`} (${formatDateBR(new Date(order.promisedDeliveryDate))}).`,
              opId: order.id,
              opNumber: order.opNumber,
              customerName: order.customer.companyName,
              daysRemaining,
              createdAt: order.updatedAt.toISOString(),
            });
          }
        }
      }

      // Se foi reprovada pelo SAC Interno (somente se o usuário puder acompanhar o SAC Interno)
      if (
        order.sacApprovalStatus === "REJECTED" &&
        (allowedNormalizedCodes === null || allowedNormalizedCodes.includes("SAC_INTERNO"))
      ) {
        riskAlerts.push({
          id: `risk-sac-${order.id}`,
          severity: "MEDIUM",
          type: "SAC_REJECTED",
          title: `OP Reprovada no SAC: ${order.opNumber}`,
          description: `Motivo: ${order.sacRejectionReason || "Revisão solicitada pelo SAC"}.`,
          opId: order.id,
          opNumber: order.opNumber,
          customerName: order.customer.companyName,
          createdAt: order.sacReviewedAt?.toISOString() || order.updatedAt.toISOString(),
        });
      }

      const { percentDone, percentDelivered } = computeOrderRouteProgress(order);

      return {
        id: order.id,
        opNumber: order.opNumber,
        title: order.title,
        productType: order.productType,
        priority: order.priority,
        status: order.status,
        customer: order.customer,
        totalQuantityOrdered: order.totalQuantityOrdered,
        totalQuantityDone: order.totalQuantityDone,
        totalQuantityDelivered: order.totalQuantityDelivered,
        totalQuantityRework: order.totalQuantityRework,
        percentDone,
        percentDelivered,
        promisedDeliveryDate: order.promisedDeliveryDate,
        daysRemaining,
        deadlineStatus,
        hasRework,
        sacApprovalStatus: order.sacApprovalStatus,
        sacReviewedById: order.sacReviewedById || null,
        sacReviewedAt: order.sacReviewedAt || null,
        canPrintSheet: getOpPrintEligibility(user, {
          id: order.id,
          status: order.status,
          sacApprovalStatus: order.sacApprovalStatus,
          sacReviewedById: order.sacReviewedById,
          sacReviewedAt: order.sacReviewedAt,
          sacReviewedBy: order.sacReviewedBy,
          quotation: { sellerId: order.quotation?.sellerId },
          batches: order.batches,
        }).allowed,
        printDocumentStatus: getOpPrintEligibility(user, {
          id: order.id,
          status: order.status,
          sacApprovalStatus: order.sacApprovalStatus,
          sacReviewedById: order.sacReviewedById,
          sacReviewedAt: order.sacReviewedAt,
          sacReviewedBy: order.sacReviewedBy,
          quotation: { sellerId: order.quotation?.sellerId },
          batches: order.batches,
        }).documentStatus,
        currentSectors: Array.from(sectorsInvolvedSet),
        batches: order.batches.map((b) => ({
          id: b.id,
          batchNumber: b.batchNumber,
          subdivisionCode: b.subdivisionCode,
          quantity: b.quantity,
          batchStatus: b.batchStatus,
          isUnderRework: b.isUnderRework,
          reworkReason: b.reworkReason,
          sectorCode: b.currentSector?.code,
          sectorName: b.currentSector?.name,
          sequenceOrder: b.currentSector?.sequenceOrder,
        })),
        createdAt: order.createdAt,
      };
    });

    // 7. Avaliar gargalos por setor
    const sectorDistribution = allSectors.map((sec) => {
      const stats = sectorStatsMap.get(sec.id) || { batchesCount: 0, piecesCount: 0, reworkBatchesCount: 0 };
      const isBottleneck =
        totalPiecesInProduction > 0 && stats.piecesCount / totalPiecesInProduction >= 0.35 && stats.batchesCount >= 2;

      if (isBottleneck) {
        riskAlerts.push({
          id: `risk-bottleneck-${sec.id}`,
          severity: "MEDIUM",
          type: "SECTOR_BOTTLENECK",
          title: `Gargalo Detectado: ${sec.name}`,
          description: `Setor concentra ${stats.piecesCount} peças (${Math.round((stats.piecesCount / totalPiecesInProduction) * 100)}% da carga total da fábrica).`,
          opId: "",
          opNumber: "FABRICA",
          customerName: "Operação Geral",
          sectorName: sec.name,
          createdAt: now.toISOString(),
        });
      }

      return {
        id: sec.id,
        sequenceOrder: sec.sequenceOrder,
        code: sec.code,
        name: sec.name,
        batchesCount: stats.batchesCount,
        piecesCount: stats.piecesCount,
        reworkBatchesCount: stats.reworkBatchesCount,
        isBottleneck,
      };
    });

    // Ordenar alertas por severidade (CRITICAL -> HIGH -> MEDIUM -> LOW)
    const severityOrder: Record<string, number> = {
      CRITICAL: 1,
      HIGH: 2,
      MEDIUM: 3,
      LOW: 4,
    };
    riskAlerts.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

    // 8. Taxa de retrabalho
    const reworkRate = totalPiecesInProduction > 0
      ? Math.round((totalReworkPiecesCount / totalPiecesInProduction) * 1000) / 10
      : 0;

    // 9. Lista detalhada de OPs concluídas no período
    const completedOrdersList = completedOrdersInPeriod.map((o) => {
      const deliveredAt = o.updatedAt;
      const leadTime = Math.max(0, Math.round((new Date(deliveredAt).getTime() - new Date(o.createdAt).getTime()) / (1000 * 60 * 60 * 24)));
      const lastManifest = o.deliveryManifests[0]?.manifestNumber || null;

      return {
        id: o.id,
        opNumber: o.opNumber,
        title: o.title,
        customerName: o.customer.companyName,
        totalQuantityOrdered: o.totalQuantityOrdered,
        totalQuantityDelivered: o.totalQuantityDelivered || o.totalQuantityDone || o.totalQuantityOrdered,
        completedAt: deliveredAt,
        leadTimeDays: leadTime,
        deliveryManifestNumber: lastManifest,
      };
    });

    return res.json({
      period,
      scopedSectorCodes: allowedNormalizedCodes,
      kpis: {
        activeOrdersCount: activeOrders.length,
        totalPiecesInProduction,
        completedOrdersPeriodCount: completedOrdersInPeriod.length,
        totalHistoricalCompletedCount,
        piecesDeliveredPeriodCount: totalPiecesDeliveredPeriod,
        totalReworkBatchesCount,
        totalReworkPiecesCount,
        reworkRate,
        activeRisksCount: riskAlerts.length,
        criticalRisksCount: riskAlerts.filter((r) => r.severity === "CRITICAL").length,
        avgLeadTimeDays,
      },
      timeline: Array.from(timelineMap.values()),
      riskAlerts,
      pipelineOrders,
      sectorDistribution,
      completedOrdersList,
    });
  } catch (err: any) {
    console.error("Erro ao gerar métricas do Dashboard:", err);
    return res.status(500).json({ error: "Erro interno ao carregar dados do Dashboard." });
  }
});

/**
 * GET /api/dashboard/tracking
 * Fluxo de Trabalho e Rastreio Geral (SOMENTE CONSULTA).
 * Disponível para TODOS os Administradores e Gestores (inclusive Gestores vinculados a setores específicos).
 * Não expõe dados financeiros, anexos ou ações operacionais; informa explicitamente flags de permissão
 * (`canOpenFullSheet`, `canPrintSheet`, `canOperateInSector`) respeitando as regras existentes.
 *
 * Query params:
 *   - search: busca por nº da OP, pré-venda, cliente, equipe ou lote
 *   - sectorCode: filtro por código do setor (ou "ALL")
 *   - status: filtro por situação ("ALL", "ACTIVE", "COMPLETED", "CANCELLED", "WAITING", "IN_PROGRESS", "REWORK", "SAC_PENDING", "SAC_REJECTED")
 */
dashboardRouter.get("/tracking", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const user = req.user!;
    const searchRaw = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const sectorFilterRaw =
      typeof req.query.sectorCode === "string" && req.query.sectorCode.trim()
        ? req.query.sectorCode.trim().toUpperCase()
        : "ALL";
    const statusFilterRaw =
      typeof req.query.status === "string" && req.query.status.trim()
        ? req.query.status.trim().toUpperCase()
        : "ALL";

    const allSectors = await prisma.sector.findMany({
      orderBy: { sequenceOrder: "asc" },
      select: { id: true, sequenceOrder: true, code: true, name: true },
    });

    const rawOrders = await prisma.productionOrder.findMany({
      select: {
        id: true,
        opNumber: true,
        title: true,
        priority: true,
        status: true,
        sacApprovalStatus: true,
        sacReviewedById: true,
        sacReviewedAt: true,
        sacReviewedBy: {
          select: {
            id: true,
            name: true,
            role: true,
            sector: { select: { code: true } },
            userSectors: { select: { sector: { select: { code: true } } } },
          },
        },
        totalQuantityOrdered: true,
        totalQuantityDelivered: true,
        promisedDeliveryDate: true,
        createdAt: true,
        updatedAt: true,
        customer: {
          select: {
            companyName: true,
          },
        },
        quotation: {
          select: {
            quotationNumber: true,
            teamName: true,
            sellerId: true,
            seller: {
              select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true },
            },
            designer: {
              select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true },
            },
          },
        },
        batches: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            batchNumber: true,
            subdivisionCode: true,
            parentBatchId: true,
            createdAt: true,
            quantity: true,
            batchStatus: true,
            isUnderRework: true,
            currentSectorId: true,
            assignedOperatorId: true,
            updatedAt: true,
            assignedOperator: {
              select: {
                id: true,
                name: true,
                role: true,
                avatarUrl: true,
              },
            },
            currentSector: {
              select: {
                id: true,
                code: true,
                name: true,
                sequenceOrder: true,
              },
            },
            movements: {
              orderBy: { createdAt: "desc" },
              select: {
                id: true,
                createdAt: true,
                finishedAt: true,
                movementType: true,
                notes: true,
                fromSector: { select: { name: true, code: true, sequenceOrder: true } },
                toSector: { select: { name: true, code: true, sequenceOrder: true } },
                operator: {
                  select: {
                    id: true,
                    name: true,
                    role: true,
                    avatarUrl: true,
                    deletedAt: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ updatedAt: "desc" }],
    });

    const normalizedOrders = rawOrders.map((op) => {
      const canonicalBatches = applyCanonicalBatchNumberingInMemory(op.opNumber, op.batches);
      const activeBatches = canonicalBatches.filter((b) => b.batchStatus !== "DELIVERED");
      const referenceBatches = activeBatches.length > 0 ? activeBatches : canonicalBatches;

      const sectorMap = new Map<
        string,
        { id: string; code: string; name: string; sequenceOrder: number }
      >();
      for (const b of referenceBatches) {
        if (b.currentSector) {
          sectorMap.set(b.currentSector.id, b.currentSector);
        }
      }
      const currentSectors = Array.from(sectorMap.values()).sort(
        (a, b) => a.sequenceOrder - b.sequenceOrder
      );

      const hasRework = op.batches.some(
        (b) => b.isUnderRework || b.batchStatus === "REWORK"
      );
      const hasInProgress = op.batches.some((b) => b.batchStatus === "IN_PROGRESS");
      const hasWaiting = op.batches.some(
        (b) => b.batchStatus === "WAITING" || b.batchStatus === "PENDING"
      );
      const hasMultipleSectors = currentSectors.length > 1;

      // Última movimentação registrada dentre todos os lotes da OP
      let lastMovementDate = new Date(op.updatedAt || op.createdAt);
      let lastMovementSummary =
        currentSectors.length > 0
          ? `Posicionado em ${currentSectors.map((s) => s.name).join(", ")}`
          : "Sem movimentação registrada";

      let latestMovementEntry: {
        createdAt: Date;
        movementType: string;
        fromSector: { name: string; code: string; sequenceOrder?: number } | null;
        toSector: { name: string; code: string; sequenceOrder?: number } | null;
        operator?: { id: string; name: string; role: string; avatarUrl: string | null; deletedAt: Date | null } | null;
      } | null = null;

      const historyEvents: Array<{
        id: string;
        batchId: string;
        batchNumber: string;
        subdivisionCode: string | null;
        movementType: string;
        actionLabel: string;
        fromSectorName: string | null;
        toSectorName: string | null;
        occurredAt: string;
        notes: string | null;
        author: {
          id: string;
          name: string;
          role: string;
          avatarUrl: string | null;
          isDeleted: boolean;
        } | null;
      }> = [];

      for (const b of canonicalBatches) {
        const bMov = b.movements[0];
        if (bMov) {
          const mDate = new Date(bMov.createdAt);
          if (!latestMovementEntry || mDate.getTime() > new Date(latestMovementEntry.createdAt).getTime()) {
            latestMovementEntry = bMov;
          }
          if (mDate.getTime() > lastMovementDate.getTime()) {
            lastMovementDate = mDate;
          }
        }
        const bUpd = new Date(b.updatedAt);
        if (bUpd.getTime() > lastMovementDate.getTime()) {
          lastMovementDate = bUpd;
        }

        for (const mov of b.movements) {
          const fromName = mov.fromSector?.name || null;
          const toName = mov.toSector?.name || null;
          const { actionLabel, cleanNotes } = describeTrackingMovement(mov.movementType, fromName, toName, mov.notes);

          historyEvents.push({
            id: mov.id,
            batchId: b.id,
            batchNumber: b.batchNumber,
            subdivisionCode: b.subdivisionCode || null,
            movementType: mov.movementType,
            actionLabel,
            fromSectorName: fromName,
            toSectorName: toName,
            occurredAt: new Date(mov.finishedAt || mov.createdAt).toISOString(),
            notes: cleanNotes,
            author: mov.operator
              ? {
                  id: mov.operator.id,
                  name: mov.operator.name,
                  role: mov.operator.role,
                  avatarUrl: mov.operator.avatarUrl || null,
                  isDeleted: Boolean(mov.operator.deletedAt),
                }
              : null,
          });
        }
      }

      historyEvents.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

      if (latestMovementEntry) {
        const fromName = latestMovementEntry.fromSector?.name;
        const toName = latestMovementEntry.toSector?.name;
        if (latestMovementEntry.movementType === "START" && toName) {
          lastMovementSummary = `Assumiu / Iniciou em ${toName}`;
        } else if (latestMovementEntry.movementType === "TAKEOVER" && toName) {
          lastMovementSummary = `Assumiu responsabilidade em ${toName}`;
        } else if (fromName && toName && fromName !== toName) {
          lastMovementSummary = `${fromName} → ${toName}`;
        } else if (toName) {
          lastMovementSummary = `Movimentado para ${toName}`;
        }
      }

      let situationCode = "WAITING";
      let situationLabel = "Aguardando na Fila";
      if (op.status === "COMPLETED") {
        situationCode = "COMPLETED";
        situationLabel = "Concluída / Entregue";
      } else if (op.status === "CANCELLED") {
        situationCode = "CANCELLED";
        situationLabel = "Cancelada";
      } else if (hasRework) {
        situationCode = "REWORK";
        situationLabel = "Em Retrabalho";
      } else if (op.sacApprovalStatus === "REJECTED") {
        situationCode = "SAC_REJECTED";
        situationLabel = "Reprovada no SAC";
      } else if (
        op.sacApprovalStatus === "PENDING_REVIEW" &&
        currentSectors.some((s) => s.code === "SAC_INTERNO")
      ) {
        situationCode = "SAC_PENDING";
        situationLabel = "Aguardando Validação SAC";
      } else if (hasInProgress) {
        situationCode = "IN_PROGRESS";
        situationLabel = "Em Execução";
      } else if (hasWaiting) {
        situationCode = "WAITING";
        situationLabel = "Aguardando na Fila";
      }

      const canOpenFullSheet = canGestorAccessProductionOrder(user, op.batches);
      const printEligibility = getOpPrintEligibility(user, {
        id: op.id,
        status: op.status,
        sacApprovalStatus: op.sacApprovalStatus,
        sacReviewedById: op.sacReviewedById,
        sacReviewedAt: op.sacReviewedAt,
        sacReviewedBy: op.sacReviewedBy,
        quotation: { sellerId: op.quotation?.sellerId },
        batches: op.batches,
      });
      const canPrintSheet = printEligibility.allowed;

      const trackingProgress = computeOrderRouteProgress(op);

      return {
        id: op.id,
        opNumber: op.opNumber,
        quotationNumber: op.quotation?.quotationNumber || null,
        title: op.title,
        customerName: op.customer?.companyName || "Cliente não informado",
        teamName: op.quotation?.teamName || null,
        status: op.status,
        sacApprovalStatus: op.sacApprovalStatus,
        priority: op.priority,
        totalQuantityOrdered: op.totalQuantityOrdered,
        totalQuantityDelivered: op.totalQuantityDelivered,
        percentDone: trackingProgress.percentDone,
        percentDelivered: trackingProgress.percentDelivered,
        promisedDeliveryDate: op.promisedDeliveryDate,
        situationCode,
        situationLabel,
        hasRework,
        hasMultipleSectors,
        currentSectors,
        lastMovementAt: lastMovementDate.toISOString(),
        lastMovementSummary,
        lastMovementAuthor: latestMovementEntry?.operator
          ? {
              id: latestMovementEntry.operator.id,
              name: latestMovementEntry.operator.name,
              role: latestMovementEntry.operator.role,
              avatarUrl: latestMovementEntry.operator.avatarUrl || null,
              isDeleted: Boolean(latestMovementEntry.operator.deletedAt),
            }
          : null,
        canOpenFullSheet,
        canPrintSheet,
        isSacReviewed: printEligibility.isReviewed,
        printDocumentStatus: printEligibility.documentStatus,
        printBlockedCode: printEligibility.code || null,
        printBlockedReason: printEligibility.reason || null,
        history: historyEvents,
        batches: canonicalBatches.map((b) => ({
          id: b.id,
          batchNumber: b.batchNumber,
          subdivisionCode: b.subdivisionCode,
          quantity: b.quantity,
          batchStatus: b.batchStatus,
          isUnderRework: b.isUnderRework,
          sectorId: b.currentSector?.id || b.currentSectorId,
          sectorCode: b.currentSector?.code || "",
          sectorName: b.currentSector?.name || "Setor não definido",
          sequenceOrder: b.currentSector?.sequenceOrder ?? 0,
          assignedOperator: b.assignedOperator
            ? {
                id: b.assignedOperator.id,
                name: b.assignedOperator.name,
                role: b.assignedOperator.role,
                avatarUrl: b.assignedOperator.avatarUrl || null,
              }
            : null,
          lastMovementAt: (b.movements[0]?.createdAt || b.updatedAt).toISOString(),
          canOperateInSector: isBatchInAuthorizedSector(user, b),
        })),
      };
    });

    // Ordenar da movimentação mais recente para a mais antiga
    normalizedOrders.sort(
      (a, b) => new Date(b.lastMovementAt).getTime() - new Date(a.lastMovementAt).getTime()
    );

    const summary = {
      totalOrders: normalizedOrders.length,
      activeOrders: normalizedOrders.filter((o) => o.status === "ACTIVE").length,
      completedOrders: normalizedOrders.filter((o) => o.status === "COMPLETED").length,
      reworkOrders: normalizedOrders.filter((o) => o.hasRework).length,
      multiSectorOrders: normalizedOrders.filter((o) => o.hasMultipleSectors).length,
      filteredCount: 0,
    };

    // Aplicar filtros de busca, setor e situação
    const searchLower = searchRaw.toLowerCase();
    const targetSectorNorm =
      sectorFilterRaw !== "ALL" ? normalizeSectorCode(sectorFilterRaw) : null;

    const filteredOrders = normalizedOrders.filter((order) => {
      if (searchLower) {
        const haystack = [
          order.opNumber,
          order.quotationNumber || "",
          order.customerName,
          order.teamName || "",
          order.title,
          ...order.batches.map((b) => b.batchNumber),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(searchLower)) {
          return false;
        }
      }

      if (targetSectorNorm) {
        const matchesSector = order.batches.some(
          (b) => normalizeSectorCode(b.sectorCode) === targetSectorNorm
        );
        if (!matchesSector) {
          return false;
        }
      }

      if (statusFilterRaw !== "ALL") {
        if (statusFilterRaw === "ACTIVE") {
          if (order.status !== "ACTIVE") return false;
        } else if (statusFilterRaw === "COMPLETED") {
          if (order.status !== "COMPLETED") return false;
        } else if (statusFilterRaw === "CANCELLED") {
          if (order.status !== "CANCELLED") return false;
        } else if (statusFilterRaw === "REWORK") {
          if (!order.hasRework) return false;
        } else if (statusFilterRaw === "SAC_PENDING") {
          if (order.situationCode !== "SAC_PENDING") return false;
        } else if (statusFilterRaw === "SAC_REJECTED") {
          if (order.sacApprovalStatus !== "REJECTED") return false;
        } else if (statusFilterRaw === "WAITING") {
          if (
            order.status !== "ACTIVE" ||
            !order.batches.some((b) => b.batchStatus === "WAITING" || b.batchStatus === "PENDING")
          ) {
            return false;
          }
        } else if (statusFilterRaw === "IN_PROGRESS") {
          if (
            order.status !== "ACTIVE" ||
            !order.batches.some((b) => b.batchStatus === "IN_PROGRESS")
          ) {
            return false;
          }
        } else if (statusFilterRaw === "SPLIT_SECTORS") {
          if (!order.hasMultipleSectors) return false;
        }
      }

      return true;
    });

    summary.filteredCount = filteredOrders.length;

    return res.json({
      readOnlyTracking: true,
      isRestrictedGestor: isRestrictedGestor(user),
      authorizedSectorCodes: getAllowedNormalizedSectorCodes(user),
      sectors: allSectors,
      summary,
      orders: filteredOrders,
    });
  } catch (err: any) {
    console.error("Erro ao consultar Fluxo de Trabalho e Rastreio:", err);
    return res.status(500).json({ error: "Erro interno ao carregar rastreio de OPs." });
  }
});

// Helper para obter semana ISO do ano
function getWeekNumber(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

function formatDateBR(d: Date): string {
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function describeTrackingMovement(
  movementType: string,
  fromName: string | null,
  toName: string | null,
  rawNotes?: string | null
): { actionLabel: string; cleanNotes: string | null } {
  let cleanNotes: string | null = null;
  let parsedAction: string | null = null;
  let manifestNumber: string | null = null;
  let sewingPartner: string | null = null;
  let recipient: string | null = null;

  const trimmed = (rawNotes || "").trim();
  if (trimmed) {
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (typeof parsed?.action === "string") parsedAction = parsed.action;
        if (typeof parsed?.manifestNumber === "string") manifestNumber = parsed.manifestNumber;
        if (typeof parsed?.sewingPartner === "string") sewingPartner = parsed.sewingPartner;
        if (typeof parsed?.recipient === "string") recipient = parsed.recipient;
        if (typeof parsed?.notes === "string" && parsed.notes.trim()) {
          cleanNotes = parsed.notes.trim();
        } else if (typeof parsed?.justification === "string" && parsed.justification.trim()) {
          cleanNotes = parsed.justification.trim();
        } else if (typeof parsed?.reason === "string" && parsed.reason.trim()) {
          cleanNotes = parsed.reason.trim();
        }
      } catch {
        cleanNotes = trimmed;
      }
    } else {
      cleanNotes = trimmed;
    }
  }

  let actionLabel = "Movimentação registrada";
  if (movementType === "START") {
    actionLabel = toName ? `Assumiu e iniciou etapa em ${toName}` : "Assumiu e iniciou etapa";
  } else if (movementType === "TAKEOVER") {
    actionLabel = toName ? `Assumiu a responsabilidade em ${toName}` : "Assumiu a responsabilidade do lote";
  } else if (parsedAction === "SEWING_RECEIPT" || movementType === "SEWING_RECEIPT") {
    actionLabel = manifestNumber
      ? `Registrou recebimento da Costura (${manifestNumber})`
      : "Registrou recebimento da Costura";
  } else if (parsedAction === "SEWING_RECEIPT_CLOSED" || movementType === "SEWING_RECEIPT_CLOSED") {
    actionLabel = manifestNumber
      ? `Encerrou recebimento com divergência (${manifestNumber})`
      : "Encerrou recebimento com divergência";
  } else if (parsedAction === "QUALITY_APPROVED_TOTAL") {
    actionLabel = `Aprovou integralmente na Qualidade → ${toName || "Expedição"}`;
  } else if (parsedAction === "QUALITY_APPROVED_PARTIAL_MAIN") {
    actionLabel = `Aprovação parcial na Qualidade → ${toName || "Expedição"}`;
  } else if (parsedAction === "DELIVERY_COMPLETED") {
    actionLabel = recipient ? `Confirmou entrega final (${recipient})` : "Confirmou entrega final";
  } else if (manifestNumber && sewingPartner) {
    actionLabel = `Despachou para oficina ${sewingPartner} (${manifestNumber})`;
  } else if (movementType === "REWORK_RETURN") {
    actionLabel =
      fromName && toName
        ? `Devolveu para retrabalho: ${fromName} → ${toName}`
        : toName
        ? `Devolveu para retrabalho em ${toName}`
        : "Devolveu para retrabalho";
  } else if (fromName && toName && fromName !== toName) {
    actionLabel = `Encaminhou de ${fromName} → ${toName}`;
  } else if (toName) {
    actionLabel = `Movimentou para ${toName}`;
  }

  return { actionLabel, cleanNotes };
}
