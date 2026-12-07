import { Prisma } from "@prisma/client";
import type { Server as SocketIOServer } from "socket.io";
import { prisma } from "../prisma.js";
import { getSocketRoomNamesForSector } from "./sectorAccess.js";
import { emitOpTrackingUpdate } from "./trackingEvents.js";

export interface BatchNumberingCandidate {
  id: string;
  batchNumber: string;
  subdivisionCode?: string | null;
  legacyBatchNumbers?: string | null;
  parentBatchId?: string | null;
  createdAt?: Date | string | null;
  currentSector?: { id?: string; code?: string | null; name?: string | null } | null;
  currentSectorId?: string | null;
}

// Lock serializado em memória por Ordem de Produção para evitar corridas
// em desmembramentos simultâneos no mesmo servidor.
const opLocks = new Map<string, Promise<unknown>>();

export async function withOpBatchLock<T>(opId: string, fn: () => Promise<T>): Promise<T> {
  const prev = opLocks.get(opId) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  opLocks.set(opId, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (opLocks.get(opId) === chained) {
      opLocks.delete(opId);
    }
  }
}

export async function runWithSqliteRetry<T>(
  operation: () => Promise<T>,
  maxAttempts = 5
): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      return await operation();
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || "");
      const code = String(err?.code || "");
      const isTransient =
        code === "P2034" ||
        msg.includes("SQLITE_BUSY") ||
        msg.includes("database is locked") ||
        msg.includes("Transaction failed due to a write conflict");
      if (!isTransient || attempt >= maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 40 * attempt));
    }
  }
  throw lastError;
}

export function formatCanonicalBatchNumber(opNumber: string, position: number, total: number): string {
  return `${opNumber} - ${position}/${total}`;
}

export function formatCanonicalSubdivisionCode(position: number, total: number): string {
  return `${position}/${total}`;
}

function parseLegacyPositionHint(batch: Pick<BatchNumberingCandidate, "batchNumber" | "subdivisionCode">): number {
  const sub = (batch.subdivisionCode || "").trim();
  const subFrac = sub.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (subFrac) return Number(subFrac[1]);
  const subNum = sub.match(/^Sublote\s+(\d+)$/i);
  if (subNum) return Number(subNum[1]);

  const bn = (batch.batchNumber || "").trim();
  const bnFrac = bn.match(/-\s*(\d+)\s*\/\s*(\d+)$/);
  if (bnFrac) return Number(bnFrac[1]);
  const bnLegacy = bn.match(/-L(\d+)$/i);
  if (bnLegacy) return Number(bnLegacy[1]);

  return Number.POSITIVE_INFINITY;
}

function toTimestampMs(value: Date | string | null | undefined): number {
  if (!value) return 0;
  const d = value instanceof Date ? value : new Date(value);
  const t = d.getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Ordena os lotes de uma mesma OP em ordem determinística de criação,
 * garantindo sempre o lote original em 1º lugar (posição 1/N).
 */
export function sortOpBatchesChronologically<T extends BatchNumberingCandidate>(batches: T[]): T[] {
  if (batches.length <= 1) return [...batches];

  // Identifica o lote raiz original: entre os lotes sem parentBatchId (ou todos se não houver),
  // o de menor createdAt (desempatado por posição 1 / L01 / id).
  const rootCandidates = batches.filter((b) => !b.parentBatchId);
  const pool = rootCandidates.length > 0 ? rootCandidates : batches;
  const primaryOriginalId = [...pool].sort((a, b) => {
    const tDiff = toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
    if (tDiff !== 0) return tDiff;
    const posDiff = parseLegacyPositionHint(a) - parseLegacyPositionHint(b);
    if (posDiff !== 0) return posDiff;
    return a.id.localeCompare(b.id);
  })[0]?.id;

  return [...batches].sort((a, b) => {
    if (a.id === primaryOriginalId && b.id !== primaryOriginalId) return -1;
    if (b.id === primaryOriginalId && a.id !== primaryOriginalId) return 1;

    const tDiff = toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
    if (tDiff !== 0) return tDiff;

    const posDiff = parseLegacyPositionHint(a) - parseLegacyPositionHint(b);
    if (posDiff !== 0) return posDiff;

    const parentDiff = (a.parentBatchId ? 1 : 0) - (b.parentBatchId ? 1 : 0);
    if (parentDiff !== 0) return parentDiff;

    return a.id.localeCompare(b.id);
  });
}

/**
 * Retorna um Date estritamente maior que o maior createdAt atual da OP,
 * garantindo que novos lotes criados no mesmo milissegundo preservem a ordem exata de criação.
 */
export function getNextBatchCreatedAt(existingBatches: Array<{ createdAt?: Date | string | null }>): Date {
  let maxMs = 0;
  for (const b of existingBatches) {
    const ms = toTimestampMs(b.createdAt);
    if (ms > maxMs) maxMs = ms;
  }
  const nowMs = Date.now();
  return new Date(Math.max(nowMs, maxMs + 1));
}

export function parseLegacyBatchNumbers(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    }
  } catch {
    // ignora JSON inválido
  }
  return [];
}

function mergeLegacyBatchNumbers(existingRaw: string | null | undefined, previousBatchNumber: string, newBatchNumber: string): string | null {
  const list = new Set<string>(parseLegacyBatchNumbers(existingRaw));
  if (
    previousBatchNumber &&
    previousBatchNumber !== newBatchNumber &&
    !previousBatchNumber.startsWith("__renum__") &&
    !previousBatchNumber.startsWith("__pending__")
  ) {
    list.add(previousBatchNumber);
  }
  list.delete(newBatchNumber);
  if (list.size === 0) return existingRaw || null;
  return JSON.stringify(Array.from(list));
}

/**
 * Aplica a numeração canônica posição/total em memória para exibição imediata
 * (inclusive para OPs legadas com "L02" sem exigir novo desmembramento).
 */
export function applyCanonicalBatchNumberingInMemory<T extends BatchNumberingCandidate>(
  opNumber: string,
  batches: T[]
): T[] {
  if (!opNumber || !Array.isArray(batches) || batches.length === 0) {
    return Array.isArray(batches) ? batches : [];
  }
  const ordered = sortOpBatchesChronologically(batches);
  const total = ordered.length;
  return ordered.map((batch, index) => {
    const position = index + 1;
    return {
      ...batch,
      batchNumber: formatCanonicalBatchNumber(opNumber, position, total),
      subdivisionCode: formatCanonicalSubdivisionCode(position, total),
    };
  });
}

/**
 * Normaliza a exibição de um único lote conhecendo todos os lotes irmãos da mesma OP.
 */
export function getCanonicalDisplayForBatch(
  opNumber: string,
  targetBatchId: string,
  allOpBatches: BatchNumberingCandidate[]
): { batchNumber: string; subdivisionCode: string; position: number; total: number } | null {
  if (!opNumber || !allOpBatches || allOpBatches.length === 0) return null;
  const ordered = sortOpBatchesChronologically(allOpBatches);
  const idx = ordered.findIndex((b) => b.id === targetBatchId);
  if (idx === -1) return null;
  const position = idx + 1;
  const total = ordered.length;
  return {
    batchNumber: formatCanonicalBatchNumber(opNumber, position, total),
    subdivisionCode: formatCanonicalSubdivisionCode(position, total),
    position,
    total,
  };
}

/**
 * Renumera persistentemente todos os lotes de uma OP dentro de uma transação Prisma,
 * atualizando batchNumber ("OP - X - pos/total") e subdivisionCode ("pos/total"),
 * preservando IDs internos, QR codes gravados em manifestos/volumes, histórico (OpMovement)
 * e registrando números anteriores em legacyBatchNumbers.
 */
export async function renumberOpBatchesInTx(
  tx: Prisma.TransactionClient,
  productionOrderId: string
) {
  const op = await tx.productionOrder.findUnique({
    where: { id: productionOrderId },
    select: { id: true, opNumber: true },
  });

  if (!op) {
    return [];
  }

  const rawBatches = await tx.opBatch.findMany({
    where: { productionOrderId },
    include: {
      currentSector: true,
    },
  });

  if (rawBatches.length === 0) {
    return [];
  }

  const ordered = sortOpBatchesChronologically(rawBatches);
  const total = ordered.length;

  const updates = ordered.map((batch, index) => {
    const position = index + 1;
    const targetBatchNumber = formatCanonicalBatchNumber(op.opNumber, position, total);
    const targetSubdivisionCode = formatCanonicalSubdivisionCode(position, total);
    const needsUpdate =
      batch.batchNumber !== targetBatchNumber ||
      (batch.subdivisionCode || "") !== targetSubdivisionCode;
    return {
      batch,
      targetBatchNumber,
      targetSubdivisionCode,
      needsUpdate,
    };
  });

  const pendingUpdates = updates.filter((u) => u.needsUpdate);
  if (pendingUpdates.length === 0) {
    return ordered;
  }

  // Passo 1: evita colisão de UNIQUE(batchNumber) durante troca entre lotes da mesma OP
  const currentNumbersInOp = new Set(ordered.map((b) => b.batchNumber));
  const batchIdsNeedingTemp = new Set<string>();
  for (const u of pendingUpdates) {
    if (u.batch.batchNumber !== u.targetBatchNumber && currentNumbersInOp.has(u.targetBatchNumber)) {
      // Tanto quem ocupa hoje o target quanto quem muda pode precisar de nome temporário
      batchIdsNeedingTemp.add(u.batch.id);
      const occupant = ordered.find((b) => b.batchNumber === u.targetBatchNumber);
      if (occupant) {
        batchIdsNeedingTemp.add(occupant.id);
      }
    }
  }

  for (const id of batchIdsNeedingTemp) {
    await tx.opBatch.update({
      where: { id },
      data: { batchNumber: `__renum__${id}` },
    });
  }

  // Passo 2: aplica a numeração final posição/total preservando legacyBatchNumbers
  const finalBatches = [];
  for (const u of updates) {
    if (!u.needsUpdate && !batchIdsNeedingTemp.has(u.batch.id)) {
      finalBatches.push(u.batch);
      continue;
    }

    const updatedLegacy = mergeLegacyBatchNumbers(
      u.batch.legacyBatchNumbers,
      u.batch.batchNumber,
      u.targetBatchNumber
    );

    const updated = await tx.opBatch.update({
      where: { id: u.batch.id },
      data: {
        batchNumber: u.targetBatchNumber,
        subdivisionCode: u.targetSubdivisionCode,
        legacyBatchNumbers: updatedLegacy,
      },
      include: {
        currentSector: true,
      },
    });
    finalBatches.push(updated);
  }

  return finalBatches;
}

/**
 * Normaliza de forma idempotente todas as OPs legadas no banco
 * (por exemplo, lotes com sufixo "-L02" ou "Sublote 2") para o padrão "posição/total",
 * sem exigir novo desmembramento e preservando IDs, histórico e QR codes antigos.
 */
export async function normalizeAllLegacyOpBatches(): Promise<{
  checkedOrders: number;
  updatedOrders: number;
  updatedBatches: number;
}> {
  const orders = await prisma.productionOrder.findMany({
    select: {
      id: true,
      opNumber: true,
      batches: {
        select: {
          id: true,
          batchNumber: true,
          subdivisionCode: true,
          parentBatchId: true,
          createdAt: true,
        },
      },
    },
  });

  let updatedOrders = 0;
  let updatedBatches = 0;

  for (const op of orders) {
    if (!op.batches || op.batches.length === 0) continue;
    const ordered = sortOpBatchesChronologically(op.batches);
    const total = ordered.length;
    const mismatchedCount = ordered.filter((b, idx) => {
      const pos = idx + 1;
      return (
        b.batchNumber !== formatCanonicalBatchNumber(op.opNumber, pos, total) ||
        (b.subdivisionCode || "") !== formatCanonicalSubdivisionCode(pos, total)
      );
    }).length;

    if (mismatchedCount === 0) continue;

    await withOpBatchLock(op.id, async () => {
      await runWithSqliteRetry(() =>
        prisma.$transaction(async (tx) => {
          await renumberOpBatchesInTx(tx, op.id);
        })
      );
    });

    updatedOrders += 1;
    updatedBatches += mismatchedCount;
  }

  return {
    checkedOrders: orders.length,
    updatedOrders,
    updatedBatches,
  };
}

/**
 * Coleta todas as salas Socket.IO de setores que contêm lotes da OP,
 * garantindo que TODOS os setores com lotes daquela OP atualizem o total exibido sem F5.
 */
export function collectOpSectorRooms(
  batches: Array<{ currentSector?: { code?: string | null } | null }>
): string[] {
  const rooms = new Set<string>([
    "sector_SAC_INTERNO",
    "sector_VENDAS",
    "sector_ADMIN",
    "sector_GESTAO",
  ]);

  for (const b of batches) {
    const code = b.currentSector?.code;
    if (code) {
      for (const room of getSocketRoomNamesForSector(code)) {
        rooms.add(room);
      }
    }
  }

  return Array.from(rooms);
}

/**
 * Emite apenas o aviso mínimo necessário para as salas de setor recarregarem seus dados
 * via API (cada painel consulta apenas o que seu perfil pode acessar), preservando
 * o Rastreio Geral de consulta (tracking_GESTAO) para Gestores e Administradores.
 */
export function emitOpBatchRenumberingRealtime(
  io: SocketIOServer,
  params: {
    opId: string;
    opNumber: string;
    batches: Array<{
      id: string;
      batchNumber: string;
      subdivisionCode?: string | null;
      quantity: number;
      batchStatus: string;
      currentSector?: { code?: string | null; name?: string | null } | null;
    }>;
    eventType: "BATCH_SPLIT" | "OP_SUBDIVIDED" | "QUALITY_INSPECTION";
    originalBatch?: any;
    newBatch?: any;
    emitSubdividedEvent?: boolean;
  }
) {
  const rooms = collectOpSectorRooms(params.batches);
  let emitter: any = io;
  for (const room of rooms) {
    emitter = emitter.to(room);
  }

  // Aviso enxuto: não expõe lista detalhada nem quantidades de lotes de outros setores
  const minimalRefreshNotice = {
    opId: params.opId,
    eventType: params.eventType,
    totalBatches: params.batches.length,
    updatedAt: new Date().toISOString(),
  };

  emitter.emit("op_batches_renumbered", minimalRefreshNotice);
  emitter.emit("batch_split", minimalRefreshNotice);

  if (params.emitSubdividedEvent) {
    emitter.emit("op_subdivided", minimalRefreshNotice);
  }

  const focusBatch = params.newBatch || params.originalBatch || params.batches[0];
  emitOpTrackingUpdate(io, {
    opId: params.opId,
    opNumber: params.opNumber,
    batchId: focusBatch?.id,
    batchNumber: focusBatch?.batchNumber,
    eventType: params.eventType,
    toSectorCode: focusBatch?.currentSector?.code || null,
    toSectorName: focusBatch?.currentSector?.name || null,
    batchStatus: focusBatch?.batchStatus,
  });
}

/**
 * Resolve um OpBatch por múltiplos identificadores para garantir compatibilidade
 * integral com QR codes antigos (mesmo após renumerações de 1/1 -> 1/2 -> 1/3 ou L02 -> 2/2):
 *  1) OpBatch.id (UUID)
 *  2) OpBatch.batchNumber atual
 *  3) Payload JSON de QR code (com batchId, manifestNumber ou batchNumber)
 *  4) DispatchManifest.manifestNumber / DeliveryManifest.manifestNumber
 *  5) PackageVolume.labelQrCode
 *  6) OpBatch.legacyBatchNumbers (números anteriores preservados na renumeração)
 *  7) DispatchManifest.qrPayload / DeliveryManifest.qrPayload contendo o batchNumber antigo
 */
export async function resolveOpBatchByIdentifier(rawIdentifier: string) {
  const identifier = (rawIdentifier || "").trim();
  if (!identifier) return null;

  // 1. Tenta por UUID exato ou batchNumber atual
  const direct = await prisma.opBatch.findFirst({
    where: {
      OR: [{ id: identifier }, { batchNumber: identifier }],
    },
    include: {
      currentSector: true,
      productionOrder: {
        select: {
          id: true,
          opNumber: true,
          batches: {
            select: {
              id: true,
              batchNumber: true,
              subdivisionCode: true,
              parentBatchId: true,
              createdAt: true,
            },
          },
        },
      },
    },
  });
  if (direct) return direct;

  // 2. Se for um payload JSON de QR Code, extrai chaves conhecidas
  let parsedQr: any = null;
  if (identifier.startsWith("{") && identifier.endsWith("}")) {
    try {
      parsedQr = JSON.parse(identifier);
    } catch {
      parsedQr = null;
    }
  }

  if (parsedQr && typeof parsedQr === "object") {
    if (typeof parsedQr.batchId === "string" && parsedQr.batchId.trim()) {
      const byQrBatchId = await resolveOpBatchByIdentifier(parsedQr.batchId.trim());
      if (byQrBatchId) return byQrBatchId;
    }
    if (typeof parsedQr.manifestNumber === "string" && parsedQr.manifestNumber.trim()) {
      const byQrManifest = await resolveOpBatchByIdentifier(parsedQr.manifestNumber.trim());
      if (byQrManifest) return byQrManifest;
    }
    if (typeof parsedQr.batchNumber === "string" && parsedQr.batchNumber.trim()) {
      const byQrBatchNum = await resolveOpBatchByIdentifier(parsedQr.batchNumber.trim());
      if (byQrBatchNum) return byQrBatchNum;
    }
  }

  // 3. Procura por DispatchManifest (manifestNumber ou qrPayload exato)
  const dispatchManifest = await prisma.dispatchManifest.findFirst({
    where: {
      OR: [{ manifestNumber: identifier }, { qrPayload: identifier }],
    },
    select: { opBatchId: true },
  });
  if (dispatchManifest?.opBatchId) {
    return resolveOpBatchByIdentifier(dispatchManifest.opBatchId);
  }

  // 4. Procura por DeliveryManifest (manifestNumber ou qrPayload exato)
  const deliveryManifest = await prisma.deliveryManifest.findFirst({
    where: {
      OR: [{ manifestNumber: identifier }, { qrPayload: identifier }],
    },
    select: { opBatchId: true },
  });
  if (deliveryManifest?.opBatchId) {
    return resolveOpBatchByIdentifier(deliveryManifest.opBatchId);
  }

  // 5. Procura por etiqueta QR de volume (PackageVolume.labelQrCode)
  const packageVolume = await prisma.packageVolume.findFirst({
    where: { labelQrCode: identifier },
    select: { opBatchId: true },
  });
  if (packageVolume?.opBatchId) {
    return resolveOpBatchByIdentifier(packageVolume.opBatchId);
  }

  // 6. Procura em legacyBatchNumbers gravados na renumeração
  const legacyCandidates = await prisma.opBatch.findMany({
    where: {
      legacyBatchNumbers: {
        contains: identifier,
      },
    },
    include: {
      currentSector: true,
      productionOrder: {
        select: {
          id: true,
          opNumber: true,
          batches: {
            select: {
              id: true,
              batchNumber: true,
              subdivisionCode: true,
              parentBatchId: true,
              createdAt: true,
            },
          },
        },
      },
    },
  });

  const exactLegacyMatch = legacyCandidates.find((b) =>
    parseLegacyBatchNumbers(b.legacyBatchNumbers).includes(identifier)
  );
  if (exactLegacyMatch) {
    return exactLegacyMatch;
  }

  // 7. Fallback em qrPayload de romaneios contendo `"batchNumber":"<identifier>"`
  const quotedPattern = `"batchNumber":"${identifier}"`;
  const manifestByOldBatch = await prisma.dispatchManifest.findFirst({
    where: { qrPayload: { contains: quotedPattern } },
    select: { opBatchId: true },
  });
  if (manifestByOldBatch?.opBatchId) {
    return resolveOpBatchByIdentifier(manifestByOldBatch.opBatchId);
  }

  const deliveryByOldBatch = await prisma.deliveryManifest.findFirst({
    where: { qrPayload: { contains: quotedPattern } },
    select: { opBatchId: true },
  });
  if (deliveryByOldBatch?.opBatchId) {
    return resolveOpBatchByIdentifier(deliveryByOldBatch.opBatchId);
  }

  return null;
}
