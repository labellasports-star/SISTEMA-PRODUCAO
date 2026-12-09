export interface BatchItemAllocation {
  quotationItemId: string;
  quantity: number;
}

export interface BatchCompositionV2 {
  version: 2;
  allocations: BatchItemAllocation[];
  sizeGrid: Record<string, number>;
}

export interface BatchCompositionResolution {
  status: "COMPLETE" | "INCOMPLETE";
  reason: string | null;
  items: any[];
  allocations: BatchItemAllocation[];
}

function normalizeAllocations(raw: BatchItemAllocation[]): BatchItemAllocation[] {
  const byItem = new Map<string, number>();
  for (const entry of raw || []) {
    if (!entry || typeof entry.quotationItemId !== "string") continue;
    const id = entry.quotationItemId.trim();
    const qty = Number(entry.quantity);
    if (!id || !Number.isInteger(qty) || qty <= 0) continue;
    byItem.set(id, (byItem.get(id) || 0) + qty);
  }
  return Array.from(byItem.entries()).map(([quotationItemId, quantity]) => ({
    quotationItemId,
    quantity,
  }));
}

/**
 * Faz parse estrito de `OpBatch.sizeGridJson` no formato versionado v2 (vínculos reais com QuotationItem).
 * Lotes antigos que armazenam apenas quantidade ou mapa simples de tamanhos retornam `null`
 * (nunca inferimos ou estimamos modelagens/personalizações ausentes).
 */
export function parseBatchComposition(rawJson?: string | null): BatchCompositionV2 | null {
  if (!rawJson || typeof rawJson !== "string") return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.version !== 2 || !Array.isArray(parsed.allocations)) return null;

    const cleanAllocations: BatchItemAllocation[] = [];
    for (const entry of parsed.allocations) {
      if (
        !entry ||
        typeof entry.quotationItemId !== "string" ||
        !entry.quotationItemId.trim() ||
        !Number.isInteger(entry.quantity) ||
        entry.quantity <= 0
      ) {
        return null;
      }
      cleanAllocations.push({
        quotationItemId: entry.quotationItemId.trim(),
        quantity: entry.quantity,
      });
    }

    if (cleanAllocations.length === 0) return null;

    const normalized = normalizeAllocations(cleanAllocations);
    const sizeGrid: Record<string, number> =
      parsed.sizeGrid && typeof parsed.sizeGrid === "object" && !Array.isArray(parsed.sizeGrid)
        ? parsed.sizeGrid
        : {};

    return {
      version: 2,
      allocations: normalized,
      sizeGrid,
    };
  } catch {
    return null;
  }
}

/**
 * Gera alocações completas (100% dos QuotationItem da ficha) para o lote único inicial da OP.
 */
export function buildFullOpAllocations(quotationItems: any[]): BatchItemAllocation[] {
  return normalizeAllocations(
    (quotationItems || [])
      .filter((it) => it && it.id && Number(it.quantity) > 0)
      .map((it) => ({
        quotationItemId: String(it.id),
        quantity: Number(it.quantity),
      }))
  );
}

/**
 * Serializa a composição v2 (allocations + sizeGrid derivado dos itens reais) para gravação em `OpBatch.sizeGridJson`.
 */
export function serializeBatchComposition(
  allocations: BatchItemAllocation[],
  quotationItems: any[]
): string {
  const itemById = new Map<string, any>();
  const orderIndex = new Map<string, number>();
  (quotationItems || []).forEach((it, idx) => {
    if (it && it.id) {
      itemById.set(String(it.id), it);
      orderIndex.set(String(it.id), idx);
    }
  });

  const normalized = normalizeAllocations(allocations).sort((a, b) => {
    const ia = orderIndex.get(a.quotationItemId) ?? Number.MAX_SAFE_INTEGER;
    const ib = orderIndex.get(b.quotationItemId) ?? Number.MAX_SAFE_INTEGER;
    return ia - ib;
  });

  const sizeGrid: Record<string, number> = {};
  for (const alloc of normalized) {
    const it = itemById.get(alloc.quotationItemId);
    if (it && it.size) {
      const sz = String(it.size).trim();
      sizeGrid[sz] = (sizeGrid[sz] || 0) + alloc.quantity;
    }
  }

  const payload: BatchCompositionV2 = {
    version: 2,
    allocations: normalized,
    sizeGrid,
  };
  return JSON.stringify(payload);
}

/**
 * Resolve os itens reais (modelagens, quantidades e personalizações) de um lote específico.
 * Regras estritas:
 * - Em OP com lote único (1/1) cuja quantidade corresponde à OP inteira, todos os itens pertencem ao lote único.
 * - Em OP desmembrada (2+ lotes), exige composição v2 registrada e consistente com `batch.quantity` e `quotationItems`.
 * - Jamais retorna itens da OP inteira para um sublote sem composição registrada nem estima distribuição.
 */
export function resolveBatchCompositionForDisplay(
  batch: { id: string; quantity: number; subdivisionCode?: string | null; sizeGridJson?: string | null },
  allBatches: Array<{ id: string; quantity: number }>,
  quotationItems: any[]
): BatchCompositionResolution {
  const itemsList = Array.isArray(quotationItems) ? quotationItems : [];
  const itemById = new Map<string, any>(itemsList.map((it) => [String(it.id), it]));
  const totalItemsQty = itemsList.reduce((acc, it) => acc + Number(it.quantity || 0), 0);

  const parsed = parseBatchComposition(batch.sizeGridJson);
  if (parsed) {
    let allocatedSum = 0;
    const resolvedItems: any[] = [];
    let valid = true;

    for (const alloc of parsed.allocations) {
      const sourceItem = itemById.get(alloc.quotationItemId);
      if (!sourceItem || alloc.quantity > Number(sourceItem.quantity || 0)) {
        valid = false;
        break;
      }
      allocatedSum += alloc.quantity;
      const unitPrice = Number(sourceItem.unitPrice || 0);
      resolvedItems.push({
        ...sourceItem,
        quantity: alloc.quantity,
        subtotal: Number((unitPrice * alloc.quantity).toFixed(2)),
      });
    }

    if (valid && allocatedSum === Number(batch.quantity || 0) && resolvedItems.length > 0) {
      return {
        status: "COMPLETE",
        reason: null,
        items: resolvedItems,
        allocations: parsed.allocations,
      };
    }

    // Lote único 1/1 intacto com composição desatualizada ainda equivale integralmente à OP única
    if ((allBatches || []).length === 1 && Number(batch.quantity || 0) === totalItemsQty && itemsList.length > 0) {
      return {
        status: "COMPLETE",
        reason: null,
        items: itemsList,
        allocations: buildFullOpAllocations(itemsList),
      };
    }

    return {
      status: "INCOMPLETE",
      reason:
        "A composição registrada deste lote está incompleta ou diverge dos itens atuais da OP. Utilize a impressão da OP inteira.",
      items: [],
      allocations: [],
    };
  }

  // Sem composição v2 gravada: apenas um lote único (1/1) com o total integral da OP tem composição inequívoca
  if ((allBatches || []).length === 1 && Number(batch.quantity || 0) === totalItemsQty && itemsList.length > 0) {
    return {
      status: "COMPLETE",
      reason: null,
      items: itemsList,
      allocations: buildFullOpAllocations(itemsList),
    };
  }

  return {
    status: "INCOMPLETE",
    reason:
      "A composição detalhada (modelagens e personalizações) deste lote não foi registrada na separação. Para evitar divergências, imprima a OP inteira ou realize um novo desmembramento com seleção de peças.",
    items: [],
    allocations: [],
  };
}

/**
 * Valida e calcula as composições resultantes de um fracionamento parcial (`/batches/:batchId/split`)
 * com vínculos explícitos das peças separadas para o novo lote.
 */
export function validateSplitAllocations(params: {
  sourceBatch: { id: string; quantity: number; sizeGridJson?: string | null };
  allBatches: Array<{ id: string; quantity: number }>;
  quotationItems: any[];
  splitQuantity: number;
  requestedAllocations: Array<{ quotationItemId?: string; quantity?: number }>;
}): { ok: boolean; remainingJson?: string; movedJson?: string; error?: string } {
  const { sourceBatch, allBatches, quotationItems, splitQuantity, requestedAllocations } = params;
  const normalizedMoved = normalizeAllocations(requestedAllocations as BatchItemAllocation[]);

  if (normalizedMoved.length === 0) {
    return {
      ok: false,
      error: "Selecione ao menos uma peça/item para compor o novo lote desmembrado.",
    };
  }

  const movedSum = normalizedMoved.reduce((sum, a) => sum + a.quantity, 0);
  if (movedSum !== splitQuantity) {
    return {
      ok: false,
      error: `A soma das peças selecionadas (${movedSum} pcs) deve ser exatamente igual à quantidade desmembrada (${splitQuantity} pcs).`,
    };
  }

  // Descobrir a composição atual do lote de origem
  const sourceResolution = resolveBatchCompositionForDisplay(sourceBatch, allBatches, quotationItems);
  if (sourceResolution.status !== "COMPLETE") {
    return {
      ok: false,
      error:
        "Este lote antigo possui apenas quantidade total sem composição detalhada registrada. Não é possível separar peças específicas a partir dele sem estimativas.",
    };
  }

  const availableMap = new Map<string, number>(
    sourceResolution.allocations.map((a) => [a.quotationItemId, a.quantity])
  );

  for (const alloc of normalizedMoved) {
    const avail = availableMap.get(alloc.quotationItemId) || 0;
    if (alloc.quantity > avail) {
      return {
        ok: false,
        error: `A quantidade selecionada (${alloc.quantity} pcs) excede o saldo disponível (${avail} pcs) do item neste lote.`,
      };
    }
    availableMap.set(alloc.quotationItemId, avail - alloc.quantity);
  }

  const remainingAllocations: BatchItemAllocation[] = [];
  for (const [quotationItemId, qty] of availableMap.entries()) {
    if (qty > 0) {
      remainingAllocations.push({ quotationItemId, quantity: qty });
    }
  }

  const remainingSum = remainingAllocations.reduce((sum, a) => sum + a.quantity, 0);
  if (remainingSum !== sourceBatch.quantity - splitQuantity) {
    return {
      ok: false,
      error: "Inconsistência na conservação de peças durante o desmembramento do lote.",
    };
  }

  return {
    ok: true,
    remainingJson: serializeBatchComposition(remainingAllocations, quotationItems),
    movedJson: serializeBatchComposition(normalizedMoved, quotationItems),
  };
}

/**
 * Valida a distribuição completa de peças/itens entre sublotes no desmembramento da OP (`/subdivide`).
 * Garante conservação exata: nenhuma peça perdida, duplicada ou atribuída por estimativa.
 */
export function validateSubdivisionAllocations(params: {
  quotationItems: any[];
  subdivisions: Array<{
    quantity?: number;
    allocations?: Array<{ quotationItemId?: string; quantity?: number }>;
  }>;
}): { ok: boolean; compositionsJson?: string[]; error?: string } {
  const { quotationItems, subdivisions } = params;
  const itemById = new Map<string, any>((quotationItems || []).map((it) => [String(it.id), it]));

  const totalsAllocatedByItem = new Map<string, number>();
  const compositionsJson: string[] = [];

  for (let i = 0; i < subdivisions.length; i++) {
    const part = subdivisions[i];
    const normalized = normalizeAllocations((part.allocations || []) as BatchItemAllocation[]);
    const partSum = normalized.reduce((acc, a) => acc + a.quantity, 0);

    if (partSum !== part.quantity) {
      return {
        ok: false,
        error: `No sublote ${i + 1}/${subdivisions.length}, a soma das peças selecionadas (${partSum} pcs) difere da quantidade informada (${part.quantity} pcs).`,
      };
    }

    for (const alloc of normalized) {
      if (!itemById.has(alloc.quotationItemId)) {
        return {
          ok: false,
          error: `Item inválido (${alloc.quotationItemId}) informado no sublote ${i + 1}/${subdivisions.length}.`,
        };
      }
      totalsAllocatedByItem.set(
        alloc.quotationItemId,
        (totalsAllocatedByItem.get(alloc.quotationItemId) || 0) + alloc.quantity
      );
    }

    compositionsJson.push(serializeBatchComposition(normalized, quotationItems));
  }

  for (const item of quotationItems || []) {
    const expectedQty = Number(item.quantity || 0);
    const allocatedQty = totalsAllocatedByItem.get(String(item.id)) || 0;
    if (allocatedQty !== expectedQty) {
      const label = [item.productModel, item.size, item.customName, item.customNumber]
        .filter(Boolean)
        .join(" / ");
      return {
        ok: false,
        error: `Distribuição incompleta ou excedente para "${label}": esperado ${expectedQty} pcs, alocado ${allocatedQty} pcs entre os sublotes.`,
      };
    }
  }

  return { ok: true, compositionsJson };
}

const CANONICAL_SIZE_ORDER = [
  "2ANOS", "4ANOS", "6ANOS", "8ANOS", "10ANOS", "12ANOS", "14ANOS", "16ANOS",
  "2", "4", "6", "8", "10", "12", "14", "16",
  "PP", "P", "M", "G", "GG", "XG", "XXG", "XGG", "EG", "EGG",
  "X1", "X2", "X3", "X4", "X5", "X6", "EXG", "G1", "G2", "G3", "U",
];

function sortSizeKeys(keys: string[]): string[] {
  return [...keys].sort((a, b) => {
    const ia = CANONICAL_SIZE_ORDER.indexOf(a.toUpperCase());
    const ib = CANONICAL_SIZE_ORDER.indexOf(b.toUpperCase());
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b, "pt-BR", { numeric: true });
  });
}

export interface OperationalBatchItemSummary {
  id: string;
  productModel: string;
  colorName: string | null;
  gender: string;
  size: string;
  quantity: number;
  customName: string | null;
  customNumber: string | null;
  artworkCode: string | null;
  fabricType: string | null;
  collarType: string | null;
}

export interface BatchOperationalGridResolution {
  status: "COMPLETE" | "LEGACY_GRID" | "INCOMPLETE";
  sizeGrid: Record<string, number>;
  items: OperationalBatchItemSummary[];
}

/**
 * Resolve a grade real de tamanhos e os itens vinculados a um lote específico
 * para preenchimento automático no Despache (Setor 11) e Expedição (Setor 14).
 * Jamais estima ou inventa percentuais quando a composição não foi registrada.
 */
export function resolveBatchSizeGridForOperation(
  batch: { id: string; quantity: number; subdivisionCode?: string | null; sizeGridJson?: string | null },
  allBatches: Array<{ id: string; quantity: number }>,
  quotationItems: any[]
): BatchOperationalGridResolution {
  const comp = resolveBatchCompositionForDisplay(batch, allBatches, quotationItems);

  if (comp.status === "COMPLETE" && comp.items.length > 0) {
    const rawMap: Record<string, number> = {};
    const items: OperationalBatchItemSummary[] = [];

    for (const it of comp.items) {
      const qty = Number(it.quantity || 0);
      if (qty <= 0) continue;
      const sz = String(it.size || "").trim();
      if (sz) {
        rawMap[sz] = (rawMap[sz] || 0) + qty;
      }
      items.push({
        id: String(it.id || ""),
        productModel: String(
          it.isCustomModel && it.customModelName ? it.customModelName : it.productModel || "Peça"
        ).trim(),
        colorName: it.colorName ? String(it.colorName).trim() : null,
        gender: String(it.gender || "UNISSEX").trim(),
        size: sz || "U",
        quantity: qty,
        customName: it.customName ? String(it.customName).trim() : null,
        customNumber:
          it.customNumber !== null && it.customNumber !== undefined && String(it.customNumber).trim() !== ""
            ? String(it.customNumber).trim()
            : null,
        artworkCode: it.artworkCode ? String(it.artworkCode).trim() : null,
        fabricType: it.fabricType ? String(it.fabricType).trim() : null,
        collarType: it.collarType ? String(it.collarType).trim() : null,
      });
    }

    const sortedGrid: Record<string, number> = {};
    for (const k of sortSizeKeys(Object.keys(rawMap))) {
      if (rawMap[k] > 0) sortedGrid[k] = rawMap[k];
    }
    const gridSum = Object.values(sortedGrid).reduce((acc, q) => acc + q, 0);
    if (gridSum === Number(batch.quantity || 0)) {
      return {
        status: "COMPLETE",
        sizeGrid: sortedGrid,
        items,
      };
    }
  }

  // Fallback seguro para lotes legados que gravaram apenas um mapa simples { "P": 2, "M": 3 } em sizeGridJson
  if (batch.sizeGridJson && typeof batch.sizeGridJson === "string") {
    try {
      const parsed = JSON.parse(batch.sizeGridJson);
      const candidateMap =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? parsed.version === 2 && parsed.sizeGrid && typeof parsed.sizeGrid === "object"
            ? parsed.sizeGrid
            : parsed.version === undefined
            ? parsed
            : null
          : null;

      if (candidateMap) {
        const cleanMap: Record<string, number> = {};
        let sum = 0;
        for (const [k, v] of Object.entries(candidateMap)) {
          const qty = Number(v);
          if (typeof k === "string" && k.trim() && Number.isInteger(qty) && qty > 0) {
            cleanMap[k.trim()] = qty;
            sum += qty;
          }
        }
        if (sum === Number(batch.quantity || 0) && sum > 0) {
          const sortedGrid: Record<string, number> = {};
          for (const k of sortSizeKeys(Object.keys(cleanMap))) {
            sortedGrid[k] = cleanMap[k];
          }
          return {
            status: "LEGACY_GRID",
            sizeGrid: sortedGrid,
            items: [],
          };
        }
      }
    } catch {
      // Ignora JSON inválido
    }
  }

  return {
    status: "INCOMPLETE",
    sizeGrid: {},
    items: [],
  };
}
