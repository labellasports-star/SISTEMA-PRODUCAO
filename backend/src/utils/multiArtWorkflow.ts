import { prisma } from "../prisma.js";

const SIZE_ORDER = [
  "PP",
  "P",
  "M",
  "G",
  "GG",
  "XG",
  "X1",
  "X2",
  "X3",
  "X4",
  "X5",
  "X6",
  "XGG",
  "XXG",
  "EG",
  "EGG",
  "2ANOS",
  "4ANOS",
  "6ANOS",
  "8ANOS",
  "10ANOS",
  "12ANOS",
  "14ANOS",
  "16ANOS",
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

const GENDER_SHORT: Record<string, string> = {
  MASCULINO: "Masc.",
  FEMININO: "Fem.",
  INFANTIL: "Inf.",
  UNISSEX: "Unis.",
};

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

export function cleanTextOrNull(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

export function buildProductsSummaryFromRequirements(requirements: any[]): string {
  if (!Array.isArray(requirements) || requirements.length === 0) return "";
  return requirements
    .map((req) => {
      const name =
        req.isCustomModel && req.customModelName?.trim()
          ? req.customModelName.trim()
          : (req.productModel || "Modelo").trim();
      const qty = Number(req.negotiatedQuantity || 0);
      return `${qty}x ${name}`;
    })
    .join(" + ");
}

export interface ModelBalanceEntry {
  modelRequirementId: string;
  sequenceOrder: number;
  catalogProductId: string | null;
  productModel: string;
  isCustomModel: boolean;
  customModelName: string | null;
  negotiatedQuantity: number;
  allocatedQuantity: number;
  remainingQuantity: number;
  unitPrice: number;
  isBalanced: boolean;
  status: "BALANCED" | "UNDER_ALLOCATED" | "OVER_ALLOCATED";
}

export interface ModelBalancesSummary {
  hasRequirements: boolean;
  entries: ModelBalanceEntry[];
  totalNegotiated: number;
  totalAllocated: number;
  totalRemaining: number;
  unmatchedAllocatedQuantity: number;
  allBalanced: boolean;
  issues: string[];
}

export function computeModelRequirementBalances(
  modelRequirements: any[],
  productionGroups: any[]
): ModelBalancesSummary {
  const reqs = Array.isArray(modelRequirements) ? modelRequirements : [];
  const groups = Array.isArray(productionGroups) ? productionGroups : [];

  if (reqs.length === 0) {
    const totalAllocated = groups.reduce((acc, g) => acc + Number(g.totalQuantity || 0), 0);
    return {
      hasRequirements: false,
      entries: [],
      totalNegotiated: 0,
      totalAllocated,
      totalRemaining: 0,
      unmatchedAllocatedQuantity: 0,
      allBalanced: true,
      issues: [],
    };
  }

  const allocatedByReqId = new Map<string, number>();
  let unmatchedAllocatedQuantity = 0;

  for (const g of groups) {
    const groupQty =
      Array.isArray(g.items) && g.items.length > 0
        ? g.items.reduce((sum: number, it: any) => sum + Number(it.quantity || 0), 0)
        : Number(g.totalQuantity || 0);

    let matchedReqId: string | null = g.modelRequirementId || null;
    if (matchedReqId && !reqs.some((r) => r.id === matchedReqId)) {
      matchedReqId = null;
    }

    if (!matchedReqId) {
      const gModel = (g.isCustomModel && g.customModelName ? g.customModelName : g.productModel || "")
        .trim()
        .toLowerCase();
      const found = reqs.find((r) => {
        if (g.catalogProductId && r.catalogProductId && g.catalogProductId === r.catalogProductId) {
          return true;
        }
        const rModel = (r.isCustomModel && r.customModelName ? r.customModelName : r.productModel || "")
          .trim()
          .toLowerCase();
        return rModel === gModel;
      });
      if (found) matchedReqId = found.id;
    }

    if (matchedReqId) {
      allocatedByReqId.set(matchedReqId, (allocatedByReqId.get(matchedReqId) || 0) + groupQty);
    } else {
      unmatchedAllocatedQuantity += groupQty;
    }
  }

  const issues: string[] = [];
  const entries: ModelBalanceEntry[] = reqs.map((r, idx) => {
    const negotiated = Number(r.negotiatedQuantity || 0);
    const allocated = allocatedByReqId.get(r.id) || 0;
    const remaining = negotiated - allocated;
    const displayName =
      r.isCustomModel && r.customModelName?.trim()
        ? r.customModelName.trim()
        : (r.productModel || "Modelo").trim();

    let status: "BALANCED" | "UNDER_ALLOCATED" | "OVER_ALLOCATED" = "BALANCED";
    if (remaining > 0) {
      status = "UNDER_ALLOCATED";
      issues.push(
        `Modelagem "${displayName}": faltam distribuir ${remaining} peça(s) (alocadas ${allocated} de ${negotiated}).`
      );
    } else if (remaining < 0) {
      status = "OVER_ALLOCATED";
      issues.push(
        `Modelagem "${displayName}": excedeu em ${Math.abs(remaining)} peça(s) a quantidade negociada (alocadas ${allocated} de ${negotiated}).`
      );
    }

    return {
      modelRequirementId: r.id,
      sequenceOrder: r.sequenceOrder || idx + 1,
      catalogProductId: r.catalogProductId || null,
      productModel: displayName,
      isCustomModel: Boolean(r.isCustomModel),
      customModelName: r.customModelName || null,
      negotiatedQuantity: negotiated,
      allocatedQuantity: allocated,
      remainingQuantity: remaining,
      unitPrice: Number(r.unitPrice || 0),
      isBalanced: remaining === 0,
      status,
    };
  });

  if (unmatchedAllocatedQuantity > 0) {
    issues.push(
      `Existem ${unmatchedAllocatedQuantity} peça(s) em grupos de produção sem vínculo com nenhuma modelagem negociada.`
    );
  }

  const totalNegotiated = entries.reduce((acc, e) => acc + e.negotiatedQuantity, 0);
  const totalAllocated = entries.reduce((acc, e) => acc + e.allocatedQuantity, 0) + unmatchedAllocatedQuantity;
  const totalRemaining = totalNegotiated - totalAllocated;

  return {
    hasRequirements: true,
    entries,
    totalNegotiated,
    totalAllocated,
    totalRemaining,
    unmatchedAllocatedQuantity,
    allBalanced: issues.length === 0 && totalNegotiated > 0,
    issues,
  };
}

const RASTER_IMAGE_EXTENSIONS = new Set(["PNG", "JPG", "JPEG", "WEBP", "GIF", "BMP", "AVIF"]);

export function isRasterImageFile(file: {
  fileExtension?: string | null;
  fileUrl?: string | null;
  fileName?: string | null;
  originalName?: string | null;
}): boolean {
  const ext = String(file?.fileExtension || "")
    .replace(/^\./, "")
    .trim()
    .toUpperCase();
  if (ext && RASTER_IMAGE_EXTENSIONS.has(ext)) return true;
  const candidate = String(file?.fileUrl || file?.fileName || file?.originalName || "");
  return /\.(png|jpe?g|webp|gif|bmp|avif)(\?|$)/i.test(candidate);
}

export function resolveArtworkVersionFiles(artwork: any, preferredVersionId?: string | null) {
  if (!artwork) {
    return {
      versionId: null as string | null,
      versionNumber: null as number | null,
      previewFiles: [] as any[],
      productionFiles: [] as any[],
      detailFiles: [] as any[],
      allFiles: [] as any[],
      primaryPreviewUrl: null as string | null,
    };
  }

  const versions: any[] = Array.isArray(artwork.versions) ? artwork.versions : [];
  let targetVersion =
    (preferredVersionId ? versions.find((v) => v.id === preferredVersionId) : null) ||
    (artwork.approvedVersionId ? versions.find((v) => v.id === artwork.approvedVersionId) : null) ||
    (artwork.approvedVersionNumber
      ? versions.find((v) => v.versionNumber === artwork.approvedVersionNumber)
      : null) ||
    versions.find((v) => v.status === "APPROVED") ||
    versions[0] ||
    null;

  const allFiles: any[] = Array.isArray(targetVersion?.files) ? targetVersion.files : [];
  const explicitPreviewImages = allFiles.filter(
    (f) =>
      (f.fileRole === "PREVIEW" || f.fileRole === "DETAIL") &&
      isRasterImageFile(f)
  );
  const explicitPreviewAny = allFiles.filter((f) => f.fileRole === "PREVIEW");
  const productionImages = allFiles.filter(
    (f) => f.fileRole === "PRODUCTION" && isRasterImageFile(f)
  );

  // Prioriza imagens marcadas como PREVIEW/DETAIL; se a arte aprovada só tiver imagens enviadas como PRODUCTION (ex.: JPEG/PNG), usa-as automaticamente como prévia visual!
  const previewFiles =
    explicitPreviewImages.length > 0
      ? explicitPreviewImages
      : productionImages.length > 0
      ? productionImages
      : explicitPreviewAny;

  const productionFiles = allFiles.filter((f) => f.fileRole === "PRODUCTION");
  const detailFiles = allFiles.filter((f) => f.fileRole === "DETAIL");

  return {
    versionId: targetVersion?.id || null,
    versionNumber: targetVersion?.versionNumber ?? artwork.approvedVersionNumber ?? artwork.currentVersionNumber ?? null,
    previewFiles,
    productionFiles,
    detailFiles,
    allFiles,
    primaryPreviewUrl: previewFiles[0]?.fileUrl || null,
  };
}

export interface PrintProductionGroupItem {
  id: string;
  groupIndex: number;
  productionGroupId: string | null;
  modelName: string;
  isCustomModel: boolean;
  colorName: string;
  artworkId: string | null;
  artworkVersionId: string | null;
  artworkCode: string | null;
  artworkName: string | null;
  artworkVersionNumber: number | null;
  artworkLabel: string;
  previewFiles: Array<{
    id: string;
    viewLabel: string | null;
    fileName: string;
    originalName: string | null;
    fileUrl: string;
  }>;
  productionFiles: Array<{
    id: string;
    viewLabel: string | null;
    fileName: string;
    originalName: string | null;
    fileExtension: string;
    fileUrl: string;
  }>;
  primaryPreviewUrl: string | null;
  fabricName: string | null;
  collarName: string | null;
  printPosition: string | null;
  optionals: string | null;
  observations: string | null;
  totalQuantity: number;
  sizesOrder: string[];
  gradeByGender: Array<{
    gender: string;
    quantities: Record<string, number>;
    totalQuantity: number;
  }>;
  sizeTotals: Record<string, number>;
  personalizations: Array<{
    id: string;
    gender: string;
    size: string;
    quantity: number;
    customName: string | null;
    customNumber: string | null;
    formattedLabel: string;
  }>;
  hasMissingArtworkOrColorLink: boolean;
}

export interface PrintModelSection {
  modelIndex: number;
  modelName: string;
  totalQuantity: number;
  groups: PrintProductionGroupItem[];
}

export interface LegacyLinkAudit {
  hasProductionGroups: boolean;
  hasUnlinkedItems: boolean;
  unlinkedItemsCount: number;
  totalItemsEvaluated: number;
  warningMessage: string | null;
}

/**
 * Agrupa itens por Modelagem → Cor → Arte Aprovada para a Ficha Impressa A4 e Ficha Universal.
 * Funciona tanto para a OP inteira quanto para um lote específico (recebendo apenas os itens daquele lote).
 * Preserva 100% fichas legadas e sinaliza quando não há vínculo entre cor, arte e peça.
 */
export function buildHierarchicalPrintGroups(params: {
  items: any[];
  productionGroups?: any[];
  artworks?: any[];
  fallbackApprovedArtworkUrl?: string | null;
}): {
  hasStructuredGroups: boolean;
  modelSections: PrintModelSection[];
  flatGroups: PrintProductionGroupItem[];
  legacyLinkAudit: LegacyLinkAudit;
} {
  const items = Array.isArray(params.items) ? params.items : [];
  const dbGroups = Array.isArray(params.productionGroups) ? params.productionGroups : [];
  const dbArtworks = Array.isArray(params.artworks) ? params.artworks : [];

  const groupById = new Map<string, any>();
  for (const g of dbGroups) {
    if (g?.id) groupById.set(g.id, g);
  }
  const artworkById = new Map<string, any>();
  for (const a of dbArtworks) {
    if (a?.id) artworkById.set(a.id, a);
  }

  let unlinkedItemsCount = 0;
  let linkedItemsCount = 0;

  for (const item of items) {
    const hasLink = Boolean(
      item.productionGroupId ||
        (item.colorName && String(item.colorName).trim()) ||
        item.artworkId ||
        (item.artworkCode && String(item.artworkCode).trim())
    );
    if (hasLink) {
      linkedItemsCount++;
    } else {
      unlinkedItemsCount++;
    }
  }

  const hasStructuredGroups = linkedItemsCount > 0 || dbGroups.length > 0;
  const hasUnlinkedItems = items.length > 0 && unlinkedItemsCount > 0;

  const warningMessage = hasUnlinkedItems
    ? linkedItemsCount === 0
      ? `Ficha legada sem vínculo registrado entre cor, arte aprovada e peça (${unlinkedItemsCount} ${
          unlinkedItemsCount === 1 ? "item" : "itens"
        }). Confira manualmente a cor e a arte aplicável antes de iniciar a produção.`
      : `Atenção para conferência: ${unlinkedItemsCount} de ${items.length} item(ns) desta ficha não possuem vínculo completo entre cor, arte aprovada e peça.`
    : null;

  const legacyLinkAudit: LegacyLinkAudit = {
    hasProductionGroups: hasStructuredGroups,
    hasUnlinkedItems,
    unlinkedItemsCount,
    totalItemsEvaluated: items.length,
    warningMessage,
  };

  if (!hasStructuredGroups || items.length === 0) {
    return {
      hasStructuredGroups: false,
      modelSections: [],
      flatGroups: [],
      legacyLinkAudit,
    };
  }

  // Agrupar itens por (productionGroupId OU chave composta Modelagem + Cor + Arte + Especificações)
  const bucketMap = new Map<
    string,
    {
      sortOrder: number;
      productionGroupId: string | null;
      modelName: string;
      isCustomModel: boolean;
      colorName: string;
      artworkId: string | null;
      artworkVersionId: string | null;
      artworkCode: string | null;
      artworkName: string | null;
      artworkVersionNumber: number | null;
      fabricName: string | null;
      collarName: string | null;
      printPosition: string | null;
      optionals: string | null;
      observations: string | null;
      totalQuantity: number;
      genderMap: Map<string, { gender: string; quantities: Record<string, number>; totalQuantity: number }>;
      sizeSet: Set<string>;
      sizeTotals: Record<string, number>;
      personalizations: Array<{
        id: string;
        gender: string;
        size: string;
        quantity: number;
        customName: string | null;
        customNumber: string | null;
        formattedLabel: string;
      }>;
      hasMissingArtworkOrColorLink: boolean;
    }
  >();

  for (const item of items) {
    const dbGroup = item.productionGroupId ? groupById.get(item.productionGroupId) : null;
    const isCustomModel = Boolean(dbGroup?.isCustomModel ?? item.isCustomModel);
    const modelName = (
      isCustomModel && (dbGroup?.customModelName || item.customModelName)
        ? dbGroup?.customModelName || item.customModelName
        : dbGroup?.productModel || item.productModel || "Modelo Padrão"
    ).trim();

    const colorName = cleanTextOrNull(dbGroup?.colorName ?? item.colorName) || "Cor não vinculada";
    const artworkId = dbGroup?.artworkId || item.artworkId || null;
    const dbArtwork = artworkId ? artworkById.get(artworkId) : null;
    const artworkVersionId = dbGroup?.artworkVersionId || item.artworkVersionId || dbArtwork?.approvedVersionId || null;
    const artworkCode = cleanTextOrNull(dbGroup?.artworkCodeSnapshot ?? item.artworkCode ?? dbArtwork?.code);
    const artworkName = cleanTextOrNull(dbGroup?.artworkNameSnapshot ?? item.artworkName ?? dbArtwork?.name);
    const artworkVersionNumber =
      dbGroup?.artworkVersionSnapshot ?? item.artworkVersionNumber ?? dbArtwork?.approvedVersionNumber ?? null;

    const fabricName = cleanTextOrNull(
      (dbGroup?.isCustomFabric ? dbGroup?.customFabricName : dbGroup?.fabricType) ??
        (item.isCustomFabric ? item.customFabricName : item.fabricType)
    );
    const collarName = cleanTextOrNull(
      (dbGroup?.isCustomCollar ? dbGroup?.customCollarName : dbGroup?.collarType) ??
        (item.isCustomCollar ? item.customCollarName : item.collarType)
    );
    const printPosition = cleanTextOrNull(dbGroup?.printPosition ?? item.printPosition);
    const optionals = cleanTextOrNull(dbGroup?.optionals ?? item.customizationNotes);
    const observations = cleanTextOrNull(dbGroup?.observations ?? item.groupObservations);

    const hasMissingLink =
      !cleanTextOrNull(dbGroup?.colorName ?? item.colorName) || (!artworkId && !artworkCode && !artworkName);

    const bucketKey = dbGroup?.id
      ? `GRP:${dbGroup.id}`
      : `FALLBACK:${modelName.toLowerCase()}||${colorName.toLowerCase()}||${artworkId || artworkCode || "NOART"}||${fabricName || ""}||${collarName || ""}||${printPosition || ""}`;

    if (!bucketMap.has(bucketKey)) {
      bucketMap.set(bucketKey, {
        sortOrder: dbGroup?.sequenceOrder ?? 999 + bucketMap.size,
        productionGroupId: dbGroup?.id || item.productionGroupId || null,
        modelName,
        isCustomModel,
        colorName,
        artworkId,
        artworkVersionId,
        artworkCode,
        artworkName,
        artworkVersionNumber,
        fabricName,
        collarName,
        printPosition,
        optionals,
        observations,
        totalQuantity: 0,
        genderMap: new Map(),
        sizeSet: new Set(),
        sizeTotals: {},
        personalizations: [],
        hasMissingArtworkOrColorLink: hasMissingLink,
      });
    }

    const bucket = bucketMap.get(bucketKey)!;
    const qty = Number(item.quantity || 0);
    const gender = (item.gender || "UNISSEX").trim().toUpperCase();
    const size = String(item.size || "U").trim().toUpperCase();
    const customName = cleanTextOrNull(item.customName);
    const customNumber = cleanTextOrNull(item.customNumber);

    bucket.totalQuantity += qty;
    bucket.sizeSet.add(size);
    bucket.sizeTotals[size] = (bucket.sizeTotals[size] || 0) + qty;

    if (!bucket.genderMap.has(gender)) {
      bucket.genderMap.set(gender, { gender, quantities: {}, totalQuantity: 0 });
    }
    const gEntry = bucket.genderMap.get(gender)!;
    gEntry.quantities[size] = (gEntry.quantities[size] || 0) + qty;
    gEntry.totalQuantity += qty;

    if (customName !== null || customNumber !== null) {
      const shortGender = GENDER_SHORT[gender] || gender;
      const labelParts = [
        modelName,
        colorName,
        artworkCode || artworkName || "Sem arte",
        `${shortGender} ${size}`,
      ];
      if (customName) labelParts.push(customName);
      if (customNumber !== null) labelParts.push(customNumber);
      bucket.personalizations.push({
        id: item.id,
        gender,
        size,
        quantity: qty,
        customName,
        customNumber,
        formattedLabel: labelParts.join(" · "),
      });
    }
  }

  // Ordenar por sequência definida nos grupos (mantendo ordem lógica Modelagem → Cor → Arte)
  const orderedBuckets = Array.from(bucketMap.values()).sort((a, b) => a.sortOrder - b.sortOrder);

  const flatGroups: PrintProductionGroupItem[] = orderedBuckets.map((b, idx) => {
    const dbArtwork = b.artworkId ? artworkById.get(b.artworkId) : null;
    const resolvedFiles = resolveArtworkVersionFiles(dbArtwork, b.artworkVersionId);
    const fallbackUrl =
      params.fallbackApprovedArtworkUrl && isRasterImageFile({ fileUrl: params.fallbackApprovedArtworkUrl })
        ? params.fallbackApprovedArtworkUrl
        : null;
    const effectivePreviewFiles =
      resolvedFiles.previewFiles.length > 0
        ? resolvedFiles.previewFiles.map((f: any) => ({
            id: f.id,
            viewLabel: f.viewLabel || null,
            fileName: f.fileName,
            originalName: f.originalName || null,
            fileUrl: f.fileUrl,
          }))
        : fallbackUrl
        ? [
            {
              id: `fallback-${b.productionGroupId || idx}`,
              viewLabel: b.artworkCode || "Arte Aprovada",
              fileName: fallbackUrl.split("/").pop() || "arte-aprovada",
              originalName: null,
              fileUrl: fallbackUrl,
            },
          ]
        : [];
    const effectivePrimaryPreviewUrl = resolvedFiles.primaryPreviewUrl || fallbackUrl || null;
    const versionSuffix =
      (b.artworkVersionNumber ?? resolvedFiles.versionNumber)
        ? ` (v${b.artworkVersionNumber ?? resolvedFiles.versionNumber})`
        : "";
    const artworkLabel = b.artworkName
      ? `${b.artworkName}${versionSuffix}`
      : b.artworkCode
      ? `${b.artworkCode}${versionSuffix}`
      : "Arte não vinculada";

    const sizesOrder = sortSizes(Array.from(b.sizeSet));
    const orderedGenders = sortGenders(Array.from(b.genderMap.keys()));
    const gradeByGender = orderedGenders.map((g) => b.genderMap.get(g)!);

    return {
      id: b.productionGroupId || `group-${idx + 1}`,
      groupIndex: idx + 1,
      productionGroupId: b.productionGroupId,
      modelName: b.modelName,
      isCustomModel: b.isCustomModel,
      colorName: b.colorName,
      artworkId: b.artworkId,
      artworkVersionId: b.artworkVersionId || resolvedFiles.versionId,
      artworkCode: b.artworkCode,
      artworkName: b.artworkName,
      artworkVersionNumber: b.artworkVersionNumber ?? resolvedFiles.versionNumber,
      artworkLabel,
      previewFiles: effectivePreviewFiles,
      productionFiles: resolvedFiles.productionFiles.map((f: any) => ({
        id: f.id,
        viewLabel: f.viewLabel || null,
        fileName: f.fileName,
        originalName: f.originalName || null,
        fileExtension: f.fileExtension,
        fileUrl: f.fileUrl,
      })),
      primaryPreviewUrl: effectivePrimaryPreviewUrl,
      fabricName: b.fabricName,
      collarName: b.collarName,
      printPosition: b.printPosition,
      optionals: b.optionals,
      observations: b.observations,
      totalQuantity: b.totalQuantity,
      sizesOrder,
      gradeByGender,
      sizeTotals: b.sizeTotals,
      personalizations: b.personalizations,
      hasMissingArtworkOrColorLink: b.hasMissingArtworkOrColorLink,
    };
  });

  // Agrupar hierarquicamente por Modelagem → Cor → Arte Aprovada
  const sectionMap = new Map<string, PrintModelSection>();
  for (const grp of flatGroups) {
    const mKey = grp.modelName.toLowerCase();
    if (!sectionMap.has(mKey)) {
      sectionMap.set(mKey, {
        modelIndex: sectionMap.size + 1,
        modelName: grp.modelName,
        totalQuantity: 0,
        groups: [],
      });
    }
    const sec = sectionMap.get(mKey)!;
    sec.totalQuantity += grp.totalQuantity;
    sec.groups.push(grp);
  }

  // Dentro de cada Modelagem, ordenar grupos por Cor e depois por Código da Arte para leitura clara na produção
  const modelSections = Array.from(sectionMap.values()).map((sec) => ({
    ...sec,
    groups: [...sec.groups].sort((a, b) => {
      const colorCmp = a.colorName.localeCompare(b.colorName, "pt-BR");
      if (colorCmp !== 0) return colorCmp;
      return (a.artworkCode || a.artworkLabel).localeCompare(b.artworkCode || b.artworkLabel, "pt-BR", {
        numeric: true,
      });
    }),
  }));

  return {
    hasStructuredGroups: true,
    modelSections,
    flatGroups,
    legacyLinkAudit,
  };
}

/**
 * Resolve preço unitário de uma modelagem negociada exigindo modelagem ativa do catálogo oficial.
 * Em edições de fichas legadas/existentes, preserva vínculos já salvos anteriormente na mesma ficha.
 */
export async function resolveRequirementPricing(
  reqItem: {
    catalogProductId?: string | null;
    productModel?: string;
    isCustomModel?: boolean;
    customModelName?: string | null;
    negotiatedQuantity?: number;
    unitPrice?: number | string;
  },
  options?: {
    allowExistingProductIds?: Set<string>;
    allowExistingCustomNames?: Set<string>;
  }
): Promise<{
  catalogProductId: string | null;
  productModel: string;
  isCustomModel: boolean;
  customModelName: string | null;
  unitPrice: number;
  subtotal: number;
  error?: string;
}> {
  const safeQty = Math.max(1, Number(reqItem.negotiatedQuantity || 1));
  const rawModelName = (reqItem.productModel || "").trim();
  const rawCustomName = (reqItem.customModelName || "").trim();
  const wantsCustom =
    reqItem.isCustomModel === true || rawModelName.toLowerCase() === "outros";

  // Preservar modelagem customizada legada APENAS quando já existia na ficha sendo editada
  if (wantsCustom) {
    const candidateName = rawCustomName || rawModelName;
    if (
      candidateName &&
      options?.allowExistingCustomNames?.has(candidateName.toLowerCase())
    ) {
      const rawNum =
        typeof reqItem.unitPrice === "number"
          ? reqItem.unitPrice
          : parseFloat(String(reqItem.unitPrice || "0").replace(/\./g, "").replace(",", "."));
      const unitPrice = Number.isFinite(rawNum) && rawNum > 0 ? Number(rawNum.toFixed(2)) : 0;
      if (unitPrice <= 0) {
        return {
          catalogProductId: null,
          productModel: candidateName,
          isCustomModel: true,
          customModelName: candidateName,
          unitPrice: 0,
          subtotal: 0,
          error: `Informe um valor unitário maior que zero para o modelo legado '${candidateName}'.`,
        };
      }
      return {
        catalogProductId: null,
        productModel: candidateName,
        isCustomModel: true,
        customModelName: candidateName,
        unitPrice,
        subtotal: Number((safeQty * unitPrice).toFixed(2)),
      };
    }

    return {
      catalogProductId: null,
      productModel: "",
      isCustomModel: false,
      customModelName: null,
      unitPrice: 0,
      subtotal: 0,
      error:
        "Cadastro de modelagem avulsa ('Outros') não é permitido em novas fichas. Selecione uma modelagem ativa cadastrada pelo Administrador.",
    };
  }

  let catalogProduct = null;
  if (reqItem.catalogProductId) {
    catalogProduct = await prisma.catalogProduct.findUnique({
      where: { id: reqItem.catalogProductId },
    });
  } else if (rawModelName) {
    catalogProduct = await prisma.catalogProduct.findFirst({
      where: {
        OR: [{ code: rawModelName.toUpperCase() }, { name: rawModelName }],
      },
    });
  }

  if (!catalogProduct) {
    return {
      catalogProductId: null,
      productModel: rawModelName,
      isCustomModel: false,
      customModelName: null,
      unitPrice: 0,
      subtotal: 0,
      error: `Modelagem '${rawModelName || reqItem.catalogProductId || "não informada"}' não existe no catálogo oficial. Solicite o cadastro ao administrador.`,
    };
  }

  const isAllowedExisting = Boolean(options?.allowExistingProductIds?.has(catalogProduct.id));
  if (!catalogProduct.isActive && !isAllowedExisting) {
    return {
      catalogProductId: null,
      productModel: catalogProduct.name,
      isCustomModel: false,
      customModelName: null,
      unitPrice: 0,
      subtotal: 0,
      error: `A modelagem '${catalogProduct.name}' está desativada e não pode ser selecionada em novas fichas.`,
    };
  }

  const finalModelName = catalogProduct.name;
  const unitPrice = Number(catalogProduct.basePrice.toFixed(2));
  return {
    catalogProductId: catalogProduct.id,
    productModel: finalModelName,
    isCustomModel: false,
    customModelName: null,
    unitPrice,
    subtotal: Number((safeQty * unitPrice).toFixed(2)),
  };
}
