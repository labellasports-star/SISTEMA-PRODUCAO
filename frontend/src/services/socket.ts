import { io, Socket } from "socket.io-client";
import {
  getToken,
  getServerUrl,
  getCurrentLaunchId,
  onSessionTokenChanged,
  notifySessionUnauthorized,
} from "./api.js";

let socketInstance: Socket | null = null;
let boundToken: string | null = null;
const activeSectorRooms = new Set<string>();

export function disconnectSocket(): void {
  activeSectorRooms.clear();
  boundToken = null;
  if (socketInstance) {
    try {
      socketInstance.removeAllListeners();
      socketInstance.disconnect();
    } catch {
      // Ignorar
    }
    socketInstance = null;
  }
}

// Mantém o Socket.IO sempre sincronizado com a mesma sessão ativa da API (login, renovação transparente e logout)
onSessionTokenChanged((newToken) => {
  if (!newToken) {
    disconnectSocket();
    return;
  }

  if (socketInstance) {
    const tokenChanged = boundToken !== newToken;
    socketInstance.auth = {
      token: newToken,
      launchId: getCurrentLaunchId(),
    };
    boundToken = newToken;
    if (!socketInstance.connected) {
      socketInstance.connect();
    } else if (tokenChanged) {
      // Garante reinscrição nas salas ativas caso o token tenha sido renovado
      for (const code of activeSectorRooms) {
        socketInstance.emit("join_sector", code);
      }
    }
  }
});

export function getSocket(): Socket {
  const currentToken = getToken();

  // Se o usuário trocou de sessão no mesmo contexto, recria a conexão com o novo token
  if (socketInstance && currentToken && boundToken && boundToken !== currentToken) {
    try {
      socketInstance.removeAllListeners();
      socketInstance.disconnect();
    } catch {
      // Ignorar
    }
    socketInstance = null;
  }

  // Se o socket foi criado antes do login (sem token), atualiza credenciais e conecta agora
  if (socketInstance && currentToken && !boundToken) {
    socketInstance.auth = {
      token: currentToken,
      launchId: getCurrentLaunchId(),
    };
    boundToken = currentToken;
    if (!socketInstance.connected) {
      socketInstance.connect();
    }
  }

  if (!socketInstance) {
    const serverUrl = getServerUrl() || "/";
    boundToken = currentToken;
    socketInstance = io(serverUrl, {
      autoConnect: Boolean(currentToken),
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
      reconnectionDelayMax: 5000,
      auth: {
        token: currentToken,
        launchId: getCurrentLaunchId(),
      },
      transports: ["websocket", "polling"],
    });

    socketInstance.on("connect", () => {
      console.log(`[Socket.io] Conectado ao servidor industrial (ID: ${socketInstance?.id})`);
      // Reingressa automaticamente nas salas de setor após reconexões (ex.: desbloqueio do Windows)
      for (const code of activeSectorRooms) {
        socketInstance?.emit("join_sector", code);
      }
    });

    socketInstance.on("session_revoked", (payload?: { reason?: string }) => {
      console.warn("[Socket.io] Sessão revogada pelo servidor:", payload?.reason);
      notifySessionUnauthorized(
        payload?.reason || "Sua sessão foi encerrada ou seu acesso foi revogado."
      );
    });

    socketInstance.on("disconnect", (reason) => {
      console.warn(`[Socket.io] Desconectado: ${reason}`);
    });

    socketInstance.on("connect_error", (error) => {
      console.error("[Socket.io] Erro de conexão:", error.message);
      if (
        error.message &&
        error.message.includes("AUTHENTICATION_ERROR") &&
        (error.message.includes("revogad") ||
          error.message.includes("encerrada") ||
          error.message.includes("inativo"))
      ) {
        notifySessionUnauthorized("Sua sessão foi encerrada ou seu acesso foi revogado.");
      }
    });
  }

  return socketInstance;
}

export function joinSectorRoom(sectorCode: string): void {
  const cleanCode = (sectorCode || "").trim().toUpperCase();
  if (!cleanCode) return;
  activeSectorRooms.add(cleanCode);
  const socket = getSocket();
  if (socket.connected) {
    socket.emit("join_sector", cleanCode);
  } else if (getToken()) {
    socket.auth = {
      token: getToken(),
      launchId: getCurrentLaunchId(),
    };
    if (!socket.active) {
      socket.connect();
    }
  }
}
