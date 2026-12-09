import { prisma } from "../prisma.js";
import { logAudit } from "./audit.js";
import { io } from "../server.js";

export interface PermanentDeleteOrderResult {
  opId: string;
  opNumber: string;
  quotationId: string | null;
  quotationNumber: string | null;
  deletedBatchesCount: number;
  deletedMovementsCount: number;
  deletedDispatchManifestsCount: number;
  deletedDeliveryManifestsCount: number;
  deletedQualityInspectionsCount: number;
}

/**
 * Exclui permanentemente uma Ordem de Produção (OP) independente do setor ou status,
 * removendo em transação atômica todos os registros dependentes (lotes, movimentações,
 * despaches, romaneios, recebimentos de costura, inspeções de qualidade, volumes,
 * romaneios de entrega e o orçamento vinculado) e registrando trilha de auditoria imutável.
 *
 * Deve ser invocada EXCLUSIVAMENTE por rotas protegidas com requireRole("ADMIN").
 */
export async function permanentlyDeleteProductionOrder(params: {
  opIdOrNumber: string;
  adminUser: { id: string; name: string; role: string };
  reason?: string | null;
  ipAddress?: string;
  userAgent?: string;
}): Promise<PermanentDeleteOrderResult | null> {
  const { opIdOrNumber, adminUser, reason, ipAddress, userAgent } = params;

  const op = await prisma.productionOrder.findFirst({
    where: {
      OR: [{ id: opIdOrNumber }, { opNumber: opIdOrNumber }],
    },
    include: {
      customer: { select: { id: true, companyName: true, contactName: true } },
      quotation: { select: { id: true, quotationNumber: true, teamName: true, status: true } },
      batches: {
        include: {
          currentSector: { select: { id: true, code: true, name: true } },
        },
      },
    },
  });

  if (!op) {
    return null;
  }

  const batchIds = op.batches.map((b) => b.id);
  const sectorCodesSnapshot = Array.from(
    new Set(op.batches.map((b) => b.currentSector?.code).filter(Boolean) as string[])
  );
  const sectorNamesSnapshot = Array.from(
    new Set(op.batches.map((b) => b.currentSector?.name).filter(Boolean) as string[])
  );

  const deletionCounts = await prisma.$transaction(async (tx) => {
    // 1. Defeitos e inspeções de qualidade (referenciam OpBatch e DispatchManifest)
    const qualityFilter =
      batchIds.length > 0
        ? { OR: [{ opBatchId: { in: batchIds } }, { dispatchManifest: { productionOrderId: op.id } }] }
        : { dispatchManifest: { productionOrderId: op.id } };

    const matchingInspections = await tx.qualityInspection.findMany({
      where: qualityFilter,
      select: { id: true },
    });
    const inspectionIds = matchingInspections.map((i) => i.id);
    if (inspectionIds.length > 0) {
      await tx.qualityInspectionDefect.deleteMany({
        where: { qualityInspectionId: { in: inspectionIds } },
      });
    }
    const deletedInspections = await tx.qualityInspection.deleteMany({
      where: qualityFilter,
    });

    // 2. Itens e recebimentos de costura (referenciam OpBatch e DispatchManifest)
    const receiptFilter =
      batchIds.length > 0
        ? { OR: [{ opBatchId: { in: batchIds } }, { dispatchManifest: { productionOrderId: op.id } }] }
        : { dispatchManifest: { productionOrderId: op.id } };

    const matchingReceipts = await tx.sewingReceipt.findMany({
      where: receiptFilter,
      select: { id: true },
    });
    const receiptIds = matchingReceipts.map((r) => r.id);
    if (receiptIds.length > 0) {
      await tx.sewingReceiptItem.deleteMany({
        where: { sewingReceiptId: { in: receiptIds } },
      });
    }
    await tx.sewingReceipt.deleteMany({
      where: receiptFilter,
    });

    // 3. Volumes e romaneios de entrega (PackageVolume referencia OpBatch e DeliveryManifest)
    const volumeFilter =
      batchIds.length > 0
        ? { OR: [{ opBatchId: { in: batchIds } }, { deliveryManifest: { productionOrderId: op.id } }] }
        : { deliveryManifest: { productionOrderId: op.id } };
    await tx.packageVolume.deleteMany({
      where: volumeFilter,
    });

    const deliveryFilter =
      batchIds.length > 0
        ? { OR: [{ productionOrderId: op.id }, { opBatchId: { in: batchIds } }] }
        : { productionOrderId: op.id };
    const deletedDeliveryManifests = await tx.deliveryManifest.deleteMany({
      where: deliveryFilter,
    });

    // 4. Romaneios de despache para oficina e remessas legadas de costura
    const dispatchFilter =
      batchIds.length > 0
        ? { OR: [{ productionOrderId: op.id }, { opBatchId: { in: batchIds } }] }
        : { productionOrderId: op.id };
    const deletedDispatchManifests = await tx.dispatchManifest.deleteMany({
      where: dispatchFilter,
    });

    if (batchIds.length > 0) {
      await tx.sewingDispatch.deleteMany({
        where: { opBatchId: { in: batchIds } },
      });
    }

    // 5. Movimentações de lotes
    const deletedMovements =
      batchIds.length > 0
        ? await tx.opMovement.deleteMany({
            where: { opBatchId: { in: batchIds } },
          })
        : { count: 0 };

    // 6. Lotes da OP
    const deletedBatches = await tx.opBatch.deleteMany({
      where: { productionOrderId: op.id },
    });

    // 7. Ordem de Produção
    await tx.productionOrder.delete({
      where: { id: op.id },
    });

    // 8. Orçamento vinculado (cascateia itens, grupos, artes, versões, arquivos, briefing, anexos e timeline)
    if (op.quotationId) {
      await tx.quotation.delete({
        where: { id: op.quotationId },
      });
    }

    return {
      deletedBatchesCount: deletedBatches.count,
      deletedMovementsCount: deletedMovements.count,
      deletedDispatchManifestsCount: deletedDispatchManifests.count,
      deletedDeliveryManifestsCount: deletedDeliveryManifests.count,
      deletedQualityInspectionsCount: deletedInspections.count,
    };
  });

  // Auditoria imutável da exclusão permanente
  await logAudit({
    userId: adminUser.id,
    action: "PRODUCTION_ORDER_PERMANENTLY_DELETED",
    entityName: "ProductionOrder",
    entityId: op.id,
    oldValues: {
      opId: op.id,
      opNumber: op.opNumber,
      title: op.title,
      status: op.status,
      totalQuantityOrdered: op.totalQuantityOrdered,
      customerName: op.customer?.companyName || null,
      quotationId: op.quotationId || null,
      quotationNumber: op.quotation?.quotationNumber || null,
      sectorsAtDeletion: sectorCodesSnapshot,
      sectorNamesAtDeletion: sectorNamesSnapshot,
      batchesCount: op.batches.length,
    },
    newValues: {
      permanentlyDeleted: true,
      deletedBy: adminUser.name,
      reason: reason && reason.trim() ? reason.trim() : null,
      ...deletionCounts,
    },
    ipAddress,
    userAgent,
  });

  // Notificação em tempo real para todos os setores, painel de rastreio e dashboard
  const eventPayload = {
    opId: op.id,
    opNumber: op.opNumber,
    quotationId: op.quotationId || null,
    deletedBy: adminUser.name,
    sectors: sectorCodesSnapshot,
    type: "OP_PERMANENTLY_DELETED",
  };
  io.emit("op_deleted", eventPayload);
  io.emit("op_status_changed", eventPayload);
  io.emit("batch_moved", eventPayload);
  io.emit("op_tracking_updated", eventPayload);
  if (op.quotationId) {
    io.emit("quotation_status_changed", {
      id: op.quotationId,
      quotationNumber: op.quotation?.quotationNumber || null,
      deleted: true,
      updatedBy: adminUser.name,
    });
  }

  return {
    opId: op.id,
    opNumber: op.opNumber,
    quotationId: op.quotationId || null,
    quotationNumber: op.quotation?.quotationNumber || null,
    ...deletionCounts,
  };
}
