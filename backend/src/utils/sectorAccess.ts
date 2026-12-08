export interface SectorSummary {
  id: string;
  name: string;
  code: string;
  sequenceOrder: number;
}

export interface SectorScopedUser {
  id: string;
  role: string;
  sectorId?: string | null;
  sectorCode?: string | null;
  sectorName?: string | null;
  sector?: SectorSummary;
  sectors?: SectorSummary[];
  sectorIds?: string[];
  sectorCodes?: string[];
  hasRestrictedSectors?: boolean;
}

/**
 * Normaliza códigos de setor equivalentes presentes em rotas/telas legadas.
 */
export function normalizeSectorCode(code?: string | null): string {
  const upper = (code || "").trim().toUpperCase();
  if (upper === "DESIGNER") return "DESIGN";
  if (upper === "DESPACHE") return "DESPACHE_OFICINA";
  if (upper === "EMBALAGEM") return "QUALIDADE";
  if (upper === "ENTREGA") return "EXPEDICAO";
  return upper;
}

/**
 * Retorna todos os nomes de sala Socket.IO equivalentes para um código de setor.
 */
export function getSocketRoomNamesForSector(sectorCode: string): string[] {
  const upper = (sectorCode || "").trim().toUpperCase();
  if (!upper) return [];
  const rooms = new Set<string>([`sector_${upper}`]);
  if (upper === "DESIGN" || upper === "DESIGNER") {
    rooms.add("sector_DESIGN");
    rooms.add("sector_DESIGNER");
  }
  if (upper === "DESPACHE" || upper === "DESPACHE_OFICINA") {
    rooms.add("sector_DESPACHE_OFICINA");
  }
  return Array.from(rooms);
}

/**
 * Extrai a lista ordenada de setores vinculados a um usuário (tabela UserSector).
 * Para perfis GESTOR legados sem vínculos explícitos em UserSector, `sectors` permanece vazio,
 * preservando o acesso geral até que o administrador altere seus vínculos.
 */
export function extractUserSectors(dbUser: {
  role: string;
  sector?: SectorSummary | null;
  userSectors?: Array<{ sector: SectorSummary }> | null;
}): {
  sectors: SectorSummary[];
  sectorIds: string[];
  sectorCodes: string[];
  hasRestrictedSectors: boolean;
} {
  const rawList = (dbUser.userSectors || [])
    .map((us) => us.sector)
    .filter((s): s is SectorSummary => Boolean(s));

  const dedupMap = new Map<string, SectorSummary>();
  for (const s of rawList) {
    dedupMap.set(s.id, {
      id: s.id,
      name: s.name,
      code: s.code,
      sequenceOrder: s.sequenceOrder,
    });
  }

  const sectors = Array.from(dedupMap.values()).sort(
    (a, b) => a.sequenceOrder - b.sequenceOrder
  );

  const sectorIds = sectors.map((s) => s.id);
  const sectorCodes = sectors.map((s) => s.code);
  const hasRestrictedSectors = dbUser.role === "GESTOR" && sectors.length > 0;

  return { sectors, sectorIds, sectorCodes, hasRestrictedSectors };
}

/**
 * Verifica se o gestor possui restrição explícita por setores vinculados.
 * Gestores antigos sem registros em UserSector mantêm acesso geral (false).
 */
export function isRestrictedGestor(user?: SectorScopedUser | null): boolean {
  if (!user || user.role !== "GESTOR") return false;
  return Boolean(
    user.hasRestrictedSectors ||
      (Array.isArray(user.sectorCodes) && user.sectorCodes.length > 0) ||
      (Array.isArray(user.sectors) && user.sectors.length > 0)
  );
}

/**
 * Retorna os códigos de setor normalizados autorizados para o usuário,
 * ou `null` quando o usuário possui acesso irrestrito a todos os setores (ADMIN ou GESTOR geral/legado).
 */
export function getAllowedNormalizedSectorCodes(user?: SectorScopedUser | null): string[] | null {
  if (!user) return [];
  if (user.role === "ADMIN") return null;

  if (user.role === "GESTOR") {
    const boundCodes =
      user.sectorCodes && user.sectorCodes.length > 0
        ? user.sectorCodes
        : (user.sectors || []).map((s) => s.code);

    if (boundCodes.length === 0) {
      // Gestor geral ou legado sem vínculos explícitos: preserva acesso amplo a todos os setores
      return null;
    }
    return Array.from(new Set(boundCodes.map((c) => normalizeSectorCode(c))));
  }

  if (user.role === "VENDEDOR") {
    return ["PRE_VENDA", "VENDAS"];
  }

  if (user.role === "DESIGNER") {
    return ["DESIGN"];
  }

  if (user.role === "OPERADOR") {
    const code = user.sectorCode || user.sector?.code;
    return code ? [normalizeSectorCode(code)] : [];
  }

  return [];
}

/**
 * Verifica se o usuário tem permissão para acessar/operar em um setor específico.
 */
export function canUserAccessSector(
  user: SectorScopedUser | null | undefined,
  targetSectorCode: string
): boolean {
  if (!user || !targetSectorCode) return false;
  const allowed = getAllowedNormalizedSectorCodes(user);
  if (allowed === null) return true;
  const normalizedTarget = normalizeSectorCode(targetSectorCode);
  return allowed.includes(normalizedTarget);
}

/**
 * Verifica se o usuário tem permissão para acessar qualquer um dos setores informados.
 */
export function canUserAccessAnySector(
  user: SectorScopedUser | null | undefined,
  targetSectorCodes: string[]
): boolean {
  return targetSectorCodes.some((code) => canUserAccessSector(user, code));
}

export const DESIGN_ACCESS_STATUSES = [
  "SOLICITACAO_ARTE",
  "DESENVOLVIMENTO_ARTE",
  "AGUARDANDO_APROVACAO_ARTE",
  "ARTE_EM_ALTERACAO",
  "ORCAMENTO_APROVADO",
  "CONVERTIDA_VENDA",
];

export interface BatchSectorRef {
  currentSectorId?: string | null;
  assignedOperatorId?: string | null;
  currentSector?: { id?: string; code?: string | null } | null;
}

/**
 * Verifica se um lote está posicionado em um dos setores autorizados para o usuário.
 */
export function isBatchInAuthorizedSector(
  user: SectorScopedUser | null | undefined,
  batch: BatchSectorRef
): boolean {
  if (!user) return false;
  const allowed = getAllowedNormalizedSectorCodes(user);
  if (allowed === null) return true;

  if (batch.currentSector?.code && canUserAccessSector(user, batch.currentSector.code)) {
    return true;
  }
  if (batch.currentSectorId) {
    if (Array.isArray(user.sectorIds) && user.sectorIds.includes(batch.currentSectorId)) {
      return true;
    }
    if (user.role === "OPERADOR" && user.sectorId && batch.currentSectorId === user.sectorId) {
      return true;
    }
  }
  return false;
}

/**
 * Verifica se um Gestor com setores restritos possui autorização para consultar
 * uma Ordem de Produção (OP) e seus dados/anexos.
 * ADMIN e GESTOR geral mantêm acesso irrestrito.
 */
export function canGestorAccessProductionOrder(
  user: SectorScopedUser | null | undefined,
  batches: BatchSectorRef[]
): boolean {
  if (!user) return false;
  if (user.role === "ADMIN") return true;
  if (user.role === "GESTOR" && !isRestrictedGestor(user)) return true;
  if (user.role !== "GESTOR") return false;

  if (canUserAccessAnySector(user, ["PRE_VENDA", "VENDAS", "DESIGN"])) {
    return true;
  }
  return (batches || []).some((b) => isBatchInAuthorizedSector(user, b));
}

/**
 * Verifica se um Gestor com setores restritos possui autorização para consultar
 * uma Cotação/Ficha e seus anexos (pré-OP ou pós-OP).
 * ADMIN e GESTOR geral mantêm acesso irrestrito.
 */
export function canGestorAccessQuotation(
  user: SectorScopedUser | null | undefined,
  quotation: {
    status?: string | null;
    productionOrder?: { batches?: BatchSectorRef[] } | null;
  }
): boolean {
  if (!user) return false;
  if (user.role === "ADMIN") return true;
  if (user.role === "GESTOR" && !isRestrictedGestor(user)) return true;
  if (user.role !== "GESTOR") return false;

  // Gestor vinculado a setores comerciais pode acompanhar fichas comerciais e convertidas
  if (canUserAccessAnySector(user, ["PRE_VENDA", "VENDAS"])) {
    return true;
  }

  // Gestor vinculado a Design acompanha fichas encaminhadas à fase de arte
  if (
    canUserAccessSector(user, "DESIGN") &&
    quotation.status &&
    DESIGN_ACCESS_STATUSES.includes(quotation.status)
  ) {
    return true;
  }

  // Para gestores de setores fabris/SAC (ex.: SAC_INTERNO + IMPRESSAO),
  // o acesso exige que a ficha já seja uma OP com ao menos um lote em um dos setores autorizados.
  if (quotation.productionOrder && Array.isArray(quotation.productionOrder.batches)) {
    return quotation.productionOrder.batches.some((b) => isBatchInAuthorizedSector(user, b));
  }

  return false;
}

/**
 * Verifica se o perfil do usuário tem permissão para consultar valores financeiros de pedidos.
 * Operadores de chão de fábrica / pré-venda e designers não visualizam valores comerciais.
 */
export function canUserViewOrderValues(user?: SectorScopedUser | null): boolean {
  if (!user) return false;
  return user.role === "ADMIN" || user.role === "GESTOR" || user.role === "VENDEDOR";
}

export interface OpReviewCheckInput {
  id?: string | null;
  status?: string | null;
  sacApprovalStatus?: string | null;
  sacReviewedById?: string | null;
  sacReviewedAt?: Date | string | null;
  sacReviewedBy?: {
    id?: string | null;
    name?: string | null;
    role?: string | null;
    sector?: { code?: string | null } | null;
    sectorCode?: string | null;
    userSectors?: Array<{ sector?: { code?: string | null } | null }> | null;
  } | null;
}

/**
 * Verifica se a revisão da ficha da OP foi formalmente concluída e persistida no fluxo do SAC Interno.
 * - A autorização do revisor é validada no momento da ação (`POST /api/sac/:opId/approve`).
 * - Uma vez persistida com autoria (`sacReviewedById`) e data (`sacReviewedAt`), a revisão permanece válida
 *   e atribuída à mesma conta mesmo que o revisor mude de setor, mude de perfil ou seja desativado depois.
 * - Registros antigos incompletos (sem autoria ou sem data) permanecem como "ORÇAMENTO" até confirmação normal no SAC.
 */
export function isOpReviewedByAuthorizedUser(op?: OpReviewCheckInput | null): boolean {
  if (!op) return false;
  if (op.status === "CANCELLED") return false;
  if (op.sacApprovalStatus !== "APPROVED") return false;
  if (!op.sacReviewedById || !String(op.sacReviewedById).trim()) return false;
  if (!op.sacReviewedAt) return false;

  const parsedDate =
    op.sacReviewedAt instanceof Date ? op.sacReviewedAt : new Date(op.sacReviewedAt);
  if (Number.isNaN(parsedDate.getTime())) return false;

  return true;
}

export interface ProductionOrderAccessInput {
  id?: string | null;
  status?: string | null;
  sacApprovalStatus?: string | null;
  sacReviewedById?: string | null;
  quotation?: {
    sellerId?: string | null;
    designerId?: string | null;
    status?: string | null;
  } | null;
  batches?: BatchSectorRef[];
}

/**
 * Regra única de escopo de acesso para CONSULTA e IMPRESSÃO de uma Ordem de Produção (OP).
 * Aplicada igualmente na interface e nas rotas de Ficha Universal e Impressão.
 * O acesso ao painel de Rastreio Geral sozinho NÃO concede acesso à ficha completa, anexos, impressão ou valores.
 */
export function canUserAccessProductionOrderSheet(
  user: SectorScopedUser | null | undefined,
  op: ProductionOrderAccessInput | null | undefined
): boolean {
  if (!user || !op) return false;
  if (user.role === "ADMIN") return true;

  if (user.role === "GESTOR") {
    return canGestorAccessProductionOrder(user, op.batches || []);
  }

  if (user.role === "VENDEDOR") {
    return Boolean(op.quotation?.sellerId && op.quotation.sellerId === user.id);
  }

  if (user.role === "DESIGNER") {
    if (!op.quotation) return false;
    return Boolean(
      (op.quotation.status && DESIGN_ACCESS_STATUSES.includes(op.quotation.status)) ||
        (op.quotation.designerId && op.quotation.designerId === user.id)
    );
  }

  if (user.role === "OPERADOR") {
    const normCode = normalizeSectorCode(user.sectorCode || user.sector?.code);
    if (normCode === "PRE_VENDA" || normCode === "VENDAS") {
      return true;
    }
    if (normCode === "SAC_INTERNO") {
      const hasSacBatch = (op.batches || []).some((b) => isBatchInAuthorizedSector(user, b));
      if (hasSacBatch) return true;
      if (op.sacApprovalStatus === "PENDING_REVIEW" || op.sacApprovalStatus === "REJECTED") {
        return true;
      }
      if (op.sacReviewedById && op.sacReviewedById === user.id) {
        return true;
      }
      return false;
    }
    // Operadores de setores fabris (Pré-Diagramação até Expedição):
    // apenas OPs com ao menos um lote atualmente no seu setor ou atribuído a esta conta.
    return (op.batches || []).some(
      (b) => isBatchInAuthorizedSector(user, b) || (b.assignedOperatorId && b.assignedOperatorId === user.id)
    );
  }

  return false;
}

export interface QuotationAccessInput {
  id?: string | null;
  status?: string | null;
  sellerId?: string | null;
  designerId?: string | null;
  productionOrder?: ProductionOrderAccessInput | null;
}

/**
 * Regra única de escopo de acesso para CONSULTA e IMPRESSÃO de uma Cotação/Orçamento (pré-OP ou convertida).
 */
export function canUserAccessQuotationSheet(
  user: SectorScopedUser | null | undefined,
  quotation: QuotationAccessInput | null | undefined
): boolean {
  if (!user || !quotation) return false;
  if (user.role === "ADMIN") return true;

  if (user.role === "GESTOR") {
    return canGestorAccessQuotation(user, quotation);
  }

  if (user.role === "VENDEDOR") {
    return Boolean(quotation.sellerId && quotation.sellerId === user.id);
  }

  if (user.role === "DESIGNER") {
    return Boolean(
      (quotation.status && DESIGN_ACCESS_STATUSES.includes(quotation.status)) ||
        (quotation.designerId && quotation.designerId === user.id)
    );
  }

  if (user.role === "OPERADOR") {
    const normCode = normalizeSectorCode(user.sectorCode || user.sector?.code);
    if (normCode === "PRE_VENDA" || normCode === "VENDAS") {
      return true;
    }
    if (quotation.productionOrder) {
      return canUserAccessProductionOrderSheet(user, {
        ...quotation.productionOrder,
        quotation: {
          sellerId: quotation.sellerId,
          designerId: quotation.designerId,
          status: quotation.status,
        },
      });
    }
    return false;
  }

  return false;
}

/**
 * Compatibilidade: permissão de impressão da OP acompanha exatamente o escopo de consulta da ficha.
 */
export function canUserPrintOpSheet(
  user: SectorScopedUser | null | undefined,
  op: ProductionOrderAccessInput
): boolean {
  return canUserAccessProductionOrderSheet(user, op);
}

export interface OpPrintEligibilityResult {
  allowed: boolean;
  hasRolePermission: boolean;
  isReviewed: boolean;
  documentStatus: "PEDIDO APROVADO" | "ORÇAMENTO";
  canIncludeValue: boolean;
  code?: "CANCELLED" | "FORBIDDEN_ROLE";
  reason?: string;
}

/**
 * Validação de impressão da Ficha da OP:
 * - Libera para qualquer conta com permissão de acesso à ficha dentro do seu escopo.
 * - A revisão do SAC Interno NÃO bloqueia a impressão: define a identificação
 *   como "ORÇAMENTO" (antes da confirmação ou registro incompleto) ou "PEDIDO APROVADO" (após confirmação).
 */
export function getOpPrintEligibility(
  user: SectorScopedUser | null | undefined,
  op: (OpReviewCheckInput & ProductionOrderAccessInput) | null | undefined
): OpPrintEligibilityResult {
  const canIncludeValue = canUserViewOrderValues(user);
  const isReviewed = isOpReviewedByAuthorizedUser(op);
  const documentStatus: "PEDIDO APROVADO" | "ORÇAMENTO" = isReviewed ? "PEDIDO APROVADO" : "ORÇAMENTO";

  if (!op || !op.id || op.status === "CANCELLED") {
    return {
      allowed: false,
      hasRolePermission: false,
      isReviewed: false,
      documentStatus: "ORÇAMENTO",
      canIncludeValue,
      code: "CANCELLED",
      reason: "Impressão indisponível: esta Ordem de Produção está cancelada ou inexistente.",
    };
  }

  const hasRolePermission = canUserAccessProductionOrderSheet(user, op);

  if (!hasRolePermission) {
    return {
      allowed: false,
      hasRolePermission: false,
      isReviewed,
      documentStatus,
      canIncludeValue,
      code: "FORBIDDEN_ROLE",
      reason:
        "Acesso negado: Você não possui permissão no seu escopo de setores para acessar ou imprimir esta ficha.",
    };
  }

  return {
    allowed: true,
    hasRolePermission: true,
    isReviewed,
    documentStatus,
    canIncludeValue,
  };
}

/**
 * Validação de impressão para Cotação/Orçamento (antes ou depois de virar OP):
 * - Antes de virar OP: liberada para quem tem acesso à cotação, sempre identificada como "ORÇAMENTO".
 * - Após virar OP: segue exatamente `getOpPrintEligibility` (ORÇAMENTO até revisão confirmada no SAC -> PEDIDO APROVADO).
 */
export function getQuotationPrintEligibility(
  user: SectorScopedUser | null | undefined,
  quotation: (QuotationAccessInput & { productionOrder?: (OpReviewCheckInput & ProductionOrderAccessInput) | null }) | null | undefined
): OpPrintEligibilityResult {
  const canIncludeValue = canUserViewOrderValues(user);

  if (!quotation || !quotation.id) {
    return {
      allowed: false,
      hasRolePermission: false,
      isReviewed: false,
      documentStatus: "ORÇAMENTO",
      canIncludeValue,
      code: "FORBIDDEN_ROLE",
      reason: "Orçamento / Pré-Venda não encontrado.",
    };
  }

  if (quotation.productionOrder && quotation.productionOrder.status !== "CANCELLED") {
    return getOpPrintEligibility(user, {
      ...quotation.productionOrder,
      quotation: {
        sellerId: quotation.sellerId,
        designerId: quotation.designerId,
        status: quotation.status,
      },
    });
  }

  const hasRolePermission = canUserAccessQuotationSheet(user, quotation);
  if (!hasRolePermission) {
    return {
      allowed: false,
      hasRolePermission: false,
      isReviewed: false,
      documentStatus: "ORÇAMENTO",
      canIncludeValue,
      code: "FORBIDDEN_ROLE",
      reason:
        "Acesso negado: Você não possui permissão no seu escopo de acesso para consultar ou imprimir este orçamento.",
    };
  }

  return {
    allowed: true,
    hasRolePermission: true,
    isReviewed: false,
    documentStatus: "ORÇAMENTO",
    canIncludeValue,
  };
}
