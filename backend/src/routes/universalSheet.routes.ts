import { Router, Response } from "express";
import { prisma } from "../prisma.js";
import { authenticateToken, AuthenticatedRequest } from "../middleware/auth.js";
import {
  canGestorAccessProductionOrder,
  canGestorAccessQuotation,
  canUserPrintOpSheet,
  isBatchInAuthorizedSector,
  isRestrictedGestor,
  SectorScopedUser,
} from "../utils/sectorAccess.js";
import {
  applyCanonicalBatchNumberingInMemory,
  resolveOpBatchByIdentifier,
} from "../utils/batchNumbering.js";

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

function buildProductionGuidelines(op: any): Array<{ source: string; text: string }> {
  const guidelines: Array<{ source: string; text: string }> = [];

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
      });
    }
    const latestMovementWithNote = (batch.movements || []).find(
      (m: any) => m.notes && String(m.notes).trim().length > 0
    );
    if (latestMovementWithNote) {
      let humanNote = String(latestMovementWithNote.notes).trim();
      if (humanNote.startsWith("{") && humanNote.endsWith("}")) {
        try {
          const parsed = JSON.parse(humanNote);
          if (typeof parsed?.notes === "string" && parsed.notes.trim()) {
            humanNote = parsed.notes.trim();
          } else if (typeof parsed?.reason === "string" && parsed.reason.trim()) {
            humanNote = parsed.reason.trim();
          } else {
            humanNote = "";
          }
        } catch {
          // Mantém texto original se não for JSON válido
        }
      }
      if (humanNote) {
        guidelines.push({
          source: `Última Orientação (${batch.batchNumber})`,
          text: humanNote,
        });
      }
    }
  }

  return guidelines;
}

// Helper para sanitizar dados sensíveis/financeiros conforme o RBAC do usuário
function applyRbacSanitization(sheetData: any, userRole: string): any {
  const sanitized = JSON.parse(JSON.stringify(sheetData));

  // Operadores de chão de fábrica não devem visualizar dados financeiros/comerciais sigilosos
  if (userRole === "OPERADOR") {
    delete sanitized.budgetAmount;
    if (Array.isArray(sanitized.items)) {
      sanitized.items.forEach((item: any) => {
        delete item.unitPrice;
        delete item.subtotal;
      });
    }
    if (sanitized.quotation) {
      delete sanitized.quotation.budgetAmount;
      if (Array.isArray(sanitized.quotation.items)) {
        sanitized.quotation.items.forEach((item: any) => {
          delete item.unitPrice;
          delete item.subtotal;
        });
      }
    }
    if (Array.isArray(sanitized.modelGroups)) {
      sanitized.modelGroups.forEach((group: any) => {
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
    if (sanitized.financialSummary) {
      delete sanitized.financialSummary;
    }
    // Ocultar dados pessoais de contato sensíveis se necessário
    if (sanitized.customer) {
      delete sanitized.customer.notes;
    }
  }

  return sanitized;
}

// Helper compartilhado para montagem da ficha da OP
async function fetchOpSheetPayload(opIdOrNumber: string, user: SectorScopedUser) {
  const op = await prisma.productionOrder.findFirst({
    where: {
      OR: [{ id: opIdOrNumber }, { opNumber: opIdOrNumber }],
    },
    include: {
      customer: true,
      sacReviewedBy: { select: { id: true, name: true, avatarUrl: true } },
      quotation: {
        include: {
          seller: { select: { id: true, name: true, email: true, phone: true, avatarUrl: true } },
          designer: { select: { id: true, name: true, email: true, avatarUrl: true } },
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
                  designer: { select: { id: true, name: true, avatarUrl: true } },
                },
              },
            },
          },
          timeline: {
            orderBy: { createdAt: "desc" },
            include: { user: { select: { id: true, name: true, avatarUrl: true, deletedAt: true } } },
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
  const enrichedBatches = canonicalBatches.map((b) => ({
    ...b,
    lastMovementAt: b.movements[0]?.createdAt || b.updatedAt,
    lastMovementNotes: b.movements[0]?.notes || null,
    sewingPartnerName: b.dispatchManifests[0]?.sewingPartner?.name || null,
  }));

  const canPrint = canUserPrintOpSheet(user, {
    quotation: { sellerId: op.quotation?.sellerId },
    batches: canonicalBatches,
  });

  const productionGuidelines = buildProductionGuidelines({
    ...op,
    batches: canonicalBatches,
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
    sacReviewedBy: op.sacReviewedBy || null,
    promisedDeliveryDate: op.promisedDeliveryDate,
    technicalNotes: op.technicalNotes,
    artworkUrl: resolvedArtworkUrl,
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
    canPrint,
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
          items: op.quotation.items,
          attachments: allAttachments,
        }
      : null,
    consolidatedSizeGrid,
    modelGroups,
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

  return applyRbacSanitization(payload, user.role);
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

    if (user.role === "VENDEDOR") {
      if (!sheet.seller || sheet.seller.id !== user.id) {
        return res.status(403).json({
          error: "Acesso negado: Vendedores só possuem permissão para consultar suas próprias Ordens de Produção.",
        });
      }
    } else if (user.role === "GESTOR" && isRestrictedGestor(user)) {
      if (!canGestorAccessProductionOrder(user, sheet.batches || [])) {
        return res.status(403).json({
          error: "Acesso negado: Esta Ordem de Produção não está posicionada em nenhum dos setores vinculados ao seu perfil de Gestor.",
        });
      }
    }

    return res.json(sheet);
  } catch (err: any) {
    console.error("Erro ao carregar Ficha Universal da OP:", err);
    return res.status(500).json({ error: "Erro interno ao carregar Ficha Universal do Pedido." });
  }
});

// 1.1 GET /api/universal-sheet/orders/:opId/print - Dados estruturados A4 para impressão da Ficha da OP (com validação estrita no backend)
universalSheetRouter.get(["/orders/:opId/print", "/order/:opId/print"], async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { opId } = req.params;
    const user = req.user!;
    const sheet = await fetchOpSheetPayload(opId, user);

    if (!sheet) {
      return res.status(404).json({ error: "Ordem de Produção não encontrada." });
    }

    if (!sheet.canPrint) {
      return res.status(403).json({
        error: "Acesso negado: Você não possui permissão para imprimir a Ficha desta Ordem de Produção.",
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

    if (user.role === "VENDEDOR" && (!sheet.seller || sheet.seller.id !== user.id)) {
      return res.status(403).json({
        error: "Acesso negado: Vendedores só possuem permissão para consultar seus próprios pedidos.",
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

// 3.1 GET /api/universal-sheet/quotations/:quotationId/print - Impressão da OP a partir da ficha convertida
universalSheetRouter.get(
  ["/quotations/:quotationId/print", "/quotation/:quotationId/print"],
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { quotationId } = req.params;
      const user = req.user!;

      const quotation = await prisma.quotation.findUnique({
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
            },
          },
        },
      });

      if (!quotation) {
        return res.status(404).json({ error: "Orçamento / Pré-Venda não encontrado." });
      }

      if (!quotation.productionOrder) {
        return res.status(400).json({
          error: "Esta pré-venda ainda não possui uma Ordem de Produção (OP) vinculada para impressão.",
        });
      }

      const sheet = await fetchOpSheetPayload(quotation.productionOrder.id, user);
      if (!sheet) {
        return res.status(404).json({ error: "Ordem de Produção vinculada não encontrada." });
      }

      if (!sheet.canPrint) {
        return res.status(403).json({
          error: "Acesso negado: Você não possui permissão para imprimir a Ficha desta Ordem de Produção.",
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
      console.error("Erro ao gerar impressão da OP via pré-venda:", err);
      return res.status(500).json({ error: "Erro interno ao preparar Ficha de Impressão da OP." });
    }
  }
);

// 3. GET /api/universal-sheet/quotations/:quotationId - Consulta pré-OP (para Pré-Venda e Designer)
universalSheetRouter.get(["/quotations/:quotationId", "/quotation/:quotationId"], async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { quotationId } = req.params;
    const user = req.user!;

    const quotation = await prisma.quotation.findUnique({
      where: { id: quotationId },
      include: {
        customer: true,
        seller: { select: { id: true, name: true, email: true, phone: true, avatarUrl: true } },
        designer: { select: { id: true, name: true, email: true, avatarUrl: true } },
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
                designer: { select: { id: true, name: true, avatarUrl: true } },
              },
            },
          },
        },
        timeline: {
          orderBy: { createdAt: "desc" },
          include: { user: { select: { id: true, name: true, avatarUrl: true, deletedAt: true } } },
        },
        productionOrder: {
          include: {
            batches: {
              include: {
                currentSector: true,
                assignedOperator: { select: { id: true, name: true, role: true, avatarUrl: true } },
              },
            },
          },
        },
      },
    });

    if (!quotation) {
      return res.status(404).json({ error: "Orçamento / Oportunidade não encontrada." });
    }

    // Validação de acesso RBAC e isolamento de contas
    if (user.role === "VENDEDOR") {
      if (quotation.sellerId !== user.id) {
        return res.status(403).json({
          error: "Acesso negado: Vendedores só possuem permissão para acessar a ficha de suas próprias cotações.",
        });
      }
    } else if (user.role === "DESIGNER") {
      const designStatuses = [
        "SOLICITACAO_ARTE",
        "DESENVOLVIMENTO_ARTE",
        "AGUARDANDO_APROVACAO_ARTE",
        "ARTE_EM_ALTERACAO",
        "ORCAMENTO_APROVADO",
        "CONVERTIDA_VENDA",
      ];
      if (!designStatuses.includes(quotation.status) && quotation.designerId !== user.id) {
        return res.status(403).json({
          error: "Acesso negado: Este orçamento ainda não foi encaminhado para o setor de Design.",
        });
      }
    } else if (user.role === "GESTOR" && isRestrictedGestor(user)) {
      if (!canGestorAccessQuotation(user, quotation)) {
        return res.status(403).json({
          error: "Acesso negado: Esta ficha não está vinculada a nenhum dos setores atribuídos ao seu perfil de Gestor.",
        });
      }
    } else if (user.role === "OPERADOR") {
      if (
        user.sectorCode !== "SAC_INTERNO" &&
        user.sectorCode !== "PRE_VENDA" &&
        user.sectorCode !== "VENDAS"
      ) {
        const hasBatch = quotation.productionOrder?.batches.some(
          (b: any) => b.currentSectorId === user.sectorId || b.assignedOperatorId === user.id
        );
        if (!hasBatch) {
          return res.status(403).json({
            error: "Acesso negado: Operadores só possuem acesso a pedidos encaminhados ao seu setor de produção.",
          });
        }
      }
    }

    const consolidatedSizeGrid: Record<string, number> = {};
    for (const item of quotation.items) {
      consolidatedSizeGrid[item.size] = (consolidatedSizeGrid[item.size] || 0) + item.quantity;
    }

    const { modelGroups, allPersonalizations } = buildModelGroupsAndPersonalizations(quotation.items || []);

    const allAttachments = quotation.attachments || [];
    const referenceAttachments = allAttachments;
    const artworkVersions = quotation.designBrief?.versions || [];
    const approvedArtwork = artworkVersions.find((v) => v.status === "APPROVED") || null;

    const canPrint = Boolean(
      quotation.productionOrder &&
        canUserPrintOpSheet(user, {
          quotation: { sellerId: quotation.sellerId },
          batches: quotation.productionOrder.batches,
        })
    );

    const payload = {
      quotationId: quotation.id,
      quotationNumber: quotation.quotationNumber,
      teamName: quotation.teamName,
      status: quotation.status,
      productsSummary: quotation.productsSummary,
      totalQuantity: quotation.totalQuantity,
      budgetAmount: quotation.budgetAmount,
      desiredDeadline: quotation.desiredDeadline,
      observations: quotation.observations,
      isArtworkApproved: quotation.isArtworkApproved,
      artworkApprovalDate: quotation.artworkApprovalDate,
      artworkApprovedBy: quotation.artworkApprovedBy,
      canPrint,
      customer: quotation.customer,
      seller: quotation.seller,
      designer: quotation.designer,
      items: quotation.items,
      attachments: allAttachments,
      consolidatedSizeGrid,
      modelGroups,
      allPersonalizations,
      briefing: quotation.designBrief
        ? {
            briefingText: quotation.designBrief.briefingText,
            predominantColors: quotation.designBrief.predominantColors,
            printType: quotation.designBrief.printType,
            status: quotation.designBrief.status,
          }
        : null,
      references: referenceAttachments,
      artwork: {
        approvedVersion: approvedArtwork,
        latestVersion: artworkVersions[0] || null,
        allVersions: artworkVersions,
      },
      productionOrder: quotation.productionOrder
        ? {
            id: quotation.productionOrder.id,
            opNumber: quotation.productionOrder.opNumber,
            title: quotation.productionOrder.title,
            status: quotation.productionOrder.status,
            sacApprovalStatus: quotation.productionOrder.sacApprovalStatus,
            batches: applyCanonicalBatchNumberingInMemory(
              quotation.productionOrder.opNumber,
              quotation.productionOrder.batches
            ),
          }
        : null,
      timeline: quotation.timeline,
    };

    return res.json(applyRbacSanitization(payload, user.role));
  } catch (err: any) {
    console.error("Erro ao carregar Ficha da Cotação:", err);
    return res.status(500).json({ error: "Erro interno ao carregar Ficha da Oportunidade." });
  }
});
