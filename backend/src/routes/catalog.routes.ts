import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma.js";
import { authenticateToken, requireRole, AuthenticatedRequest } from "../middleware/auth.js";
import { logAudit } from "../utils/audit.js";
import { io } from "../server.js";
import { parseMonetaryValue, calculateCustomizationsTotal, isFreeCustomization } from "../utils/pricing.js";

export const catalogRouter = Router();

const DEFAULT_FABRICS = ["Dry Fit Tradicional", "Dry Fit Colmeia"];
const DEFAULT_COLLARS = ["Gola Careca", "Gola V"];
const DEFAULT_GENDERS = ["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"];
const DEFAULT_CUSTOMIZATIONS = [
  { code: "NOME", name: "Nome Individual", price: 0.0 },
  { code: "NUMERO", name: "Número Individual", price: 0.0 },
  { code: "TPU_3D", name: "Escudo TPU 3D", price: 15.0 },
];

function safeParseJsonArray(raw: string | null | undefined, fallback: any[] = []): any[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function normalizeCustomizations(customs: any[]): any[] {
  if (!Array.isArray(customs)) return [];
  return customs.map((c) => {
    if (c && typeof c === "object") {
      const code = String(c.code || c.name || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]+/g, "_");
      const name = String(c.name || c.code || "Personalização").trim();
      const isFree = isFreeCustomization(code || name);
      const parsedPrice = parseMonetaryValue(c.price ?? c.additionalPrice ?? 0);
      return {
        code: code || "OPCIONAL",
        name,
        price: isFree ? 0.0 : Number(Math.max(0, parsedPrice).toFixed(2)),
      };
    }
    return c;
  });
}

export function inferCatalogProductBehavior(product?: {
  code?: string | null;
  name?: string | null;
  requiresGenderAndGrid?: boolean | null;
  requiresInfesto?: boolean | null;
} | null): { requiresGenderAndGrid: boolean; requiresInfesto: boolean } {
  const normalizeText = (v: string) =>
    v
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase();
  const code = normalizeText(String(product?.code || ""));
  const name = normalizeText(String(product?.name || ""));
  const isWindBanner = code.includes("WINDBANNER") || name.includes("WINDBANNER") || name.includes("WIND BANNER");

  const requiresGenderAndGrid =
    typeof product?.requiresGenderAndGrid === "boolean"
      ? product.requiresGenderAndGrid
      : !isWindBanner;

  let requiresInfesto: boolean;
  if (typeof product?.requiresInfesto === "boolean") {
    requiresInfesto = product.requiresInfesto;
  } else if (isWindBanner) {
    requiresInfesto = false;
  } else {
    // Apenas camisa, blusa, short e calça (incl. calção) passam pelo Infesto
    requiresInfesto = /CAMISA|BLUSA|SHORT|CALCA|CALCAO/.test(`${code} ${name}`);
  }

  return { requiresGenderAndGrid, requiresInfesto };
}

function formatCatalogProduct(p: any) {
  const behavior = inferCatalogProductBehavior(p);
  return {
    ...p,
    requiresGenderAndGrid: behavior.requiresGenderAndGrid,
    requiresInfesto: behavior.requiresInfesto,
    availableFabrics: safeParseJsonArray(p.availableFabrics, []),
    availableCollars: safeParseJsonArray(p.availableCollars, []),
    availableGenders: safeParseJsonArray(p.availableGenders, DEFAULT_GENDERS),
    availableCustomizations: normalizeCustomizations(safeParseJsonArray(p.availableCustomizations, [])),
  };
}

function normalizeModelCode(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

const catalogCustomizationSchema = z.object({
  code: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  price: z.union([z.number(), z.string()]).optional().default(0),
});

const createCatalogProductSchema = z.object({
  categoryId: z.string().trim().min(1, "Selecione uma categoria para a modelagem."),
  code: z.string().trim().min(2, "Informe o código da modelagem (mínimo 2 caracteres).").max(60),
  name: z.string().trim().min(2, "Informe o nome da modelagem (mínimo 2 caracteres).").max(160),
  description: z.string().trim().max(1000).nullable().optional(),
  minQuantity: z.coerce.number().int().min(1, "Quantidade mínima deve ser pelo menos 1.").default(10),
  basePrice: z.union([z.number(), z.string()]),
  imageUrl: z.string().trim().max(500).nullable().optional(),
  availableFabrics: z.array(z.string().trim().min(1)).optional().default(DEFAULT_FABRICS),
  availableCollars: z.array(z.string().trim().min(1)).optional().default(DEFAULT_COLLARS),
  availableGenders: z
    .array(z.enum(["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"]))
    .optional()
    .default(DEFAULT_GENDERS as any),
  availableCustomizations: z.array(catalogCustomizationSchema).optional().default(DEFAULT_CUSTOMIZATIONS),
  requiresGenderAndGrid: z.boolean().optional(),
  requiresInfesto: z.boolean().optional(),
  isActive: z.boolean().optional().default(true),
});

const updateCatalogProductSchema = createCatalogProductSchema.partial();

const createCategorySchema = z.object({
  code: z.string().trim().min(2, "Código da categoria é obrigatório.").max(50),
  name: z.string().trim().min(2, "Nome da categoria é obrigatório.").max(120),
  description: z.string().trim().max(500).nullable().optional(),
});

// -----------------------------------------------------------------------------
// 1. GET /api/catalog/categories
// Listar todas as categorias oficiais de produtos
// -----------------------------------------------------------------------------
catalogRouter.get("/categories", async (_req: Request, res: Response): Promise<void> => {
  try {
    const categories = await prisma.productCategory.findMany({
      where: { isActive: true },
      include: {
        _count: {
          select: { products: { where: { isActive: true } } },
        },
      },
      orderBy: { name: "asc" },
    });

    res.json({ categories });
  } catch (err: any) {
    console.error("Erro ao listar categorias do catálogo:", err);
    res.status(500).json({ error: "Erro interno ao buscar categorias do catálogo." });
  }
});

// -----------------------------------------------------------------------------
// 2. GET /api/catalog/products
// Listar produtos do catálogo oficial com filtros
// -----------------------------------------------------------------------------
catalogRouter.get("/products", async (req: Request, res: Response): Promise<void> => {
  try {
    const { categoryId, search } = req.query;

    const where: any = { isActive: true };

    if (categoryId && typeof categoryId === "string" && categoryId.trim() !== "") {
      where.categoryId = categoryId;
    }

    if (search && typeof search === "string" && search.trim() !== "") {
      where.OR = [
        { name: { contains: search } },
        { code: { contains: search } },
        { description: { contains: search } },
      ];
    }

    const products = await prisma.catalogProduct.findMany({
      where,
      include: {
        category: true,
      },
      orderBy: [{ category: { name: "asc" } }, { name: "asc" }],
    });

    // Parse dos campos JSON para consumo direto no frontend
    const formatted = products.map((p) => formatCatalogProduct(p));

    res.json({ products: formatted });
  } catch (err: any) {
    console.error("Erro ao listar produtos do catálogo:", err);
    res.status(500).json({ error: "Erro interno ao buscar produtos do catálogo." });
  }
});

// -----------------------------------------------------------------------------
// 2.1. GET /api/catalog/admin/products (EXCLUSIVO ADMIN)
// Listar TODAS as modelagens (ativas e desativadas) com contagem de vínculos
// -----------------------------------------------------------------------------
catalogRouter.get(
  "/admin/products",
  authenticateToken,
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const { categoryId, search, status } = req.query;
      const where: any = {};

      if (status === "active") where.isActive = true;
      else if (status === "inactive") where.isActive = false;

      if (categoryId && typeof categoryId === "string" && categoryId.trim() !== "") {
        where.categoryId = categoryId.trim();
      }

      if (search && typeof search === "string" && search.trim() !== "") {
        where.OR = [
          { name: { contains: search.trim() } },
          { code: { contains: search.trim() } },
          { description: { contains: search.trim() } },
        ];
      }

      const [products, itemCounts, reqCounts, groupCounts] = await Promise.all([
        prisma.catalogProduct.findMany({
          where,
          include: { category: true },
          orderBy: [{ isActive: "desc" }, { name: "asc" }],
        }),
        prisma.quotationItem.groupBy({
          by: ["catalogProductId"],
          where: { catalogProductId: { not: null } },
          _count: true,
        }),
        prisma.quotationModelRequirement.groupBy({
          by: ["catalogProductId"],
          where: { catalogProductId: { not: null } },
          _count: true,
        }),
        prisma.quotationProductionGroup.groupBy({
          by: ["catalogProductId"],
          where: { catalogProductId: { not: null } },
          _count: true,
        }),
      ]);

      const itemCountMap = new Map<string, number>(
        itemCounts.filter((x) => x.catalogProductId).map((x) => [x.catalogProductId!, x._count])
      );
      const reqCountMap = new Map<string, number>(
        reqCounts.filter((x) => x.catalogProductId).map((x) => [x.catalogProductId!, x._count])
      );
      const groupCountMap = new Map<string, number>(
        groupCounts.filter((x) => x.catalogProductId).map((x) => [x.catalogProductId!, x._count])
      );

      const formatted = products.map((p) => {
        const quotationItemsCount = itemCountMap.get(p.id) || 0;
        const modelRequirementsCount = reqCountMap.get(p.id) || 0;
        const productionGroupsCount = groupCountMap.get(p.id) || 0;
        return {
          ...formatCatalogProduct(p),
          usage: {
            quotationItemsCount,
            modelRequirementsCount,
            productionGroupsCount,
            totalLinks: quotationItemsCount + modelRequirementsCount + productionGroupsCount,
          },
        };
      });

      res.json({
        products: formatted,
        summary: {
          total: formatted.length,
          active: formatted.filter((p) => p.isActive).length,
          inactive: formatted.filter((p) => !p.isActive).length,
        },
      });
    } catch (err: any) {
      console.error("Erro ao listar modelagens no painel Admin:", err);
      res.status(500).json({ error: "Erro interno ao listar modelagens do catálogo." });
    }
  }
);

// -----------------------------------------------------------------------------
// 2.2. POST /api/catalog/categories (EXCLUSIVO ADMIN)
// Cadastrar nova categoria do catálogo
// -----------------------------------------------------------------------------
catalogRouter.post(
  "/categories",
  authenticateToken,
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const parsed = createCategorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.errors[0].message });
        return;
      }

      const normalizedCode = normalizeModelCode(parsed.data.code);
      if (normalizedCode.length < 2) {
        res.status(400).json({ error: "Código da categoria inválido." });
        return;
      }

      const existing = await prisma.productCategory.findUnique({ where: { code: normalizedCode } });
      if (existing) {
        res.status(409).json({ error: `Já existe uma categoria com o código '${normalizedCode}'.` });
        return;
      }

      const created = await prisma.productCategory.create({
        data: {
          code: normalizedCode,
          name: parsed.data.name.trim(),
          description: parsed.data.description?.trim() || null,
          isActive: true,
        },
      });

      await logAudit({
        userId: req.user!.id,
        action: "CATALOG_CATEGORY_CREATED",
        entityName: "ProductCategory",
        entityId: created.id,
        newValues: created,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("catalog_updated", { action: "CATEGORY_CREATED", categoryId: created.id });
      res.status(201).json({ category: created });
    } catch (err: any) {
      console.error("Erro ao criar categoria:", err);
      res.status(500).json({ error: "Erro interno ao criar categoria do catálogo." });
    }
  }
);

// -----------------------------------------------------------------------------
// 2.3. POST /api/catalog/products (EXCLUSIVO ADMIN)
// Cadastrar nova modelagem no catálogo oficial
// -----------------------------------------------------------------------------
catalogRouter.post(
  "/products",
  authenticateToken,
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const parsed = createCatalogProductSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.errors[0].message,
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const data = parsed.data;
      const basePrice = Number(parseMonetaryValue(data.basePrice).toFixed(2));
      if (!Number.isFinite(basePrice) || basePrice <= 0) {
        res.status(400).json({ error: "Valor unitário deve ser maior que zero." });
        return;
      }

      const normalizedCode = normalizeModelCode(data.code);
      if (normalizedCode.length < 2) {
        res.status(400).json({ error: "Código da modelagem inválido. Use letras e números." });
        return;
      }

      const category = await prisma.productCategory.findUnique({ where: { id: data.categoryId } });
      if (!category) {
        res.status(400).json({ error: "Categoria selecionada não encontrada." });
        return;
      }

      const duplicate = await prisma.catalogProduct.findUnique({ where: { code: normalizedCode } });
      if (duplicate) {
        res.status(409).json({
          error: `Já existe uma modelagem cadastrada com o código '${normalizedCode}' (${duplicate.name}).`,
        });
        return;
      }

      const inferred = inferCatalogProductBehavior({
        code: normalizedCode,
        name: data.name.trim(),
        requiresGenderAndGrid: data.requiresGenderAndGrid ?? null,
        requiresInfesto: data.requiresInfesto ?? null,
      });
      const fabrics = (data.availableFabrics || []).map((f) => f.trim()).filter(Boolean);
      const collars = (data.availableCollars || []).map((c) => c.trim()).filter(Boolean);
      const genders = inferred.requiresGenderAndGrid
        ? (data.availableGenders && data.availableGenders.length > 0 ? data.availableGenders : DEFAULT_GENDERS).map((g) => g.toUpperCase())
        : [];
      const customizations = normalizeCustomizations(data.availableCustomizations || DEFAULT_CUSTOMIZATIONS);

      const created = await prisma.catalogProduct.create({
        data: {
          categoryId: category.id,
          code: normalizedCode,
          name: data.name.trim(),
          description: data.description?.trim() || null,
          minQuantity: data.minQuantity ?? 10,
          basePrice,
          priceEffectiveDate: new Date(),
          imageUrl: data.imageUrl?.trim() || null,
          availableFabrics: JSON.stringify(fabrics.length > 0 ? fabrics : DEFAULT_FABRICS),
          availableCollars: JSON.stringify(collars),
          availableGenders: JSON.stringify(genders),
          availableCustomizations: JSON.stringify(customizations),
          requiresGenderAndGrid: inferred.requiresGenderAndGrid,
          requiresInfesto: inferred.requiresInfesto,
          isActive: data.isActive ?? true,
        },
        include: { category: true },
      });

      await logAudit({
        userId: req.user!.id,
        action: "CATALOG_PRODUCT_CREATED",
        entityName: "CatalogProduct",
        entityId: created.id,
        newValues: {
          code: created.code,
          name: created.name,
          categoryId: created.categoryId,
          basePrice: created.basePrice,
          minQuantity: created.minQuantity,
          isActive: created.isActive,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("catalog_updated", {
        action: "CREATED",
        productId: created.id,
        code: created.code,
        isActive: created.isActive,
      });

      res.status(201).json({
        message: "Modelagem cadastrada com sucesso.",
        product: formatCatalogProduct(created),
      });
    } catch (err: any) {
      console.error("Erro ao cadastrar modelagem:", err);
      res.status(500).json({ error: "Erro interno ao cadastrar modelagem." });
    }
  }
);

// -----------------------------------------------------------------------------
// 2.4. PUT /api/catalog/products/:id (EXCLUSIVO ADMIN)
// Editar modelagem existente (preservando vínculos históricos)
// -----------------------------------------------------------------------------
catalogRouter.put(
  "/products/:id",
  authenticateToken,
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;
      const existing = await prisma.catalogProduct.findUnique({ where: { id } });
      if (!existing) {
        res.status(404).json({ error: "Modelagem não encontrada." });
        return;
      }

      const parsed = updateCatalogProductSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.errors[0].message,
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const data = parsed.data;
      const updatePayload: any = {};

      if (data.categoryId !== undefined) {
        const cat = await prisma.productCategory.findUnique({ where: { id: data.categoryId } });
        if (!cat) {
          res.status(400).json({ error: "Categoria selecionada não encontrada." });
          return;
        }
        updatePayload.categoryId = cat.id;
      }

      if (data.code !== undefined) {
        const normalizedCode = normalizeModelCode(data.code);
        if (normalizedCode.length < 2) {
          res.status(400).json({ error: "Código da modelagem inválido." });
          return;
        }
        if (normalizedCode !== existing.code) {
          const conflict = await prisma.catalogProduct.findUnique({ where: { code: normalizedCode } });
          if (conflict && conflict.id !== existing.id) {
            res.status(409).json({
              error: `Já existe outra modelagem cadastrada com o código '${normalizedCode}'.`,
            });
            return;
          }
        }
        updatePayload.code = normalizedCode;
      }

      if (data.name !== undefined) {
        updatePayload.name = data.name.trim();
      }
      if (data.description !== undefined) {
        updatePayload.description = data.description?.trim() || null;
      }
      if (data.minQuantity !== undefined) {
        updatePayload.minQuantity = data.minQuantity;
      }
      if (data.basePrice !== undefined) {
        const basePrice = Number(parseMonetaryValue(data.basePrice).toFixed(2));
        if (!Number.isFinite(basePrice) || basePrice <= 0) {
          res.status(400).json({ error: "Valor unitário deve ser maior que zero." });
          return;
        }
        updatePayload.basePrice = basePrice;
        if (basePrice !== existing.basePrice) {
          updatePayload.priceEffectiveDate = new Date();
        }
      }
      if (data.imageUrl !== undefined) {
        updatePayload.imageUrl = data.imageUrl?.trim() || null;
      }
      if (data.availableFabrics !== undefined) {
        const fabrics = data.availableFabrics.map((f) => f.trim()).filter(Boolean);
        updatePayload.availableFabrics = JSON.stringify(fabrics.length > 0 ? fabrics : DEFAULT_FABRICS);
      }
      if (data.availableCollars !== undefined) {
        const collars = data.availableCollars.map((c) => c.trim()).filter(Boolean);
        updatePayload.availableCollars = JSON.stringify(collars);
      }
      if (data.availableGenders !== undefined) {
        updatePayload.availableGenders = JSON.stringify(data.availableGenders.map((g) => g.toUpperCase()));
      }
      if (data.availableCustomizations !== undefined) {
        updatePayload.availableCustomizations = JSON.stringify(
          normalizeCustomizations(data.availableCustomizations)
        );
      }
      if (data.requiresGenderAndGrid !== undefined) {
        updatePayload.requiresGenderAndGrid = data.requiresGenderAndGrid;
      }
      if (data.requiresInfesto !== undefined) {
        updatePayload.requiresInfesto = data.requiresInfesto;
      }
      if (data.isActive !== undefined) {
        updatePayload.isActive = data.isActive;
      }

      const updated = await prisma.catalogProduct.update({
        where: { id },
        data: updatePayload,
        include: { category: true },
      });

      await logAudit({
        userId: req.user!.id,
        action: "CATALOG_PRODUCT_UPDATED",
        entityName: "CatalogProduct",
        entityId: updated.id,
        oldValues: {
          code: existing.code,
          name: existing.name,
          basePrice: existing.basePrice,
          isActive: existing.isActive,
        },
        newValues: {
          code: updated.code,
          name: updated.name,
          basePrice: updated.basePrice,
          isActive: updated.isActive,
        },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("catalog_updated", {
        action: "UPDATED",
        productId: updated.id,
        code: updated.code,
        isActive: updated.isActive,
      });

      res.json({
        message: "Modelagem atualizada com sucesso.",
        product: formatCatalogProduct(updated),
      });
    } catch (err: any) {
      console.error("Erro ao editar modelagem:", err);
      res.status(500).json({ error: "Erro interno ao editar modelagem." });
    }
  }
);

// -----------------------------------------------------------------------------
// 2.5. PATCH /api/catalog/products/:id/status (EXCLUSIVO ADMIN)
// Desativar ou reativar modelagem sem apagar vínculos com orçamentos/OPs
// -----------------------------------------------------------------------------
catalogRouter.patch(
  "/products/:id/status",
  authenticateToken,
  requireRole("ADMIN"),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;
      const schema = z.object({ isActive: z.boolean() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Informe o campo booleano 'isActive'." });
        return;
      }

      const existing = await prisma.catalogProduct.findUnique({ where: { id } });
      if (!existing) {
        res.status(404).json({ error: "Modelagem não encontrada." });
        return;
      }

      const updated = await prisma.catalogProduct.update({
        where: { id },
        data: { isActive: parsed.data.isActive },
        include: { category: true },
      });

      await logAudit({
        userId: req.user!.id,
        action: parsed.data.isActive ? "CATALOG_PRODUCT_REACTIVATED" : "CATALOG_PRODUCT_DEACTIVATED",
        entityName: "CatalogProduct",
        entityId: updated.id,
        oldValues: { isActive: existing.isActive },
        newValues: { isActive: updated.isActive, code: updated.code, name: updated.name },
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });

      io.emit("catalog_updated", {
        action: parsed.data.isActive ? "REACTIVATED" : "DEACTIVATED",
        productId: updated.id,
        code: updated.code,
        isActive: updated.isActive,
      });

      res.json({
        message: parsed.data.isActive
          ? `Modelagem '${updated.name}' reativada e liberada para seleção.`
          : `Modelagem '${updated.name}' desativada para novas fichas (vínculos existentes preservados).`,
        product: formatCatalogProduct(updated),
      });
    } catch (err: any) {
      console.error("Erro ao alterar status da modelagem:", err);
      res.status(500).json({ error: "Erro interno ao alterar status da modelagem." });
    }
  }
);

// -----------------------------------------------------------------------------
// 2.6. DELETE /api/catalog/products/:id (BLOQUEADO PARA NÃO-ADMIN; ADMIN ORIENTADO A DESATIVAR)
// -----------------------------------------------------------------------------
catalogRouter.delete(
  "/products/:id",
  authenticateToken,
  requireRole("ADMIN"),
  async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    res.status(400).json({
      error:
        "Para preservar vínculos com orçamentos e OPs existentes, modelagens não são excluídas fisicamente. Use a opção Desativar (PATCH /api/catalog/products/:id/status).",
    });
  }
);

// -----------------------------------------------------------------------------
// 3. GET /api/catalog/products/:id
// Detalhes completos de um produto
// -----------------------------------------------------------------------------
catalogRouter.get("/products/:id", async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;

    const product = await prisma.catalogProduct.findUnique({
      where: { id },
      include: { category: true },
    });

    if (!product) {
      res.status(404).json({ error: "Produto do catálogo não encontrado." });
      return;
    }

    res.json({
      product: {
        ...product,
        availableFabrics: product.availableFabrics ? JSON.parse(product.availableFabrics) : [],
        availableCollars: product.availableCollars ? JSON.parse(product.availableCollars) : [],
        availableGenders: product.availableGenders ? JSON.parse(product.availableGenders) : [],
        availableCustomizations: product.availableCustomizations
          ? normalizeCustomizations(JSON.parse(product.availableCustomizations))
          : [],
      },
    });
  } catch (err: any) {
    console.error("Erro ao buscar produto do catálogo:", err);
    res.status(500).json({ error: "Erro interno ao buscar produto." });
  }
});

// -----------------------------------------------------------------------------
// 4. POST /api/catalog/calculate-budget
// Motor seguro de cálculo monetário de orçamento
// -----------------------------------------------------------------------------
const calculateSchema = z.object({
  items: z
    .array(
      z.object({
        catalogProductId: z.string().nullable().optional(),
        productId: z.string().nullable().optional(),
        isCustomModel: z.boolean().optional().default(false),
        customModelName: z.string().nullable().optional(),
        productModel: z.string().optional(),
        unitPrice: z.union([z.number(), z.string()]).optional(),
        quantity: z.number().int().min(1, "Quantidade deve ser maior que zero."),
        fabricType: z.string().optional(),
        collarType: z.string().optional(),
        customizations: z
          .union([
            z.array(z.string()),
            z.array(
              z.object({
                name: z.string().optional(),
                code: z.string().optional(),
                additionalPrice: z.union([z.number(), z.string()]).optional(),
                price: z.union([z.number(), z.string()]).optional(),
              })
            ),
          ])
          .optional()
          .default([]),
      })
    )
    .min(1, "Informe ao menos um produto para o cálculo do orçamento."),
  discountAmount: z.number().min(0, "Desconto não pode ser negativo.").optional().default(0),
});

catalogRouter.post("/calculate-budget", async (req: Request, res: Response): Promise<void> => {
  try {
    const parseResult = calculateSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        error: "Dados de cálculo inválidos.",
        details: parseResult.error.flatten().fieldErrors,
      });
      return;
    }

    const { items, discountAmount } = parseResult.data;

    let totalQuantity = 0;
    let totalItemsAmount = 0;
    const calculatedItems = [];
    const minQuantityWarnings: string[] = [];

    for (const item of items) {
      if (
        item.isCustomModel === true ||
        item.productModel?.trim().toLowerCase() === "outros" ||
        item.customModelName?.trim().toLowerCase() === "outros"
      ) {
        res.status(400).json({
          error:
            "Cadastro de modelagem avulsa ('Outros') não é permitido. Selecione uma modelagem ativa cadastrada pelo Administrador.",
        });
        return;
      }

      let product = null;
      const prodId = item.catalogProductId || item.productId;
      if (prodId) {
        product = await prisma.catalogProduct.findUnique({
          where: { id: prodId },
          include: { category: true },
        });
      } else if (item.productModel && item.productModel.trim()) {
        const cleanName = item.productModel.trim();
        product = await prisma.catalogProduct.findFirst({
          where: {
            OR: [{ code: cleanName.toUpperCase() }, { name: cleanName }],
          },
          include: { category: true },
        });
      }

      if (!product) {
        res.status(400).json({
          error: `Modelagem '${prodId || item.productModel || "não informada"}' não encontrada no catálogo oficial. Solicite o cadastro ao administrador.`,
        });
        return;
      }

      if (!product.isActive) {
        res.status(400).json({
          error: `A modelagem '${product.name}' está desativada e não pode ser usada em novos orçamentos.`,
        });
        return;
      }

      // Validação de quantidade mínima recomendada do site (10 un)
      if (item.quantity < product.minQuantity) {
        minQuantityWarnings.push(
          `O produto '${product.name}' possui quantidade mínima padrão de ${product.minQuantity} unidades (informado: ${item.quantity}). Exceção sujeita à autorização gerencial.`
        );
      }

      const availableCustoms: any[] = product.availableCustomizations
        ? JSON.parse(product.availableCustomizations)
        : [];

      // Somar adicionais selecionados
      let customizationTotalPerUnit = 0;
      const appliedCustomizations: Array<{ name: string; price: number }> = [];

      for (const custom of item.customizations as any[]) {
        if (typeof custom === "string") {
          const found = availableCustoms.find(
            (c: any) => c.code === custom || c.name === custom
          );
          if (found) {
            const price = isFreeCustomization(found.code || found.name) ? 0.0 : found.price;
            customizationTotalPerUnit += price;
            appliedCustomizations.push({ name: found.name, price });
          }
        } else if (typeof custom === "object" && custom !== null) {
          const rawPrice = custom.additionalPrice ?? custom.price ?? 0;
          const name = custom.name || custom.code || "Personalização";
          const price = isFreeCustomization(name) ? 0.0 : rawPrice;
          customizationTotalPerUnit += price;
          appliedCustomizations.push({ name, price });
        }
      }

      // Preço unitário final = Preço Base + Adicionais por peça
      const unitPrice = Number((product.basePrice + customizationTotalPerUnit).toFixed(2));
      const subtotal = Number((unitPrice * item.quantity).toFixed(2));

      totalQuantity += item.quantity;
      totalItemsAmount += subtotal;

      calculatedItems.push({
        catalogProductId: product.id,
        productCode: product.code,
        productName: product.name,
        categoryName: product.category.name,
        quantity: item.quantity,
        basePrice: product.basePrice,
        customizationTotalPerUnit,
        appliedCustomizations,
        unitPrice,
        subtotal,
        fabricType: item.fabricType || (product.availableFabrics ? JSON.parse(product.availableFabrics)[0] : "Dry Fit"),
        collarType: item.collarType || (product.availableCollars ? JSON.parse(product.availableCollars)[0] : "Padrão"),
      });
    }

    // Cálculo final com arredondamento seguro
    totalItemsAmount = Number(totalItemsAmount.toFixed(2));
    const finalDiscount = Math.min(discountAmount, totalItemsAmount);
    const finalTotal = Number((totalItemsAmount - finalDiscount).toFixed(2));

    // Snapshot congelado dos preços oficiais e regras aplicadas
    const frozenRulesSnapshot = {
      calculatedAt: new Date().toISOString(),
      items: calculatedItems,
      totalQuantity,
      totalItemsAmount,
      discountAmount: finalDiscount,
      finalTotal,
      pricingEffectiveDate: new Date().toISOString(),
      effectiveDate: new Date().toISOString(),
    };

    res.json({
      totalQuantity,
      totalItemsAmount,
      grossAmount: totalItemsAmount,
      discountAmount: finalDiscount,
      finalTotal,
      netAmount: finalTotal,
      isMinQuantityMet: minQuantityWarnings.length === 0,
      items: calculatedItems,
      minQuantityWarnings,
      frozenRulesSnapshot,
    });
  } catch (err: any) {
    console.error("Erro no cálculo do orçamento:", err);
    res.status(500).json({ error: "Erro interno no cálculo do orçamento." });
  }
});
