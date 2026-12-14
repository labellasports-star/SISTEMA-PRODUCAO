import { Router, Response } from "express";
import { prisma } from "../prisma.js";
import { authenticateToken, AuthenticatedRequest, requireRole } from "../middleware/auth.js";
import { logAudit } from "../utils/audit.js";
import { parseCalendarDateToUtcNoon } from "../utils/dateUtils.js";
import { generateDigitalSignature } from "../utils/security.js";
import {
  canGestorAccessProductionOrder,
  canGestorAccessQuotation,
  canUserAccessProductionOrderSheet,
  canUserAccessQuotationSheet,
  canUserViewOrderValues,
  getOpPrintEligibility,
  getQuotationPrintEligibility,
  isBatchInAuthorizedSector,
  isOpReviewedByAuthorizedUser,
  isRestrictedGestor,
  normalizeSectorCode,
  SectorScopedUser,
} from "../utils/sectorAccess.js";
import {
  applyCanonicalBatchNumberingInMemory,
  resolveOpBatchByIdentifier,
} from "../utils/batchNumbering.js";
import { resolveBatchCompositionForDisplay } from "../utils/batchComposition.js";
import {
  buildHierarchicalPrintGroups,
  computeModelRequirementBalances,
  resolveArtworkVersionFiles,
} from "../utils/multiArtWorkflow.js";
import { parseMovementNotes, MovementMetricItem } from "../utils/movementFormatter.js";

export const universalSheetRouter = Router();

universalSheetRouter.use(authenticateToken);

const SIZE_ORDER = [
  "PP",
  "P",
  "M",
  "G",
  "GG",
  "XG",
  "XGG",
  "XXG",
  "EG",
  "EGG",
  "G1",
  "G2",
  "G3",
  "G4",
  "G5",
  "2",
  "4",
  "6",
  "8",
  "10",
  "12",
  "14",
  "16",
];

const GENDER_ORDER = ["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"];

function sortSizes(sizes: string[]): string[] {
  return [...sizes].sort((a, b) => {
    const ua = a.trim().toUpperCase();
    const ub = b.trim().toUpperCase();
    const ia = SIZE_ORDER.indexOf(ua);
    const ib = SIZE_ORDER.indexOf(ub);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    const na = Number(ua);
    const nb = Number(ub);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    return ua.localeCompare(ub, "pt-BR");
  });
}

function sortGenders(genders: string[]): string[] {
  return [...genders].sort((a, b) => {
    const ua = a.trim().toUpperCase();
    const ub = b.trim().toUpperCase();
    const ia = GENDER_ORDER.indexOf(ua);
    const ib = GENDER_ORDER.indexOf(ub);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return ua.localeCompare(ub, "pt-BR");
  });
}

function preserveStringOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  return str.length > 0 ? str : null;
}

function buildModelGroupsAndPersonalizations(items: any[]) {
  const groupsMap = new Map<
    string,
    {
      key: string;
      catalogProductId: string | null;
      isCustomModel: boolean;
      isCustomFabric: boolean;
      isCustomCollar: boolean;
      modelName: string;
      fabricName: string;
      collarName: string;
      optionals: string | null;
      unitPrice: number;
      subtotalAmount: number;
      totalQuantity: number;
      genderMap: Map<string, { gender: string; quantities: Record<string, number>; totalQuantity: number }>;
      sizeSet: Set<string>;
      sizeTotals: Record<string, number>;
      lineItems: Array<{
        id: string;
        gender: string;
        size: string;
        quantity: number;
        unitPrice: number;
        subtotal: number;
        customName: string | null;
        customNumber: string | null;
        customizationNotes: string | null;
      }>;
      personalizations: Array<{
        id: string;
        modelName: string;
        fabricName: string;
        collarName: string;
        optionals: string | null;
        gender: string;
        size: string;
        quantity: number;
        customName: string | null;
        customNumber: string | null;
      }>;
    }
  >();

  let totalItemsQuantity = 0;

  for (const item of items || []) {
    const isCustomModel = Boolean(item.isCustomModel);
    const isCustomFabric = Boolean(item.isCustomFabric);
    const isCustomCollar = Boolean(item.isCustomCollar);
    const catalogProductId = item.catalogProductId ? String(item.catalogProductId) : null;
    const modelName =
      isCustomModel && item.customModelName?.trim()
        ? item.customModelName.trim()
        : (item.productModel || "Modelo Padrão").trim();
    const fabricName =
      isCustomFabric && item.customFabricName?.trim()
        ? item.customFabricName.trim()
        : item.fabricType?.trim() || "Padrão do Modelo";
    const collarName =
      isCustomCollar && item.customCollarName?.trim()
        ? item.customCollarName.trim()
        : item.collarType?.trim() || "Padrão";
    const optionals = preserveStringOrNull(item.customizationNotes);
    const gender = (item.gender || "UNISSEX").trim().toUpperCase();
    const size = String(item.size || "U").trim();
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unitPrice || 0);
    const lineSubtotal = Number(
      item.subtotal !== undefined && item.subtotal !== null
        ? item.subtotal
        : Number((unitPrice * quantity).toFixed(2))
    );
    // Preserva exatamente o texto do número (ex.: "07", "00", "01") sem jamais converter para Number
    const customName = preserveStringOrNull(item.customName);
    const customNumber = preserveStringOrNull(item.customNumber);

    totalItemsQuantity += quantity;

    const catalogKey = catalogProductId || (isCustomModel ? "CUSTOM" : "STD");
    const priceKey = isCustomModel ? unitPrice.toFixed(2) : "";
    const groupKey = `${catalogKey}||${isCustomModel ? "1" : "0"}||${modelName}||${isCustomFabric ? "1" : "0"}||${fabricName}||${isCustomCollar ? "1" : "0"}||${collarName}||${optionals || ""}||${priceKey}`;
    if (!groupsMap.has(groupKey)) {
      groupsMap.set(groupKey, {
        key: groupKey,
        catalogProductId,
        isCustomModel,
        isCustomFabric,
        isCustomCollar,
        modelName,
        fabricName,
        collarName,
        optionals,
        unitPrice,
        subtotalAmount: 0,
        totalQuantity: 0,
        genderMap: new Map(),
        sizeSet: new Set(),
        sizeTotals: {},
        lineItems: [],
        personalizations: [],
      });
    }

    const group = groupsMap.get(groupKey)!;
    group.totalQuantity += quantity;
    group.subtotalAmount = Number((group.subtotalAmount + lineSubtotal).toFixed(2));
    group.sizeSet.add(size);
    group.sizeTotals[size] = (group.sizeTotals[size] || 0) + quantity;

    if (!group.genderMap.has(gender)) {
      group.genderMap.set(gender, { gender, quantities: {}, totalQuantity: 0 });
    }
    const gEntry = group.genderMap.get(gender)!;
    gEntry.quantities[size] = (gEntry.quantities[size] || 0) + quantity;
    gEntry.totalQuantity += quantity;

    group.lineItems.push({
      id: item.id,
      gender,
      size,
      quantity,
      unitPrice,
      subtotal: lineSubtotal,
      customName,
      customNumber,
      customizationNotes: optionals,
    });

    if (customName !== null || customNumber !== null) {
      group.personalizations.push({
        id: item.id,
        modelName,
        fabricName,
        collarName,
        optionals,
        gender,
        size,
        quantity,
        customName,
        customNumber,
      });
    }
  }

  const allPersonalizations: Array<{
    sequence: number;
    modelGroupIndex: number;
    id: string;
    modelName: string;
    fabricName: string;
    collarName: string;
    optionals: string | null;
    gender: string;
    size: string;
    quantity: number;
    customName: string | null;
    customNumber: string | null;
  }> = [];

  const modelGroups = Array.from(groupsMap.values()).map((g, gIdx) => {
    const modelGroupIndex = gIdx + 1;
    const sizesOrder = sortSizes(Array.from(g.sizeSet));
    const orderedGenders = sortGenders(Array.from(g.genderMap.keys()));
    const gradeByGender = orderedGenders.map((gen) => g.genderMap.get(gen)!);

    for (const p of g.personalizations) {
      allPersonalizations.push({
        sequence: allPersonalizations.length + 1,
        modelGroupIndex,
        ...p,
      });
    }

    return {
      key: g.key,
      modelGroupIndex,
      catalogProductId: g.catalogProductId,
      isCustomModel: g.isCustomModel,
      isCustomFabric: g.isCustomFabric,
      isCustomCollar: g.isCustomCollar,
      modelName: g.modelName,
      fabricName: g.fabricName,
      collarName: g.collarName,
      optionals: g.optionals,
      unitPrice: g.unitPrice,
      subtotalAmount: g.subtotalAmount,
      totalQuantity: g.totalQuantity,
      sizesOrder,
      gradeByGender,
      sizeTotals: g.sizeTotals,
      lineItems: g.lineItems,
      personalizations: g.personalizations,
    };
  });

  return { modelGroups, allPersonalizations, totalItemsQuantity };
}

interface ProductionGuidelineEntry {
  source: string;
  text: string;
  sectorName?: string | null;
  batchNumber?: string | null;
  operatorName?: string | null;
  createdAt?: string | Date | null;
  metrics?: MovementMetricItem[];
}

function buildProductionGuidelines(op: any): ProductionGuidelineEntry[] {
  const guidelines: ProductionGuidelineEntry[] = [];

  if (op.technicalNotes && String(op.technicalNotes).trim()) {
    guidelines.push({
      source: "Observações Técnicas da OP",
      text: String(op.technicalNotes).trim(),
    });
  }
  if (op.quotation?.observations && String(op.quotation.observations).trim()) {
    guidelines.push({
      source: "Observações Comerciais / Pré-Venda",
      text: String(op.quotation.observations).trim(),
    });
  }
  if (op.quotation?.artworkApprovalNotes && String(op.quotation.artworkApprovalNotes).trim()) {
    guidelines.push({
      source: "Observações da Aprovação da Arte",
      text: String(op.quotation.artworkApprovalNotes).trim(),
    });
  }
  if (op.sacRejectionReason && String(op.sacRejectionReason).trim()) {
    guidelines.push({
      source: "Apontamento do SAC Interno",
      text: String(op.sacRejectionReason).trim(),
    });
  }

  for (const batch of op.batches || []) {
    if (batch.isUnderRework && (batch.reworkReason || batch.reworkNotes)) {
      guidelines.push({
        source: `Retrabalho - ${batch.batchNumber}`,
        text: [batch.reworkReason, batch.reworkNotes].filter(Boolean).join(" — "),
        batchNumber: batch.batchNumber,
      });
    }

    // Percorre todas as movimentações em ordem cronológica para preservar observações de TODOS os setores
    // (sem deixar "Iniciado pelo operador do painel." ocultar apontamentos reais de etapas anteriores).
    const chronologicalMovements = [...(batch.movements || [])].sort(
      (a: any, b: any) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    const seenTexts = new Set<string>();
    for (const mov of chronologicalMovements) {
      const parsed =
        mov.parsedDetails ||
        parseMovementNotes(mov.notes, {
          fromSectorCode: mov.fromSector?.code,
          toSectorCode: mov.toSector?.code,
          movementType: mov.movementType,
          reworkDefectType: mov.reworkDefectType,
          reworkQuantity: mov.reworkQuantity,
        });

      const hasRealUserNote = Boolean(parsed.userNotes && !parsed.isGenericSystemNote);
      const hasMetrics = Array.isArray(parsed.metrics) && parsed.metrics.length > 0;
      if (!hasRealUserNote && !hasMetrics) continue;

      const sectorLabel =
        mov.movementType === "SEWING_RECEIPT" || mov.movementType === "SEWING_RECEIPT_CLOSED"
          ? mov.toSector?.name || "Costura"
          : mov.movementType === "REWORK_RETURN"
          ? `Retrabalho (${mov.fromSector?.name || "Setor"} → ${mov.toSector?.name || "Destino"})`
          : mov.fromSector?.name || mov.toSector?.name || "Produção";

      const displayText = hasRealUserNote
        ? parsed.userNotes!
        : parsed.metrics.map((m: MovementMetricItem) => `${m.label}: ${m.value}`).join(" · ");

      const dedupKey = `${sectorLabel}|${batch.batchNumber}|${displayText}`;
      if (seenTexts.has(dedupKey)) continue;
      seenTexts.add(dedupKey);

      guidelines.push({
        source: `${sectorLabel} (${batch.batchNumber})`,
        text: displayText,
        sectorName: sectorLabel,
        batchNumber: batch.batchNumber,
        operatorName: mov.operator?.name || null,
        createdAt: mov.createdAt || null,
        metrics: hasRealUserNote && hasMetrics ? parsed.metrics : [],
      });
    }

    // Observações registradas na emissão de romaneio de entrega da Expedição (quando não duplicadas)
    for (const dm of batch.deliveryManifests || []) {
      const dmNotes = typeof dm?.notes === "string" ? dm.notes.trim() : "";
      if (!dmNotes) continue;
      const dedupKey = `Expedição|${batch.batchNumber}|${dmNotes}`;
      if (seenTexts.has(dedupKey)) continue;
      seenTexts.add(dedupKey);
      guidelines.push({
        source: `Expedição · Romaneio ${dm.manifestNumber} (${batch.batchNumber})`,
        text: dmNotes,
        sectorName: "Expedição",
        batchNumber: batch.batchNumber,
        createdAt: dm.createdAt || null,
      });
    }
  }

  return guidelines;
}

function computeFinancialSummary(source: {
  subtotalAmount?: number | null;
  discountAmount?: number | null;
  finalValue?: number | null;
  budgetAmount?: number | null;
  depositAmount?: number | null;
  depositConfirmed?: boolean | null;
  depositConfirmedAt?: Date | string | null;
  depositConfirmedByName?: string | null;
  remainingPaid?: boolean | null;
  remainingPaidAt?: Date | string | null;
  remainingPaidByName?: string | null;
}) {
  const rawFinal = source.finalValue ?? source.budgetAmount ?? null;
  const finalValue = rawFinal !== null && rawFinal !== undefined ? Number(rawFinal) : null;
  const discountAmount = Number(source.discountAmount ?? 0);
  const subtotalAmount =
    source.subtotalAmount !== null && source.subtotalAmount !== undefined
      ? Number(source.subtotalAmount)
      : finalValue !== null
        ? Number((finalValue + discountAmount).toFixed(2))
        : null;
  const depositAmount = Number(source.depositAmount ?? 0);
  const depositConfirmed = Boolean(source.depositConfirmed);
  const effectivePaidDeposit = depositConfirmed ? depositAmount : 0;
  const remainingPaid = Boolean(source.remainingPaid);
  const remainingBalance =
    finalValue !== null
      ? remainingPaid
        ? 0
        : Math.max(0, Number((finalValue - effectivePaidDeposit).toFixed(2)))
      : null;

  return {
    subtotalAmount,
    discountAmount,
    finalValue,
    depositAmount,
    depositConfirmed,
    depositConfirmedAt: source.depositConfirmedAt || null,
    depositConfirmedByName: source.depositConfirmedByName || null,
    remainingBalance,
    remainingPaid,
    remainingPaidAt: source.remainingPaidAt || null,
    remainingPaidByName: source.remainingPaidByName || null,
  };
}

// Remove todos os campos financeiros da ficha (quando sem valor ou para perfis sem permissão de valores)
function stripFinancialFields(target: any): any {
  if (!target || typeof target !== "object") return target;
  delete target.budgetAmount;
  delete target.subtotalAmount;
  delete target.discountAmount;
  delete target.finalValue;
  delete target.depositAmount;
  delete target.depositConfirmed;
  delete target.depositConfirmedAt;
  delete target.depositConfirmedByName;
  delete target.remainingBalance;
  delete target.remainingPaid;
  delete target.remainingPaidAt;
  delete target.remainingPaidByName;
  delete target.financialSummary;
  delete target.paymentSummary;

  if (Array.isArray(target.items)) {
    target.items.forEach((item: any) => {
      delete item.unitPrice;
      delete item.subtotal;
    });
  }
  if (target.quotation) {
    delete target.quotation.budgetAmount;
    delete target.quotation.subtotalAmount;
    delete target.quotation.discountAmount;
    delete target.quotation.depositAmount;
    delete target.quotation.depositConfirmed;
    delete target.quotation.depositConfirmedAt;
    delete target.quotation.depositConfirmedByName;
    delete target.quotation.remainingBalance;
    delete target.quotation.remainingPaid;
    delete target.quotation.remainingPaidAt;
    delete target.quotation.remainingPaidByName;
    if (Array.isArray(target.quotation.items)) {
      target.quotation.items.forEach((item: any) => {
        delete item.unitPrice;
        delete item.subtotal;
      });
    }
  }
  if (Array.isArray(target.modelGroups)) {
    target.modelGroups.forEach((group: any) => {
      delete group.unitPrice;
      delete group.subtotalAmount;
      if (Array.isArray(group.lineItems)) {
        group.lineItems.forEach((li: any) => {
          delete li.unitPrice;
          delete li.subtotal;
        });
      }
    });
  }
  if (Array.isArray(target.modelRequirements)) {
    target.modelRequirements.forEach((mr: any) => {
      delete mr.unitPrice;
      delete mr.subtotal;
    });
  }
  if (Array.isArray(target.productionGroups)) {
    target.productionGroups.forEach((pg: any) => {
      delete pg.unitPrice;
      if (Array.isArray(pg.items)) {
        pg.items.forEach((it: any) => {
          delete it.unitPrice;
          delete it.subtotal;
        });
      }
    });
  }
  if (target.modelBalances?.entries) {
    target.modelBalances.entries.forEach((e: any) => {
      delete e.unitPrice;
    });
  }
  if (target.printSheet?.order) {
    delete target.printSheet.order.finalValue;
    delete target.printSheet.order.subtotalAmount;
    delete target.printSheet.order.discountAmount;
    delete target.printSheet.order.depositAmount;
    delete target.printSheet.order.depositConfirmed;
    delete target.printSheet.order.depositConfirmedAt;
    delete target.printSheet.order.depositConfirmedByName;
    delete target.printSheet.order.remainingBalance;
    delete target.printSheet.order.remainingPaid;
    delete target.printSheet.order.remainingPaidAt;
    delete target.printSheet.order.remainingPaidByName;
    target.printSheet.order.valueIncluded = false;
  }
  return target;
}

// Helper para sanitizar dados sensíveis/financeiros conforme o RBAC do usuário
function applyRbacSanitization(sheetData: any, userRole: string): any {
  const sanitized = JSON.parse(JSON.stringify(sheetData));

  // Operadores e designers não devem visualizar dados financeiros/comerciais sigilosos
  if (!canUserViewOrderValues({ id: "", role: userRole })) {
    stripFinancialFields(sanitized);
    if (sanitized.customer) {
      delete sanitized.customer.notes;
    }
  }

  return sanitized;
}

function formatPrintItemsAndPersonalizations(modelGroups: any[], fallbackProduct?: string, fallbackQty?: number) {
  const modelNameCounts = new Map<string, number>();
  for (const g of modelGroups) {
    const base = (g.modelName || "Modelo Padrão").trim();
    modelNameCounts.set(base, (modelNameCounts.get(base) || 0) + 1);
  }

  const printItems =
    modelGroups.length > 0
      ? modelGroups.map((g, idx) => {
          const base = (g.modelName || "Modelo Padrão").trim();
          const hasDuplicateName = (modelNameCounts.get(base) || 0) > 1;
          const differentiatorParts = [g.fabricName, g.collarName].filter(
            (v) => v && v !== "Padrão" && v !== "Padrão do Modelo"
          );
          const displayName =
            hasDuplicateName && differentiatorParts.length > 0
              ? `${base} (${differentiatorParts.join(" · ")})`
              : base;
          return {
            index: idx + 1,
            name: displayName,
            modelName: base,
            quantity: Number(g.totalQuantity || 0),
          };
        })
      : fallbackProduct
      ? [
          {
            index: 1,
            name: fallbackProduct,
            modelName: fallbackProduct,
            quantity: Number(fallbackQty || 0),
          },
        ]
      : [];

  const personalizationsByModel = modelGroups
    .map((g, idx) => {
      const base = (g.modelName || "Modelo Padrão").trim();
      const hasDuplicateName = (modelNameCounts.get(base) || 0) > 1;
      const differentiatorParts = [g.fabricName, g.collarName].filter(
        (v) => v && v !== "Padrão" && v !== "Padrão do Modelo"
      );
      const displayName =
        hasDuplicateName && differentiatorParts.length > 0
          ? `${base} (${differentiatorParts.join(" · ")})`
          : base;

      const entries = (g.personalizations || []).map((p: any) => ({
        id: p.id,
        gender: p.gender,
        size: p.size,
        quantity: p.quantity,
        customName: p.customName,
        customNumber:
          p.customNumber !== null && p.customNumber !== undefined ? String(p.customNumber) : null,
      }));

      return {
        modelIndex: idx + 1,
        modelName: displayName,
        entries,
      };
    })
    .filter((m) => m.entries.length > 0);

  return { printItems, personalizationsByModel };
}

function buildPrintSheetStructure(params: {
  op: any;
  canonicalBatches: any[];
  modelGroups: any[];
  totalItemsQuantity: number;
  approvedArtwork: any;
  latestArtwork: any;
  isReviewed: boolean;
  canIncludeValue: boolean;
  includeValue: boolean;
  selectedBatchId?: string | null;
}) {
  const {
    op,
    canonicalBatches,
    modelGroups,
    totalItemsQuantity,
    approvedArtwork,
    latestArtwork,
    isReviewed,
    canIncludeValue,
    includeValue,
    selectedBatchId,
  } = params;

  const selectedBatch = selectedBatchId
    ? canonicalBatches.find(
        (b) => b.id === selectedBatchId || b.batchNumber === selectedBatchId
      ) || null
    : null;

  const batchSequences = canonicalBatches
    .map((b) => (b.subdivisionCode || "").trim())
    .filter(Boolean);

  const hasSplit = canonicalBatches.length > 1;
  const displayOrderNumber =
    selectedBatch && hasSplit && selectedBatch.subdivisionCode
      ? `${op.opNumber} — ${selectedBatch.subdivisionCode}`
      : op.opNumber;

  const batchesSummaryLabel =
    selectedBatch && hasSplit && selectedBatch.subdivisionCode
      ? `Lote selecionado: ${selectedBatch.subdivisionCode} (${selectedBatch.quantity} peças)`
      : hasSplit
      ? `Lotes: ${batchSequences.join(", ")}`
      : batchSequences[0]
      ? `Lote único (${batchSequences[0]})`
      : "Lote único (1/1)";

  const documentStatusLabel: "PEDIDO APROVADO" | "ORÇAMENTO" = isReviewed
    ? "PEDIDO APROVADO"
    : "ORÇAMENTO";

  const timeline: any[] = op.quotation?.timeline || [];
  const allVersions: any[] = op.quotation?.designBrief?.versions || [];

  // 1) Etapa Vendedor: quem efetivamente concluiu a conversão/aprovação comercial
  const conversionEntry = timeline.find((t) => t.toStatus === "CONVERTIDA_VENDA");
  const clientApprovalEntry = timeline.find((t) => t.toStatus === "ORCAMENTO_APROVADO");
  const vendasToSacMovement = canonicalBatches
    .flatMap((b) => b.movements || [])
    .find(
      (m: any) =>
        m.fromSector?.code === "VENDAS" && m.toSector?.code === "SAC_INTERNO" && m.operator?.name
    );

  const sellerStageDone = Boolean(
    op.id ||
      op.quotation?.status === "CONVERTIDA_VENDA" ||
      op.quotation?.status === "ORCAMENTO_APROVADO"
  );
  const sellerStageActorName =
    conversionEntry?.user?.name ||
    vendasToSacMovement?.operator?.name ||
    clientApprovalEntry?.user?.name ||
    op.quotation?.seller?.name ||
    null;

  // 2) Etapa Arte-finalista: quem efetivamente desenvolveu/entregou (ou aprovou) a arte
  const multiArtworks: any[] = Array.isArray(op.quotation?.artworks) ? op.quotation.artworks : [];
  const approvedMultiArtworks = multiArtworks.filter((a) => a.status === "APPROVED");
  const firstMultiArtDesigner =
    approvedMultiArtworks[0]?.versions?.[0]?.designer ||
    multiArtworks[0]?.versions?.[0]?.designer ||
    multiArtworks[0]?.createdBy ||
    null;

  const artDeliveryEntry = timeline.find((t) => t.toStatus === "AGUARDANDO_APROVACAO_ARTE");
  const artFinalistUser =
    approvedArtwork?.designer ||
    firstMultiArtDesigner ||
    latestArtwork?.designer ||
    artDeliveryEntry?.user ||
    op.quotation?.designer ||
    null;
  const artFinalistName = artFinalistUser?.name || op.quotation?.designer?.name || null;
  const hasDeliveredArt = Boolean(
    approvedArtwork ||
      latestArtwork ||
      allVersions.length > 0 ||
      multiArtworks.length > 0 ||
      (op.artworkUrl && String(op.artworkUrl).trim())
  );
  const artFinalistApprovedStage = Boolean(
    hasDeliveredArt &&
      clientApprovalEntry?.user &&
      ((artFinalistUser?.id && clientApprovalEntry.user.id === artFinalistUser.id) ||
        clientApprovalEntry.user.role === "DESIGNER")
  );

  let artStageStatus: "Aprovado" | "Arte entregue" | "Pendente" = "Pendente";
  let artStageActorName: string | null = null;
  if (hasDeliveredArt) {
    artStageStatus = artFinalistApprovedStage ? "Aprovado" : "Arte entregue";
    artStageActorName = artFinalistName;
  }

  // 3) Etapa SAC Interno: revisão persistida com autoria e data (preservada mesmo se revisor mudou de setor/perfil ou foi desativado)
  const sacStageDone = isReviewed && Boolean(op.sacReviewedBy?.name);
  const sacStageActorName = sacStageDone ? op.sacReviewedBy.name : null;

  // 4) Composição dos itens e personalizações (OP inteira vs lote específico)
  let effectiveModelGroups = modelGroups;
  let effectiveTotalPieces = totalItemsQuantity || Number(op.totalQuantityOrdered || 0);
  let batchComposition: {
    status: "COMPLETE" | "INCOMPLETE";
    scope: "WHOLE_OP" | "BATCH";
    batchId: string | null;
    subdivisionCode: string | null;
    quantity: number;
    message: string | null;
    canPrintWholeOp: boolean;
    wholeOpNumber: string;
  } = {
    status: "COMPLETE",
    scope: selectedBatch && hasSplit ? "BATCH" : "WHOLE_OP",
    batchId: selectedBatch?.id || null,
    subdivisionCode: selectedBatch?.subdivisionCode || null,
    quantity: effectiveTotalPieces,
    message: null,
    canPrintWholeOp: true,
    wholeOpNumber: op.opNumber,
  };

  let printItems: Array<{ index: number; name: string; modelName: string; quantity: number }> = [];
  let personalizationsByModel: Array<{
    modelIndex: number;
    modelName: string;
    entries: Array<{
      id: string;
      gender: string;
      size: string;
      quantity: number;
      customName: string | null;
      customNumber: string | null;
    }>;
  }> = [];

  let scopedItemsForHierarchy: any[] = op.quotation?.items || [];

  if (selectedBatch && hasSplit) {
    const resolution = resolveBatchCompositionForDisplay(
      selectedBatch,
      canonicalBatches,
      op.quotation?.items || []
    );

    if (resolution.status === "COMPLETE") {
      scopedItemsForHierarchy = resolution.items;
      const batchBuilt = buildModelGroupsAndPersonalizations(resolution.items);
      effectiveModelGroups = batchBuilt.modelGroups;
      effectiveTotalPieces = Number(selectedBatch.quantity || batchBuilt.totalItemsQuantity || 0);
      const formatted = formatPrintItemsAndPersonalizations(effectiveModelGroups);
      printItems = formatted.printItems;
      personalizationsByModel = formatted.personalizationsByModel;
      batchComposition = {
        status: "COMPLETE",
        scope: "BATCH",
        batchId: selectedBatch.id,
        subdivisionCode: selectedBatch.subdivisionCode || null,
        quantity: effectiveTotalPieces,
        message: null,
        canPrintWholeOp: true,
        wholeOpNumber: op.opNumber,
      };
    } else {
      // Lote antigo ou sem vínculos de peças: NUNCA imprime conteúdo da OP inteira sob cabeçalho do lote nem estima distribuição
      scopedItemsForHierarchy = [];
      effectiveTotalPieces = Number(selectedBatch.quantity || 0);
      printItems = [];
      personalizationsByModel = [];
      batchComposition = {
        status: "INCOMPLETE",
        scope: "BATCH",
        batchId: selectedBatch.id,
        subdivisionCode: selectedBatch.subdivisionCode || null,
        quantity: effectiveTotalPieces,
        message:
          resolution.reason ||
          "A composição detalhada deste lote está incompleta. Utilize a impressão da OP inteira, claramente identificada.",
        canPrintWholeOp: true,
        wholeOpNumber: op.opNumber,
      };
    }
  } else {
    const formatted = formatPrintItemsAndPersonalizations(
      effectiveModelGroups,
      op.productType || op.title || "Item do Pedido",
      Number(op.totalQuantityOrdered || 0)
    );
    printItems = formatted.printItems;
    personalizationsByModel = formatted.personalizationsByModel;
  }

  const approvedArtworksSummary = approvedMultiArtworks.map((a: any) => {
    const rf = resolveArtworkVersionFiles(a, a.approvedVersionId);
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      colorHint: a.colorHint || null,
      approvedVersionNumber: a.approvedVersionNumber ?? rf.versionNumber,
      primaryPreviewUrl: rf.primaryPreviewUrl,
      previewCount: rf.previewFiles.length,
      productionFilesCount: rf.productionFiles.length,
    };
  });

  // Mostra APENAS a arte oficial aprovada, quando existir
  const approvedArtworkPreviewUrl =
    approvedArtworksSummary[0]?.primaryPreviewUrl ||
    approvedArtwork?.previewUrl ||
    (op.quotation?.isArtworkApproved && op.artworkUrl ? op.artworkUrl : null) ||
    null;

  const hierarchicalPrint = buildHierarchicalPrintGroups({
    items: scopedItemsForHierarchy,
    productionGroups: op.quotation?.productionGroups || [],
    artworks: multiArtworks,
    fallbackApprovedArtworkUrl: approvedArtworkPreviewUrl,
  });

  // Observações gerais registradas no pedido (sem duplicação)
  const generalObservations: string[] = [];
  const seenObs = new Set<string>();
  const pushUniqueObs = (raw?: string | null) => {
    const clean = (raw || "").trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    if (seenObs.has(norm)) return;
    seenObs.add(norm);
    generalObservations.push(clean);
  };
  pushUniqueObs(op.quotation?.observations);
  pushUniqueObs(op.technicalNotes);
  pushUniqueObs(op.quotation?.artworkApprovalNotes);

  const orderBlock: any = {
    statusLabel: documentStatusLabel,
    documentTitle: documentStatusLabel,
    isSacReviewed: isReviewed,
    sacReviewedAt: sacStageDone ? op.sacReviewedAt : null,
    stages: [
      {
        key: "VENDEDOR",
        label: "Vendedor",
        statusLabel: sellerStageDone ? "Aprovado" : "Pendente",
        actorName: sellerStageDone ? sellerStageActorName : null,
      },
      {
        key: "ARTE_FINALISTA",
        label: "Arte-finalista",
        statusLabel: artStageStatus,
        actorName: artStageActorName,
      },
      {
        key: "SAC_INTERNO",
        label: "SAC Interno",
        statusLabel: sacStageDone ? "Aprovado" : "Pendente",
        actorName: sacStageActorName,
        reviewedAt: sacStageDone ? op.sacReviewedAt : null,
      },
    ],
    approvedArtworkUrl: approvedArtworkPreviewUrl,
    approvedArtworkVersion: approvedArtworksSummary[0]?.approvedVersionNumber || approvedArtwork?.versionNumber || null,
    approvedArtworksSummary,
    canIncludeValue,
    valueIncluded: includeValue,
  };

  if (includeValue && canIncludeValue) {
    const fin = computeFinancialSummary({
      subtotalAmount: op.subtotalAmount ?? (op.quotation ? Number(op.quotation.budgetAmount || 0) + Number(op.quotation.discountAmount || 0) : null),
      discountAmount: op.discountAmount ?? op.quotation?.discountAmount ?? 0,
      finalValue: op.finalValue ?? op.quotation?.budgetAmount,
      depositAmount: op.depositAmount ?? op.quotation?.depositAmount ?? 0,
      depositConfirmed: op.depositConfirmed || op.quotation?.depositConfirmed,
      depositConfirmedAt: op.depositConfirmedAt || op.quotation?.depositConfirmedAt,
      depositConfirmedByName: op.depositConfirmedByName || op.quotation?.depositConfirmedByName,
      remainingPaid: op.remainingPaid || op.quotation?.remainingPaid,
      remainingPaidAt: op.remainingPaidAt || op.quotation?.remainingPaidAt,
      remainingPaidByName: op.remainingPaidByName || op.quotation?.remainingPaidByName,
    });
    if (fin.finalValue !== null) {
      orderBlock.finalValue = fin.finalValue;
      orderBlock.subtotalAmount = fin.subtotalAmount;
      orderBlock.discountAmount = fin.discountAmount;
      orderBlock.depositAmount = fin.depositAmount;
      orderBlock.depositConfirmed = fin.depositConfirmed;
      orderBlock.depositConfirmedAt = fin.depositConfirmedAt;
      orderBlock.depositConfirmedByName = fin.depositConfirmedByName;
      orderBlock.remainingBalance = fin.remainingBalance;
      orderBlock.remainingPaid = fin.remainingPaid;
      orderBlock.remainingPaidAt = fin.remainingPaidAt;
      orderBlock.remainingPaidByName = fin.remainingPaidByName;
    }
  }

  return {
    documentTitle: documentStatusLabel,
    orderInfo: {
      documentTitle: documentStatusLabel,
      isConvertedToOp: true,
      opNumber: op.opNumber,
      quotationNumber: op.quotation?.quotationNumber || null,
      displayOrderNumber,
      selectedBatchId: selectedBatch?.id || null,
      selectedBatchSequence: selectedBatch?.subdivisionCode || null,
      totalBatches: canonicalBatches.length,
      batchSequences,
      batchesSummaryLabel,
      branch: "CORPORATIVA MATRIZ",
      issuedAt: op.createdAt,
      estimatedDeliveryDate: op.promisedDeliveryDate || op.quotation?.desiredDeadline || null,
      customerName: op.customer?.companyName || op.customer?.contactName || "Não informado",
      customerContactName: op.customer?.contactName || null,
      teamName: op.quotation?.teamName || op.title || "—",
      customerPhone: op.customer?.phone || "—",
      customerEmail: op.customer?.email || "—",
      artFinalistName: artFinalistName || "Não informado",
      sellerName: op.quotation?.seller?.name || "Não informado",
    },
    order: orderBlock,
    items: printItems,
    totalPieces: effectiveTotalPieces,
    batchComposition,
    hasStructuredGroups: hierarchicalPrint.hasStructuredGroups,
    modelSections: hierarchicalPrint.modelSections,
    flatGroups: hierarchicalPrint.flatGroups,
    legacyLinkAudit: hierarchicalPrint.legacyLinkAudit,
    observations: {
      personalizationsByModel,
      generalObservations,
    },
  };
}

function buildQuotationPrintSheetStructure(params: {
  quotation: any;
  modelGroups: any[];
  totalItemsQuantity: number;
  approvedArtwork: any;
  latestArtwork: any;
  canIncludeValue: boolean;
  includeValue: boolean;
}) {
  const {
    quotation,
    modelGroups,
    totalItemsQuantity,
    approvedArtwork,
    latestArtwork,
    canIncludeValue,
    includeValue,
  } = params;

  const documentStatusLabel: "ORÇAMENTO" = "ORÇAMENTO";
  const timeline: any[] = quotation.timeline || [];
  const allVersions: any[] = quotation.designBrief?.versions || [];

  const clientApprovalEntry = timeline.find((t) => t.toStatus === "ORCAMENTO_APROVADO");
  const sellerStageDone = Boolean(
    quotation.status === "ORCAMENTO_APROVADO" || quotation.status === "CONVERTIDA_VENDA"
  );
  const sellerStageActorName =
    clientApprovalEntry?.user?.name || quotation.seller?.name || null;

  const multiArtworks: any[] = Array.isArray(quotation.artworks) ? quotation.artworks : [];
  const approvedMultiArtworks = multiArtworks.filter((a) => a.status === "APPROVED");
  const firstMultiArtDesigner =
    approvedMultiArtworks[0]?.versions?.[0]?.designer ||
    multiArtworks[0]?.versions?.[0]?.designer ||
    multiArtworks[0]?.createdBy ||
    null;

  const artDeliveryEntry = timeline.find((t) => t.toStatus === "AGUARDANDO_APROVACAO_ARTE");
  const artFinalistUser =
    approvedArtwork?.designer ||
    firstMultiArtDesigner ||
    latestArtwork?.designer ||
    artDeliveryEntry?.user ||
    quotation.designer ||
    null;
  const artFinalistName = artFinalistUser?.name || quotation.designer?.name || null;
  const hasDeliveredArt = Boolean(approvedArtwork || latestArtwork || allVersions.length > 0 || multiArtworks.length > 0);
  const artFinalistApprovedStage = Boolean(
    hasDeliveredArt &&
      clientApprovalEntry?.user &&
      ((artFinalistUser?.id && clientApprovalEntry.user.id === artFinalistUser.id) ||
        clientApprovalEntry.user.role === "DESIGNER")
  );

  let artStageStatus: "Aprovado" | "Arte entregue" | "Pendente" = "Pendente";
  let artStageActorName: string | null = null;
  if (hasDeliveredArt) {
    artStageStatus = artFinalistApprovedStage ? "Aprovado" : "Arte entregue";
    artStageActorName = artFinalistName;
  }

  const { printItems, personalizationsByModel } = formatPrintItemsAndPersonalizations(
    modelGroups,
    quotation.productsSummary || quotation.teamName || "Item do Orçamento",
    Number(quotation.totalQuantity || 0)
  );

  // Se ainda não existem items/grupos (pré-venda simplificada), montar itens de resumo a partir de modelRequirements
  const effectivePrintItems =
    printItems.length > 0 && (quotation.items || []).length > 0
      ? printItems
      : Array.isArray(quotation.modelRequirements) && quotation.modelRequirements.length > 0
      ? quotation.modelRequirements.map((mr: any, idx: number) => ({
          index: idx + 1,
          name: mr.isCustomModel && mr.customModelName ? mr.customModelName : mr.productModel,
          modelName: mr.isCustomModel && mr.customModelName ? mr.customModelName : mr.productModel,
          quantity: Number(mr.negotiatedQuantity || 0),
        }))
      : printItems;

  const approvedArtworksSummary = approvedMultiArtworks.map((a: any) => {
    const rf = resolveArtworkVersionFiles(a, a.approvedVersionId);
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      colorHint: a.colorHint || null,
      approvedVersionNumber: a.approvedVersionNumber ?? rf.versionNumber,
      primaryPreviewUrl: rf.primaryPreviewUrl,
      previewCount: rf.previewFiles.length,
      productionFilesCount: rf.productionFiles.length,
    };
  });

  // Apenas a arte oficial aprovada (quando existir)
  const approvedArtworkPreviewUrl =
    approvedArtworksSummary[0]?.primaryPreviewUrl || approvedArtwork?.previewUrl || null;

  const hierarchicalPrint = buildHierarchicalPrintGroups({
    items: quotation.items || [],
    productionGroups: quotation.productionGroups || [],
    artworks: multiArtworks,
    fallbackApprovedArtworkUrl: approvedArtworkPreviewUrl,
  });

  const generalObservations: string[] = [];
  const seenObs = new Set<string>();
  const pushUniqueObs = (raw?: string | null) => {
    const clean = (raw || "").trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    if (seenObs.has(norm)) return;
    seenObs.add(norm);
    generalObservations.push(clean);
  };
  pushUniqueObs(quotation.observations);
  pushUniqueObs(quotation.artworkApprovalNotes);

  const orderBlock: any = {
    statusLabel: documentStatusLabel,
    documentTitle: documentStatusLabel,
    isSacReviewed: false,
    sacReviewedAt: null,
    stages: [
      {
        key: "VENDEDOR",
        label: "Vendedor",
        statusLabel: sellerStageDone ? "Aprovado" : "Pendente",
        actorName: sellerStageDone ? sellerStageActorName : null,
      },
      {
        key: "ARTE_FINALISTA",
        label: "Arte-finalista",
        statusLabel: artStageStatus,
        actorName: artStageActorName,
      },
      {
        key: "SAC_INTERNO",
        label: "SAC Interno",
        statusLabel: "Pendente",
        actorName: null,
        reviewedAt: null,
      },
    ],
    approvedArtworkUrl: approvedArtworkPreviewUrl,
    approvedArtworkVersion: approvedArtworksSummary[0]?.approvedVersionNumber || approvedArtwork?.versionNumber || null,
    approvedArtworksSummary,
    canIncludeValue,
    valueIncluded: includeValue,
  };

  if (includeValue && canIncludeValue) {
    const fin = computeFinancialSummary({
      subtotalAmount: quotation.budgetAmount !== null && quotation.budgetAmount !== undefined ? Number(quotation.budgetAmount) + Number(quotation.discountAmount || 0) : null,
      discountAmount: quotation.discountAmount ?? 0,
      budgetAmount: quotation.budgetAmount,
      depositAmount: quotation.depositAmount ?? 0,
      depositConfirmed: quotation.depositConfirmed,
      depositConfirmedAt: quotation.depositConfirmedAt,
      depositConfirmedByName: quotation.depositConfirmedByName,
      remainingPaid: quotation.remainingPaid,
      remainingPaidAt: quotation.remainingPaidAt,
      remainingPaidByName: quotation.remainingPaidByName,
    });
    if (fin.finalValue !== null) {
      orderBlock.finalValue = fin.finalValue;
      orderBlock.subtotalAmount = fin.subtotalAmount;
      orderBlock.discountAmount = fin.discountAmount;
      orderBlock.depositAmount = fin.depositAmount;
      orderBlock.depositConfirmed = fin.depositConfirmed;
      orderBlock.depositConfirmedAt = fin.depositConfirmedAt;
      orderBlock.depositConfirmedByName = fin.depositConfirmedByName;
      orderBlock.remainingBalance = fin.remainingBalance;
      orderBlock.remainingPaid = fin.remainingPaid;
      orderBlock.remainingPaidAt = fin.remainingPaidAt;
      orderBlock.remainingPaidByName = fin.remainingPaidByName;
    }
  }

  const totalPieces = totalItemsQuantity || Number(quotation.totalQuantity || 0);

  return {
    documentTitle: documentStatusLabel,
    orderInfo: {
      documentTitle: documentStatusLabel,
      isConvertedToOp: false,
      opNumber: null,
      quotationNumber: quotation.quotationNumber,
      displayOrderNumber: quotation.quotationNumber,
      selectedBatchId: null,
      selectedBatchSequence: null,
      totalBatches: 0,
      batchSequences: [],
      batchesSummaryLabel: "Orçamento (sem OP gerada)",
      branch: "CORPORATIVA MATRIZ",
      issuedAt: quotation.createdAt,
      estimatedDeliveryDate: quotation.desiredDeadline || null,
      customerName: quotation.customer?.companyName || quotation.customer?.contactName || "Não informado",
      customerContactName: quotation.customer?.contactName || null,
      teamName: quotation.teamName || "—",
      customerPhone: quotation.customer?.phone || "—",
      customerEmail: quotation.customer?.email || "—",
      artFinalistName: artFinalistName || "Não informado",
      sellerName: quotation.seller?.name || "Não informado",
    },
    order: orderBlock,
    items: effectivePrintItems,
    totalPieces,
    batchComposition: {
      status: "COMPLETE" as const,
      scope: "QUOTATION" as const,
      batchId: null,
      subdivisionCode: null,
      quantity: totalPieces,
      message: null,
      canPrintWholeOp: false,
      wholeOpNumber: quotation.quotationNumber,
    },
    hasStructuredGroups: hierarchicalPrint.hasStructuredGroups,
    modelSections: hierarchicalPrint.modelSections,
    flatGroups: hierarchicalPrint.flatGroups,
    legacyLinkAudit: hierarchicalPrint.legacyLinkAudit,
    observations: {
      personalizationsByModel,
      generalObservations,
    },
  };
}

// Helper compartilhado para montagem da ficha da OP
async function fetchOpSheetPayload(
  opIdOrNumber: string,
  user: SectorScopedUser,
  options?: { includeValue?: boolean; selectedBatchId?: string | null }
) {
  const op = await prisma.productionOrder.findFirst({
    where: {
      OR: [{ id: opIdOrNumber }, { opNumber: opIdOrNumber }],
    },
    include: {
      customer: true,
      sacReviewedBy: {
        select: {
          id: true,
          name: true,
          role: true,
          avatarUrl: true,
          deletedAt: true,
          sector: { select: { code: true } },
          userSectors: { select: { sector: { select: { code: true } } } },
        },
      },
      quotation: {
        include: {
          seller: { select: { id: true, name: true, email: true, phone: true, avatarUrl: true } },
          designer: { select: { id: true, name: true, email: true, avatarUrl: true } },
          modelRequirements: { orderBy: { sequenceOrder: "asc" } },
          artworks: {
            orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
            include: {
              createdBy: { select: { id: true, name: true, avatarUrl: true } },
              versions: {
                orderBy: { versionNumber: "desc" },
                include: {
                  designer: { select: { id: true, name: true, role: true, avatarUrl: true } },
                  files: { orderBy: { createdAt: "asc" } },
                },
              },
            },
          },
          productionGroups: {
            orderBy: { sequenceOrder: "asc" },
            include: { items: { orderBy: { createdAt: "asc" } } },
          },
          items: { orderBy: { createdAt: "asc" } },
          attachments: {
            include: {
              uploadedBy: { select: { id: true, name: true, role: true, avatarUrl: true } },
            },
            orderBy: { createdAt: "desc" },
          },
          designBrief: {
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                include: {
                  designer: { select: { id: true, name: true, role: true, avatarUrl: true } },
                },
              },
            },
          },
          timeline: {
            orderBy: { createdAt: "desc" },
            include: { user: { select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true } } },
          },
        },
      },
      batches: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          currentSector: true,
          assignedOperator: { select: { id: true, name: true, role: true, avatarUrl: true } },
          movements: {
            orderBy: { createdAt: "desc" },
            include: {
              fromSector: true,
              toSector: true,
              operator: { select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true } },
              managerAuthorizer: { select: { id: true, name: true, avatarUrl: true } },
            },
          },
          dispatchManifests: {
            orderBy: { createdAt: "desc" },
            include: { sewingPartner: true },
          },
          packageVolumes: true,
          deliveryManifests: true,
        },
      },
    },
  });

  if (!op) return null;

  // Montar consolidação de grade de tamanhos
  const consolidatedSizeGrid: Record<string, number> = {};
  if (op.quotation?.items) {
    for (const item of op.quotation.items) {
      consolidatedSizeGrid[item.size] = (consolidatedSizeGrid[item.size] || 0) + item.quantity;
    }
  }

  const { modelGroups, allPersonalizations, totalItemsQuantity } =
    buildModelGroupsAndPersonalizations(op.quotation?.items || []);

  // Filtrar referências visuais do cliente
  const allAttachments = op.quotation?.attachments || [];
  const referenceAttachments = allAttachments.filter(
    (a) => a.fileType === "REFERENCE" || a.fileType === "CLIENT_PROOF"
  );

  // Identificar a versão oficial aprovada da arte
  const artworkVersions = op.quotation?.designBrief?.versions || [];
  const approvedArtwork = artworkVersions.find((v) => v.status === "APPROVED") || null;
  const latestArtwork = artworkVersions[0] || null;
  const resolvedArtworkUrl =
    approvedArtwork?.previewUrl ||
    op.artworkUrl ||
    latestArtwork?.previewUrl ||
    approvedArtwork?.vectorUrl ||
    null;

  const canonicalBatches = applyCanonicalBatchNumberingInMemory(op.opNumber, op.batches);
  const enrichedBatches = canonicalBatches.map((b) => {
    const comp = resolveBatchCompositionForDisplay(b, canonicalBatches, op.quotation?.items || []);
    const enrichedMovements = (b.movements || []).map((m: any) => ({
      ...m,
      parsedDetails: parseMovementNotes(m.notes, {
        fromSectorCode: m.fromSector?.code,
        toSectorCode: m.toSector?.code,
        movementType: m.movementType,
        reworkDefectType: m.reworkDefectType,
        reworkQuantity: m.reworkQuantity,
      }),
    }));
    const latestMeaningful = enrichedMovements.find(
      (m: any) =>
        (m.parsedDetails?.userNotes && !m.parsedDetails?.isGenericSystemNote) ||
        (Array.isArray(m.parsedDetails?.metrics) && m.parsedDetails.metrics.length > 0)
    );
    return {
      ...b,
      movements: enrichedMovements,
      compositionStatus: comp.status,
      compositionReason: comp.reason,
      compositionAllocations: comp.allocations,
      lastMovementAt: b.movements[0]?.createdAt || b.updatedAt,
      lastMovementNotes:
        latestMeaningful?.parsedDetails?.userNotes ||
        latestMeaningful?.parsedDetails?.summaryText ||
        enrichedMovements[0]?.parsedDetails?.userNotes ||
        b.movements[0]?.notes ||
        null,
      sewingPartnerName: b.dispatchManifests[0]?.sewingPartner?.name || null,
    };
  });

  const accessInput = {
    id: op.id,
    status: op.status,
    sacApprovalStatus: op.sacApprovalStatus,
    sacReviewedById: op.sacReviewedById,
    sacReviewedAt: op.sacReviewedAt,
    sacReviewedBy: op.sacReviewedBy,
    quotation: op.quotation
      ? {
          sellerId: op.quotation.sellerId,
          designerId: op.quotation.designerId,
          status: op.quotation.status,
        }
      : null,
    batches: canonicalBatches,
  };

  const canAccessSheet = canUserAccessProductionOrderSheet(user, accessInput);
  const printEligibility = getOpPrintEligibility(user, accessInput);
  const canPrint = printEligibility.allowed;
  const canViewValues = canUserViewOrderValues(user);
  const effectiveIncludeValue =
    canViewValues && (options?.includeValue === undefined ? true : Boolean(options.includeValue));

  const printSheet = buildPrintSheetStructure({
    op,
    canonicalBatches,
    modelGroups,
    totalItemsQuantity,
    approvedArtwork,
    latestArtwork,
    isReviewed: printEligibility.isReviewed,
    canIncludeValue: canViewValues,
    includeValue: effectiveIncludeValue,
    selectedBatchId: options?.selectedBatchId || null,
  });

  const productionGuidelines = buildProductionGuidelines({
    ...op,
    batches: enrichedBatches,
  });

  const payload = {
    orderId: op.id,
    opNumber: op.opNumber,
    title: op.title,
    productType: op.productType,
    totalQuantityOrdered: op.totalQuantityOrdered,
    totalItemsQuantity: totalItemsQuantity || op.totalQuantityOrdered,
    totalQuantityDone: op.totalQuantityDone,
    totalQuantityRework: op.totalQuantityRework,
    totalQuantityDelivered: op.totalQuantityDelivered,
    priority: op.priority,
    status: op.status,
    sacApprovalStatus: op.sacApprovalStatus,
    sacRejectionReason: op.sacRejectionReason,
    sacReviewedAt: op.sacReviewedAt,
    sacReviewedById: op.sacReviewedById || null,
    sacReviewedBy: op.sacReviewedBy
      ? {
          id: op.sacReviewedBy.id,
          name: op.sacReviewedBy.name,
          role: op.sacReviewedBy.role,
          avatarUrl: op.sacReviewedBy.avatarUrl || null,
        }
      : null,
    promisedDeliveryDate: op.promisedDeliveryDate,
    technicalNotes: op.technicalNotes,
    artworkUrl: resolvedArtworkUrl,
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
    ...computeFinancialSummary({
      subtotalAmount: op.subtotalAmount ?? (op.quotation ? Number(op.quotation.budgetAmount || 0) + Number(op.quotation.discountAmount || 0) : null),
      discountAmount: op.discountAmount ?? op.quotation?.discountAmount ?? 0,
      finalValue: op.finalValue ?? op.quotation?.budgetAmount,
      depositAmount: op.depositAmount ?? op.quotation?.depositAmount ?? 0,
      depositConfirmed: op.depositConfirmed || op.quotation?.depositConfirmed,
      depositConfirmedAt: op.depositConfirmedAt || op.quotation?.depositConfirmedAt,
      depositConfirmedByName: op.depositConfirmedByName || op.quotation?.depositConfirmedByName,
      remainingPaid: op.remainingPaid || op.quotation?.remainingPaid,
      remainingPaidAt: op.remainingPaidAt || op.quotation?.remainingPaidAt,
      remainingPaidByName: op.remainingPaidByName || op.quotation?.remainingPaidByName,
    }),
    canAccessSheet,
    canPrint,
    canViewValues,
    isSacReviewed: printEligibility.isReviewed,
    printDocumentStatus: printEligibility.documentStatus,
    printBlockedCode: printEligibility.code || null,
    printBlockedReason: printEligibility.reason || null,
    printSheet,
    customer: op.customer,
    seller: op.quotation?.seller || null,
    designer: op.quotation?.designer || null,
    quotation: op.quotation
      ? {
          id: op.quotation.id,
          quotationNumber: op.quotation.quotationNumber,
          sellerId: op.quotation.sellerId,
          teamName: op.quotation.teamName,
          status: op.quotation.status,
          productsSummary: op.quotation.productsSummary,
          desiredDeadline: op.quotation.desiredDeadline,
          observations: op.quotation.observations,
          isArtworkApproved: op.quotation.isArtworkApproved,
          artworkApprovalDate: op.quotation.artworkApprovalDate,
          artworkApprovedBy: op.quotation.artworkApprovedBy,
          artworkApprovalNotes: op.quotation.artworkApprovalNotes,
          budgetAmount: op.quotation.budgetAmount,
          subtotalAmount: Number(op.quotation.budgetAmount || 0) + Number(op.quotation.discountAmount || 0),
          discountAmount: op.quotation.discountAmount,
          depositAmount: op.quotation.depositAmount,
          depositConfirmed: op.quotation.depositConfirmed,
          depositConfirmedAt: op.quotation.depositConfirmedAt,
          depositConfirmedByName: op.quotation.depositConfirmedByName,
          remainingPaid: op.quotation.remainingPaid,
          remainingPaidAt: op.quotation.remainingPaidAt,
          remainingPaidByName: op.quotation.remainingPaidByName,
          items: op.quotation.items,
          attachments: allAttachments,
        }
      : null,
    consolidatedSizeGrid,
    modelGroups,
    modelRequirements: op.quotation?.modelRequirements || [],
    artworks: op.quotation?.artworks || [],
    productionGroups: op.quotation?.productionGroups || [],
    modelBalances: computeModelRequirementBalances(
      op.quotation?.modelRequirements || [],
      op.quotation?.productionGroups || []
    ),
    legacyLinkAudit: printSheet.legacyLinkAudit,
    allPersonalizations,
    productionGuidelines,
    briefing: op.quotation?.designBrief
      ? {
          briefingText: op.quotation.designBrief.briefingText,
          predominantColors: op.quotation.designBrief.predominantColors,
          printType: op.quotation.designBrief.printType,
          status: op.quotation.designBrief.status,
        }
      : null,
    references: allAttachments.length > 0 ? allAttachments : referenceAttachments,
    referenceAttachments,
    attachments: allAttachments,
    artwork: {
      approvedVersion: approvedArtwork,
      latestVersion: latestArtwork,
      allVersions: artworkVersions,
    },
    batches: enrichedBatches,
    timeline: op.quotation?.timeline || [],
  };

  const sanitized = applyRbacSanitization(payload, user.role);
  if (!effectiveIncludeValue) {
    return stripFinancialFields(sanitized);
  }
  return sanitized;
}

// 1. GET /api/universal-sheet/orders/:opId - Consulta unificada por ID da Ordem de Produção
universalSheetRouter.get(["/orders/:opId", "/order/:opId"], async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { opId } = req.params;
    const user = req.user!;
    const sheet = await fetchOpSheetPayload(opId, user);

    if (!sheet) {
      return res.status(404).json({ error: "Ordem de Produção não encontrada." });
    }

    if (!sheet.canAccessSheet) {
      return res.status(403).json({
        error:
          sheet.printBlockedReason ||
          "Acesso negado: Esta Ordem de Produção está fora do escopo de setores da sua conta.",
      });
    }

    return res.json(sheet);
  } catch (err: any) {
    console.error("Erro ao carregar Ficha Universal da OP:", err);
    return res.status(500).json({ error: "Erro interno ao carregar Ficha Universal do Pedido." });
  }
});

function parseIncludeValueQuery(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === "") return true;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "nao") {
    return false;
  }
  return true;
}

// 1.1 GET /api/universal-sheet/orders/:opId/print - Dados estruturados A4 para impressão da Ficha da OP (com validação estrita no backend)
universalSheetRouter.get(["/orders/:opId/print", "/order/:opId/print"], async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { opId } = req.params;
    const user = req.user!;
    const includeValue = parseIncludeValueQuery(req.query.includeValue);
    const selectedBatchId =
      typeof req.query.batchId === "string" && req.query.batchId.trim()
        ? req.query.batchId.trim()
        : null;

    const sheet = await fetchOpSheetPayload(opId, user, {
      includeValue,
      selectedBatchId,
    });

    if (!sheet) {
      return res.status(404).json({ error: "Ordem de Produção não encontrada." });
    }

    if (!sheet.canPrint) {
      return res.status(403).json({
        error:
          sheet.printBlockedReason ||
          "Acesso negado: Você não possui permissão para imprimir a Ficha desta Ordem de Produção.",
        code: sheet.printBlockedCode || "FORBIDDEN_PRINT",
      });
    }

    if (selectedBatchId && !sheet.printSheet?.orderInfo?.selectedBatchId) {
      return res.status(404).json({
        error: "Lote selecionado não encontrado nesta Ordem de Produção.",
      });
    }

    return res.json({
      ...sheet,
      generatedAt: new Date().toISOString(),
      printedBy: {
        id: user.id,
        name: user.name,
        role: user.role,
      },
    });
  } catch (err: any) {
    console.error("Erro ao gerar dados de impressão da Ficha da OP:", err);
    return res.status(500).json({ error: "Erro interno ao preparar Ficha de Impressão da OP." });
  }
});

// 2. GET /api/universal-sheet/by-batch/:batchId - Consulta atalho a partir de um lote específico (suporta UUID, batchNumber atual/antigo e QR codes antigos)
universalSheetRouter.get("/by-batch/:batchId", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { batchId } = req.params;
    const user = req.user!;
    const batch = await resolveOpBatchByIdentifier(batchId);

    if (!batch) {
      return res.status(404).json({ error: "Lote de produção não encontrado." });
    }

    if (user.role === "GESTOR" && isRestrictedGestor(user)) {
      if (!isBatchInAuthorizedSector(user, batch)) {
        return res.status(403).json({
          error: "Acesso negado: Este lote não está posicionado em nenhum dos setores vinculados ao seu perfil de Gestor.",
        });
      }
    }

    const sheet = await fetchOpSheetPayload(batch.productionOrderId, user);
    if (!sheet) {
      return res.status(404).json({ error: "Ordem de Produção vinculada não encontrada." });
    }

    if (!sheet.canAccessSheet) {
      return res.status(403).json({
        error:
          sheet.printBlockedReason ||
          "Acesso negado: Este lote está fora do escopo de setores da sua conta.",
      });
    }

    return res.json({
      ...sheet,
      resolvedBatchId: batch.id,
    });
  } catch (err: any) {
    console.error("Erro ao buscar Ficha por lote:", err);
    return res.status(500).json({ error: "Erro ao localizar Ficha Universal do Lote." });
  }
});

async function fetchQuotationSheetPayload(
  quotationId: string,
  user: SectorScopedUser,
  options?: { includeValue?: boolean }
) {
  const quotation = await prisma.quotation.findUnique({
    where: { id: quotationId },
    include: {
      customer: true,
      seller: { select: { id: true, name: true, email: true, phone: true, avatarUrl: true } },
      designer: { select: { id: true, name: true, email: true, avatarUrl: true } },
      modelRequirements: { orderBy: { sequenceOrder: "asc" } },
      artworks: {
        orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
        include: {
          createdBy: { select: { id: true, name: true, avatarUrl: true } },
          versions: {
            orderBy: { versionNumber: "desc" },
            include: {
              designer: { select: { id: true, name: true, role: true, avatarUrl: true } },
              files: { orderBy: { createdAt: "asc" } },
            },
          },
        },
      },
      productionGroups: {
        orderBy: { sequenceOrder: "asc" },
        include: { items: { orderBy: { createdAt: "asc" } } },
      },
      items: { orderBy: { createdAt: "asc" } },
      attachments: {
        include: {
          uploadedBy: { select: { id: true, name: true, role: true, avatarUrl: true } },
        },
        orderBy: { createdAt: "desc" },
      },
      designBrief: {
        include: {
          versions: {
            orderBy: { versionNumber: "desc" },
            include: {
              designer: { select: { id: true, name: true, role: true, avatarUrl: true } },
            },
          },
        },
      },
      timeline: {
        orderBy: { createdAt: "desc" },
        include: {
          user: { select: { id: true, name: true, role: true, avatarUrl: true, deletedAt: true } },
        },
      },
      productionOrder: {
        include: {
          sacReviewedBy: {
            select: {
              id: true,
              name: true,
              role: true,
              avatarUrl: true,
              deletedAt: true,
              sector: { select: { code: true } },
              userSectors: { select: { sector: { select: { code: true } } } },
            },
          },
          batches: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            include: {
              currentSector: true,
              assignedOperator: { select: { id: true, name: true, role: true, avatarUrl: true } },
            },
          },
        },
      },
    },
  });

  if (!quotation) return null;

  const canAccessSheet = canUserAccessQuotationSheet(user, quotation);
  const printEligibility = getQuotationPrintEligibility(user, quotation);
  const canViewValues = canUserViewOrderValues(user);
  const effectiveIncludeValue =
    canViewValues && (options?.includeValue === undefined ? true : Boolean(options.includeValue));

  const consolidatedSizeGrid: Record<string, number> = {};
  for (const item of quotation.items) {
    consolidatedSizeGrid[item.size] = (consolidatedSizeGrid[item.size] || 0) + item.quantity;
  }

  const { modelGroups, allPersonalizations, totalItemsQuantity } =
    buildModelGroupsAndPersonalizations(quotation.items || []);

  const allAttachments = quotation.attachments || [];
  const artworkVersions = quotation.designBrief?.versions || [];
  const approvedArtwork = artworkVersions.find((v) => v.status === "APPROVED") || null;
  const latestArtwork = artworkVersions[0] || null;

  const printSheet = buildQuotationPrintSheetStructure({
    quotation,
    modelGroups,
    totalItemsQuantity,
    approvedArtwork,
    latestArtwork,
    canIncludeValue: canViewValues,
    includeValue: effectiveIncludeValue,
  });

  const payload = {
    quotationId: quotation.id,
    quotationNumber: quotation.quotationNumber,
    teamName: quotation.teamName,
    status: quotation.status,
    productsSummary: quotation.productsSummary,
    totalQuantity: quotation.totalQuantity,
    budgetAmount: quotation.budgetAmount,
    ...computeFinancialSummary({
      subtotalAmount: quotation.budgetAmount !== null && quotation.budgetAmount !== undefined ? Number(quotation.budgetAmount) + Number(quotation.discountAmount || 0) : null,
      discountAmount: quotation.discountAmount ?? 0,
      budgetAmount: quotation.budgetAmount,
      depositAmount: quotation.depositAmount ?? 0,
      depositConfirmed: quotation.depositConfirmed,
      depositConfirmedAt: quotation.depositConfirmedAt,
      depositConfirmedByName: quotation.depositConfirmedByName,
      remainingPaid: quotation.remainingPaid,
      remainingPaidAt: quotation.remainingPaidAt,
      remainingPaidByName: quotation.remainingPaidByName,
    }),
    desiredDeadline: quotation.desiredDeadline,
    observations: quotation.observations,
    isArtworkApproved: quotation.isArtworkApproved,
    artworkApprovalDate: quotation.artworkApprovalDate,
    artworkApprovedBy: quotation.artworkApprovedBy,
    canAccessSheet,
    canPrint: printEligibility.allowed,
    canViewValues,
    isSacReviewed: printEligibility.isReviewed,
    printDocumentStatus: printEligibility.documentStatus,
    printBlockedCode: printEligibility.code || null,
    printBlockedReason: printEligibility.reason || null,
    printSheet,
    customer: quotation.customer,
    seller: quotation.seller,
    designer: quotation.designer,
    items: quotation.items,
    attachments: allAttachments,
    consolidatedSizeGrid,
    modelGroups,
    modelRequirements: quotation.modelRequirements || [],
    artworks: quotation.artworks || [],
    productionGroups: quotation.productionGroups || [],
    modelBalances: computeModelRequirementBalances(
      quotation.modelRequirements || [],
      quotation.productionGroups || []
    ),
    legacyLinkAudit: printSheet.legacyLinkAudit,
    allPersonalizations,
    briefing: quotation.designBrief
      ? {
          briefingText: quotation.designBrief.briefingText,
          predominantColors: quotation.designBrief.predominantColors,
          printType: quotation.designBrief.printType,
          status: quotation.designBrief.status,
        }
      : null,
    references: allAttachments,
    artwork: {
      approvedVersion: approvedArtwork,
      latestVersion: latestArtwork,
      allVersions: artworkVersions,
    },
    productionOrder: quotation.productionOrder
      ? {
          id: quotation.productionOrder.id,
          opNumber: quotation.productionOrder.opNumber,
          title: quotation.productionOrder.title,
          status: quotation.productionOrder.status,
          sacApprovalStatus: quotation.productionOrder.sacApprovalStatus,
          sacReviewedById: quotation.productionOrder.sacReviewedById || null,
          sacReviewedAt: quotation.productionOrder.sacReviewedAt || null,
          batches: applyCanonicalBatchNumberingInMemory(
            quotation.productionOrder.opNumber,
            quotation.productionOrder.batches
          ).map((b: any) => {
            const comp = resolveBatchCompositionForDisplay(
              b,
              quotation.productionOrder!.batches,
              quotation.items || []
            );
            return {
              ...b,
              compositionStatus: comp.status,
              compositionReason: comp.reason,
              compositionAllocations: comp.allocations,
            };
          }),
        }
      : null,
    timeline: quotation.timeline,
  };

  const sanitized = applyRbacSanitization(payload, user.role);
  if (!effectiveIncludeValue) {
    return stripFinancialFields(sanitized);
  }
  return sanitized;
}

// 3.1 GET /api/universal-sheet/quotations/:quotationId/print - Impressão da Ficha (orçamento pré-OP ou OP vinculada)
universalSheetRouter.get(
  ["/quotations/:quotationId/print", "/quotation/:quotationId/print"],
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { quotationId } = req.params;
      const user = req.user!;
      const includeValue = parseIncludeValueQuery(req.query.includeValue);
      const selectedBatchId =
        typeof req.query.batchId === "string" && req.query.batchId.trim()
          ? req.query.batchId.trim()
          : null;

      const quotationLookup = await prisma.quotation.findUnique({
        where: { id: quotationId },
        select: {
          id: true,
          quotationNumber: true,
          sellerId: true,
          status: true,
          productionOrder: {
            select: {
              id: true,
              opNumber: true,
              status: true,
            },
          },
        },
      });

      if (!quotationLookup) {
        return res.status(404).json({ error: "Orçamento / Pré-Venda não encontrado." });
      }

      // Se já existe OP ativa vinculada, gera ficha oficial pela OP (ORÇAMENTO antes do SAC / PEDIDO APROVADO após SAC)
      if (quotationLookup.productionOrder && quotationLookup.productionOrder.status !== "CANCELLED") {
        const sheet = await fetchOpSheetPayload(quotationLookup.productionOrder.id, user, {
          includeValue,
          selectedBatchId,
        });
        if (!sheet) {
          return res.status(404).json({ error: "Ordem de Produção vinculada não encontrada." });
        }

        if (!sheet.canPrint) {
          return res.status(403).json({
            error:
              sheet.printBlockedReason ||
              "Acesso negado: Você não possui permissão para imprimir a Ficha desta Ordem de Produção.",
            code: sheet.printBlockedCode || "FORBIDDEN_PRINT",
          });
        }

        if (selectedBatchId && !sheet.printSheet?.orderInfo?.selectedBatchId) {
          return res.status(404).json({
            error: "Lote selecionado não encontrado nesta Ordem de Produção.",
          });
        }

        return res.json({
          ...sheet,
          generatedAt: new Date().toISOString(),
          printedBy: {
            id: user.id,
            name: user.name,
            role: user.role,
          },
        });
      }

      // Antes de virar OP: libera impressão identificada como "ORÇAMENTO" para contas dentro do escopo
      const sheet = await fetchQuotationSheetPayload(quotationId, user, { includeValue });
      if (!sheet) {
        return res.status(404).json({ error: "Orçamento / Pré-Venda não encontrado." });
      }

      if (!sheet.canPrint) {
        return res.status(403).json({
          error:
            sheet.printBlockedReason ||
            "Acesso negado: Você não possui permissão para imprimir este orçamento.",
          code: sheet.printBlockedCode || "FORBIDDEN_PRINT",
        });
      }

      return res.json({
        ...sheet,
        generatedAt: new Date().toISOString(),
        printedBy: {
          id: user.id,
          name: user.name,
          role: user.role,
        },
      });
    } catch (err: any) {
      console.error("Erro ao gerar impressão da ficha via pré-venda:", err);
      return res.status(500).json({ error: "Erro interno ao preparar Ficha de Impressão." });
    }
  }
);

// 3. GET /api/universal-sheet/quotations/:quotationId - Consulta pré-OP (ou convertida) dentro do escopo da conta
universalSheetRouter.get(["/quotations/:quotationId", "/quotation/:quotationId"], async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { quotationId } = req.params;
    const user = req.user!;

    const sheet = await fetchQuotationSheetPayload(quotationId, user);
    if (!sheet) {
      return res.status(404).json({ error: "Orçamento / Oportunidade não encontrada." });
    }

    if (!sheet.canAccessSheet) {
      return res.status(403).json({
        error:
          sheet.printBlockedReason ||
          "Acesso negado: Esta ficha está fora do escopo de acesso da sua conta.",
      });
    }

    return res.json(sheet);
  } catch (err: any) {
    console.error("Erro ao carregar Ficha da Cotação:", err);
    return res.status(500).json({ error: "Erro interno ao carregar Ficha da Oportunidade." });
  }
});

// 4. PUT /api/universal-sheet/orders/:opId/admin-edit - Edição completa de qualquer OP pelo ADMIN (inclusive sem orçamento, pós-SAC ou concluída)
universalSheetRouter.put(
  ["/orders/:opId/admin-edit", "/order/:opId/admin-edit"],
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { opId } = req.params;
      const user = req.user!;
      const {
        title,
        productType,
        priority,
        promisedDeliveryDate,
        technicalNotes,
        subtotalAmount,
        discountAmount,
        depositAmount,
        confirmDeposit,
        confirmRemainingPayment,
        customer,
        batchAdjustments,
      } = req.body || {};

      const existingOp = await prisma.productionOrder.findUnique({
        where: { id: opId },
        include: {
          customer: true,
          quotation: true,
          batches: { include: { currentSector: true } },
        },
      });

      if (!existingOp) {
        return res.status(404).json({ error: "Ordem de Produção não encontrada." });
      }

      const parsedDeadline =
        promisedDeliveryDate !== undefined
          ? promisedDeliveryDate
            ? parseCalendarDateToUtcNoon(promisedDeliveryDate)
            : null
          : undefined;
      if (promisedDeliveryDate && parsedDeadline === null) {
        return res.status(400).json({ error: "Data de entrega inválida." });
      }

      const resolvedSubtotal =
        subtotalAmount !== undefined
          ? Number(subtotalAmount)
          : existingOp.subtotalAmount !== null && existingOp.subtotalAmount !== undefined
            ? Number(existingOp.subtotalAmount)
            : existingOp.finalValue !== null && existingOp.finalValue !== undefined
              ? Number(existingOp.finalValue) + Number(existingOp.discountAmount || 0)
              : existingOp.quotation?.budgetAmount !== null && existingOp.quotation?.budgetAmount !== undefined
              ? Number(existingOp.quotation.budgetAmount) + Number(existingOp.quotation.discountAmount || 0)
              : 0;

      const resolvedDiscount =
        discountAmount !== undefined
          ? Number(discountAmount)
          : Number(existingOp.discountAmount ?? existingOp.quotation?.discountAmount ?? 0);

      if (!Number.isFinite(resolvedSubtotal) || resolvedSubtotal < 0) {
        return res.status(400).json({ error: "Subtotal inválido." });
      }
      if (!Number.isFinite(resolvedDiscount) || resolvedDiscount < 0 || resolvedDiscount > resolvedSubtotal) {
        return res.status(400).json({ error: "O desconto deve estar entre R$ 0,00 e o subtotal." });
      }

      const resolvedFinal = Number((resolvedSubtotal - resolvedDiscount).toFixed(2));
      const resolvedDeposit =
        depositAmount !== undefined
          ? Number(depositAmount)
          : Number(existingOp.depositAmount ?? existingOp.quotation?.depositAmount ?? 0);

      if (!Number.isFinite(resolvedDeposit) || resolvedDeposit < 0 || resolvedDeposit > resolvedFinal) {
        return res.status(400).json({ error: "O valor da entrada deve estar entre R$ 0,00 e o valor final." });
      }

      const now = new Date();
      const depositUpdate: any = {};
      if (confirmDeposit === true) {
        depositUpdate.depositConfirmed = true;
        depositUpdate.depositConfirmedAt = existingOp.depositConfirmedAt || now;
        depositUpdate.depositConfirmedById = existingOp.depositConfirmedById || user.id;
        depositUpdate.depositConfirmedByName = existingOp.depositConfirmedByName || user.name;
      } else if (confirmDeposit === false) {
        depositUpdate.depositConfirmed = false;
        depositUpdate.depositConfirmedAt = null;
        depositUpdate.depositConfirmedById = null;
        depositUpdate.depositConfirmedByName = null;
      }

      const remainingUpdate: any = {};
      if (confirmRemainingPayment === true) {
        remainingUpdate.remainingPaid = true;
        remainingUpdate.remainingPaidAt = existingOp.remainingPaidAt || now;
        remainingUpdate.remainingPaidById = existingOp.remainingPaidById || user.id;
        remainingUpdate.remainingPaidByName = existingOp.remainingPaidByName || user.name;
      } else if (confirmRemainingPayment === false) {
        remainingUpdate.remainingPaid = false;
        remainingUpdate.remainingPaidAt = null;
        remainingUpdate.remainingPaidById = null;
        remainingUpdate.remainingPaidByName = null;
      }

      const adjustmentsList: Array<{
        batchId: string;
        quantity?: number;
        sizeGrid?: Record<string, number>;
        notes?: string;
      }> = Array.isArray(batchAdjustments) ? batchAdjustments : [];

      for (const adj of adjustmentsList) {
        const targetBatch = existingOp.batches.find((b) => b.id === adj.batchId);
        if (!targetBatch) {
          return res.status(400).json({ error: `Lote ${adj.batchId} não pertence a esta OP.` });
        }
        const gridQty = adj.sizeGrid
          ? Object.values(adj.sizeGrid).reduce((sum, v) => sum + Math.max(0, Number(v) || 0), 0)
          : undefined;
        const effectiveAdjQty = gridQty !== undefined ? gridQty : adj.quantity;
        if (effectiveAdjQty !== undefined && (!Number.isInteger(Number(effectiveAdjQty)) || Number(effectiveAdjQty) < 1)) {
          return res.status(400).json({ error: `Quantidade inválida para o lote ${targetBatch.batchNumber}.` });
        }
      }

      const updatedOp = await prisma.$transaction(async (tx) => {
        if (customer && typeof customer === "object") {
          const customerData: any = {};
          if (customer.companyName !== undefined) customerData.companyName = String(customer.companyName).trim() || existingOp.customer.companyName;
          if (customer.contactName !== undefined) customerData.contactName = String(customer.contactName).trim() || existingOp.customer.contactName;
          if (customer.phone !== undefined) customerData.phone = String(customer.phone).trim();
          if (customer.email !== undefined) customerData.email = customer.email ? String(customer.email).trim() : null;
          if (customer.document !== undefined) customerData.document = customer.document ? String(customer.document).trim() : null;
          if (customer.notes !== undefined) customerData.notes = customer.notes ? String(customer.notes).trim() : null;
          if (Object.keys(customerData).length > 0) {
            await tx.customer.update({
              where: { id: existingOp.customerId },
              data: customerData,
            });
          }
        }

        let newTotalQuantityOrdered = existingOp.totalQuantityOrdered;
        if (adjustmentsList.length > 0) {
          const qtyByBatchId = new Map(existingOp.batches.map((b) => [b.id, b.quantity]));
          for (const adj of adjustmentsList) {
            const targetBatch = existingOp.batches.find((b) => b.id === adj.batchId)!;
            const cleanGrid: Record<string, number> | null = adj.sizeGrid
              ? Object.fromEntries(
                  Object.entries(adj.sizeGrid)
                    .map(([k, v]) => [k, Math.max(0, Math.floor(Number(v) || 0))])
                    .filter(([, v]) => (v as number) > 0)
                )
              : null;
            const nextQty = cleanGrid
              ? Object.values(cleanGrid).reduce((s, v) => s + v, 0)
              : adj.quantity !== undefined
                ? Number(adj.quantity)
                : targetBatch.quantity;
            qtyByBatchId.set(targetBatch.id, nextQty);
            if (nextQty !== targetBatch.quantity || cleanGrid) {
              await tx.opBatch.update({
                where: { id: targetBatch.id },
                data: {
                  quantity: nextQty,
                  ...(cleanGrid ? { sizeGridJson: JSON.stringify(cleanGrid) } : {}),
                },
              });
              await tx.opMovement.create({
                data: {
                  opBatchId: targetBatch.id,
                  fromSectorId: targetBatch.currentSectorId,
                  toSectorId: targetBatch.currentSectorId,
                  operatorId: user.id,
                  movementType: "ADMIN_ADJUSTMENT",
                  digitalSignatureHash: generateDigitalSignature({
                    batchId: targetBatch.id,
                    operatorId: user.id,
                    fromSectorId: targetBatch.currentSectorId,
                    toSectorId: targetBatch.currentSectorId,
                    timestamp: now.toISOString(),
                  }),
                  notes: `[AJUSTE ADMIN] Lote ${targetBatch.batchNumber} conciliado de ${targetBatch.quantity} para ${nextQty} pçs${cleanGrid ? ` (grade: ${JSON.stringify(cleanGrid)})` : ""}. ${adj.notes || ""}`.trim(),
                },
              });
            }
          }
          newTotalQuantityOrdered = Array.from(qtyByBatchId.values()).reduce((sum, q) => sum + q, 0);
        }

        const opData: any = {
          ...(title !== undefined ? { title: String(title).trim() || existingOp.title } : {}),
          ...(productType !== undefined ? { productType: String(productType).trim() || existingOp.productType } : {}),
          ...(priority !== undefined ? { priority: String(priority).trim() || existingOp.priority } : {}),
          ...(parsedDeadline !== undefined ? { promisedDeliveryDate: parsedDeadline } : {}),
          ...(technicalNotes !== undefined ? { technicalNotes: technicalNotes ? String(technicalNotes) : null } : {}),
          ...(adjustmentsList.length > 0 ? { totalQuantityOrdered: newTotalQuantityOrdered } : {}),
          subtotalAmount: resolvedSubtotal,
          discountAmount: resolvedDiscount,
          finalValue: resolvedFinal,
          depositAmount: resolvedDeposit,
          ...depositUpdate,
          ...remainingUpdate,
        };

        const op = await tx.productionOrder.update({
          where: { id: opId },
          data: opData,
        });

        if (existingOp.quotationId) {
          await tx.quotation.update({
            where: { id: existingOp.quotationId },
            data: {
              ...(parsedDeadline !== undefined ? { desiredDeadline: parsedDeadline } : {}),
              ...(technicalNotes !== undefined ? { observations: technicalNotes ? String(technicalNotes) : null } : {}),
              discountAmount: resolvedDiscount,
              budgetAmount: resolvedFinal,
              depositAmount: resolvedDeposit,
              ...depositUpdate,
              ...remainingUpdate,
            },
          });
        }

        return op;
      });

      await logAudit({
        userId: user.id,
        action: "ADMIN_EDIT_PRODUCTION_ORDER",
        entityName: "ProductionOrder",
        entityId: opId,
        oldValues: {
          title: existingOp.title,
          productType: existingOp.productType,
          priority: existingOp.priority,
          promisedDeliveryDate: existingOp.promisedDeliveryDate,
          subtotalAmount: existingOp.subtotalAmount,
          discountAmount: existingOp.discountAmount,
          finalValue: existingOp.finalValue,
          depositAmount: existingOp.depositAmount,
          totalQuantityOrdered: existingOp.totalQuantityOrdered,
        },
        newValues: {
          title: updatedOp.title,
          productType: updatedOp.productType,
          priority: updatedOp.priority,
          promisedDeliveryDate: updatedOp.promisedDeliveryDate,
          subtotalAmount: updatedOp.subtotalAmount,
          discountAmount: updatedOp.discountAmount,
          finalValue: updatedOp.finalValue,
          depositAmount: updatedOp.depositAmount,
          totalQuantityOrdered: updatedOp.totalQuantityOrdered,
          batchAdjustments: adjustmentsList,
        },
      });

      const refreshed = await fetchOpSheetPayload(opId, user);
      return res.json({ message: "Ordem de Produção atualizada pelo Administrador.", order: refreshed });
    } catch (err: any) {
      console.error("Erro na edição ADMIN da OP:", err);
      return res.status(500).json({ error: "Erro interno ao editar Ordem de Produção." });
    }
  }
);
