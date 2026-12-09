export const GENDER_OPTIONS = [
  { value: "MASCULINO", label: "Masculino" },
  { value: "FEMININO", label: "Feminino" },
  { value: "INFANTIL", label: "Infantil" },
  { value: "UNISSEX", label: "Unissex" },
];

export const GENDER_LABELS: Record<string, string> = {
  MASCULINO: "Masculino",
  FEMININO: "Feminino",
  INFANTIL: "Infantil",
  UNISSEX: "Unissex",
};

export const INFANTIL_SIZES = ["2ANOS", "4ANOS", "6ANOS", "8ANOS", "10ANOS", "12ANOS", "14ANOS", "16ANOS"];
export const ADULT_SIZES = ["PP", "P", "M", "G", "GG", "XG", "X1", "X2", "X3", "X4", "X5", "X6"];

export const DEFAULT_FABRICS = [
  "Dry Fit Tradicional",
  "Dry Fit Colmeia",
  "Poliamida UV50+",
  "Helanca Premium",
  "Cacharrel",
];

export const DEFAULT_COLLARS = ["Gola Careca", "Gola V", "Gola Polo", "Gola Padre"];

export function getAvailableSizesForGender(gender: string): string[] {
  if (gender === "INFANTIL") return INFANTIL_SIZES;
  if (["MASCULINO", "FEMININO", "UNISSEX"].includes(gender)) return ADULT_SIZES;
  return [];
}

export function isSizeCompatibleWithGender(size: string, gender: string): boolean {
  if (!size || !gender) return false;
  const upperSize = size.toUpperCase().trim();
  if (gender === "INFANTIL") {
    return INFANTIL_SIZES.includes(upperSize) || ["2", "4", "6", "8", "10", "12", "14", "16"].includes(upperSize);
  }
  if (["MASCULINO", "FEMININO", "UNISSEX"].includes(gender)) {
    return ADULT_SIZES.includes(upperSize) || ["XXG", "EXG", "U"].includes(upperSize);
  }
  return false;
}

export function parseOptionsList(str?: string | null): string[] {
  if (!str) return [];
  try {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
  } catch {
    // Fallback para lista separada por vírgula
  }
  return String(str)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getAvailableGendersForProduct(product: any | null, isCustomProduct: boolean) {
  if (isCustomProduct || !product?.availableGenders) return GENDER_OPTIONS;
  const parsed = parseOptionsList(product.availableGenders).map((g) => g.toUpperCase());
  if (parsed.length === 0) return GENDER_OPTIONS;
  const filtered = GENDER_OPTIONS.filter((opt) => parsed.includes(opt.value));
  return filtered.length > 0 ? filtered : GENDER_OPTIONS;
}

export function parseMonetaryInput(val: string | number | null | undefined): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const cleaned = String(val).trim().replace(/^R\$\s*/i, "");
  if (cleaned.includes(",")) {
    const normalized = cleaned.replace(/\./g, "").replace(",", ".");
    const num = parseFloat(normalized);
    return Number.isNaN(num) ? 0 : num;
  }
  const num = parseFloat(cleaned);
  return Number.isNaN(num) ? 0 : num;
}

export function formatCurrencyBR(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  return `R$ ${safe.toFixed(2).replace(".", ",")}`;
}

export interface PieceCustomization {
  customName?: string;
  customNumber?: string;
}

export interface GradeRow {
  key: number;
  gender: string;
  size: string;
  quantity: string;
  pieces?: PieceCustomization[];
  customName?: string;
  customNumber?: string;
}

export interface ModelCustomizations {
  "Escudo TPU 3D": boolean;
  "Nome Individual": boolean;
  "Número Individual": boolean;
}

export interface ModelagemForm {
  uid: number;
  selectedProduct: any | null;
  isCustomProduct: boolean;
  customProductName: string;
  customUnitPrice: string;
  selectedFabric: string;
  isCustomFabric: boolean;
  customFabricName: string;
  selectedCollar: string;
  isCustomCollar: boolean;
  customCollarName: string;
  selectedCustomizations: ModelCustomizations;
  extraCustomizationNotes?: string;
  grade: GradeRow[];
}

export function createEmptyGradeRow(key: number, gender = "", size = "", quantity = ""): GradeRow {
  return {
    key,
    gender,
    size,
    quantity,
    pieces: [],
  };
}

export function getPiecesForRow(row: GradeRow, count: number): PieceCustomization[] {
  const existing = row.pieces || [];
  const result: PieceCustomization[] = [];
  for (let i = 0; i < count; i++) {
    result.push(existing[i] || { customName: "", customNumber: "" });
  }
  return result;
}

export function createDefaultModelagem(
  uid: number,
  firstGradeKey: number,
  catalogProducts: any[]
): ModelagemForm {
  if (catalogProducts && catalogProducts.length > 0) {
    const firstProd = catalogProducts[0];
    const fabrics = parseOptionsList(firstProd.availableFabrics);
    const collars = parseOptionsList(firstProd.availableCollars);
    return {
      uid,
      selectedProduct: firstProd,
      isCustomProduct: false,
      customProductName: "",
      customUnitPrice: "38,90",
      selectedFabric: fabrics[0] || DEFAULT_FABRICS[0],
      isCustomFabric: false,
      customFabricName: "",
      selectedCollar: collars[0] || DEFAULT_COLLARS[0],
      isCustomCollar: false,
      customCollarName: "",
      selectedCustomizations: {
        "Escudo TPU 3D": false,
        "Nome Individual": false,
        "Número Individual": false,
      },
      extraCustomizationNotes: "",
      grade: [createEmptyGradeRow(firstGradeKey)],
    };
  }

  return {
    uid,
    selectedProduct: null,
    isCustomProduct: false,
    customProductName: "",
    customUnitPrice: "0,00",
    selectedFabric: DEFAULT_FABRICS[0],
    isCustomFabric: false,
    customFabricName: "",
    selectedCollar: DEFAULT_COLLARS[0],
    isCustomCollar: false,
    customCollarName: "",
    selectedCustomizations: {
      "Escudo TPU 3D": false,
      "Nome Individual": false,
      "Número Individual": false,
    },
    extraCustomizationNotes: "",
    grade: [createEmptyGradeRow(firstGradeKey)],
  };
}

export function getModelDisplayName(model: ModelagemForm): string {
  if (model.isCustomProduct) {
    return model.customProductName.trim() || "Modelo Personalizado (Outros)";
  }
  return model.selectedProduct?.name || "Modelo do Catálogo";
}

export function getModelFabricName(model: ModelagemForm): string {
  if (model.isCustomFabric) {
    return model.customFabricName.trim() || "Tecido Personalizado";
  }
  return model.selectedFabric || DEFAULT_FABRICS[0];
}

export function getModelCollarName(model: ModelagemForm): string {
  if (model.isCustomCollar) {
    return model.customCollarName.trim() || "Gola Personalizada";
  }
  return model.selectedCollar || DEFAULT_COLLARS[0];
}

export function buildCustomizationNotes(
  customizations: ModelCustomizations,
  extraNotes?: string
): string {
  const parts: string[] = [];
  if (customizations["Escudo TPU 3D"]) parts.push("Escudo TPU 3D (+R$ 15)");
  if (customizations["Nome Individual"]) parts.push("Nome");
  if (customizations["Número Individual"]) parts.push("Número");
  if (extraNotes && extraNotes.trim()) {
    parts.push(extraNotes.trim());
  }
  return parts.join(", ");
}

function extractExtraCustomizationNotes(rawNotes: string): string {
  if (!rawNotes.trim()) return "";
  const tokens = rawNotes
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const extras = tokens.filter((token) => {
    if (/TPU|ESCUDO/i.test(token)) return false;
    if (/^Nome(\s+Individual)?$/i.test(token)) return false;
    if (/^N[uú]mero(\s+Individual)?$/i.test(token)) return false;
    return true;
  });
  return extras.join(", ");
}

export interface ModelCalculation {
  quantity: number;
  baseUnit: number;
  tpuExtra: number;
  effectiveUnit: number;
  subtotal: number;
}

export function calculateModelTotals(model: ModelagemForm): ModelCalculation {
  const quantity = (model.grade || []).reduce((sum, row) => {
    const q = Number(row.quantity);
    return sum + (Number.isFinite(q) && q > 0 ? Math.floor(q) : 0);
  }, 0);
  const baseUnit = model.isCustomProduct
    ? parseMonetaryInput(model.customUnitPrice)
    : Number(model.selectedProduct?.basePrice || 0);
  const tpuExtra = model.selectedCustomizations["Escudo TPU 3D"] ? 15.0 : 0.0;
  const effectiveUnit = Number((baseUnit + tpuExtra).toFixed(2));
  const subtotal = Number((quantity * effectiveUnit).toFixed(2));
  return {
    quantity,
    baseUnit,
    tpuExtra,
    effectiveUnit,
    subtotal,
  };
}

export function calculateAllModelsTotals(models: ModelagemForm[]) {
  const perModel = models.map((m) => calculateModelTotals(m));
  const totalQuantity = perModel.reduce((acc, item) => acc + item.quantity, 0);
  const totalAmount = Number(perModel.reduce((acc, item) => acc + item.subtotal, 0).toFixed(2));

  const summaryParts = models.map((m, idx) => {
    const calc = perModel[idx];
    const name = getModelDisplayName(m);
    const fabric = getModelFabricName(m);
    return `${calc.quantity}x ${name}${fabric ? ` (${fabric})` : ""}`;
  });

  return {
    perModel,
    totalQuantity,
    totalAmount,
    productsSummary: summaryParts.join(" + "),
  };
}

export function buildItemGroupKey(item: any): string {
  const isCustomModel = Boolean(item.isCustomModel);
  const isCustomFabric = Boolean(item.isCustomFabric);
  const isCustomCollar = Boolean(item.isCustomCollar);
  const catalogKey = item.catalogProductId
    ? String(item.catalogProductId)
    : isCustomModel
    ? "CUSTOM"
    : "STD";
  const modelName =
    isCustomModel && item.customModelName?.trim()
      ? item.customModelName.trim()
      : (item.productModel || "Modelo Padrão").trim();
  const fabricName =
    isCustomFabric && item.customFabricName?.trim()
      ? item.customFabricName.trim()
      : (item.fabricType || "Padrão do Modelo").trim();
  const collarName =
    isCustomCollar && item.customCollarName?.trim()
      ? item.customCollarName.trim()
      : (item.collarType || "Padrão").trim();
  const optionals = (item.customizationNotes || "").trim();
  const unitPrice = Number(item.unitPrice || 0);
  const priceKey = isCustomModel ? unitPrice.toFixed(2) : "";

  return `${catalogKey}||${isCustomModel ? "1" : "0"}||${modelName}||${isCustomFabric ? "1" : "0"}||${fabricName}||${isCustomCollar ? "1" : "0"}||${collarName}||${optionals}||${priceKey}`;
}

export function groupSavedItemsIntoModels(
  savedItems: any[],
  catalogProducts: any[],
  nextModelUid: () => number,
  nextGradeKey: () => number
): ModelagemForm[] {
  if (!Array.isArray(savedItems) || savedItems.length === 0) {
    return [createDefaultModelagem(nextModelUid(), nextGradeKey(), catalogProducts)];
  }

  const groupedByModel = new Map<string, any[]>();
  for (const item of savedItems) {
    const key = buildItemGroupKey(item);
    const list = groupedByModel.get(key);
    if (list) {
      list.push(item);
    } else {
      groupedByModel.set(key, [item]);
    }
  }

  const result: ModelagemForm[] = [];

  for (const modelItems of groupedByModel.values()) {
    const firstItem = modelItems[0];
    const notes = String(firstItem.customizationNotes || "");
    const hasTpu = /TPU|ESCUDO/i.test(notes);
    const hasCustomName =
      /Nome/i.test(notes) || modelItems.some((it) => Boolean(it.customName && String(it.customName).trim()));
    const hasCustomNumber =
      /N[uú]mero/i.test(notes) ||
      modelItems.some(
        (it) =>
          it.customNumber !== null &&
          it.customNumber !== undefined &&
          String(it.customNumber).trim() !== ""
      );

    const savedUnit =
      typeof firstItem.unitPrice === "number" && firstItem.unitPrice > 0
        ? firstItem.unitPrice
        : firstItem.subtotal && firstItem.quantity
        ? firstItem.subtotal / firstItem.quantity
        : 38.9;
    const baseUnit = hasTpu
      ? Math.max(0.01, Number((savedUnit - 15).toFixed(2)))
      : Number(savedUnit.toFixed(2));

    let isCustomProduct = false;
    let customProductName = "";
    let customUnitPrice = "38,90";
    let selectedProduct: any = null;

    if (firstItem.isCustomModel || !firstItem.catalogProductId) {
      isCustomProduct = true;
      customProductName = firstItem.customModelName || firstItem.productModel || "";
      customUnitPrice = baseUnit.toFixed(2).replace(".", ",");
    } else {
      const prod = catalogProducts.find((p) => p.id === firstItem.catalogProductId);
      selectedProduct = prod || {
        id: firstItem.catalogProductId,
        name: firstItem.productModel,
        basePrice: baseUnit,
      };
    }

    const isCustomFabric = Boolean(firstItem.isCustomFabric);
    const customFabricName = isCustomFabric
      ? firstItem.customFabricName || firstItem.fabricType || ""
      : "";
    const selectedFabric = isCustomFabric
      ? DEFAULT_FABRICS[0]
      : firstItem.fabricType || DEFAULT_FABRICS[0];

    const isCustomCollar = Boolean(firstItem.isCustomCollar);
    const customCollarName = isCustomCollar
      ? firstItem.customCollarName || firstItem.collarType || ""
      : "";
    const selectedCollar = isCustomCollar
      ? DEFAULT_COLLARS[0]
      : firstItem.collarType || DEFAULT_COLLARS[0];

    // Reconstruir grade agrupando por gênero + tamanho na ordem salva
    const gradeMap = new Map<
      string,
      { gender: string; size: string; quantity: number; pieces: PieceCustomization[] }
    >();

    for (const item of modelItems) {
      const gender = (item.gender || "").trim().toUpperCase();
      const size = String(item.size || "").trim().toUpperCase();
      const gKey = `${gender}_${size}`;
      const itemQty = Number(item.quantity || 1);
      const itemPieces: PieceCustomization[] = [];

      for (let i = 0; i < itemQty; i++) {
        itemPieces.push({
          customName: i === 0 ? String(item.customName || "") : "",
          customNumber:
            i === 0 && item.customNumber !== null && item.customNumber !== undefined
              ? String(item.customNumber)
              : "",
        });
      }

      const existing = gradeMap.get(gKey);
      if (existing) {
        existing.quantity += itemQty;
        existing.pieces.push(...itemPieces);
      } else {
        gradeMap.set(gKey, {
          gender,
          size,
          quantity: itemQty,
          pieces: itemPieces,
        });
      }
    }

    const reconstructedGrade: GradeRow[] = [];
    for (const g of gradeMap.values()) {
      reconstructedGrade.push({
        key: nextGradeKey(),
        gender: g.gender,
        size: g.size,
        quantity: String(g.quantity),
        pieces: g.pieces,
      });
    }

    result.push({
      uid: nextModelUid(),
      selectedProduct,
      isCustomProduct,
      customProductName,
      customUnitPrice,
      selectedFabric,
      isCustomFabric,
      customFabricName,
      selectedCollar,
      isCustomCollar,
      customCollarName,
      selectedCustomizations: {
        "Escudo TPU 3D": hasTpu,
        "Nome Individual": hasCustomName,
        "Número Individual": hasCustomNumber,
      },
      extraCustomizationNotes: extractExtraCustomizationNotes(notes),
      grade: reconstructedGrade.length > 0 ? reconstructedGrade : [createEmptyGradeRow(nextGradeKey())],
    });
  }

  return result;
}

export function validateAndBuildItemsPayload(
  models: ModelagemForm[],
  options?: { allowLegacyCustom?: boolean }
): {
  itemsPayload: any[];
  totalQuantity: number;
  totalAmount: number;
  productsSummary: string;
  error?: string;
} {
  if (!models || models.length === 0) {
    return {
      itemsPayload: [],
      totalQuantity: 0,
      totalAmount: 0,
      productsSummary: "",
      error: "Adicione pelo menos uma modelagem à ficha.",
    };
  }

  const itemsPayload: any[] = [];

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    const label = `Modelagem ${mIdx + 1}`;

    if (model.isCustomProduct) {
      if (!options?.allowLegacyCustom) {
        return {
          itemsPayload: [],
          totalQuantity: 0,
          totalAmount: 0,
          productsSummary: "",
          error: `${label}: Cadastro de modelagem avulsa ('Outros') não é permitido. Selecione uma modelagem ativa do catálogo oficial.`,
        };
      }
      if (!model.customProductName.trim()) {
        return {
          itemsPayload: [],
          totalQuantity: 0,
          totalAmount: 0,
          productsSummary: "",
          error: `${label}: Informe o nome do modelo legado.`,
        };
      }
      const unitVal = parseMonetaryInput(model.customUnitPrice);
      if (unitVal <= 0) {
        return {
          itemsPayload: [],
          totalQuantity: 0,
          totalAmount: 0,
          productsSummary: "",
          error: `${label}: Informe um valor unitário maior que zero.`,
        };
      }
    } else if (!model.selectedProduct) {
      return {
        itemsPayload: [],
        totalQuantity: 0,
        totalAmount: 0,
        productsSummary: "",
        error: `${label}: Nenhuma modelagem cadastrada ou selecionada. Solicite o cadastro ao administrador.`,
      };
    }

    if (model.isCustomFabric && !model.customFabricName.trim()) {
      return {
        itemsPayload: [],
        totalQuantity: 0,
        totalAmount: 0,
        productsSummary: "",
        error: `${label}: Informe o tecido desejado quando 'Outros' for selecionado.`,
      };
    }

    if (model.isCustomCollar && !model.customCollarName.trim()) {
      return {
        itemsPayload: [],
        totalQuantity: 0,
        totalAmount: 0,
        productsSummary: "",
        error: `${label}: Informe o tipo de gola desejado quando 'Outros' for selecionado.`,
      };
    }

    if (!model.grade || model.grade.length === 0) {
      return {
        itemsPayload: [],
        totalQuantity: 0,
        totalAmount: 0,
        productsSummary: "",
        error: `${label}: Informe pelo menos uma linha na grade de tamanhos.`,
      };
    }

    const allowedGenders = getAvailableGendersForProduct(
      model.selectedProduct,
      model.isCustomProduct
    ).map((g) => g.value);

    for (const row of model.grade) {
      const qtyNum = Number(row.quantity);
      if (
        !row.gender ||
        !row.size.trim() ||
        !isSizeCompatibleWithGender(row.size, row.gender) ||
        !Number.isSafeInteger(qtyNum) ||
        qtyNum < 1
      ) {
        return {
          itemsPayload: [],
          totalQuantity: 0,
          totalAmount: 0,
          productsSummary: "",
          error: `${label}: Selecione um gênero e um tamanho compatível em cada linha da grade (quantidade mínima de 1 peça).`,
        };
      }

      if (!model.isCustomProduct && !allowedGenders.includes(row.gender.toUpperCase())) {
        return {
          itemsPayload: [],
          totalQuantity: 0,
          totalAmount: 0,
          productsSummary: "",
          error: `${label}: O gênero selecionado não está disponível para o produto '${model.selectedProduct?.name}'.`,
        };
      }
    }

    const calc = calculateModelTotals(model);
    const finalModelName = getModelDisplayName(model);
    const finalFabricName = getModelFabricName(model);
    const finalCollarName = getModelCollarName(model);
    const customizationNotes = buildCustomizationNotes(
      model.selectedCustomizations,
      model.extraCustomizationNotes
    );
    const allowPieces =
      model.selectedCustomizations["Nome Individual"] ||
      model.selectedCustomizations["Número Individual"];

    for (const row of model.grade) {
      const rowQty = Number(row.quantity);
      const rowPieces = allowPieces
        ? getPiecesForRow(row, rowQty).map((p) => ({
            customName: model.selectedCustomizations["Nome Individual"]
              ? (p.customName || "").trim()
              : "",
            customNumber: model.selectedCustomizations["Número Individual"]
              ? (p.customNumber || "").trim()
              : "",
          }))
        : undefined;

      const hasAnyPieceCustomization = Boolean(
        rowPieces && rowPieces.some((p) => Boolean(p.customName || p.customNumber))
      );

      // IMPORTANTE: unitPrice enviado é SEMPRE o valor unitário base (sem +R$ 15 do TPU),
      // pois o backend (processAndRecalculateItems) adiciona +R$ 15,00 automaticamente quando TPU está ativo.
      itemsPayload.push({
        productModel: finalModelName,
        catalogProductId: model.isCustomProduct ? null : model.selectedProduct?.id || null,
        isCustomModel: model.isCustomProduct,
        customModelName: model.isCustomProduct ? model.customProductName.trim() : null,
        isCustomFabric: model.isCustomFabric,
        customFabricName: model.isCustomFabric ? model.customFabricName.trim() : null,
        isCustomCollar: model.isCustomCollar,
        customCollarName: model.isCustomCollar ? model.customCollarName.trim() : null,
        gender: row.gender,
        size: row.size.trim().toUpperCase(),
        quantity: rowQty,
        fabricType: finalFabricName,
        collarType: finalCollarName,
        customizationNotes,
        unitPrice: calc.baseUnit,
        subtotal: Number((rowQty * calc.effectiveUnit).toFixed(2)),
        pieces: hasAnyPieceCustomization ? rowPieces : undefined,
      });
    }
  }

  const totals = calculateAllModelsTotals(models);

  return {
    itemsPayload,
    totalQuantity: totals.totalQuantity,
    totalAmount: totals.totalAmount,
    productsSummary: totals.productsSummary,
  };
}

export interface DisplayModelGroup {
  key: string;
  index: number;
  modelName: string;
  isCustomModel: boolean;
  fabricName: string;
  isCustomFabric: boolean;
  collarName: string;
  isCustomCollar: boolean;
  optionals: string | null;
  optionalsList: string[];
  totalQuantity: number;
  unitPrice?: number;
  subtotalAmount?: number;
  sizeSummary: Array<{ gender: string; size: string; quantity: number }>;
  personalizations: Array<{
    id?: string;
    gender: string;
    size: string;
    quantity: number;
    customName?: string | null;
    customNumber?: string | null;
  }>;
  items: any[];
}

export function groupItemsForDisplay(items: any[]): DisplayModelGroup[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const map = new Map<string, DisplayModelGroup>();

  for (const item of items) {
    const key = buildItemGroupKey(item);
    const isCustomModel = Boolean(item.isCustomModel);
    const isCustomFabric = Boolean(item.isCustomFabric);
    const isCustomCollar = Boolean(item.isCustomCollar);
    const modelName =
      isCustomModel && item.customModelName?.trim()
        ? item.customModelName.trim()
        : (item.productModel || "Modelo Padrão").trim();
    const fabricName =
      isCustomFabric && item.customFabricName?.trim()
        ? item.customFabricName.trim()
        : (item.fabricType || "Dry Fit Tradicional").trim();
    const collarName =
      isCustomCollar && item.customCollarName?.trim()
        ? item.customCollarName.trim()
        : (item.collarType || "Gola Careca").trim();
    const optionals = item.customizationNotes && String(item.customizationNotes).trim()
      ? String(item.customizationNotes).trim()
      : null;

    if (!map.has(key)) {
      map.set(key, {
        key,
        index: map.size + 1,
        modelName,
        isCustomModel,
        fabricName,
        isCustomFabric,
        collarName,
        isCustomCollar,
        optionals,
        optionalsList: optionals
          ? optionals
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        totalQuantity: 0,
        unitPrice: item.unitPrice !== undefined ? Number(item.unitPrice) : undefined,
        subtotalAmount: item.subtotal !== undefined || item.unitPrice !== undefined ? 0 : undefined,
        sizeSummary: [],
        personalizations: [],
        items: [],
      });
    }

    const group = map.get(key)!;
    const qty = Number(item.quantity || 0);
    group.totalQuantity += qty;
    if (group.subtotalAmount !== undefined) {
      const lineSub =
        item.subtotal !== undefined && item.subtotal !== null
          ? Number(item.subtotal)
          : Number(item.unitPrice || 0) * qty;
      group.subtotalAmount = Number((group.subtotalAmount + lineSub).toFixed(2));
    }
    group.items.push(item);

    const gender = (item.gender || "UNISSEX").trim().toUpperCase();
    const size = String(item.size || "U").trim().toUpperCase();
    const existingSize = group.sizeSummary.find((s) => s.gender === gender && s.size === size);
    if (existingSize) {
      existingSize.quantity += qty;
    } else {
      group.sizeSummary.push({ gender, size, quantity: qty });
    }

    const customName = item.customName && String(item.customName).trim() ? String(item.customName).trim() : null;
    const customNumber =
      item.customNumber !== null && item.customNumber !== undefined && String(item.customNumber).trim() !== ""
        ? String(item.customNumber).trim()
        : null;
    if (customName || customNumber) {
      group.personalizations.push({
        id: item.id,
        gender,
        size,
        quantity: qty,
        customName,
        customNumber,
      });
    }
  }

  return Array.from(map.values());
}
