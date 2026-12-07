import crypto from "crypto";
import type { Server as SocketIOServer } from "socket.io";

export interface ActiveSessionRecord {
  sessionId: string;
  userId: string;
  launchId: string | null;
  revocationEpoch: number;
  createdAt: number;
  lastActivityAt: number;
  unloadedAt: number | null;
  revokedAt: number | null;
  revokeReason?: string;
}

/**
 * Janela de tolerância exclusiva para atualização da página (F5 / Ctrl+R).
 * Quando o navegador dispara pagehide/unload, o frontend notifica markWindowUnloading;
 * se a mesma janela estiver apenas recarregando (F5), ela reconecta em milissegundos/poucos segundos
 * e cancela o encerramento. Se a janela tiver sido fechada pelo X e alguém tentar restaurar a aba depois,
 * a sessão já estará invalidada no servidor.
 */
const RELOAD_GRACE_MS = Number(process.env.PCP_RELOAD_GRACE_MS) || 12_000;

const sessions = new Map<string, ActiveSessionRecord>();
const userRevokedBefore = new Map<string, number>();
const userRevocationEpoch = new Map<string, number>();
let boundIo: SocketIOServer | null = null;

export function bindSocketServerForSessions(io: SocketIOServer): void {
  boundIo = io;
}

export function createLaunchBoundSession(params: {
  userId: string;
  launchId?: string | null;
}): ActiveSessionRecord {
  const now = Date.now();
  const sessionId = crypto.randomUUID();
  const currentEpoch = userRevocationEpoch.get(params.userId) ?? 0;
  const record: ActiveSessionRecord = {
    sessionId,
    userId: params.userId,
    launchId: params.launchId ? params.launchId.trim() : null,
    revocationEpoch: currentEpoch,
    createdAt: now,
    lastActivityAt: now,
    unloadedAt: null,
    revokedAt: null,
  };
  sessions.set(sessionId, record);
  return record;
}

export function validateAndTouchSession(params: {
  sessionId?: string;
  userId: string;
  tokenIssuedAtSec?: number;
  expectedLaunchId?: string | null;
}): { valid: boolean; reason?: string } {
  const now = Date.now();

  // Compatibilidade com tokens internos gerados diretamente em suítes unitárias sem sid:
  // valida apenas contra o carimbo global de revogação.
  if (!params.sessionId) {
    const revokedTimestamp = userRevokedBefore.get(params.userId);
    if (revokedTimestamp && params.tokenIssuedAtSec) {
      if (params.tokenIssuedAtSec * 1000 < revokedTimestamp) {
        return { valid: false, reason: "Acesso revogado ou credenciais alteradas." };
      }
    }
    return { valid: true };
  }

  const session = sessions.get(params.sessionId);
  if (!session) {
    return { valid: false, reason: "Sessão não encontrada (servidor reiniciado ou sessão encerrada)." };
  }

  if (session.userId !== params.userId) {
    return { valid: false, reason: "Identidade da sessão inválida." };
  }

  if (session.revokedAt !== null) {
    return { valid: false, reason: session.revokeReason || "Sessão encerrada." };
  }

  // Validação por geração monotônica de revogação:
  // impede o falso-positivo de 401 quando um novo login ocorre no mesmo segundo (mesmo `iat`)
  // logo após revokeAllUserSessions, garantindo que sessões antigas continuem 100% revogadas
  // e novas sessões criadas depois da revogação funcionem imediatamente.
  const currentEpoch = userRevocationEpoch.get(params.userId) ?? 0;
  if (session.revocationEpoch < currentEpoch) {
    session.revokedAt = now;
    session.revokeReason = "Acesso revogado ou credenciais alteradas.";
    return { valid: false, reason: session.revokeReason };
  }

  // Se o cliente informou um launchId na abertura, ele deve coincidir com o launchId vinculado à sessão
  if (
    params.expectedLaunchId &&
    session.launchId &&
    params.expectedLaunchId.trim() !== session.launchId
  ) {
    return { valid: false, reason: "Sessão pertence a uma abertura anterior do aplicativo." };
  }

  // Se a janela havia sinalizado fechamento/unload, verifica se está dentro da janela curta de F5 (reload)
  if (session.unloadedAt !== null) {
    const elapsedSinceUnload = now - session.unloadedAt;
    if (elapsedSinceUnload > RELOAD_GRACE_MS) {
      session.revokedAt = now;
      session.revokeReason = "Janela encerrada anteriormente; novo login obrigatório.";
      return { valid: false, reason: session.revokeReason };
    }
    // Estava dentro do intervalo de reload (F5) -> restaura continuidade da janela aberta
    session.unloadedAt = null;
  }

  session.lastActivityAt = now;
  return { valid: true };
}

export function markSessionWindowUnloading(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (!session || session.revokedAt !== null) return;
  if (session.unloadedAt === null) {
    session.unloadedAt = Date.now();
  }
}

export function revokeSession(sessionId: string, reason = "Logout efetuado pelo usuário."): void {
  const session = sessions.get(sessionId);
  if (session) {
    session.revokedAt = Date.now();
    session.revokeReason = reason;
  }

  if (boundIo) {
    for (const [, socket] of boundIo.sockets.sockets) {
      if (socket.data?.sessionId === sessionId) {
        socket.emit("session_revoked", { reason });
        socket.disconnect(true);
      }
    }
  }
}

export function revokeAllUserSessions(
  userId: string,
  reason = "Acesso revogado ou credenciais atualizadas pelo administrador."
): void {
  const now = Date.now();
  userRevokedBefore.set(userId, now);
  userRevocationEpoch.set(userId, (userRevocationEpoch.get(userId) ?? 0) + 1);

  for (const [, session] of sessions) {
    if (session.userId === userId && session.revokedAt === null) {
      session.revokedAt = now;
      session.revokeReason = reason;
    }
  }

  if (boundIo) {
    boundIo.to(`user_${userId}`).emit("session_revoked", { reason });
    for (const [, socket] of boundIo.sockets.sockets) {
      if (socket.data?.user?.id === userId) {
        socket.disconnect(true);
      }
    }
  }
}

export function getSessionRecord(sessionId: string): ActiveSessionRecord | undefined {
  return sessions.get(sessionId);
}
