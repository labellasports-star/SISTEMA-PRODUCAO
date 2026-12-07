import type { Server as SocketIOServer } from "socket.io";

export const TRACKING_SOCKET_ROOM = "tracking_GESTAO";

export interface OpTrackingEventPayload {
  opId: string;
  opNumber?: string;
  batchId?: string;
  batchNumber?: string;
  eventType:
    | "OP_CREATED"
    | "SAC_APPROVED"
    | "SAC_REJECTED"
    | "BATCH_STARTED"
    | "BATCH_MOVED"
    | "BATCH_RETURNED"
    | "BATCH_DISPATCHED"
    | "SEWING_RECEIPT"
    | "QUALITY_INSPECTION"
    | "BATCH_SPLIT"
    | "OP_SUBDIVIDED"
    | "DELIVERY_MANIFEST"
    | "DELIVERY_COMPLETED"
    | "ORDER_REOPENED";
  fromSectorCode?: string | null;
  toSectorCode?: string | null;
  toSectorName?: string | null;
  batchStatus?: string | null;
  isUnderRework?: boolean;
  opStatus?: string | null;
  operatorId?: string | null;
  operatorName?: string | null;
  timestamp?: string;
}

/**
 * Emite um evento sanitizado exclusivo de rastreio geral para a sala `tracking_GESTAO`
 * (Administradores e todos os Gestores). Não expõe dados financeiros, anexos ou ações operacionais.
 */
export function emitOpTrackingUpdate(
  io: SocketIOServer | undefined | null,
  payload: OpTrackingEventPayload
): void {
  if (!io) return;
  io.to(TRACKING_SOCKET_ROOM).emit("op_tracking_updated", {
    ...payload,
    timestamp: payload.timestamp || new Date().toISOString(),
  });
}
