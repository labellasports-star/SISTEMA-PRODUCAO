import { Router, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { logAudit } from "../utils/audit.js";
import { io } from "../server.js";
import { parseMonetaryValue } from "../utils/pricing.js";
import { verifyPin } from "../utils/security.js";
import {
  canGestorAccessQuotation,
  canUserAccessSector,
  canUserAccessAnySector,
  DESIGN_ACCESS_STATUSES,
  isRestrictedGestor,
} from "../utils/sectorAccess.js";
import { buildFullOpAllocations, serializeBatchComposition } from "../utils/batchComposition.js";
import {
  buildProductsSummaryFromRequirements,
  cleanTextOrNull,
  computeModelRequirementBalances,
  resolveRequirementPricing,
} from "../utils/multiArtWorkflow.js";
import { parseCalendarDateToUtcNoon, formatCalendarDateBR } from "../utils/dateUtils.js";
import { inferCatalogProductBehavior } from "./catalog.routes.js";

export const quotationsRouter = Router();

quotationsRouter.use(authenticateToken);

const DANGEROUS_EXTENSIONS = ["EXE", "BAT", "CMD", "SH", "PS1", "MSI", "VBS", "COM", "SCR", "JAR"];

const itemSchema = z.object({
  productModel: z.string().min(1),
  catalogProductId: z.string().nullable().optional(),
  isCustomModel: z.boolean().optional().default(false),
  customModelName: z.string().nullable().optional(),
  isCustomFabric: z.boolean().optional().default(false),
  customFabricName: z.string().nullable().optional(),
  isCustomCollar: z.boolean().optional().default(false),
  customCollarName: z.string().nullable().optional(),
  gender: z.string().trim().optional().default(""),
  size: z.string().trim().optional().default(""),
  quantity: z.number().int("Quantidade deve ser um número inteiro.").min(1, "Quantidade deve ser de pelo menos 1 unidade."),
  customName: z.string().nullable().optional(),
  customNumber: z.string().nullable().optional(),
  fabricType: z.string().nullable().optional(),
  collarType: z.string().nullable().optional(),
  unitPrice: z.union([z.number(), z.string()]).optional().default(0.0),
  subtotal: z.union([z.number(), z.string()]).optional().default(0.0),
  customizationNotes: z.string().nullable().optional(),
  pieces: z.array(z.object({
    customName: z.string().nullable().optional(),
    customNumber: z.string().nullable().optional(),
  })).optional(),
});

// Helper para validar PIN de um Gestor ou Administrador ativo
export async function verifyManagerOrAdminPin(
  pin: string,
  preferredManagerId?: string
): Promise<{
  success: boolean;
  manager?: { id: string; name: string; role: string };
  error?: string;
}> {
  if (!pin || typeof pin !== "string" || !/^\d{4,8}$/.test(pin.trim())) {
    return {
      success: false,
      error: "O PIN de autorização deve conter entre 4 e 8 dígitos numéricos.",
    };
  }

  const cleanPin = pin.trim();

  if (preferredManagerId) {
    const mgr = await prisma.user.findUnique({
      where: { id: preferredManagerId },
      select: { id: true, name: true, role: true, signaturePinHash: true, isActive: true, deletedAt: true },
    });
    if (!mgr || !mgr.isActive || mgr.deletedAt || (mgr.role !== "ADMIN" && mgr.role !== "GESTOR")) {
      return {
        success: false,
        error: "O usuário selecionado não é um gestor ou administrador ativo.",
      };
    }
    if (!mgr.signaturePinHash) {
      return {
        success: false,
        error: `O gestor/administrador ${mgr.name} ainda não possui PIN cadastrado.`,
      };
    }
    const match = await verifyPin(cleanPin, mgr.signaturePinHash);
    if (!match) {
      return { success: false, error: "PIN de autorização incorreto." };
    }
    return { success: true, manager: { id: mgr.id, name: mgr.name, role: mgr.role } };
  }

  // Se não foi especificado um ID, verifica contra qualquer Gestor ou Administrador ativo com PIN
  const managers = await prisma.user.findMany({
    where: {
      role: { in: ["ADMIN", "GESTOR"] },
      isActive: true,
      deletedAt: null,
      signaturePinHash: { not: null },
    },
    select: { id: true, name: true, role: true, signaturePinHash: true },
  });

  for (const mgr of managers) {
    if (mgr.signaturePinHash && (await verifyPin(cleanPin, mgr.signaturePinHash))) {
      return { success: true, manager: { id: mgr.id, name: mgr.name, role: mgr.role } };
    }
  }

  return {
    success: false,
    error: "PIN de autorização incorreto. Nenhum gestor ou administrador autorizado para este PIN.",
  };
}

// Helper para validar dados e recalcular preços e subtotais no backend antes de persistir
async function processAndRecalculateItems(
  items: any[],
  fallbackBudget?: number,
  fallbackTotalQty?: number,
  options?: {
    allowExistingProductIds?: Set<string>;
    allowExistingCustomNames?: Set<string>;
  }
): Promise<{
  processedItems: any[];
  totalQuantity: number;
  totalItemsAmount: number;
  error?: string;
}> {
  let totalQuantity = 0;
  let totalItemsAmount = 0;
  const processedItems = [];
  const itemBaseTimestamp = Date.now();

  for (const it of items) {
    if (!Number.isInteger(it.quantity) || it.quantity < 1) {
      return {
        processedItems: [],
        totalQuantity: 0,
        totalItemsAmount: 0,
        error: "A quantidade de cada linha da grade deve ser um número inteiro positivo.",
      };
    }

    const rawModelName = (it.productModel || "").trim();
    const rawCustomName = (it.customModelName || "").trim();
    const wantsCustom =
      it.isCustomModel === true || rawModelName.toLowerCase() === "outros";

    let isCustom = false;
    let catalogProduct = null;

    if (wantsCustom) {
      const candidateName = rawCustomName || rawModelName;
      if (
        candidateName &&
        options?.allowExistingCustomNames?.has(candidateName.toLowerCase())
      ) {
        isCustom = true;
      } else {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error:
            "Cadastro de modelagem avulsa ('Outros') não é permitido em novas fichas. Selecione uma modelagem ativa cadastrada pelo Administrador.",
        };
      }
    } else {
      if (it.catalogProductId) {
        catalogProduct = await prisma.catalogProduct.findUnique({ where: { id: it.catalogProductId } });
      } else if (rawModelName) {
        catalogProduct = await prisma.catalogProduct.findFirst({
          where: {
            OR: [{ code: rawModelName.toUpperCase() }, { name: rawModelName }],
          },
        });
      }

      if (!catalogProduct) {
        if (rawModelName && options?.allowExistingCustomNames?.has(rawModelName.toLowerCase())) {
          isCustom = false;
        } else {
          return {
            processedItems: [],
            totalQuantity: 0,
            totalItemsAmount: 0,
            error: `Modelagem '${rawModelName || it.catalogProductId || "não informada"}' não existe no catálogo oficial. Solicite o cadastro ao administrador.`,
          };
        }
      } else {
        const isAllowedExisting = Boolean(options?.allowExistingProductIds?.has(catalogProduct.id));
        if (!catalogProduct.isActive && !isAllowedExisting) {
          return {
            processedItems: [],
            totalQuantity: 0,
            totalItemsAmount: 0,
            error: `A modelagem '${catalogProduct.name}' está desativada e não pode ser usada em novas fichas.`,
          };
        }
      }
    }

    const productBehavior = inferCatalogProductBehavior(
      catalogProduct || { name: rawCustomName || rawModelName }
    );
    const requiresGenderAndGrid = productBehavior.requiresGenderAndGrid;

    let normalizedGender = "UNISSEX";
    let normalizedSize = "UNICO";

    if (requiresGenderAndGrid) {
      if (!it.gender || typeof it.gender !== "string" || !it.gender.trim()) {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: "Gênero é obrigatório em cada linha da grade.",
        };
      }
      const ALLOWED_GENDERS = ["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"];
      normalizedGender = it.gender.trim().toUpperCase();
      if (!ALLOWED_GENDERS.includes(normalizedGender)) {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: `Gênero '${it.gender}' inválido. Escolha entre Masculino, Feminino, Infantil ou Unissex.`,
        };
      }

      if (!it.size || typeof it.size !== "string" || !it.size.trim()) {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: "Tamanho é obrigatório em cada linha da grade.",
        };
      }

      const INFANTIL_SIZES = ["2ANOS", "4ANOS", "6ANOS", "8ANOS", "10ANOS", "12ANOS", "14ANOS", "16ANOS"];
      const LEGACY_INFANTIL_SIZES = ["2", "4", "6", "8", "10", "12", "14", "16"];
      const ADULT_SIZES = ["PP", "P", "M", "G", "GG", "XG", "X1", "X2", "X3", "X4", "X5", "X6"];
      const LEGACY_ADULT_SIZES = ["XXG", "EXG", "U"];
      const genderLabels: Record<string, string> = {
        MASCULINO: "Masculino",
        FEMININO: "Feminino",
        INFANTIL: "Infantil",
        UNISSEX: "Unissex",
      };
      normalizedSize = it.size.trim().toUpperCase();

      if (normalizedGender === "INFANTIL") {
        const isInfantilValid = INFANTIL_SIZES.includes(normalizedSize) || LEGACY_INFANTIL_SIZES.includes(normalizedSize);
        if (!isInfantilValid) {
          return {
            processedItems: [],
            totalQuantity: 0,
            totalItemsAmount: 0,
            error: `Tamanho '${it.size}' inválido para o gênero Infantil. Opções permitidas: ${INFANTIL_SIZES.join(", ")}.`,
          };
        }
      } else if (["MASCULINO", "FEMININO", "UNISSEX"].includes(normalizedGender)) {
        const isAdultValid = ADULT_SIZES.includes(normalizedSize) || LEGACY_ADULT_SIZES.includes(normalizedSize);
        if (!isAdultValid) {
          return {
            processedItems: [],
            totalQuantity: 0,
            totalItemsAmount: 0,
            error: `Tamanho '${it.size}' inválido para o gênero ${genderLabels[normalizedGender] || it.gender}. Opções permitidas: ${ADULT_SIZES.join(", ")}.`,
          };
        }
      }
    } else {
      normalizedGender = it.gender && String(it.gender).trim() ? String(it.gender).trim().toUpperCase() : "UNISSEX";
      normalizedSize = it.size && String(it.size).trim() ? String(it.size).trim().toUpperCase() : "UNICO";
    }

    // Para produtos cadastrados que exigem gênero/grade, respeitar os gêneros configurados no catálogo
    if (requiresGenderAndGrid && catalogProduct && catalogProduct.availableGenders) {
      let allowedForProduct: string[] = [];
      try {
        allowedForProduct = Array.isArray(catalogProduct.availableGenders)
          ? catalogProduct.availableGenders
          : JSON.parse(catalogProduct.availableGenders);
      } catch {
        allowedForProduct = catalogProduct.availableGenders.split(",").map((s: string) => s.trim().toUpperCase());
      }
      if (allowedForProduct.length > 0 && !allowedForProduct.includes(normalizedGender)) {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: `O gênero '${it.gender}' não está disponível para o produto '${catalogProduct.name}'.`,
        };
      }
    }

    let baseUnitPrice = 0;
    let customAdds = 0;
    let finalModelName = it.productModel;

    // Calcular adicionais de personalização a partir de customizationNotes
    const notes = (it.customizationNotes || "").toUpperCase();
    if (notes.includes("TPU") || notes.includes("ESCUDO")) {
      customAdds += 15.0;
    }
    // Nome e Número: R$ 0,00 adicionais

    if (isCustom) {
      finalModelName = (it.customModelName || it.productModel || "").trim();
      if (!finalModelName || finalModelName.toUpperCase() === "OUTROS") {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: "Nome do modelo é obrigatório quando 'Outros' é selecionado.",
        };
      }

      baseUnitPrice = parseMonetaryValue(it.unitPrice);
      if (baseUnitPrice <= 0 && it.subtotal && it.quantity) {
        baseUnitPrice = Number((parseMonetaryValue(it.subtotal) / it.quantity).toFixed(2));
      }

      if (baseUnitPrice <= 0) {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: "Valor unitário deve ser maior que zero.",
        };
      }

      if (!Number.isInteger(it.quantity) || it.quantity < 1) {
        return {
          processedItems: [],
          totalQuantity: 0,
          totalItemsAmount: 0,
          error: "A quantidade de peças deve ser um número inteiro de no mínimo 1 unidade.",
        };
      }
    } else {
      // Produto do catálogo oficial ou modelo legado com preço histórico
      if (catalogProduct) {
        baseUnitPrice = catalogProduct.basePrice;
        finalModelName = catalogProduct.name;
      } else {
        baseUnitPrice = parseMonetaryValue(it.unitPrice);
        if (baseUnitPrice <= 0 && it.subtotal && it.quantity) {
          baseUnitPrice = Number((parseMonetaryValue(it.subtotal) / it.quantity).toFixed(2));
        }
        if (baseUnitPrice <= 0 && fallbackBudget && fallbackTotalQty && fallbackTotalQty > 0) {
          baseUnitPrice = Number((fallbackBudget / fallbackTotalQty).toFixed(2));
        }
        if (baseUnitPrice <= 0) {
          baseUnitPrice = 38.9;
        }
      }
    }

    const effectiveUnitPrice = Number((baseUnitPrice + customAdds).toFixed(2));

    // Se o item contiver um array de peças individuais (desdobramento de personalizações por peça)
    if (Array.isArray(it.pieces) && it.pieces.length > 0) {
      for (const piece of it.pieces) {
        totalQuantity += 1;
        totalItemsAmount += effectiveUnitPrice;

        processedItems.push({
          ...it,
          gender: normalizedGender,
          size: it.size.trim().toUpperCase(),
          catalogProductId: catalogProduct ? catalogProduct.id : (isCustom ? null : (it.catalogProductId || null)),
          productModel: finalModelName,
          isCustomModel: isCustom,
          customModelName: isCustom ? finalModelName : null,
          quantity: 1,
          unitPrice: effectiveUnitPrice,
          subtotal: effectiveUnitPrice,
          customName: piece.customName && String(piece.customName).trim() ? String(piece.customName).trim() : null,
          customNumber: piece.customNumber !== undefined && piece.customNumber !== null && String(piece.customNumber).trim() !== "" ? String(piece.customNumber).trim() : null,
          createdAt: new Date(itemBaseTimestamp + processedItems.length),
        });
      }
    } else {
      const subtotal = Number((effectiveUnitPrice * it.quantity).toFixed(2));
      totalQuantity += it.quantity;
      totalItemsAmount += subtotal;

      processedItems.push({
        ...it,
        gender: normalizedGender,
        size: normalizedSize,
        catalogProductId: catalogProduct ? catalogProduct.id : (isCustom ? null : (it.catalogProductId || null)),
        productModel: finalModelName,
        isCustomModel: isCustom,
        customModelName: isCustom ? finalModelName : null,
        unitPrice: effectiveUnitPrice,
        subtotal,
        customName: it.customName && String(it.customName).trim() ? String(it.customName).trim() : null,
        customNumber: it.customNumber !== undefined && it.customNumber !== null && String(it.customNumber).trim() !== "" ? String(it.customNumber).trim() : null,
        createdAt: new Date(itemBaseTimestamp + processedItems.length),
      });
    }
  }

  return {
    processedItems,
    totalQuantity,
    totalItemsAmount: Number(totalItemsAmount.toFixed(2)),
  };
}

export function buildProductsSummaryFromItems(items: any[]): string {
  if (!Array.isArray(items) || items.length === 0) return "";
  const groups = new Map<string, { modelName: string; fabricName: string; totalQty: number }>();

  for (const it of items) {
    const isCustomModel = Boolean(it.isCustomModel);
    const modelName =
      isCustomModel && it.customModelName?.trim()
        ? it.customModelName.trim()
        : (it.productModel || "Modelo").trim();
    const isCustomFabric = Boolean(it.isCustomFabric);
    const fabricName =
      isCustomFabric && it.customFabricName?.trim()
        ? it.customFabricName.trim()
        : (it.fabricType || "").trim();
    const isCustomCollar = Boolean(it.isCustomCollar);
    const collarName =
      isCustomCollar && it.customCollarName?.trim()
        ? it.customCollarName.trim()
        : (it.collarType || "").trim();
    const optionals = (it.customizationNotes || "").trim();
    const priceKey = isCustomModel ? Number(it.unitPrice || 0).toFixed(2) : "";
    const key = `${it.catalogProductId || ""}|${isCustomModel ? "1" : "0"}|${modelName}|${isCustomFabric ? "1" : "0"}|${fabricName}|${isCustomCollar ? "1" : "0"}|${collarName}|${optionals}|${priceKey}`;

    const qty = Number(it.quantity || 0);
    const existing = groups.get(key);
    if (existing) {
      existing.totalQty += qty;
    } else {
      groups.set(key, { modelName, fabricName, totalQty: qty });
    }
  }

  return Array.from(groups.values())
    .map((g) => `${g.totalQty}x ${g.modelName}${g.fabricName ? ` (${g.fabricName})` : ""}`)
    .join(" + ");
}

const attachmentInputSchema = z.object({
  fileName: z.string().min(1),
  originalName: z.string().optional(),
  fileType: z.enum(["REFERENCE", "ARTWORK_PREVIEW", "ARTWORK_VECTOR", "CLIENT_PROOF"]).default("REFERENCE"),
  fileUrl: z.string().min(1),
  fileSize: z.number().optional(),
});

const modelRequirementInputSchema = z.object({
  id: z.string().optional(),
  catalogProductId: z.string().nullable().optional(),
  productModel: z.string().min(1, "Informe a modelagem desejada."),
  isCustomModel: z.boolean().optional().default(false),
  customModelName: z.string().nullable().optional(),
  negotiatedQuantity: z.number().int("Quantidade deve ser inteira.").min(1, "Quantidade mínima de 1 peça por modelagem."),
  unitPrice: z.union([z.number(), z.string()]).optional(),
  notes: z.string().nullable().optional(),
});

const productionGroupGradeRowSchema = z.object({
  gender: z.string().trim().optional().default(""),
  size: z.string().trim().optional().default(""),
  quantity: z.number().int("Quantidade deve ser inteira.").min(1, "Quantidade mínima de 1 peça."),
  pieces: z
    .array(
      z.object({
        customName: z.string().nullable().optional(),
        customNumber: z.string().nullable().optional(),
      })
    )
    .optional(),
});

const productionGroupInputSchema = z.object({
  modelRequirementId: z.string().nullable().optional(),
  catalogProductId: z.string().nullable().optional(),
  productModel: z.string().min(1, "Modelagem é obrigatória no grupo de produção."),
  isCustomModel: z.boolean().optional().default(false),
  customModelName: z.string().nullable().optional(),
  colorName: z.string().trim().min(1, "Informe a cor deste grupo de produção."),
  artworkId: z.string().nullable().optional(),
  fabricType: z.string().nullable().optional(),
  isCustomFabric: z.boolean().optional().default(false),
  customFabricName: z.string().nullable().optional(),
  collarType: z.string().nullable().optional(),
  isCustomCollar: z.boolean().optional().default(false),
  customCollarName: z.string().nullable().optional(),
  printPosition: z.string().nullable().optional(),
  optionals: z.string().nullable().optional(),
  observations: z.string().nullable().optional(),
  unitPrice: z.union([z.number(), z.string()]).optional(),
  grade: z.array(productionGroupGradeRowSchema).min(1, "Informe ao menos uma linha na grade do grupo."),
});

const createQuotationSchema = z.object({
  customerId: z.string().optional(),
  customer: z
    .object({
      companyName: z.string().min(1, "Nome da empresa/cliente é obrigatório."),
      contactName: z.string().min(1, "Nome do contato responsável é obrigatório."),
      phone: z.string().min(1, "Telefone/WhatsApp é obrigatório."),
      email: z.string().trim().optional().nullable(),
    })
    .optional(),
  teamName: z.string().min(2, "Nome da equipe/time/projeto é obrigatório."),
  productsSummary: z.string().optional(),
  totalQuantity: z.number().int().min(1, "A quantidade total deve ser no mínimo 1.").optional().default(1),
  budgetAmount: z.number().min(0).default(0.0),
  discountAmount: z.number().min(0).optional().default(0.0),
  depositAmount: z.number().min(0).optional().default(0.0),
  depositConfirmed: z.boolean().optional().default(false),
  confirmDeposit: z.boolean().optional(),
  frozenPriceSnapshot: z.string().optional(),
  desiredDeadline: z.string().optional(),
  observations: z.string().optional(),
  technicalNotes: z.string().optional(),
  priority: z.enum(["BAIXA", "NORMAL", "ALTA", "URGENTE"]).optional(),
  briefingText: z.string().optional(),
  predominantColors: z.string().optional(),
  printType: z.string().optional(),
  modelRequirements: z.array(modelRequirementInputSchema).optional(),
  items: z.array(itemSchema).optional(),
  attachments: z.array(attachmentInputSchema).optional(),
  managerPin: z.string().optional(),
  managerId: z.string().optional(),
});

// GET /api/quotations/eligible-managers - Listar gestores e administradores habilitados para autorização por PIN
quotationsRouter.get("/eligible-managers", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const managers = await prisma.user.findMany({
      where: {
        role: { in: ["ADMIN", "GESTOR"] },
        isActive: true,
        deletedAt: null,
        signaturePinHash: { not: null },
      },
      select: {
        id: true,
        name: true,
        role: true,
        email: true,
      },
      orderBy: { name: "asc" },
    });
    res.json(managers);
  } catch (error) {
    res.status(500).json({ error: "Erro ao buscar gestores elegíveis." });
  }
});

// POST /api/quotations/verify-manager-pin - Verificar PIN de um gestor/admin antes de salvar
quotationsRouter.post("/verify-manager-pin", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { pin, managerId } = req.body;
    const result = await verifyManagerOrAdminPin(pin, managerId);
    if (!result.success) {
      res.status(403).json({ error: result.error });
      return;
    }
    res.json({
      success: true,
      manager: result.manager,
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao verificar PIN." });
  }
});

// Função auxiliar para gerar número de orçamento único atômico: ORC-YYYY-00001
async function generateNextQuotationNumber(): Promise<string> {
  const currentYear = new Date().getFullYear();
  const prefix = `ORC-${currentYear}-`;

  const lastQuotation = await prisma.quotation.findFirst({
    where: { quotationNumber: { startsWith: prefix } },
    orderBy: { quotationNumber: "desc" },
    select: { quotationNumber: true },
  });

  let nextSequence = 1;
  if (lastQuotation && lastQuotation.quotationNumber) {
    const parts = lastQuotation.quotationNumber.split("-");
    if (parts.length === 3) {
      const parsed = parseInt(parts[2], 10);
      if (!isNaN(parsed)) {
        nextSequence = parsed + 1;
      }
    }
  }

  return `${prefix}${nextSequence.toString().padStart(5, "0")}`;
}

// GET /api/quotations - Listar orçamentos com filtros para o Kanban e isolamento de contas
quotationsRouter.get("/", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const status = req.query.status as string;
    const search = req.query.search as string;
    const requestedSellerId = req.query.sellerId as string;

    const where: any = {};
    if (status) where.status = status;

    // Regras de isolamento de conta por perfil no servidor
    if (user.role === "VENDEDOR") {
      // Vendedor só acessa estritamente suas próprias fichas
      where.sellerId = user.id;
    } else if (user.role === "DESIGNER") {
      // Designer visualiza fichas encaminhadas ao design ou atribuídas a ele
      const designStatuses = [
        "SOLICITACAO_ARTE",
        "DESENVOLVIMENTO_ARTE",
        "AGUARDANDO_APROVACAO_ARTE",
        "ARTE_EM_ALTERACAO",
        "ORCAMENTO_APROVADO",
        "CONVERTIDA_VENDA",
      ];
      where.OR = [
        { status: { in: designStatuses } },
        { designerId: user.id },
      ];
    } else if (user.role === "GESTOR" && isRestrictedGestor(user)) {
      if (canUserAccessAnySector(user, ["PRE_VENDA", "VENDAS"])) {
        if (requestedSellerId) where.sellerId = requestedSellerId;
      } else {
        const gestorScopes: any[] = [];
        if (canUserAccessSector(user, "DESIGN")) {
          gestorScopes.push({ status: { in: DESIGN_ACCESS_STATUSES } });
        }
        if (user.sectorIds && user.sectorIds.length > 0) {
          gestorScopes.push({
            productionOrder: {
              batches: {
                some: {
                  currentSectorId: { in: user.sectorIds },
                },
              },
            },
          });
        }
        where.OR = gestorScopes.length > 0 ? gestorScopes : [{ id: "__NONE__" }];
      }
    } else if (user.role === "OPERADOR") {
      // Operador da Pré-Venda/Vendas tem visão das fichas comerciais; operacionais fabris veem OPs no seu setor ou SAC Interno
      if (user.sectorCode === "PRE_VENDA" || user.sectorCode === "VENDAS") {
        if (requestedSellerId) where.sellerId = requestedSellerId;
      } else if (user.sectorCode === "SAC_INTERNO") {
        where.productionOrder = { isNot: null };
      } else {
        where.productionOrder = {
          batches: {
            some: {
              OR: [
                { currentSectorId: user.sectorId },
                { assignedOperatorId: user.id },
              ],
            },
          },
        };
      }
    } else if (requestedSellerId) {
      // ADMIN ou GESTOR filtrando por vendedor
      where.sellerId = requestedSellerId;
    }

    if (search) {
      const searchCondition = [
        { quotationNumber: { contains: search } },
        { teamName: { contains: search } },
        { customer: { companyName: { contains: search } } },
        { customer: { contactName: { contains: search } } },
      ];
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: searchCondition }];
        delete where.OR;
      } else {
        where.OR = searchCondition;
      }
    }

    const quotations = await prisma.quotation.findMany({
      where,
      include: {
        customer: true,
        seller: { select: { id: true, name: true, email: true, avatarUrl: true } },
        designer: { select: { id: true, name: true, email: true, avatarUrl: true } },
        minQtyAuthorizedBy: { select: { id: true, name: true, role: true, email: true } },
        minQtyRequestedBy: { select: { id: true, name: true, role: true, email: true } },
        modelRequirements: { orderBy: { sequenceOrder: "asc" } },
        artworks: {
          orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
          include: {
            versions: {
              orderBy: { versionNumber: "desc" },
              include: {
                designer: { select: { id: true, name: true, avatarUrl: true } },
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
            uploadedBy: { select: { id: true, name: true, role: true } },
          },
          orderBy: { createdAt: "desc" },
        },
        designBrief: {
          include: {
            versions: { orderBy: { versionNumber: "desc" }, take: 1 },
          },
        },
        productionOrder: {
          select: {
            id: true,
            opNumber: true,
            status: true,
            sacApprovalStatus: true,
            sacRejectionReason: true,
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
            batches: {
              select: {
                id: true,
                batchNumber: true,
                batchStatus: true,
                reworkReason: true,
                currentSector: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
        _count: {
          select: { items: true, attachments: true, timeline: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    res.json(quotations);
  } catch (error) {
    console.error("Erro ao listar orçamentos:", error);
    res.status(500).json({ error: "Erro ao buscar orçamentos." });
  }
});

// GET /api/quotations/:id - Detalhes completos do orçamento com validação estrita de autorização
quotationsRouter.get("/:id", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const user = req.user!;

    const quotation = await prisma.quotation.findUnique({
      where: { id },
      include: {
        customer: true,
        seller: { select: { id: true, name: true, email: true, phone: true, avatarUrl: true } },
        designer: { select: { id: true, name: true, email: true, avatarUrl: true } },
        minQtyAuthorizedBy: { select: { id: true, name: true, role: true, email: true } },
        minQtyRequestedBy: { select: { id: true, name: true, role: true, email: true } },
        modelRequirements: { orderBy: { sequenceOrder: "asc" } },
        artworks: {
          orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
          include: {
            versions: {
              orderBy: { versionNumber: "desc" },
              include: {
                designer: { select: { id: true, name: true, avatarUrl: true } },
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
            uploadedBy: { select: { id: true, name: true, role: true } },
          },
          orderBy: { createdAt: "desc" },
        },
        designBrief: {
          include: {
            versions: {
              include: {
                designer: { select: { id: true, name: true, avatarUrl: true } },
              },
              orderBy: { versionNumber: "desc" },
            },
          },
        },
        timeline: {
          include: {
            user: { select: { id: true, name: true, role: true, avatarUrl: true } },
          },
          orderBy: { createdAt: "desc" },
        },
        productionOrder: {
          select: {
            id: true,
            opNumber: true,
            status: true,
            sacApprovalStatus: true,
            sacRejectionReason: true,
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
            createdAt: true,
            batches: {
              include: {
                currentSector: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
    });

    if (!quotation) {
      res.status(404).json({ error: "Orçamento não encontrado." });
      return;
    }

    // Validação estrita de autorização por perfil
    if (user.role === "VENDEDOR") {
      if (quotation.sellerId !== user.id) {
        res.status(403).json({
          error: "Acesso negado: Vendedores só possuem permissão para acessar suas próprias cotações.",
        });
        return;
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
        res.status(403).json({
          error: "Acesso negado: Este orçamento ainda não foi encaminhado para o setor de Design.",
        });
        return;
      }
    } else if (user.role === "GESTOR" && isRestrictedGestor(user)) {
      if (!canGestorAccessQuotation(user, quotation)) {
        res.status(403).json({
          error: "Acesso negado: Este orçamento não pertence a nenhum dos setores vinculados ao seu perfil de Gestor.",
        });
        return;
      }
    } else if (user.role === "OPERADOR") {
      if (
        user.sectorCode !== "SAC_INTERNO" &&
        user.sectorCode !== "PRE_VENDA" &&
        user.sectorCode !== "VENDAS"
      ) {
        const hasBatch = quotation.productionOrder?.batches.some(
          (b) => b.currentSectorId === user.sectorId || b.assignedOperatorId === user.id
        );
        if (!hasBatch) {
          res.status(403).json({
            error: "Acesso negado: Operadores só possuem acesso a pedidos encaminhados ao seu setor de produção.",
          });
          return;
        }
      }
    }

    const modelBalances = computeModelRequirementBalances(
      (quotation as any).modelRequirements || [],
      (quotation as any).productionGroups || []
    );

    res.json({
      ...quotation,
      modelBalances,
    });
  } catch (error) {
    console.error("Erro ao buscar detalhes do orçamento:", error);
    res.status(500).json({ error: "Erro ao buscar orçamento." });
  }
});

// POST /api/quotations - Criar nova oportunidade / orçamento na Pré-Venda
quotationsRouter.post("/", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const parseResult = createQuotationSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const data = parseResult.data;
    const user = req.user!;

    // Vincular cliente existente ou cadastrar cliente
    let finalCustomerId = data.customerId;
    if (!finalCustomerId && data.customer) {
      const newCustomer = await prisma.customer.create({
        data: {
          companyName: data.customer.companyName,
          contactName: data.customer.contactName,
          phone: data.customer.phone,
          email: data.customer.email && data.customer.email.trim() ? data.customer.email.trim() : null,
          sellerId: user.id,
        },
      });
      finalCustomerId = newCustomer.id;
    }

    if (!finalCustomerId) {
      res.status(400).json({ error: "Cliente ou dados de contato são obrigatórios para a pré-venda." });
      return;
    }

    const quotationNumber = await generateNextQuotationNumber();

    let finalItems = data.items;
    let finalTotalQuantity = data.totalQuantity;
    let finalBudgetAmount = data.budgetAmount;
    let resolvedRequirements: Array<{
      sequenceOrder: number;
      catalogProductId: string | null;
      productModel: string;
      isCustomModel: boolean;
      customModelName: string | null;
      negotiatedQuantity: number;
      unitPrice: number;
      subtotal: number;
      notes: string | null;
    }> = [];

    if (data.modelRequirements && data.modelRequirements.length > 0) {
      let reqTotalQty = 0;
      let reqTotalAmount = 0;
      for (let idx = 0; idx < data.modelRequirements.length; idx++) {
        const rawReq = data.modelRequirements[idx];
        const priced = await resolveRequirementPricing(rawReq);
        if (priced.error) {
          res.status(400).json({ error: priced.error });
          return;
        }
        resolvedRequirements.push({
          sequenceOrder: idx + 1,
          catalogProductId: priced.catalogProductId,
          productModel: priced.productModel,
          isCustomModel: priced.isCustomModel,
          customModelName: priced.customModelName,
          negotiatedQuantity: rawReq.negotiatedQuantity,
          unitPrice: priced.unitPrice,
          subtotal: priced.subtotal,
          notes: cleanTextOrNull(rawReq.notes),
        });
        reqTotalQty += rawReq.negotiatedQuantity;
        reqTotalAmount += priced.subtotal;
      }

      if (!data.items || data.items.length === 0) {
        finalTotalQuantity = reqTotalQty;
        const discountVal = Number((data.discountAmount ?? 0).toFixed(2));
        if (discountVal < 0 || discountVal > reqTotalAmount) {
          res.status(400).json({
            error: `O desconto (R$ ${discountVal.toFixed(2)}) deve estar entre R$ 0,00 e o subtotal (R$ ${reqTotalAmount.toFixed(2)}).`,
          });
          return;
        }
        finalBudgetAmount = Number(Math.max(0, reqTotalAmount - discountVal).toFixed(2));
      }
    }

    if (data.items && data.items.length > 0) {
      const calculation = await processAndRecalculateItems(data.items, data.budgetAmount, data.totalQuantity);
      if (calculation.error) {
        res.status(400).json({ error: calculation.error });
        return;
      }
      const discountVal = Number((data.discountAmount ?? 0).toFixed(2));
      if (discountVal < 0 || discountVal > calculation.totalItemsAmount) {
        res.status(400).json({
          error: `O desconto (R$ ${discountVal.toFixed(2)}) deve estar entre R$ 0,00 e o subtotal (R$ ${calculation.totalItemsAmount.toFixed(2)}).`,
        });
        return;
      }
      finalItems = calculation.processedItems;
      finalTotalQuantity = calculation.totalQuantity;
      finalBudgetAmount = Number(Math.max(0, calculation.totalItemsAmount - discountVal).toFixed(2));
    }

    const depositVal = Number((data.depositAmount ?? 0).toFixed(2));
    if (depositVal < 0 || depositVal > finalBudgetAmount) {
      res.status(400).json({
        error: `O valor da entrada (R$ ${depositVal.toFixed(2)}) não pode ser negativo nem maior que o valor final do pedido (R$ ${finalBudgetAmount.toFixed(2)}).`,
      });
      return;
    }

    // Regra de autorização gerencial por PIN para pedidos abaixo de 10 peças
    let minQtyAuthorizedById: string | null = null;
    let minQtyAuthorizedAt: Date | null = null;
    let minQtyApprovedQuantity: number | null = null;
    let minQtyRequestedById: string | null = null;
    let authorizedManagerObj: any = null;

    if (finalTotalQuantity < 10) {
      if (!data.managerPin) {
        res.status(400).json({
          error: `Pedidos com quantidade abaixo de 10 peças (${finalTotalQuantity} peças) exigem autorização por PIN de um gestor ou administrador.`,
        });
        return;
      }

      const pinResult = await verifyManagerOrAdminPin(data.managerPin, data.managerId);
      if (!pinResult.success || !pinResult.manager) {
        res.status(403).json({ error: pinResult.error || "PIN de autorização incorreto." });
        return;
      }

      minQtyAuthorizedById = pinResult.manager.id;
      minQtyAuthorizedAt = new Date();
      minQtyApprovedQuantity = finalTotalQuantity;
      minQtyRequestedById = user.id;
      authorizedManagerObj = pinResult.manager;
    }

    const resolvedProductsSummary =
      data.productsSummary && data.productsSummary.trim()
        ? data.productsSummary.trim()
        : resolvedRequirements.length > 0 && (!finalItems || finalItems.length === 0)
        ? buildProductsSummaryFromRequirements(resolvedRequirements)
        : finalItems && finalItems.length > 0
        ? buildProductsSummaryFromItems(finalItems)
        : null;

    const created = await prisma.quotation.create({
      data: {
        quotationNumber,
        customerId: finalCustomerId,
        teamName: data.teamName,
        productsSummary: resolvedProductsSummary,
        totalQuantity: finalTotalQuantity,
        budgetAmount: finalBudgetAmount,
        discountAmount: Number((data.discountAmount ?? 0).toFixed(2)),
        depositAmount: depositVal,
        depositConfirmed: Boolean((data.depositConfirmed || data.confirmDeposit) && depositVal > 0),
        depositConfirmedAt: (data.depositConfirmed || data.confirmDeposit) && depositVal > 0 ? new Date() : null,
        depositConfirmedById: (data.depositConfirmed || data.confirmDeposit) && depositVal > 0 ? user.id : null,
        depositConfirmedByName: (data.depositConfirmed || data.confirmDeposit) && depositVal > 0 ? user.name : null,
        frozenPriceSnapshot: data.frozenPriceSnapshot || null,
        desiredDeadline: parseCalendarDateToUtcNoon(data.desiredDeadline),
        observations: data.observations || null,
        sellerId: user.id, // Vínculo estrito e inviolável com o vendedor autenticado
        status: "NOVA_SOLICITACAO",
        minQtyAuthorizedById,
        minQtyAuthorizedAt,
        minQtyApprovedQuantity,
        minQtyRequestedById,
        modelRequirements:
          resolvedRequirements.length > 0
            ? {
                create: resolvedRequirements,
              }
            : undefined,
        items: finalItems && finalItems.length > 0
          ? {
              create: finalItems.map((it: any, idx: number) => ({
                productModel: it.productModel,
                catalogProductId: it.catalogProductId || null,
                isCustomModel: it.isCustomModel ?? false,
                customModelName: it.customModelName || null,
                isCustomFabric: it.isCustomFabric ?? false,
                customFabricName: it.customFabricName || null,
                isCustomCollar: it.isCustomCollar ?? false,
                customCollarName: it.customCollarName || null,
                gender: it.gender,
                size: it.size,
                quantity: it.quantity,
                customName: it.customName || null,
                customNumber: it.customNumber || null,
                fabricType: it.fabricType || null,
                collarType: it.collarType || null,
                unitPrice: typeof it.unitPrice === "number" ? it.unitPrice : (parseMonetaryValue(it.unitPrice) || 0),
                subtotal: typeof it.subtotal === "number" ? it.subtotal : (parseMonetaryValue(it.subtotal) || 0),
                customizationNotes: it.customizationNotes || null,
                createdAt: it.createdAt instanceof Date ? it.createdAt : new Date(Date.now() + idx),
              })),
            }
          : undefined,
        designBrief: data.briefingText
          ? {
              create: {
                briefingText: data.briefingText,
                predominantColors: data.predominantColors || null,
                printType: data.printType || null,
              },
            }
          : undefined,
        attachments: data.attachments && data.attachments.length > 0
          ? {
              create: data.attachments.map((att) => {
                const ext = att.fileName.split(".").pop()?.toUpperCase() || "";
                return {
                  fileName: att.fileName,
                  originalName: att.originalName || att.fileName,
                  fileType: att.fileType,
                  fileExtension: ext,
                  fileSize: att.fileSize || null,
                  fileUrl: att.fileUrl,
                  uploadedById: user.id,
                };
              }),
            }
          : undefined,
        timeline: {
          create: {
            fromStatus: null,
            toStatus: "NOVA_SOLICITACAO",
            userId: user.id,
            notes: `Oportunidade comercial criada na Pré-Venda pelo vendedor ${user.name}.`,
          },
        },
      },
      include: {
        customer: true,
        modelRequirements: { orderBy: { sequenceOrder: "asc" } },
        artworks: { orderBy: { sequenceOrder: "asc" } },
        productionGroups: { orderBy: { sequenceOrder: "asc" } },
        items: { orderBy: { createdAt: "asc" } },
        attachments: {
          include: { uploadedBy: { select: { id: true, name: true } } },
        },
        designBrief: true,
        minQtyAuthorizedBy: { select: { id: true, name: true, role: true, email: true } },
        minQtyRequestedBy: { select: { id: true, name: true, role: true, email: true } },
      },
    });

    if (minQtyAuthorizedById && authorizedManagerObj) {
      await logAudit({
        userId: user.id,
        action: "QUOTATION_MIN_QTY_AUTHORIZED",
        entityName: "Quotation",
        entityId: created.id,
        newValues: {
          quotationNumber: created.quotationNumber,
          approvedQuantity: finalTotalQuantity,
          authorizedById: authorizedManagerObj.id,
          authorizedByName: authorizedManagerObj.name,
          authorizedByRole: authorizedManagerObj.role,
          requestedById: user.id,
          requestedByName: user.name,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });
    }

    await logAudit({
      userId: user.id,
      action: "QUOTATION_CREATED",
      entityName: "Quotation",
      entityId: created.id,
      newValues: {
        quotationNumber: created.quotationNumber,
        teamName: created.teamName,
        totalQuantity: created.totalQuantity,
        budgetAmount: created.budgetAmount,
      },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.status(201).json(created);
  } catch (error) {
    console.error("Erro ao criar oportunidade:", error);
    res.status(500).json({ error: "Erro ao criar oportunidade." });
  }
});

// Matriz rigorosa de transições válidas de status comercial
const VALID_TRANSITIONS: Record<string, string[]> = {
  NOVA_SOLICITACAO: ["ORCAMENTO_PREPARACAO", "SOLICITACAO_ARTE", "PERDIDA"],
  ORCAMENTO_PREPARACAO: ["ORCAMENTO_ENVIADO", "NOVA_SOLICITACAO", "PERDIDA"],
  ORCAMENTO_ENVIADO: ["AGUARDANDO_RESPOSTA", "ORCAMENTO_APROVADO", "SOLICITACAO_ARTE", "PERDIDA"],
  AGUARDANDO_RESPOSTA: ["ORCAMENTO_APROVADO", "SOLICITACAO_ARTE", "ORCAMENTO_ENVIADO", "PERDIDA"],
  ORCAMENTO_APROVADO: ["SOLICITACAO_ARTE", "CONVERTIDA_VENDA", "PERDIDA"],
  SOLICITACAO_ARTE: ["DESENVOLVIMENTO_ARTE", "ORCAMENTO_APROVADO", "PERDIDA"],
  DESENVOLVIMENTO_ARTE: ["AGUARDANDO_APROVACAO_ARTE", "SOLICITACAO_ARTE", "PERDIDA"],
  AGUARDANDO_APROVACAO_ARTE: ["ORCAMENTO_APROVADO", "ARTE_EM_ALTERACAO", "PERDIDA"],
  ARTE_EM_ALTERACAO: ["DESENVOLVIMENTO_ARTE", "AGUARDANDO_APROVACAO_ARTE", "PERDIDA"],
  CONVERTIDA_VENDA: [], // Terminal: Uma vez gerada a OP, não altera status comercialmente por esta rota
  PERDIDA: ["NOVA_SOLICITACAO", "ORCAMENTO_PREPARACAO"], // Reativação comercial permitida
};

// PUT /api/quotations/:id/status - Atualizar status do Kanban com RBAC e State Machine
const updateStatusSchema = z.object({
  status: z.enum([
    "NOVA_SOLICITACAO",
    "ORCAMENTO_PREPARACAO",
    "ORCAMENTO_ENVIADO",
    "AGUARDANDO_RESPOSTA",
    "ORCAMENTO_APROVADO",
    "SOLICITACAO_ARTE",
    "DESENVOLVIMENTO_ARTE",
    "AGUARDANDO_APROVACAO_ARTE",
    "ARTE_EM_ALTERACAO",
    "CONVERTIDA_VENDA",
    "PERDIDA",
  ]),
  notes: z.string().optional(),
  rejectionReason: z.string().optional(),
});

quotationsRouter.put(
  "/:id/status",
  requireRole("VENDEDOR", "GESTOR", "ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = updateStatusSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const quotation = await prisma.quotation.findUnique({ where: { id } });
      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      // Propriedade horizontal: Vendedor só pode alterar o status de suas próprias cotações
      if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
        res.status(403).json({
          error: "Acesso negado: Vendedores só possuem permissão para alterar o status de suas próprias cotações.",
        });
        return;
      }

      const oldStatus = quotation.status;
      const newStatus = parseResult.data.status;

      // Validação da Máquina de Estados (State Machine)
      if (oldStatus !== newStatus) {
        const allowedTransitions = VALID_TRANSITIONS[oldStatus] || [];
        const isUserAdmin = req.user!.role === "ADMIN";

        if (!allowedTransitions.includes(newStatus) && !isUserAdmin) {
          res.status(400).json({
            error: `Transição de status comercial inválida: não é permitido alterar de '${oldStatus}' diretamente para '${newStatus}'. Transições permitidas: ${allowedTransitions.join(", ") || "Nenhuma"}.`,
          });
          return;
        }
      }

      // Bloqueio de encaminhamento para pedidos < 10 peças sem autorização por PIN válida
      if (newStatus !== "PERDIDA") {
        if (quotation.totalQuantity < 10) {
          if (!quotation.minQtyAuthorizedById || quotation.minQtyApprovedQuantity !== quotation.totalQuantity) {
            res.status(400).json({
              error: `Encaminhamento bloqueado: Esta ficha possui quantidade abaixo de 10 peças (${quotation.totalQuantity} peças) e não possui autorização por PIN de gestor/administrador válida para esta quantidade.`,
            });
            return;
          }
        }
      }

      // Bloqueio de avanço de AGUARDANDO_APROVACAO_ARTE sem aprovação formal da arte
      if (oldStatus === "AGUARDANDO_APROVACAO_ARTE" && newStatus === "ORCAMENTO_APROVADO") {
        if (!quotation.isArtworkApproved) {
          res.status(400).json({
            error: "Encaminhamento bloqueado: A arte precisa ser aprovada formalmente pelo cliente com confirmação da revisão antes de avançar para 'Orçamento Aprovado'.",
          });
          return;
        }
      }

      const updated = await prisma.quotation.update({
        where: { id },
        data: {
          status: newStatus,
          rejectionReason: parseResult.data.rejectionReason || quotation.rejectionReason,
          timeline: {
            create: {
              fromStatus: oldStatus,
              toStatus: newStatus,
              userId: req.user!.id,
              notes:
                parseResult.data.notes ||
                `Status alterado de ${oldStatus} para ${newStatus} por ${req.user!.name}.`,
            },
          },
        },
      });

      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_STATUS_CHANGED",
        entityName: "Quotation",
        entityId: id,
        oldValues: { status: oldStatus },
        newValues: { status: newStatus },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      // Notificação restrita aos setores autorizados
      io.to("sector_VENDAS")
        .to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_SAC_INTERNO")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("quotation_status_changed", {
          id: updated.id,
          quotationNumber: updated.quotationNumber,
          teamName: updated.teamName,
          fromStatus: oldStatus,
          toStatus: newStatus,
          updatedBy: req.user!.name,
        });

      res.json(updated);
    } catch (error) {
      console.error("Erro ao atualizar status do orçamento:", error);
      res.status(500).json({ error: "Erro ao atualizar status." });
    }
  }
);

// PUT /api/quotations/:id - Atualizar dados completos da ficha de pré-venda
const updateQuotationSchema = z.object({
  customer: z
    .object({
      companyName: z.string().optional(),
      contactName: z.string().optional(),
      phone: z.string().optional(),
      email: z.string().trim().optional().nullable(),
    })
    .optional(),
  teamName: z.string().min(2).optional(),
  productsSummary: z.string().optional(),
  totalQuantity: z.number().int().min(1).optional(),
  budgetAmount: z.number().min(0).optional(),
  discountAmount: z.number().min(0).optional(),
  depositAmount: z.number().min(0).optional(),
  depositConfirmed: z.boolean().optional(),
  remainingPaid: z.boolean().optional(),
  batchAdjustments: z
    .array(
      z.object({
        batchId: z.string().uuid(),
        quantity: z.number().int().min(1),
      })
    )
    .optional(),
  desiredDeadline: z.string().optional(),
  observations: z.string().optional(),
  technicalNotes: z.string().optional(),
  priority: z.enum(["BAIXA", "NORMAL", "ALTA", "URGENTE"]).optional(),
  briefingText: z.string().optional(),
  frozenPriceSnapshot: z.string().optional(),
  modelRequirements: z.array(modelRequirementInputSchema).optional(),
  commercialTermsAccepted: z.boolean().optional(),
  commercialTermsAcceptedBy: z.string().optional(),
  commercialTermsNotes: z.string().optional(),
  items: z.array(itemSchema).optional(),
  attachments: z.array(attachmentInputSchema).optional(),
  notes: z.string().optional(),
  managerPin: z.string().optional(),
  managerId: z.string().optional(),
});

quotationsRouter.put(
  "/:id",
  requireRole("VENDEDOR", "GESTOR", "ADMIN", "OPERADOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = updateQuotationSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const quotation = await prisma.quotation.findUnique({
        where: { id },
        include: {
          customer: true,
          designBrief: true,
          items: true,
          modelRequirements: true,
          productionOrder: {
            include: {
              batches: {
                include: {
                  currentSector: true,
                },
              },
            },
          },
        },
      });
      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      const isConvertedToOp = quotation.status === "CONVERTIDA_VENDA" || !!quotation.productionOrder;
      let isReturnedFromSacToSales = false;

      if (!isConvertedToOp) {
        // Pré-venda ainda não convertida em OP:
        // Apenas VENDEDOR responsável, GESTOR autorizado (Pré-Venda/Vendas) ou ADMIN podem editar.
        if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
          res.status(403).json({
            error: "Acesso negado: Vendedores só possuem permissão para alterar suas próprias cotações.",
          });
          return;
        }
        if (req.user!.role === "OPERADOR") {
          res.status(403).json({
            error: "Acesso negado: Operadores não possuem permissão para editar orçamentos na fase de pré-venda.",
          });
          return;
        }
        if (req.user!.role === "GESTOR" && !canUserAccessAnySector(req.user!, ["PRE_VENDA", "VENDAS"])) {
          res.status(403).json({
            error: "Acesso negado: Este gestor não possui vínculo com os setores de Pré-Venda ou Vendas.",
          });
          return;
        }
      } else {
        const sacSector = await prisma.sector.findUnique({ where: { code: "SAC_INTERNO" } });
        const vendasSector = await prisma.sector.findUnique({ where: { code: "VENDAS" } });
        if (!sacSector) {
          res.status(500).json({ error: "Setor SAC Interno não cadastrado." });
          return;
        }

        // Quando o SAC Interno reprova/devolve a OP para o setor anterior (Vendas), a ficha volta a ser editável pelo comercial responsável!
        isReturnedFromSacToSales = Boolean(
          quotation.productionOrder &&
            quotation.productionOrder.sacApprovalStatus === "REJECTED" &&
            quotation.productionOrder.batches.some(
              (b) =>
                b.batchStatus !== "FINISHED" &&
                (b.currentSector?.code === "VENDAS" || (vendasSector && b.currentSectorId === vendasSector.id))
            )
        );

        if (isReturnedFromSacToSales) {
          if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
            res.status(403).json({
              error: "Acesso negado: Apenas o vendedor responsável pode corrigir esta ficha devolvida pelo SAC Interno.",
            });
            return;
          }
          if (req.user!.role === "OPERADOR" && !canUserAccessAnySector(req.user!, ["PRE_VENDA", "VENDAS"])) {
            res.status(403).json({
              error: `Acesso negado: Operadores do setor '${req.user!.sector?.code || "N/A"}' não possuem permissão para editar fichas devolvidas ao comercial.`,
            });
            return;
          }
          if (
            req.user!.role === "GESTOR" &&
            !canUserAccessAnySector(req.user!, ["PRE_VENDA", "VENDAS", "SAC_INTERNO"])
          ) {
            res.status(403).json({
              error: "Acesso negado: Este gestor não possui vínculo com os setores Comercial ou SAC Interno.",
            });
            return;
          }
        } else {
          // Já convertido em OP e encaminhado (não devolvido pelo SAC):
          // 1. VENDEDOR não pode editar enquanto estiver em conferência no SAC ou em produção
          if (req.user!.role === "VENDEDOR") {
            res.status(403).json({
              error: "A edição da ficha pelo vendedor está bloqueada porque o pedido já foi convertido em Ordem de Produção (OP) e encaminhado ao SAC Interno.",
            });
            return;
          }

          // 2. OPERADOR ou GESTOR com setores restritos precisa ter acesso ao SAC_INTERNO
          if (req.user!.role === "OPERADOR") {
            if (!canUserAccessSector(req.user!, "SAC_INTERNO")) {
              res.status(403).json({
                error: `Acesso negado: Operadores do setor '${req.user!.sector?.code || "N/A"}' não possuem permissão para editar fichas no SAC Interno.`,
              });
              return;
            }
          } else if (req.user!.role === "GESTOR") {
            if (!canUserAccessSector(req.user!, "SAC_INTERNO")) {
              res.status(403).json({
                error: "Acesso negado: Este gestor não possui vínculo com o setor SAC Interno para editar fichas.",
              });
              return;
            }
          }

          // 3. Verificar se a OP ainda está sob a responsabilidade do SAC Interno
          const isStillUnderSac =
            quotation.productionOrder &&
            quotation.productionOrder.sacApprovalStatus === "PENDING_REVIEW" &&
            quotation.productionOrder.batches.some(
              (b) => b.currentSectorId === sacSector.id && b.batchStatus !== "FINISHED"
            );

          if (!isStillUnderSac && req.user!.role !== "ADMIN") {
            res.status(403).json({
              error: "A edição da ficha pelo SAC Interno não é mais permitida pois o pedido já foi aprovado ou avançou para os próximos setores fabris.",
            });
            return;
          }
        }
      }

      const data = parseResult.data;

      // Coletar vínculos já salvos nesta ficha para preservar leitura/edição de fichas legadas ou com modelagem desativada posteriormente
      const allowExistingProductIds = new Set<string>();
      const allowExistingCustomNames = new Set<string>();
      for (const existingItem of quotation.items || []) {
        if (existingItem.catalogProductId) allowExistingProductIds.add(existingItem.catalogProductId);
        if (existingItem.isCustomModel || !existingItem.catalogProductId) {
          const legacyName = (existingItem.customModelName || existingItem.productModel || "").trim();
          if (legacyName) allowExistingCustomNames.add(legacyName.toLowerCase());
        }
      }
      for (const existingReq of (quotation as any).modelRequirements || []) {
        if (existingReq.catalogProductId) allowExistingProductIds.add(existingReq.catalogProductId);
        if (existingReq.isCustomModel || !existingReq.catalogProductId) {
          const legacyName = (existingReq.customModelName || existingReq.productModel || "").trim();
          if (legacyName) allowExistingCustomNames.add(legacyName.toLowerCase());
        }
      }

      // Recalcular modelRequirements se enviados na edição simplificada
      let resolvedRequirementsUpdate: Array<{
        sequenceOrder: number;
        catalogProductId: string | null;
        productModel: string;
        isCustomModel: boolean;
        customModelName: string | null;
        negotiatedQuantity: number;
        unitPrice: number;
        subtotal: number;
        notes: string | null;
      }> | undefined = undefined;
      let reqTotalQty: number | undefined = undefined;
      let reqTotalAmount: number | undefined = undefined;

      if (data.modelRequirements && data.modelRequirements.length > 0) {
        resolvedRequirementsUpdate = [];
        reqTotalQty = 0;
        reqTotalAmount = 0;
        for (let idx = 0; idx < data.modelRequirements.length; idx++) {
          const rawReq = data.modelRequirements[idx];
          const priced = await resolveRequirementPricing(rawReq, {
            allowExistingProductIds,
            allowExistingCustomNames,
          });
          if (priced.error) {
            res.status(400).json({ error: priced.error });
            return;
          }
          resolvedRequirementsUpdate.push({
            sequenceOrder: idx + 1,
            catalogProductId: priced.catalogProductId,
            productModel: priced.productModel,
            isCustomModel: priced.isCustomModel,
            customModelName: priced.customModelName,
            negotiatedQuantity: rawReq.negotiatedQuantity,
            unitPrice: priced.unitPrice,
            subtotal: priced.subtotal,
            notes: cleanTextOrNull(rawReq.notes),
          });
          reqTotalQty += rawReq.negotiatedQuantity;
          reqTotalAmount += priced.subtotal;
        }
      }

      // Recalcular a grade antes de validar a autorização por quantidade.
      const calculation = data.items?.length
        ? await processAndRecalculateItems(
            data.items,
            data.budgetAmount || quotation.budgetAmount,
            data.totalQuantity || quotation.totalQuantity,
            { allowExistingProductIds, allowExistingCustomNames }
          )
        : undefined;
      if (calculation?.error) {
        res.status(400).json({ error: calculation.error });
        return;
      }
      const updatedTotalQuantity = calculation?.totalQuantity ?? reqTotalQty ?? data.totalQuantity;
      const effectiveDiscount = Number(
        (data.discountAmount !== undefined ? data.discountAmount : (quotation.discountAmount || 0)).toFixed(2)
      );
      const rawSubtotal = calculation
        ? calculation.totalItemsAmount
        : reqTotalAmount !== undefined
        ? reqTotalAmount
        : Number(((quotation.budgetAmount || 0) + (quotation.discountAmount || 0)).toFixed(2));

      if (effectiveDiscount < 0 || effectiveDiscount > rawSubtotal) {
        res.status(400).json({
          error: `O desconto (R$ ${effectiveDiscount.toFixed(2)}) deve estar entre R$ 0,00 e o subtotal (R$ ${rawSubtotal.toFixed(2)}).`,
        });
        return;
      }

      const updatedBudgetAmount = calculation
        ? Number(Math.max(0, calculation.totalItemsAmount - effectiveDiscount).toFixed(2))
        : reqTotalAmount !== undefined
        ? Number(Math.max(0, reqTotalAmount - effectiveDiscount).toFixed(2))
        : data.discountAmount !== undefined
        ? Number(Math.max(0, rawSubtotal - effectiveDiscount).toFixed(2))
        : data.budgetAmount;

      const effectiveFinalBudget = updatedBudgetAmount ?? quotation.budgetAmount ?? 0;
      const effectiveDeposit = Number(
        (data.depositAmount !== undefined ? data.depositAmount : ((quotation as any).depositAmount || 0)).toFixed(2)
      );
      if (effectiveDeposit < 0 || effectiveDeposit > effectiveFinalBudget) {
        res.status(400).json({
          error: `O valor da entrada (R$ ${effectiveDeposit.toFixed(2)}) não pode ser negativo nem maior que o valor final (R$ ${effectiveFinalBudget.toFixed(2)}).`,
        });
        return;
      }
      const resolvedProductsSummary =
        data.productsSummary !== undefined && data.productsSummary.trim() !== ""
          ? data.productsSummary.trim()
          : calculation && calculation.processedItems.length > 0
          ? buildProductsSummaryFromItems(calculation.processedItems)
          : resolvedRequirementsUpdate && resolvedRequirementsUpdate.length > 0
          ? buildProductsSummaryFromRequirements(resolvedRequirementsUpdate)
          : data.productsSummary;

      // Rastrear campos modificados para auditoria e histórico detalhado
      const modifiedFields: string[] = [];

      if (data.teamName && data.teamName !== quotation.teamName) {
        modifiedFields.push("Nome do Time/Projeto");
      }
      if (data.customer) {
        const custChanged =
          (data.customer.companyName && data.customer.companyName !== quotation.customer?.companyName) ||
          (data.customer.contactName && data.customer.contactName !== quotation.customer?.contactName) ||
          (data.customer.phone && data.customer.phone !== quotation.customer?.phone) ||
          (data.customer.email !== undefined && (data.customer.email || null) !== (quotation.customer?.email || null));
        if (custChanged) modifiedFields.push("Dados do Cliente");
      }
      if (data.productsSummary && data.productsSummary !== quotation.productsSummary) {
        modifiedFields.push("Resumo dos Modelos");
      }
      if (data.observations !== undefined && data.observations !== quotation.observations) {
        modifiedFields.push("Observações");
      }
      if (
        data.technicalNotes !== undefined &&
        data.technicalNotes !== (quotation.productionOrder?.technicalNotes || "")
      ) {
        modifiedFields.push("Observações Técnicas da OP");
      }
      if (
        req.user!.role === "ADMIN" &&
        data.priority &&
        quotation.productionOrder &&
        data.priority !== quotation.productionOrder.priority
      ) {
        modifiedFields.push("Prioridade da OP");
      }
      if (
        data.desiredDeadline &&
        String(data.desiredDeadline).substring(0, 10) !==
          (quotation.desiredDeadline ? quotation.desiredDeadline.toISOString().substring(0, 10) : "")
      ) {
        modifiedFields.push("Prazo Desejado");
      }
      if (
        data.briefingText !== undefined &&
        data.briefingText !== (quotation.designBrief?.briefingText || "")
      ) {
        modifiedFields.push("Briefing de Arte");
      }
      if (data.items) {
        modifiedFields.push("Grade e Tamanhos");
      }
      if (
        updatedBudgetAmount !== undefined &&
        Number(updatedBudgetAmount) !== Number(quotation.budgetAmount)
      ) {
        modifiedFields.push("Valor do Orçamento");
      }
      if (data.attachments && data.attachments.length > 0) {
        modifiedFields.push("Novos Anexos");
      }

      // Verificação e atualização da autorização por PIN para pedidos abaixo de 10 peças
      const finalQuantity = updatedTotalQuantity ?? data.totalQuantity ?? quotation.totalQuantity;
      let minQtyUpdate: any = {};
      let authorizedManagerObj: any = null;

      if (finalQuantity < 10) {
        // Verifica se a ficha já possui aprovação válida para ESSA quantidade exata
        const hasValidExistingApproval =
          quotation.minQtyAuthorizedById &&
          quotation.minQtyApprovedQuantity === finalQuantity;

        if (hasValidExistingApproval && !data.managerPin) {
          // Quantidade permaneceu inalterada e já estava autorizada. Mantém aprovação válida.
        } else {
          // A quantidade mudou ou não possui aprovação prévia para esta quantidade: exige PIN
          if (!data.managerPin) {
            res.status(400).json({
              error: `Alteração para quantidade abaixo de 10 peças (${finalQuantity} peças) exige autorização por PIN de um gestor ou administrador.`,
            });
            return;
          }

          const pinResult = await verifyManagerOrAdminPin(data.managerPin, data.managerId);
          if (!pinResult.success || !pinResult.manager) {
            res.status(403).json({ error: pinResult.error || "PIN de autorização incorreto." });
            return;
          }

          minQtyUpdate = {
            minQtyAuthorizedById: pinResult.manager.id,
            minQtyAuthorizedAt: new Date(),
            minQtyApprovedQuantity: finalQuantity,
            minQtyRequestedById: req.user!.id,
          };
          authorizedManagerObj = pinResult.manager;
        }
      } else {
        // Quantidade >= 10: limpa qualquer autorização anterior de baixa quantidade
        minQtyUpdate = {
          minQtyAuthorizedById: null,
          minQtyAuthorizedAt: null,
          minQtyApprovedQuantity: null,
          minQtyRequestedById: null,
        };
      }

      // 1. Atualizar dados do cliente se informados
      if (data.customer && quotation.customerId) {
        await prisma.customer.update({
          where: { id: quotation.customerId },
          data: {
            companyName: data.customer.companyName || undefined,
            contactName: data.customer.contactName || undefined,
            phone: data.customer.phone || undefined,
            email:
              data.customer.email !== undefined
                ? data.customer.email && data.customer.email.trim()
                  ? data.customer.email.trim()
                  : null
                : undefined,
          },
        });
      }

      // 2. Atualizar ou criar briefing de design
      if (data.briefingText !== undefined) {
        if (quotation.designBrief) {
          await prisma.designBrief.update({
            where: { id: quotation.designBrief.id },
            data: { briefingText: data.briefingText },
          });
        } else if (data.briefingText.trim() !== "") {
          await prisma.designBrief.create({
            data: {
              quotationId: id,
              briefingText: data.briefingText,
            },
          });
        }
      }

      // Anexar novos arquivos se enviados
      if (data.attachments && data.attachments.length > 0) {
        for (const att of data.attachments) {
          const ext = att.fileName.split(".").pop()?.toUpperCase() || "";
          await prisma.quotationAttachment.create({
            data: {
              quotationId: id,
              fileName: att.fileName,
              originalName: att.originalName || att.fileName,
              fileType: att.fileType,
              fileExtension: ext,
              fileSize: att.fileSize || null,
              fileUrl: att.fileUrl,
              uploadedById: req.user!.id,
            },
          });
        }
      }

      // Validar soma dos lotes se ADMIN enviou ajuste explícito para OP desmembrada/enviada
      if (
        req.user!.role === "ADMIN" &&
        data.batchAdjustments &&
        data.batchAdjustments.length > 0 &&
        quotation.productionOrder
      ) {
        const expectedTotalQty = updatedTotalQuantity ?? quotation.totalQuantity;
        const adjSum = data.batchAdjustments.reduce((acc, b) => acc + Number(b.quantity || 0), 0);
        if (adjSum !== expectedTotalQty) {
          res.status(400).json({
            error: `A soma das quantidades ajustadas nos lotes (${adjSum}) deve ser igual ao total do pedido (${expectedTotalQty}).`,
          });
          return;
        }
      }

      // Salvar junto com a grade para manter quantidade, valor e itens consistentes.
      const depositConfirmedUpdate =
        data.depositConfirmed !== undefined
          ? {
              depositConfirmed: data.depositConfirmed && effectiveDeposit > 0,
              depositConfirmedAt: data.depositConfirmed && effectiveDeposit > 0 ? new Date() : null,
              depositConfirmedById: data.depositConfirmed && effectiveDeposit > 0 ? req.user!.id : null,
              depositConfirmedByName: data.depositConfirmed && effectiveDeposit > 0 ? req.user!.name : null,
            }
          : {};
      const remainingPaidUpdate =
        data.remainingPaid !== undefined
          ? {
              remainingPaid: data.remainingPaid,
              remainingPaidAt: data.remainingPaid ? new Date() : null,
              remainingPaidById: data.remainingPaid ? req.user!.id : null,
              remainingPaidByName: data.remainingPaid ? req.user!.name : null,
            }
          : {};

      const updated = await prisma.quotation.update({
        where: { id },
        data: {
          teamName: data.teamName,
          productsSummary: resolvedProductsSummary,
          totalQuantity: updatedTotalQuantity ?? data.totalQuantity,
          budgetAmount: updatedBudgetAmount ?? data.budgetAmount,
          discountAmount: data.discountAmount !== undefined ? effectiveDiscount : undefined,
          depositAmount: data.depositAmount !== undefined ? effectiveDeposit : undefined,
          ...depositConfirmedUpdate,
          ...remainingPaidUpdate,
          frozenPriceSnapshot: data.frozenPriceSnapshot,
          observations: data.observations,
          desiredDeadline: data.desiredDeadline
            ? parseCalendarDateToUtcNoon(data.desiredDeadline) ?? undefined
            : undefined,
          commercialTermsAccepted: data.commercialTermsAccepted,
          commercialTermsAcceptedAt:
            data.commercialTermsAccepted === true && !quotation.commercialTermsAcceptedAt
              ? new Date()
              : undefined,
          commercialTermsAcceptedBy: data.commercialTermsAcceptedBy,
          commercialTermsNotes: data.commercialTermsNotes,
          ...minQtyUpdate,
          modelRequirements: resolvedRequirementsUpdate
            ? {
                deleteMany: {},
                create: resolvedRequirementsUpdate,
              }
            : undefined,
          items: data.items ? {
            deleteMany: {},
            create: calculation?.processedItems.map((it: any, idx: number) => ({
                productModel: it.productModel,
                catalogProductId: it.catalogProductId || null,
                isCustomModel: it.isCustomModel ?? false,
                customModelName: it.customModelName || null,
                isCustomFabric: it.isCustomFabric ?? false,
                customFabricName: it.customFabricName || null,
                isCustomCollar: it.isCustomCollar ?? false,
                customCollarName: it.customCollarName || null,
                gender: it.gender,
                size: it.size,
                quantity: it.quantity,
                customName: it.customName || null,
                customNumber: it.customNumber || null,
                fabricType: it.fabricType || null,
                collarType: it.collarType || null,
                unitPrice: typeof it.unitPrice === "number" ? it.unitPrice : (parseMonetaryValue(it.unitPrice) || 0),
                subtotal: typeof it.subtotal === "number" ? it.subtotal : (parseMonetaryValue(it.subtotal) || 0),
                customizationNotes: it.customizationNotes || null,
                createdAt: it.createdAt instanceof Date ? it.createdAt : new Date(Date.now() + idx),
            })) ?? [],
          } : undefined,
          timeline: {
            create: {
              fromStatus: quotation.status,
              toStatus: quotation.status,
              userId: req.user!.id,
              notes:
                modifiedFields.length > 0
                  ? isReturnedFromSacToSales
                    ? `Ficha corrigida após retorno do SAC Interno por ${req.user!.name} (${req.user!.role}). Campos modificados: ${modifiedFields.join(", ")}.`
                    : `Ficha alterada por ${req.user!.name} (${req.user!.role === "OPERADOR" ? `SAC Interno - ${req.user!.sectorCode || "Setor 04"}` : req.user!.role}). Campos modificados: ${modifiedFields.join(", ")}.`
                  : (data.notes || `Ficha comercial atualizada pelo usuário ${req.user!.name}.`),
            },
          },
        },
        include: {
          customer: true,
          modelRequirements: { orderBy: { sequenceOrder: "asc" } },
          artworks: {
            orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                include: { files: { orderBy: { createdAt: "asc" } } },
              },
            },
          },
          productionGroups: {
            orderBy: { sequenceOrder: "asc" },
            include: { items: { orderBy: { createdAt: "asc" } } },
          },
          items: { orderBy: { createdAt: "asc" } },
          attachments: {
            include: { uploadedBy: { select: { id: true, name: true } } },
          },
          designBrief: true,
          minQtyAuthorizedBy: { select: { id: true, name: true, role: true, email: true } },
          minQtyRequestedBy: { select: { id: true, name: true, role: true, email: true } },
          timeline: {
            orderBy: { createdAt: "desc" },
            include: { user: { select: { id: true, name: true } } },
          },
          productionOrder: true,
        },
      });

      // Se houver Ordem de Produção vinculada, manter dados da OP sincronizados com a ficha editada
      if (quotation.productionOrder) {
        const syncedTotalQty = updatedTotalQuantity ?? quotation.productionOrder.totalQuantityOrdered;
        const syncedTeamName = data.teamName || quotation.teamName;
        const syncedTechnicalNotes =
          data.technicalNotes !== undefined
            ? data.technicalNotes
            : data.observations !== undefined
            ? data.observations
            : undefined;
        await prisma.productionOrder.update({
          where: { id: quotation.productionOrder.id },
          data: {
            totalQuantityOrdered: syncedTotalQty,
            title:
              data.teamName || updatedTotalQuantity !== undefined
                ? `${syncedTeamName} - ${syncedTotalQty} pcs`
                : undefined,
            productType: resolvedProductsSummary || undefined,
            priority: req.user!.role === "ADMIN" && data.priority ? data.priority : undefined,
            technicalNotes: syncedTechnicalNotes,
            promisedDeliveryDate: data.desiredDeadline
              ? parseCalendarDateToUtcNoon(data.desiredDeadline) ?? undefined
              : undefined,
            subtotalAmount: Number((effectiveFinalBudget + effectiveDiscount).toFixed(2)),
            discountAmount: effectiveDiscount,
            finalValue: effectiveFinalBudget,
            depositAmount: effectiveDeposit,
            ...depositConfirmedUpdate,
            ...remainingPaidUpdate,
          },
        });

        if (req.user!.role === "ADMIN" && data.batchAdjustments && data.batchAdjustments.length > 0) {
          for (const adj of data.batchAdjustments) {
            await prisma.opBatch.updateMany({
              where: { id: adj.batchId, productionOrderId: quotation.productionOrder.id },
              data: { quantity: adj.quantity },
            });
          }
        } else if (Array.isArray(quotation.productionOrder.batches) && quotation.productionOrder.batches.length === 1) {
          const singleBatch = quotation.productionOrder.batches[0];
          const syncedCompositionJson =
            Array.isArray(updated.items) && updated.items.length > 0
              ? serializeBatchComposition(buildFullOpAllocations(updated.items), updated.items)
              : null;
          if (singleBatch.quantity !== syncedTotalQty || (data.items && data.items.length > 0)) {
            await prisma.opBatch.update({
              where: { id: singleBatch.id },
              data: {
                quantity: syncedTotalQty,
                sizeGridJson: syncedCompositionJson,
              },
            });
          }
        } else if (
          data.items &&
          data.items.length > 0 &&
          Array.isArray(quotation.productionOrder.batches) &&
          quotation.productionOrder.batches.length > 1
        ) {
          // Os QuotationItem foram substituídos após desmembramento: limpa composições antigas para não apontar para IDs removidos
          await prisma.opBatch.updateMany({
            where: { productionOrderId: quotation.productionOrder.id },
            data: { sizeGridJson: null },
          });
        }

        const opEditEvent = {
          opId: quotation.productionOrder.id,
          opNumber: quotation.productionOrder.opNumber,
          type: req.user!.role === "ADMIN" ? "SHEET_EDITED_BY_ADMIN" : "SHEET_EDITED_BY_SAC",
          updatedBy: req.user!.name,
          modifiedFields,
        };
        io.emit("op_status_changed", opEditEvent);
        io.emit("batch_moved", opEditEvent);
        io.emit("op_tracking_updated", opEditEvent);
      }

      if (minQtyUpdate.minQtyAuthorizedById && authorizedManagerObj) {
        await logAudit({
          userId: req.user!.id,
          action: "QUOTATION_MIN_QTY_AUTHORIZED",
          entityName: "Quotation",
          entityId: id,
          newValues: {
            quotationNumber: quotation.quotationNumber,
            approvedQuantity: finalQuantity,
            authorizedById: authorizedManagerObj.id,
            authorizedByName: authorizedManagerObj.name,
            authorizedByRole: authorizedManagerObj.role,
            requestedById: req.user!.id,
            requestedByName: req.user!.name,
          },
          ipAddress: req.ip,
          userAgent: req.headers["user-agent"],
        });
      }

      await logAudit({
        userId: req.user!.id,
        action: isReturnedFromSacToSales
          ? "QUOTATION_SHEET_EDITED_AFTER_SAC_RETURN"
          : isConvertedToOp && req.user!.role === "ADMIN"
          ? "ADMIN_OP_SHEET_EDITED"
          : isConvertedToOp
          ? "SAC_QUOTATION_SHEET_UPDATED"
          : "QUOTATION_UPDATED",
        entityName: "Quotation",
        entityId: id,
        oldValues: quotation,
        newValues: {
          ...updated,
          modifiedFields,
          updatedByRole: req.user!.role,
          updatedBySector: req.user!.sectorCode,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json(updated);
    } catch (error) {
      console.error("Erro ao atualizar dados do orçamento:", error);
      res.status(500).json({ error: "Erro ao atualizar orçamento." });
    }
  }
);

// DELETE /api/quotations/:id - Excluir orçamento (VENDEDOR dono, ADMIN ou GESTOR)
quotationsRouter.delete(
  "/:id",
  requireRole("VENDEDOR", "GESTOR", "ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const quotation = await prisma.quotation.findUnique({
        where: { id },
        include: { productionOrder: { select: { id: true, opNumber: true } } },
      });
      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      if (quotation.productionOrder) {
        if (req.user!.role !== "ADMIN") {
          res.status(403).json({
            error: "Acesso negado: Apenas o Administrador pode excluir permanentemente pedidos que já possuem Ordem de Produção (OP).",
          });
          return;
        }
        res.status(400).json({
          error: `Este orçamento já foi convertido na OP ${quotation.productionOrder.opNumber}. Utilize a exclusão permanente de OP (DELETE /api/production-orders/${quotation.productionOrder.id}).`,
        });
        return;
      }

      // Propriedade horizontal: Vendedor só pode excluir suas próprias cotações
      if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
        res.status(403).json({
          error: "Acesso negado: Vendedores só possuem permissão para excluir suas próprias cotações.",
        });
        return;
      }

      await prisma.quotation.delete({ where: { id } });

      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_DELETED",
        entityName: "Quotation",
        entityId: id,
        oldValues: quotation,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json({ message: "Orçamento excluído com sucesso." });
    } catch (error) {
      console.error("Erro ao excluir orçamento:", error);
      res.status(500).json({ error: "Erro ao excluir orçamento." });
    }
  }
);

// POST /api/quotations/:id/attachments - Anexar arquivos à ficha
quotationsRouter.post("/:id/attachments", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const parseResult = attachmentInputSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({ error: parseResult.error.errors[0].message });
      return;
    }

    const quotation = await prisma.quotation.findUnique({ where: { id } });
    if (!quotation) {
      res.status(404).json({ error: "Orçamento não encontrado." });
      return;
    }

    // Regra horizontal de autorização: Vendedor só anexa nas suas cotações; Designer se encaminhado; Admin/Gestor sempre
    if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
      res.status(403).json({
        error: "Acesso negado: Vendedores só possuem permissão para anexar arquivos em suas próprias cotações.",
      });
      return;
    }

    const data = parseResult.data;
    const ext = data.fileName.split(".").pop()?.toUpperCase() || "";

    if (DANGEROUS_EXTENSIONS.includes(ext)) {
      res.status(400).json({
        error: `Extensão de arquivo potencialmente perigosa (.${ext}) não é permitida.`,
      });
      return;
    }

    const attachment = await prisma.quotationAttachment.create({
      data: {
        quotationId: id,
        fileName: data.fileName,
        originalName: data.originalName || data.fileName,
        fileType: data.fileType,
        fileExtension: ext,
        fileSize: data.fileSize || null,
        fileUrl: data.fileUrl,
        uploadedById: req.user!.id,
      },
      include: {
        uploadedBy: { select: { id: true, name: true } },
      },
    });

    await prisma.quotationTimeline.create({
      data: {
        quotationId: id,
        fromStatus: quotation.status,
        toStatus: quotation.status,
        userId: req.user!.id,
        notes: `Arquivo ${data.fileName} anexado por ${req.user!.name}.`,
      },
    });

    await logAudit({
      userId: req.user!.id,
      action: "ATTACHMENT_ADDED",
      entityName: "QuotationAttachment",
      entityId: attachment.id,
      newValues: { fileName: data.fileName, fileUrl: data.fileUrl },
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.status(201).json(attachment);
  } catch (error) {
    console.error("Erro ao anexar arquivo:", error);
    res.status(500).json({ error: "Erro ao anexar arquivo." });
  }
});

// DELETE /api/quotations/:id/attachments/:attachmentId - Remover anexo da ficha
quotationsRouter.delete(
  "/:id/attachments/:attachmentId",
  requireRole("VENDEDOR", "GESTOR", "ADMIN", "DESIGNER"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id, attachmentId } = req.params;
      const quotation = await prisma.quotation.findUnique({ where: { id } });
      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
        res.status(403).json({
          error: "Acesso negado: Vendedores só possuem permissão para excluir anexos de suas próprias cotações.",
        });
        return;
      }

      const attachment = await prisma.quotationAttachment.findFirst({
        where: { id: attachmentId, quotationId: id },
      });
      if (!attachment) {
        res.status(404).json({ error: "Anexo não encontrado." });
        return;
      }

      await prisma.quotationAttachment.delete({ where: { id: attachmentId } });

      await logAudit({
        userId: req.user!.id,
        action: "ATTACHMENT_DELETED",
        entityName: "QuotationAttachment",
        entityId: attachmentId,
        oldValues: attachment,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json({ message: "Anexo removido com sucesso." });
    } catch (error) {
      console.error("Erro ao excluir anexo:", error);
      res.status(500).json({ error: "Erro ao excluir anexo." });
    }
  }
);

// =========================================================================
// ACEITE COMERCIAL + SOLICITAÇÃO DE ARTE NA MESMA FICHA
// =========================================================================
const acceptAndRequestArtSchema = z.object({
  desiredDeadline: z.string().min(1, "Informe a data de entrega acordada com o cliente."),
  acceptedBy: z.string().trim().min(2, "Informe quem confirmou o aceite pelo cliente.").optional(),
  notes: z.string().trim().max(1000).optional(),
  requestArt: z.boolean().optional().default(true),
  managerPin: z.string().optional(),
  managerId: z.string().optional(),
});

quotationsRouter.post(
  "/:id/accept-and-request-art",
  requireRole("VENDEDOR", "GESTOR", "ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = acceptAndRequestArtSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const data = parseResult.data;
      const quotation: any = await prisma.quotation.findUnique({
        where: { id },
        include: {
          customer: true,
          designBrief: true,
          modelRequirements: { orderBy: { sequenceOrder: "asc" } },
          productionOrder: true,
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
        res.status(403).json({
          error: "Acesso negado: Vendedores só podem registrar aceite em suas próprias fichas.",
        });
        return;
      }
      if (
        req.user!.role === "GESTOR" &&
        isRestrictedGestor(req.user) &&
        !canUserAccessAnySector(req.user, ["PRE_VENDA", "VENDAS"])
      ) {
        res.status(403).json({
          error: "Acesso negado: Este gestor não possui vínculo com os setores de Pré-Venda ou Vendas.",
        });
        return;
      }

      if (quotation.status === "CONVERTIDA_VENDA" || quotation.productionOrder) {
        res.status(400).json({ error: "Esta ficha já foi convertida em Ordem de Produção (OP)." });
        return;
      }

      // Validação de PIN para pedidos abaixo de 10 peças antes de avançar para arte
      let minQtyUpdate: any = {};
      if (quotation.totalQuantity < 10) {
        const hasValidApproval =
          quotation.minQtyAuthorizedById && quotation.minQtyApprovedQuantity === quotation.totalQuantity;
        if (!hasValidApproval) {
          if (!data.managerPin) {
            res.status(400).json({
              error: `Pedidos com menos de 10 peças (${quotation.totalQuantity} peças) exigem autorização por PIN de um gestor ou administrador antes de solicitar a arte.`,
            });
            return;
          }
          const pinResult = await verifyManagerOrAdminPin(data.managerPin, data.managerId);
          if (!pinResult.success || !pinResult.manager) {
            res.status(403).json({ error: pinResult.error || "PIN de autorização incorreto." });
            return;
          }
          minQtyUpdate = {
            minQtyAuthorizedById: pinResult.manager.id,
            minQtyAuthorizedAt: new Date(),
            minQtyApprovedQuantity: quotation.totalQuantity,
            minQtyRequestedById: req.user!.id,
          };
        }
      }

      const deadlineDate = parseCalendarDateToUtcNoon(data.desiredDeadline);
      if (!deadlineDate) {
        res.status(400).json({ error: "Data de entrega informada é inválida." });
        return;
      }

      const acceptedByName = data.acceptedBy?.trim() || quotation.customer?.contactName || "Cliente";
      const nextStatus = data.requestArt ? "SOLICITACAO_ARTE" : quotation.status;
      const now = new Date();

      const updated = await prisma.$transaction(async (tx) => {
        if (data.requestArt && !quotation.designBrief) {
          await tx.designBrief.create({
            data: {
              quotationId: id,
              briefingText: quotation.observations || "Briefing inicial da pré-venda.",
              status: "PENDING",
            },
          });
        }

        return tx.quotation.update({
          where: { id },
          data: {
            desiredDeadline: deadlineDate,
            commercialTermsAccepted: true,
            commercialTermsAcceptedAt: now,
            commercialTermsAcceptedBy: acceptedByName,
            commercialTermsNotes: cleanTextOrNull(data.notes),
            status: nextStatus,
            ...minQtyUpdate,
            timeline: {
              create: {
                fromStatus: quotation.status,
                toStatus: nextStatus,
                userId: req.user!.id,
                notes: data.requestArt
                  ? `Aceite comercial e data de entrega (${formatCalendarDateBR(deadlineDate)}) confirmados por ${acceptedByName}. Arte solicitada ao arte-finalista.${
                      data.notes ? ` Obs.: ${data.notes}` : ""
                    }`
                  : `Aceite comercial e data de entrega (${formatCalendarDateBR(deadlineDate)}) registrados por ${acceptedByName}.`,
              },
            },
          },
          include: {
            customer: true,
            modelRequirements: { orderBy: { sequenceOrder: "asc" } },
            artworks: { orderBy: { sequenceOrder: "asc" } },
            productionGroups: { orderBy: { sequenceOrder: "asc" }, include: { items: true } },
            items: { orderBy: { createdAt: "asc" } },
            designBrief: true,
            timeline: {
              orderBy: { createdAt: "desc" },
              include: { user: { select: { id: true, name: true, role: true, avatarUrl: true } } },
            },
          },
        });
      });

      await logAudit({
        userId: req.user!.id,
        action: data.requestArt ? "QUOTATION_ACCEPTED_AND_ART_REQUESTED" : "QUOTATION_TERMS_ACCEPTED",
        entityName: "Quotation",
        entityId: id,
        newValues: {
          desiredDeadline: deadlineDate.toISOString(),
          acceptedBy: acceptedByName,
          requestArt: data.requestArt,
          status: updated.status,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.to("sector_DESIGN")
        .to("sector_DESIGNER")
        .to("sector_PRE_VENDA")
        .to("sector_VENDAS")
        .to("sector_ADMIN")
        .to("sector_GESTAO")
        .emit("quotation_status_changed", {
          id: updated.id,
          quotationNumber: updated.quotationNumber,
          teamName: updated.teamName,
          fromStatus: quotation.status,
          toStatus: updated.status,
          updatedBy: req.user!.name,
        });

      res.json({
        success: true,
        message: data.requestArt
          ? "Aceite comercial registrado e solicitação enviada ao arte-finalista!"
          : "Aceite comercial e data de entrega registrados com sucesso!",
        quotation: updated,
      });
    } catch (error) {
      console.error("Erro ao registrar aceite e solicitar arte:", error);
      res.status(500).json({ error: "Erro ao registrar aceite comercial." });
    }
  }
);

// =========================================================================
// GRUPOS DE PRODUÇÃO (VÍNCULO MODELAGEM + COR + ARTE APROVADA + GRADE + NOMES/NÚMEROS)
// =========================================================================

// GET /api/quotations/:id/production-groups - Consultar grupos e saldo por modelagem
quotationsRouter.get("/:id/production-groups", async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const quotation: any = await prisma.quotation.findUnique({
      where: { id },
      include: {
        modelRequirements: { orderBy: { sequenceOrder: "asc" } },
        artworks: {
          orderBy: [{ sequenceOrder: "asc" }, { createdAt: "asc" }],
          include: {
            versions: {
              orderBy: { versionNumber: "desc" },
              include: {
                designer: { select: { id: true, name: true, avatarUrl: true } },
                files: { orderBy: { createdAt: "asc" } },
              },
            },
          },
        },
        productionGroups: {
          orderBy: { sequenceOrder: "asc" },
          include: {
            items: { orderBy: { createdAt: "asc" } },
          },
        },
      },
    });

    if (!quotation) {
      res.status(404).json({ error: "Orçamento não encontrado." });
      return;
    }

    if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
      res.status(403).json({ error: "Acesso negado a esta ficha." });
      return;
    }

    const modelBalances = computeModelRequirementBalances(
      quotation.modelRequirements || [],
      quotation.productionGroups || []
    );

    res.json({
      quotationId: quotation.id,
      quotationNumber: quotation.quotationNumber,
      modelRequirements: quotation.modelRequirements,
      artworks: quotation.artworks,
      approvedArtworks: (quotation.artworks || []).filter((a: any) => a.status === "APPROVED"),
      productionGroups: quotation.productionGroups,
      modelBalances,
    });
  } catch (error) {
    console.error("Erro ao carregar grupos de produção:", error);
    res.status(500).json({ error: "Erro ao buscar grupos de produção." });
  }
});

// PUT /api/quotations/:id/production-groups - Salvar grupos de produção vinculando modelagem, cor, arte aprovada, grade e personalizações
const saveProductionGroupsSchema = z.object({
  groups: z.array(productionGroupInputSchema),
  notes: z.string().optional(),
  managerPin: z.string().optional(),
  managerId: z.string().optional(),
});

quotationsRouter.put(
  "/:id/production-groups",
  requireRole("VENDEDOR", "GESTOR", "ADMIN", "OPERADOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parseResult = saveProductionGroupsSchema.safeParse(req.body);
      if (!parseResult.success) {
        res.status(400).json({ error: parseResult.error.errors[0].message });
        return;
      }

      const quotation: any = await prisma.quotation.findUnique({
        where: { id },
        include: {
          modelRequirements: { orderBy: { sequenceOrder: "asc" } },
          artworks: {
            orderBy: { sequenceOrder: "asc" },
            include: {
              versions: {
                orderBy: { versionNumber: "desc" },
                include: { files: { orderBy: { createdAt: "asc" } } },
              },
            },
          },
          productionOrder: {
            include: {
              batches: { include: { currentSector: true } },
            },
          },
        },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      const isConvertedToOp = quotation.status === "CONVERTIDA_VENDA" || Boolean(quotation.productionOrder);
      if (!isConvertedToOp) {
        if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
          res.status(403).json({ error: "Acesso negado: Você só pode editar grupos em suas próprias fichas." });
          return;
        }
        if (req.user!.role === "OPERADOR") {
          res.status(403).json({ error: "Acesso negado: Operadores não editam grupos na fase comercial." });
          return;
        }
        if (req.user!.role === "GESTOR" && !canUserAccessAnySector(req.user!, ["PRE_VENDA", "VENDAS"])) {
          res.status(403).json({ error: "Acesso negado: Gestor sem vínculo com Pré-Venda ou Vendas." });
          return;
        }
      } else {
        const sacSector = await prisma.sector.findUnique({ where: { code: "SAC_INTERNO" } });
        const vendasSector = await prisma.sector.findUnique({ where: { code: "VENDAS" } });
        const isReturnedFromSac = Boolean(
          quotation.productionOrder &&
            quotation.productionOrder.sacApprovalStatus === "REJECTED" &&
            quotation.productionOrder.batches.some(
              (b: any) =>
                b.batchStatus !== "FINISHED" &&
                (b.currentSector?.code === "VENDAS" || (vendasSector && b.currentSectorId === vendasSector.id))
            )
        );

        if (isReturnedFromSac) {
          if (req.user!.role === "VENDEDOR" && quotation.sellerId !== req.user!.id) {
            res.status(403).json({
              error: "Acesso negado: Apenas o vendedor responsável pode editar grupos nesta ficha devolvida pelo SAC.",
            });
            return;
          }
          if (req.user!.role === "OPERADOR" && !canUserAccessAnySector(req.user!, ["PRE_VENDA", "VENDAS"])) {
            res.status(403).json({
              error: "Acesso negado: Operadores fora do comercial não podem editar grupos de fichas devolvidas pelo SAC.",
            });
            return;
          }
          if (
            req.user!.role === "GESTOR" &&
            !canUserAccessAnySector(req.user!, ["PRE_VENDA", "VENDAS", "SAC_INTERNO"])
          ) {
            res.status(403).json({
              error: "Acesso negado: Gestor sem vínculo com Comercial ou SAC Interno.",
            });
            return;
          }
        } else {
          if (req.user!.role === "VENDEDOR") {
            res.status(403).json({ error: "Edição bloqueada para vendedor após conversão em OP." });
            return;
          }
          const isStillUnderSac =
            sacSector &&
            quotation.productionOrder?.sacApprovalStatus === "PENDING_REVIEW" &&
            quotation.productionOrder.batches.some(
              (b: any) => b.currentSectorId === sacSector.id && b.batchStatus !== "FINISHED"
            );
          if (req.user!.role !== "ADMIN" && (!canUserAccessSector(req.user!, "SAC_INTERNO") || !isStillUnderSac)) {
            res.status(403).json({
              error: "Edição de grupos após conversão permitida apenas durante a revisão do SAC Interno ou após devolução pelo SAC.",
            });
            return;
          }
        }
      }

      const { groups, notes, managerPin, managerId } = parseResult.data;
      const modelReqs: any[] = quotation.modelRequirements || [];
      const reqById = new Map<string, any>(modelReqs.map((r) => [r.id, r]));
      const multiArts: any[] = quotation.artworks || [];
      const artById = new Map<string, any>(multiArts.map((a) => [a.id, a]));
      const hasApprovedMultiArts = multiArts.some((a) => a.status === "APPROVED");

      const ALLOWED_GENDERS = ["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"];
      const INFANTIL_SIZES = ["2ANOS", "4ANOS", "6ANOS", "8ANOS", "10ANOS", "12ANOS", "14ANOS", "16ANOS", "2", "4", "6", "8", "10", "12", "14", "16"];
      const ADULT_SIZES = ["PP", "P", "M", "G", "GG", "XG", "X1", "X2", "X3", "X4", "X5", "X6", "XXG", "EXG", "U"];

      const preparedGroups: Array<{
        sequenceOrder: number;
        modelRequirementId: string | null;
        catalogProductId: string | null;
        productModel: string;
        isCustomModel: boolean;
        customModelName: string | null;
        colorName: string;
        artworkId: string | null;
        artworkVersionId: string | null;
        artworkCodeSnapshot: string | null;
        artworkNameSnapshot: string | null;
        artworkVersionSnapshot: number | null;
        fabricType: string | null;
        isCustomFabric: boolean;
        customFabricName: string | null;
        collarType: string | null;
        isCustomCollar: boolean;
        customCollarName: string | null;
        printPosition: string | null;
        optionals: string | null;
        observations: string | null;
        unitPrice: number;
        totalQuantity: number;
        tpuExtraPerPiece: number;
        itemsToCreate: any[];
      }> = [];

      let totalAllocatedQty = 0;
      let totalGroupsAmount = 0;
      let totalTpuExtras = 0;
      const baseTs = Date.now();
      let itemCounter = 0;

      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        const grp = groups[gIdx];
        const grpLabel = `Grupo ${gIdx + 1}`;

        // 1. Resolver modelagem (a partir de modelRequirement ou catálogo/custom)
        let matchedReq = grp.modelRequirementId ? reqById.get(grp.modelRequirementId) : null;
        if (!matchedReq && modelReqs.length > 0) {
          matchedReq = modelReqs.find((r) => {
            if (grp.catalogProductId && r.catalogProductId && grp.catalogProductId === r.catalogProductId) return true;
            const rName = (r.isCustomModel && r.customModelName ? r.customModelName : r.productModel).trim().toLowerCase();
            const gName = (grp.isCustomModel && grp.customModelName ? grp.customModelName : grp.productModel).trim().toLowerCase();
            return rName === gName;
          });
        }

        let isCustomModel = Boolean(matchedReq?.isCustomModel ?? grp.isCustomModel);
        let catalogProductId = matchedReq?.catalogProductId ?? grp.catalogProductId ?? null;
        let customModelName = isCustomModel
          ? cleanTextOrNull(matchedReq?.customModelName ?? grp.customModelName ?? grp.productModel)
          : null;
        let productModel = (
          matchedReq?.productModel ||
          (isCustomModel && customModelName ? customModelName : grp.productModel)
        ).trim();

        // Se o grupo não vem de uma modelagem já negociada na ficha, exigir modelagem ativa do catálogo
        let resolvedCatalogProduct: any = null;
        if (!matchedReq) {
          if (isCustomModel || productModel.toLowerCase() === "outros") {
            res.status(400).json({
              error: `${grpLabel}: Modelagem avulsa ('Outros') não é permitida. Selecione uma modelagem ativa do catálogo oficial.`,
            });
            return;
          }
          if (catalogProductId) {
            resolvedCatalogProduct = await prisma.catalogProduct.findUnique({ where: { id: catalogProductId } });
          } else if (productModel) {
            resolvedCatalogProduct = await prisma.catalogProduct.findFirst({
              where: { OR: [{ code: productModel.toUpperCase() }, { name: productModel }] },
            });
          }
          if (!resolvedCatalogProduct) {
            res.status(400).json({
              error: `${grpLabel}: Modelagem '${productModel || catalogProductId || "não informada"}' não existe no catálogo oficial.`,
            });
            return;
          }
          if (!resolvedCatalogProduct.isActive) {
            res.status(400).json({
              error: `${grpLabel}: A modelagem '${resolvedCatalogProduct.name}' está desativada e não pode ser usada.`,
            });
            return;
          }
          catalogProductId = resolvedCatalogProduct.id;
          productModel = resolvedCatalogProduct.name;
          isCustomModel = false;
          customModelName = null;
        }

        // 2. Validar arte aprovada (quando a ficha usa multi-arte)
        let artworkRecord: any = null;
        if (grp.artworkId) {
          artworkRecord = artById.get(grp.artworkId);
          if (!artworkRecord) {
            res.status(400).json({ error: `${grpLabel}: A arte selecionada não pertence a esta ficha.` });
            return;
          }
          if (artworkRecord.status !== "APPROVED") {
            res.status(400).json({
              error: `${grpLabel}: Apenas artes formalmente aprovadas podem ser vinculadas a grupos de produção (${artworkRecord.code} está com status '${artworkRecord.status}').`,
            });
            return;
          }
        } else if (hasApprovedMultiArts) {
          res.status(400).json({
            error: `${grpLabel} (${productModel} · ${grp.colorName}): Selecione uma arte aprovada para este grupo.`,
          });
          return;
        }

        // 3. Calcular preço unitário (base da modelagem/catálogo + R$15 se TPU 3D; Nome/Número = R$ 0)
        let baseUnitPrice = 0;
        if (matchedReq && typeof matchedReq.unitPrice === "number" && matchedReq.unitPrice > 0) {
          baseUnitPrice = matchedReq.unitPrice;
        } else if (catalogProductId) {
          const catProd = await prisma.catalogProduct.findUnique({ where: { id: catalogProductId } });
          baseUnitPrice = catProd ? Number(catProd.basePrice) : parseMonetaryValue(grp.unitPrice) || 0;
        } else {
          baseUnitPrice = parseMonetaryValue(grp.unitPrice) || 0;
        }

        const optionalsClean = cleanTextOrNull(grp.optionals);
        const hasTpu = Boolean(optionalsClean && /TPU|ESCUDO/i.test(optionalsClean));
        const tpuExtra = hasTpu ? 15.0 : 0.0;
        const effectiveUnitPrice = Number((baseUnitPrice + tpuExtra).toFixed(2));

        const fabricClean = grp.isCustomFabric
          ? cleanTextOrNull(grp.customFabricName || grp.fabricType)
          : cleanTextOrNull(grp.fabricType);
        const collarClean = grp.isCustomCollar
          ? cleanTextOrNull(grp.customCollarName || grp.collarType)
          : cleanTextOrNull(grp.collarType);
        const printPositionClean = cleanTextOrNull(grp.printPosition);
        const obsClean = cleanTextOrNull(grp.observations);
        const colorClean = grp.colorName.trim();

        const artworkVersionId = artworkRecord?.approvedVersionId || artworkRecord?.versions?.[0]?.id || null;
        const artworkCodeSnapshot = artworkRecord?.code || null;
        const artworkNameSnapshot = artworkRecord?.name || null;
        const artworkVersionSnapshot =
          artworkRecord?.approvedVersionNumber ?? artworkRecord?.currentVersionNumber ?? null;

        // 4. Validar grade e personalizações dentro do grupo (dispensar gênero/grade quando o produto não exigir, ex: WindBanner)
        let groupCatalogProd: any = resolvedCatalogProduct;
        if (!groupCatalogProd && catalogProductId) {
          groupCatalogProd = await prisma.catalogProduct.findUnique({ where: { id: catalogProductId } });
        }
        const groupBehavior = inferCatalogProductBehavior(
          groupCatalogProd || { name: productModel }
        );
        const groupRequiresGenderAndGrid = groupBehavior.requiresGenderAndGrid;

        let groupTotalQty = 0;
        const itemsToCreate: any[] = [];

        for (let rIdx = 0; rIdx < grp.grade.length; rIdx++) {
          const row = grp.grade[rIdx];
          let normGender = "UNISSEX";
          let normSize = "UNICO";

          if (groupRequiresGenderAndGrid) {
            normGender = (row.gender || "").trim().toUpperCase();
            if (!ALLOWED_GENDERS.includes(normGender)) {
              res.status(400).json({ error: `${grpLabel}: Gênero '${row.gender}' inválido.` });
              return;
            }
            normSize = (row.size || "").trim().toUpperCase();
            const isValidSize =
              normGender === "INFANTIL" ? INFANTIL_SIZES.includes(normSize) : ADULT_SIZES.includes(normSize);
            if (!isValidSize) {
              res.status(400).json({
                error: `${grpLabel}: Tamanho '${row.size}' incompatível com o gênero '${row.gender}'.`,
              });
              return;
            }
          } else {
            normGender = row.gender && row.gender.trim() ? row.gender.trim().toUpperCase() : "UNISSEX";
            normSize = row.size && row.size.trim() ? row.size.trim().toUpperCase() : "UNICO";
          }

          const rowQty = Number(row.quantity);
          const rawPieces = Array.isArray(row.pieces) ? row.pieces : [];
          // Filtrar apenas peças que efetivamente têm nome e/ou número preenchidos; preservar "07" exatamente como texto!
          const personalizedPieces = rawPieces
            .map((p) => ({
              customName: cleanTextOrNull(p.customName),
              customNumber: cleanTextOrNull(p.customNumber),
            }))
            .filter((p) => p.customName !== null || p.customNumber !== null);

          if (personalizedPieces.length > rowQty) {
            res.status(400).json({
              error: `${grpLabel} (${productModel} · ${colorClean} · ${normGender} ${normSize}): Existem ${personalizedPieces.length} personalizações para apenas ${rowQty} peça(s) na grade.`,
            });
            return;
          }

          // Criar 1 QuotationItem (qty=1) para cada peça personalizada (garantindo nome/número no grupo exato)
          for (const pc of personalizedPieces) {
            itemsToCreate.push({
              quotationId: id,
              productModel,
              catalogProductId,
              colorName: colorClean,
              artworkId: artworkRecord?.id || null,
              artworkVersionId,
              artworkCode: artworkCodeSnapshot,
              artworkName: artworkNameSnapshot,
              artworkVersionNumber: artworkVersionSnapshot,
              printPosition: printPositionClean,
              groupObservations: obsClean,
              gender: normGender,
              size: normSize,
              quantity: 1,
              unitPrice: effectiveUnitPrice,
              subtotal: effectiveUnitPrice,
              customName: pc.customName,
              customNumber: pc.customNumber,
              fabricType: fabricClean,
              collarType: collarClean,
              customizationNotes: optionalsClean,
              isCustomModel,
              customModelName,
              isCustomFabric: Boolean(grp.isCustomFabric),
              customFabricName: grp.isCustomFabric ? fabricClean : null,
              isCustomCollar: Boolean(grp.isCustomCollar),
              customCollarName: grp.isCustomCollar ? collarClean : null,
              createdAt: new Date(baseTs + itemCounter++),
            });
          }

          // Peças restantes dessa linha da grade sem personalização individual
          const unpersonalizedQty = rowQty - personalizedPieces.length;
          if (unpersonalizedQty > 0) {
            itemsToCreate.push({
              quotationId: id,
              productModel,
              catalogProductId,
              colorName: colorClean,
              artworkId: artworkRecord?.id || null,
              artworkVersionId,
              artworkCode: artworkCodeSnapshot,
              artworkName: artworkNameSnapshot,
              artworkVersionNumber: artworkVersionSnapshot,
              printPosition: printPositionClean,
              groupObservations: obsClean,
              gender: normGender,
              size: normSize,
              quantity: unpersonalizedQty,
              unitPrice: effectiveUnitPrice,
              subtotal: Number((unpersonalizedQty * effectiveUnitPrice).toFixed(2)),
              customName: null,
              customNumber: null,
              fabricType: fabricClean,
              collarType: collarClean,
              customizationNotes: optionalsClean,
              isCustomModel,
              customModelName,
              isCustomFabric: Boolean(grp.isCustomFabric),
              customFabricName: grp.isCustomFabric ? fabricClean : null,
              isCustomCollar: Boolean(grp.isCustomCollar),
              customCollarName: grp.isCustomCollar ? collarClean : null,
              createdAt: new Date(baseTs + itemCounter++),
            });
          }

          groupTotalQty += rowQty;
        }

        totalAllocatedQty += groupTotalQty;
        totalGroupsAmount = Number((totalGroupsAmount + groupTotalQty * effectiveUnitPrice).toFixed(2));
        totalTpuExtras = Number((totalTpuExtras + groupTotalQty * tpuExtra).toFixed(2));

        preparedGroups.push({
          sequenceOrder: gIdx + 1,
          modelRequirementId: matchedReq?.id || null,
          catalogProductId,
          productModel,
          isCustomModel,
          customModelName,
          colorName: colorClean,
          artworkId: artworkRecord?.id || null,
          artworkVersionId,
          artworkCodeSnapshot,
          artworkNameSnapshot,
          artworkVersionSnapshot,
          fabricType: fabricClean,
          isCustomFabric: Boolean(grp.isCustomFabric),
          customFabricName: grp.isCustomFabric ? fabricClean : null,
          collarType: collarClean,
          isCustomCollar: Boolean(grp.isCustomCollar),
          customCollarName: grp.isCustomCollar ? collarClean : null,
          printPosition: printPositionClean,
          optionals: optionalsClean,
          observations: obsClean,
          unitPrice: effectiveUnitPrice,
          totalQuantity: groupTotalQty,
          tpuExtraPerPiece: tpuExtra,
          itemsToCreate,
        });
      }

      // Calcular quantidade e orçamento consolidados preservando regra de PIN < 10 peças
      const totalNegotiatedReqs = modelReqs.reduce((acc, r) => acc + Number(r.negotiatedQuantity || 0), 0);
      const baseReqsAmount = modelReqs.reduce((acc, r) => acc + Number(r.subtotal || 0), 0);
      const nextTotalQuantity =
        modelReqs.length > 0 ? totalNegotiatedReqs : totalAllocatedQty > 0 ? totalAllocatedQty : quotation.totalQuantity;
      const discount = Number(quotation.discountAmount || 0);
      const nextBudgetAmount =
        modelReqs.length > 0
          ? Number(Math.max(0, baseReqsAmount + totalTpuExtras - discount).toFixed(2))
          : totalAllocatedQty > 0
          ? Number(Math.max(0, totalGroupsAmount - discount).toFixed(2))
          : quotation.budgetAmount;

      let minQtyUpdate: any = {};
      if (nextTotalQuantity < 10) {
        const hasValid =
          quotation.minQtyAuthorizedById && quotation.minQtyApprovedQuantity === nextTotalQuantity;
        if (!hasValid) {
          if (!managerPin) {
            res.status(400).json({
              error: `Total de ${nextTotalQuantity} peças exige autorização por PIN de gestor ou administrador.`,
            });
            return;
          }
          const pinRes = await verifyManagerOrAdminPin(managerPin, managerId);
          if (!pinRes.success || !pinRes.manager) {
            res.status(403).json({ error: pinRes.error || "PIN incorreto." });
            return;
          }
          minQtyUpdate = {
            minQtyAuthorizedById: pinRes.manager.id,
            minQtyAuthorizedAt: new Date(),
            minQtyApprovedQuantity: nextTotalQuantity,
            minQtyRequestedById: req.user!.id,
          };
        }
      }

      const txResult = await prisma.$transaction(async (tx) => {
        // Remover grupos e itens anteriores para sincronização limpa e atômica
        await tx.quotationItem.deleteMany({ where: { quotationId: id } });
        await tx.quotationProductionGroup.deleteMany({ where: { quotationId: id } });

        const savedGroups: any[] = [];
        for (const pg of preparedGroups) {
          const createdGroup = await tx.quotationProductionGroup.create({
            data: {
              quotationId: id,
              sequenceOrder: pg.sequenceOrder,
              modelRequirementId: pg.modelRequirementId,
              catalogProductId: pg.catalogProductId,
              productModel: pg.productModel,
              isCustomModel: pg.isCustomModel,
              customModelName: pg.customModelName,
              colorName: pg.colorName,
              artworkId: pg.artworkId,
              artworkVersionId: pg.artworkVersionId,
              artworkCodeSnapshot: pg.artworkCodeSnapshot,
              artworkNameSnapshot: pg.artworkNameSnapshot,
              artworkVersionSnapshot: pg.artworkVersionSnapshot,
              fabricType: pg.fabricType,
              isCustomFabric: pg.isCustomFabric,
              customFabricName: pg.customFabricName,
              collarType: pg.collarType,
              isCustomCollar: pg.isCustomCollar,
              customCollarName: pg.customCollarName,
              printPosition: pg.printPosition,
              optionals: pg.optionals,
              observations: pg.observations,
              unitPrice: pg.unitPrice,
              totalQuantity: pg.totalQuantity,
              items: {
                create: pg.itemsToCreate.map(({ quotationId: _qid, ...rest }) => ({
                  ...rest,
                  quotation: { connect: { id } },
                })),
              },
            },
            include: {
              items: { orderBy: { createdAt: "asc" } },
            },
          });
          savedGroups.push(createdGroup);
        }

        const allSyncedItems = await tx.quotationItem.findMany({
          where: { quotationId: id },
          orderBy: { createdAt: "asc" },
        });

        const resolvedSummary =
          modelReqs.length > 0
            ? buildProductsSummaryFromRequirements(modelReqs)
            : buildProductsSummaryFromItems(allSyncedItems);

        const updatedQuotation = await tx.quotation.update({
          where: { id },
          data: {
            totalQuantity: nextTotalQuantity,
            budgetAmount: nextBudgetAmount,
            productsSummary: resolvedSummary || quotation.productsSummary,
            ...minQtyUpdate,
            timeline: {
              create: {
                fromStatus: quotation.status,
                toStatus: quotation.status,
                userId: req.user!.id,
                notes:
                  notes ||
                  `Grupos de produção atualizados por ${req.user!.name}: ${savedGroups.length} grupo(s), ${totalAllocatedQty} peça(s) distribuída(s).`,
              },
            },
          },
        });

        // Se já convertido (edição no SAC com lote único), ressincronizar composição do lote único
        if (
          quotation.productionOrder &&
          Array.isArray(quotation.productionOrder.batches) &&
          quotation.productionOrder.batches.length === 1
        ) {
          const singleBatch = quotation.productionOrder.batches[0];
          const syncedCompositionJson =
            allSyncedItems.length > 0
              ? serializeBatchComposition(buildFullOpAllocations(allSyncedItems), allSyncedItems)
              : null;
          await tx.productionOrder.update({
            where: { id: quotation.productionOrder.id },
            data: {
              totalQuantityOrdered: nextTotalQuantity,
              title: `${quotation.teamName} - ${nextTotalQuantity} pcs`,
              productType: resolvedSummary || quotation.productionOrder.productType,
            },
          });
          await tx.opBatch.update({
            where: { id: singleBatch.id },
            data: {
              quantity: nextTotalQuantity,
              sizeGridJson: syncedCompositionJson,
            },
          });
        } else if (
          quotation.productionOrder &&
          Array.isArray(quotation.productionOrder.batches) &&
          quotation.productionOrder.batches.length > 1
        ) {
          await tx.productionOrder.update({
            where: { id: quotation.productionOrder.id },
            data: {
              totalQuantityOrdered: nextTotalQuantity,
              title: `${quotation.teamName} - ${nextTotalQuantity} pcs`,
              productType: resolvedSummary || quotation.productionOrder.productType,
            },
          });
          await tx.opBatch.updateMany({
            where: { productionOrderId: quotation.productionOrder.id },
            data: { sizeGridJson: null },
          });
        }

        return { savedGroups, allSyncedItems, updatedQuotation };
      });

      if (quotation.productionOrder) {
        const groupsEvent = {
          opId: quotation.productionOrder.id,
          opNumber: quotation.productionOrder.opNumber,
          type: req.user!.role === "ADMIN" ? "SHEET_EDITED_BY_ADMIN" : "PRODUCTION_GROUPS_UPDATED",
          updatedBy: req.user!.name,
        };
        io.emit("op_status_changed", groupsEvent);
        io.emit("batch_moved", groupsEvent);
        io.emit("op_tracking_updated", groupsEvent);
      }

      const modelBalances = computeModelRequirementBalances(modelReqs, txResult.savedGroups);

      await logAudit({
        userId: req.user!.id,
        action: "QUOTATION_PRODUCTION_GROUPS_SAVED",
        entityName: "Quotation",
        entityId: id,
        newValues: {
          groupsCount: txResult.savedGroups.length,
          totalAllocated: totalAllocatedQty,
          allBalanced: modelBalances.allBalanced,
          budgetAmount: nextBudgetAmount,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json({
        success: true,
        message: `${txResult.savedGroups.length} grupo(s) de produção salvo(s) com sucesso.`,
        productionGroups: txResult.savedGroups,
        items: txResult.allSyncedItems,
        modelBalances,
        budgetAmount: txResult.updatedQuotation.budgetAmount,
        totalQuantity: txResult.updatedQuotation.totalQuantity,
      });
    } catch (error) {
      console.error("Erro ao salvar grupos de produção:", error);
      res.status(500).json({ error: "Erro interno ao salvar grupos de produção." });
    }
  }
);

// POST /api/quotations/:id/payment-status - Confirmar entrada recebida e/ou quitação do saldo na retirada
const paymentStatusSchema = z.object({
  depositAmount: z.number().min(0).optional(),
  confirmDeposit: z.boolean().optional(),
  confirmRemainingPayment: z.boolean().optional(),
  notes: z.string().optional(),
});

quotationsRouter.post(
  "/:id/payment-status",
  requireRole("ADMIN", "GESTOR", "VENDEDOR", "OPERADOR"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { id } = req.params;
      const parsed = paymentStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.errors[0].message });
        return;
      }

      const quotation: any = await prisma.quotation.findUnique({
        where: { id },
        include: { productionOrder: true },
      });

      if (!quotation) {
        res.status(404).json({ error: "Orçamento não encontrado." });
        return;
      }

      const user = req.user!;
      if (user.role === "VENDEDOR" && quotation.sellerId !== user.id) {
        res.status(403).json({ error: "Acesso negado: você só pode registrar pagamentos de suas próprias fichas." });
        return;
      }
      if (user.role === "OPERADOR" && !canUserAccessAnySector(user, ["PRE_VENDA", "VENDAS", "EXPEDICAO"])) {
        res.status(403).json({ error: "Acesso negado: setor sem permissão financeira de recebimento." });
        return;
      }
      if (
        user.role === "GESTOR" &&
        isRestrictedGestor(user) &&
        !canUserAccessAnySector(user, ["PRE_VENDA", "VENDAS", "EXPEDICAO"])
      ) {
        res.status(403).json({ error: "Acesso negado: gestor sem vínculo comercial ou expedição." });
        return;
      }

      const finalTotal = Number((quotation.productionOrder?.finalValue || quotation.budgetAmount || 0).toFixed(2));
      const nextDeposit =
        parsed.data.depositAmount !== undefined
          ? Number(parsed.data.depositAmount.toFixed(2))
          : Number((quotation.depositAmount || 0).toFixed(2));

      if (nextDeposit < 0 || nextDeposit > finalTotal) {
        res.status(400).json({
          error: `O valor da entrada (R$ ${nextDeposit.toFixed(2)}) deve estar entre R$ 0,00 e o valor final (R$ ${finalTotal.toFixed(2)}).`,
        });
        return;
      }

      const now = new Date();
      const updateQuotationData: any = {
        depositAmount: nextDeposit,
      };
      if (parsed.data.confirmDeposit !== undefined) {
        updateQuotationData.depositConfirmed = parsed.data.confirmDeposit && nextDeposit > 0;
        updateQuotationData.depositConfirmedAt = parsed.data.confirmDeposit && nextDeposit > 0 ? now : null;
        updateQuotationData.depositConfirmedById = parsed.data.confirmDeposit && nextDeposit > 0 ? user.id : null;
        updateQuotationData.depositConfirmedByName = parsed.data.confirmDeposit && nextDeposit > 0 ? user.name : null;
      }
      if (parsed.data.confirmRemainingPayment !== undefined) {
        updateQuotationData.remainingPaid = parsed.data.confirmRemainingPayment;
        updateQuotationData.remainingPaidAt = parsed.data.confirmRemainingPayment ? now : null;
        updateQuotationData.remainingPaidById = parsed.data.confirmRemainingPayment ? user.id : null;
        updateQuotationData.remainingPaidByName = parsed.data.confirmRemainingPayment ? user.name : null;
      }

      const updatedQuotation = await prisma.$transaction(async (tx) => {
        const q = await tx.quotation.update({
          where: { id },
          data: updateQuotationData,
        });
        if (quotation.productionOrder) {
          await tx.productionOrder.update({
            where: { id: quotation.productionOrder.id },
            data: updateQuotationData,
          });
        }
        return q;
      });

      const remainingBalance = Number(Math.max(0, finalTotal - nextDeposit).toFixed(2));

      await logAudit({
        userId: user.id,
        action: "QUOTATION_PAYMENT_STATUS_UPDATED",
        entityName: "Quotation",
        entityId: id,
        newValues: {
          depositAmount: nextDeposit,
          depositConfirmed: updatedQuotation.depositConfirmed,
          remainingPaid: updatedQuotation.remainingPaid,
          remainingBalance,
          notes: parsed.data.notes || null,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      res.json({
        success: true,
        quotation: updatedQuotation,
        paymentSummary: {
          finalValue: finalTotal,
          depositAmount: nextDeposit,
          depositConfirmed: updatedQuotation.depositConfirmed,
          depositConfirmedAt: updatedQuotation.depositConfirmedAt,
          depositConfirmedByName: updatedQuotation.depositConfirmedByName,
          remainingBalance: updatedQuotation.remainingPaid ? 0 : remainingBalance,
          configuredRemainingBalance: remainingBalance,
          remainingPaid: updatedQuotation.remainingPaid,
          remainingPaidAt: updatedQuotation.remainingPaidAt,
          remainingPaidByName: updatedQuotation.remainingPaidByName,
        },
      });
    } catch (error) {
      console.error("Erro ao atualizar pagamento do pedido:", error);
      res.status(500).json({ error: "Erro interno ao registrar pagamento." });
    }
  }
);
