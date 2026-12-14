const SERVER_URL_STORAGE_KEY = "pcp_server_url";
const LEGACY_LOCAL_TOKEN_KEY = "pcp_auth_token";
const SESSION_TOKEN_KEY = "pcp_session_auth_token";
const BOUND_LAUNCH_ID_KEY = "pcp_bound_launch_id";
const TOKEN_REFRESHED_AT_KEY = "pcp_token_refreshed_at";
const ACTIVE_TAB_SESSION_KEY = "pcp_active_tab";
const ACCEPTED_VERSION_STORAGE_KEY = "pcp_accepted_web_version";

export interface AppVersionManifest {
  system?: string;
  webVersion: string;
  webBaseVersion?: string;
  webBuildHash?: string;
  serverBuildHash?: string;
  systemRevision?: string;
  webBundleFile?: string | null;
  servedBundleFile?: string | null;
  enforceBundleMatch?: boolean;
  filesSynchronized?: boolean;
  releaseSource?: string;
  publishedCommit?: string | null;
  publishedShortCommit?: string | null;
  desktopVersion?: string;
  latestInstallerVersion?: string;
  manualDesktopUpgradeAvailable?: boolean;
  publishedAt?: string;
  timestamp?: string;
}

export interface MandatoryUpdateState {
  updateRequired: boolean;
  currentVersion: string;
  requiredVersion: string;
  publishedCommit?: string | null;
  publishedAt?: string;
  reason?: string;
  unreachable?: boolean;
  serverInfo?: AppVersionManifest;
}

type TokenChangeListener = (token: string | null) => void;
type UnauthorizedListener = (reason?: string) => void;
type UpdateRequiredListener = (info: MandatoryUpdateState) => void;

const tokenListeners = new Set<TokenChangeListener>();
const unauthorizedListeners = new Set<UnauthorizedListener>();
const updateRequiredListeners = new Set<UpdateRequiredListener>();
let activeRefreshPromise: Promise<any | null> | null = null;
let unloadBeaconRegistered = false;
let bootServerWebVersion: string | null = null;

export function detectRunningWebBundle(): string | null {
  if (typeof document === "undefined") return null;
  try {
    const scripts = Array.from(document.querySelectorAll('script[type="module"][src]'));
    for (const s of scripts) {
      const src = s.getAttribute("src") || "";
      const match = src.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
      if (match) return match[1];
    }
  } catch {
    // Ignorar
  }
  return null;
}

function getStoredAcceptedWebVersion(): string | null {
  try {
    const v = localStorage.getItem(ACCEPTED_VERSION_STORAGE_KEY);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

function setStoredAcceptedWebVersion(version: string): void {
  try {
    localStorage.setItem(ACCEPTED_VERSION_STORAGE_KEY, version);
  } catch {
    // Ignorar
  }
}

function getUrlVersionParam(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const v = new URLSearchParams(window.location.search).get("v");
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

function generateRandomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Inicializa o vínculo de sessão por abertura (Login por Abertura):
 * 1. Remove qualquer token legado em localStorage para impedir persistência entre fechamentos/reboots.
 * 2. Vincula a sessão ao identificador único da abertura (?launch=...), invalidando qualquer estado
 *    anterior caso uma nova abertura ocorra ou o navegador tente restaurar dados antigos.
 * 3. Preserva pcp_server_url e preferências da estação em localStorage.
 */
function initializeLaunchBoundContext(): string {
  try {
    localStorage.removeItem(LEGACY_LOCAL_TOKEN_KEY);
  } catch {
    // Ignorar caso storage esteja restrito
  }

  let urlLaunchId: string | null = null;
  let urlServerHint: string | null = null;
  if (typeof window !== "undefined") {
    try {
      const params = new URLSearchParams(window.location.search);
      urlLaunchId = params.get("launch");
      urlServerHint = params.get("srv");
    } catch {
      // Ignorar URL inválida
    }
  }

  if (urlServerHint && urlServerHint.trim()) {
    try {
      if (!localStorage.getItem(SERVER_URL_STORAGE_KEY)) {
        setServerUrl(urlServerHint);
      }
    } catch {
      // Ignorar
    }
  }

  try {
    const existingLaunchId = sessionStorage.getItem(BOUND_LAUNCH_ID_KEY);
    if (urlLaunchId && urlLaunchId.trim()) {
      const cleanLaunch = urlLaunchId.trim();
      if (existingLaunchId !== cleanLaunch) {
        // Nova abertura detectada (ou tentativa de restaurar contexto diferente): limpa autenticação anterior
        sessionStorage.removeItem(SESSION_TOKEN_KEY);
        sessionStorage.removeItem(LEGACY_LOCAL_TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_REFRESHED_AT_KEY);
        sessionStorage.removeItem(ACTIVE_TAB_SESSION_KEY);
        sessionStorage.setItem(BOUND_LAUNCH_ID_KEY, cleanLaunch);
      }
      return cleanLaunch;
    }

    if (existingLaunchId && existingLaunchId.trim()) {
      return existingLaunchId.trim();
    }

    const freshBrowserLaunch = `web_${generateRandomId()}`;
    sessionStorage.setItem(BOUND_LAUNCH_ID_KEY, freshBrowserLaunch);
    return freshBrowserLaunch;
  } catch {
    return `mem_${generateRandomId()}`;
  }
}

const CURRENT_LAUNCH_ID = initializeLaunchBoundContext();

function ensureWindowUnloadBeacon(): void {
  if (unloadBeaconRegistered || typeof window === "undefined") return;
  unloadBeaconRegistered = true;

  window.addEventListener("pagehide", () => {
    try {
      const token = getToken();
      if (!token) return;
      const endpoint = `${getEffectiveApiUrl()}/auth/window-unload`;
      const payload = JSON.stringify({ token, launchId: CURRENT_LAUNCH_ID });
      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        const blob = new Blob([payload], { type: "text/plain;charset=UTF-8" });
        navigator.sendBeacon(endpoint, blob);
      } else {
        fetch(endpoint, {
          method: "POST",
          body: payload,
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // Silencioso durante encerramento da janela
    }
  });
}

ensureWindowUnloadBeacon();

export function getCurrentLaunchId(): string {
  return CURRENT_LAUNCH_ID;
}

export function onSessionTokenChanged(listener: TokenChangeListener): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}

export function onSessionUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

export function onUpdateRequired(listener: UpdateRequiredListener): () => void {
  updateRequiredListeners.add(listener);
  return () => updateRequiredListeners.delete(listener);
}

export function notifyUpdateRequired(info: MandatoryUpdateState): void {
  for (const listener of updateRequiredListeners) {
    try {
      listener(info);
    } catch {
      // Ignorar erro em listener
    }
  }
}

export async function fetchServerAppVersion(): Promise<AppVersionManifest | null> {
  try {
    const apiBase = getEffectiveApiUrl();
    const res = await fetch(`${apiBase}/app-version?_t=${Date.now()}`, {
      method: "GET",
      cache: "no-store",
      headers: {
        "Cache-Control": "no-cache, no-store",
        Pragma: "no-cache",
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.webVersion) return null;
    return data as AppVersionManifest;
  } catch {
    return null;
  }
}

export async function checkMandatoryUpdate(): Promise<MandatoryUpdateState> {
  const serverInfo = await fetchServerAppVersion();
  if (!serverInfo) {
    return {
      updateRequired: false,
      currentVersion: bootServerWebVersion || getStoredAcceptedWebVersion() || "",
      requiredVersion: "",
      unreachable: true,
    };
  }

  const runningBundle = detectRunningWebBundle();
  const urlVersion = getUrlVersionParam();
  const storedAccepted = getStoredAcceptedWebVersion();

  const shouldEnforceBundle = serverInfo.enforceBundleMatch !== false;
  const bundleMismatch = Boolean(
    shouldEnforceBundle &&
      runningBundle &&
      serverInfo.webBundleFile &&
      runningBundle !== serverInfo.webBundleFile
  );
  const bootMismatch = Boolean(
    bootServerWebVersion &&
      bootServerWebVersion.toLowerCase() !== serverInfo.webVersion.toLowerCase()
  );

  // Se a URL já traz ?v=<versão atual do servidor> (vinda do Launcher Windows ou de um clique em Atualizar)
  // e o bundle carregado coincide com o publicado, sincroniza e libera sem pedir atualização duplicada.
  if (
    !bundleMismatch &&
    !bootMismatch &&
    urlVersion &&
    urlVersion.toLowerCase() === serverInfo.webVersion.toLowerCase()
  ) {
    bootServerWebVersion = serverInfo.webVersion;
    setStoredAcceptedWebVersion(serverInfo.webVersion);
    return {
      updateRequired: false,
      currentVersion: serverInfo.webVersion,
      requiredVersion: serverInfo.webVersion,
      serverInfo,
    };
  }

  const storedMismatch = Boolean(
    storedAccepted && storedAccepted.toLowerCase() !== serverInfo.webVersion.toLowerCase()
  );

  if (bundleMismatch || bootMismatch || storedMismatch) {
    return {
      updateRequired: true,
      currentVersion:
        storedAccepted || bootServerWebVersion || runningBundle || "versão anterior",
      requiredVersion: serverInfo.webVersion,
      publishedCommit: serverInfo.publishedShortCommit || serverInfo.publishedCommit || null,
      publishedAt: serverInfo.publishedAt,
      reason:
        "Uma nova versão oficial foi publicada no servidor central do PCP Industrial. Salve o que estiver aberto antes de atualizar.",
      serverInfo,
    };
  }

  // Primeiro acesso limpo com o bundle mais recente publicado
  bootServerWebVersion = serverInfo.webVersion;
  setStoredAcceptedWebVersion(serverInfo.webVersion);

  return {
    updateRequired: false,
    currentVersion: serverInfo.webVersion,
    requiredVersion: serverInfo.webVersion,
    serverInfo,
  };
}

export async function applyMandatoryWebUpdate(targetVersion: string): Promise<void> {
  try {
    if (typeof window !== "undefined" && "caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k).catch(() => false)));
    }
  } catch {
    // Ignorar falha ao limpar Cache Storage
  }

  if (targetVersion && targetVersion.trim()) {
    setStoredAcceptedWebVersion(targetVersion.trim());
  }

  if (typeof window !== "undefined") {
    try {
      const nextUrl = new URL(window.location.href);
      if (targetVersion && targetVersion.trim()) {
        nextUrl.searchParams.set("v", targetVersion.trim());
      }
      nextUrl.searchParams.set("_upd", String(Date.now()));
      window.location.replace(nextUrl.toString());
    } catch {
      window.location.reload();
    }
  }
}

export function notifySessionUnauthorized(reason?: string): void {
  removeToken();
  for (const listener of unauthorizedListeners) {
    try {
      listener(reason);
    } catch {
      // Ignorar erro em listener
    }
  }
}

export function getSavedActiveTab(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_TAB_SESSION_KEY);
  } catch {
    return null;
  }
}

export function setSavedActiveTab(tab: string): void {
  try {
    sessionStorage.setItem(ACTIVE_TAB_SESSION_KEY, tab);
  } catch {
    // Ignorar
  }
}

export function getServerUrl(): string {
  try {
    const custom = localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (custom && custom.trim()) {
      return custom.trim().replace(/\/+$/, "");
    }
  } catch {
    // Ignorar
  }
  return "";
}

export function setServerUrl(url: string): void {
  try {
    if (!url || !url.trim()) {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    } else {
      let clean = url.trim().replace(/\/+$/, "");
      if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
        clean = `http://${clean}`;
      }
      localStorage.setItem(SERVER_URL_STORAGE_KEY, clean);
    }
  } catch {
    // Ignorar
  }
}

export function getEffectiveApiUrl(): string {
  const server = getServerUrl();
  return server ? `${server}/api` : "/api";
}

export function getToken(): string | null {
  try {
    // Garante que nenhum resquício em localStorage seja usado
    localStorage.removeItem(LEGACY_LOCAL_TOKEN_KEY);
    const bound = sessionStorage.getItem(BOUND_LAUNCH_ID_KEY);
    if (bound !== CURRENT_LAUNCH_ID) {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
      return null;
    }
    return sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.removeItem(LEGACY_LOCAL_TOKEN_KEY);
    sessionStorage.setItem(BOUND_LAUNCH_ID_KEY, CURRENT_LAUNCH_ID);
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    sessionStorage.setItem(TOKEN_REFRESHED_AT_KEY, String(Date.now()));
  } catch {
    // Ignorar
  }
  for (const listener of tokenListeners) {
    try {
      listener(token);
    } catch {
      // Ignorar
    }
  }
}

export function removeToken(): void {
  try {
    localStorage.removeItem(LEGACY_LOCAL_TOKEN_KEY);
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
    sessionStorage.removeItem(LEGACY_LOCAL_TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_REFRESHED_AT_KEY);
    sessionStorage.removeItem(ACTIVE_TAB_SESSION_KEY);
  } catch {
    // Ignorar
  }
  for (const listener of tokenListeners) {
    try {
      listener(null);
    } catch {
      // Ignorar
    }
  }
}

function decodeJwtExpMs(token: string): number | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(base64);
    const payload = JSON.parse(json);
    if (typeof payload.exp === "number") {
      return payload.exp * 1000;
    }
  } catch {
    // Ignorar falha de decode
  }
  return null;
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-PCP-Launch-Id": CURRENT_LAUNCH_ID,
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const apiBase = getEffectiveApiUrl();
  const response = await fetch(`${apiBase}${endpoint}`, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (response.status === 426 || data?.code === "UPDATE_REQUIRED") {
      notifyUpdateRequired({
        updateRequired: true,
        currentVersion:
          data.currentWebVersion ||
          bootServerWebVersion ||
          getStoredAcceptedWebVersion() ||
          "versão anterior",
        requiredVersion: data.requiredWebVersion || "nova versão",
        publishedAt: data.publishedAt,
        reason:
          data.error ||
          "Uma nova alteração do PCP Industrial foi publicada. Atualize o sistema agora para conseguir entrar.",
      });
      const err: any = new Error(
        data.error || "Atualização obrigatória necessária para acessar o sistema."
      );
      err.code = "UPDATE_REQUIRED";
      throw err;
    }
    if (response.status === 401 && endpoint !== "/auth/login") {
      notifySessionUnauthorized(data.error || "Sua sessão expirou ou foi encerrada. Faça login novamente.");
    }
    throw new Error(data.error || `Erro HTTP ${response.status}`);
  }

  return data as T;
}

export const api = {
  // Generic HTTP helpers
  get: <T = any>(endpoint: string) => request<T>(endpoint),
  post: <T = any>(endpoint: string, data?: any) =>
    request<T>(endpoint, {
      method: "POST",
      body: data !== undefined ? JSON.stringify(data) : undefined,
    }),
  put: <T = any>(endpoint: string, data?: any) =>
    request<T>(endpoint, {
      method: "PUT",
      body: data !== undefined ? JSON.stringify(data) : undefined,
    }),
  patch: <T = any>(endpoint: string, data?: any) =>
    request<T>(endpoint, {
      method: "PATCH",
      body: data !== undefined ? JSON.stringify(data) : undefined,
    }),
  delete: <T = any>(endpoint: string) =>
    request<T>(endpoint, {
      method: "DELETE",
    }),

  // Auth & Ciclo de Sessão por Abertura
  login: (credentials: { email: string; password: string }) => {
    const versionHeaders: Record<string, string> = {};
    const effectiveClientVersion = bootServerWebVersion || getStoredAcceptedWebVersion();
    const runningBundle = detectRunningWebBundle();
    if (effectiveClientVersion) {
      versionHeaders["X-PCP-Web-Version"] = effectiveClientVersion;
    }
    if (runningBundle) {
      versionHeaders["X-PCP-Web-Bundle"] = runningBundle;
    }
    return request<{ token: string; sessionId?: string; launchId?: string | null; user: any }>(
      "/auth/login",
      {
        method: "POST",
        headers: versionHeaders,
        body: JSON.stringify({
          ...credentials,
          launchId: CURRENT_LAUNCH_ID,
        }),
      }
    );
  },
  getMe: () => request<{ user: any; sessionId?: string; launchId?: string | null }>("/auth/me"),
  logout: async () => {
    const currentToken = getToken();
    removeToken();
    if (!currentToken) return;
    try {
      await fetch(`${getEffectiveApiUrl()}/auth/logout`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${currentToken}`,
          "X-PCP-Launch-Id": CURRENT_LAUNCH_ID,
        },
        body: JSON.stringify({ token: currentToken }),
      });
    } catch {
      // Mesmo offline, a sessão local já foi removida
    }
  },
  refreshSessionIfNeeded: async (force = false): Promise<any | null> => {
    const currentToken = getToken();
    if (!currentToken) return null;

    if (!force) {
      let lastRefreshed = 0;
      try {
        lastRefreshed = Number(sessionStorage.getItem(TOKEN_REFRESHED_AT_KEY) || "0");
      } catch {
        lastRefreshed = 0;
      }
      const now = Date.now();
      const expMs = decodeJwtExpMs(currentToken);
      const needsByTime = now - lastRefreshed >= 10 * 60 * 1000; // a cada 10 min de uso ativo
      const needsByExp = expMs !== null && expMs - now <= 2 * 60 * 60 * 1000; // < 2h restantes
      if (!needsByTime && !needsByExp) {
        return null;
      }
    }

    if (activeRefreshPromise) {
      return activeRefreshPromise;
    }

    activeRefreshPromise = (async () => {
      try {
        const res = await request<{ token: string; user: any }>("/auth/refresh", {
          method: "POST",
        });
        if (res?.token) {
          setToken(res.token);
        }
        return res?.user || null;
      } catch {
        // Se foi 401 (revogação/logout), request() já disparou notifySessionUnauthorized.
        // Se foi falha transitória de rede, preserva a sessão local até reconectar.
        return null;
      } finally {
        activeRefreshPromise = null;
      }
    })();

    return activeRefreshPromise;
  },
  verifyPin: (pin: string) =>
    request<{ success: boolean; message: string }>("/auth/verify-pin", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  setPin: (pin: string) =>
    request<{ success: boolean; message: string }>("/auth/set-pin", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),

  // Sectors
  getSectors: () => request<any[]>("/sectors"),
  getSectorOperators: (sectorId: string) => request<any[]>(`/sectors/${sectorId}/operators`),

  // Users
  getUsers: () => request<any[]>("/users"),
  createUser: (userData: any) =>
    request<any>("/users", {
      method: "POST",
      body: JSON.stringify(userData),
    }),
  updateUser: (id: string, userData: any) =>
    request<any>(`/users/${id}`, {
      method: "PUT",
      body: JSON.stringify(userData),
    }),
  deleteUser: (id: string) =>
    request<{ success: boolean; message: string; deletedUser?: any }>(`/users/${id}`, {
      method: "DELETE",
    }),

  // Sewing (Adicionar/Editar/Remover exclusivo ADMIN)
  getSewingPartners: (includeInactive = false) =>
    request<any[]>(`/sewing-partners${includeInactive ? "?includeInactive=true" : ""}`),
  createSewingPartner: (partnerData: any) =>
    request<any>("/sewing-partners", {
      method: "POST",
      body: JSON.stringify(partnerData),
    }),
  updateSewingPartner: (id: string, partnerData: any) =>
    request<any>(`/sewing-partners/${id}`, {
      method: "PUT",
      body: JSON.stringify(partnerData),
    }),
  deleteSewingPartner: (id: string) =>
    request<{ success: boolean; deleted: boolean; deactivated: boolean; id: string; message: string }>(
      `/sewing-partners/${id}`,
      {
        method: "DELETE",
      }
    ),

  // Administração de Ordens de Produção (Exclusivo ADMIN)
  updateProductionOrder: (opId: string, data: any) =>
    request<any>(`/production-orders/${opId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteProductionOrder: (opId: string, reason?: string) =>
    request<{
      success: boolean;
      permanentlyDeleted: boolean;
      opId: string;
      opNumber: string;
      message: string;
    }>(`/production-orders/${opId}`, {
      method: "DELETE",
      body: JSON.stringify({ reason: reason || undefined }),
    }),

  // Audit Logs
  getAuditLogs: (limit = 100) => request<any[]>(`/audit-logs?limit=${limit}`),

  // System Health
  checkHealth: () => request<any>("/health"),

  // --- ETAPA 2: MÓDULO COMERCIAL, DESIGN E SAC ---
  getCustomers: (search = "") => request<any[]>(`/customers?search=${encodeURIComponent(search)}`),
  createCustomer: (customerData: any) =>
    request<any>("/customers", {
      method: "POST",
      body: JSON.stringify(customerData),
    }),

  // Quotations & Kanban
  getQuotations: (status = "", search = "") =>
    request<any[]>(`/quotations?status=${encodeURIComponent(status)}&search=${encodeURIComponent(search)}`),
  getQuotationDetails: (id: string) => request<any>(`/quotations/${id}`),
  createQuotation: (quotationData: any) =>
    request<any>("/quotations", {
      method: "POST",
      body: JSON.stringify(quotationData),
    }),
  updateQuotation: (id: string, quotationData: any) =>
    request<any>(`/quotations/${id}`, {
      method: "PUT",
      body: JSON.stringify(quotationData),
    }),
  updateQuotationStatus: (id: string, data: { status: string; notes?: string; rejectionReason?: string }) =>
    request<any>(`/quotations/${id}/status`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  attachQuotationFile: (id: string, fileData: { fileName: string; fileType: string; fileUrl: string; fileSize?: number; originalName?: string }) =>
    request<any>(`/quotations/${id}/attachments`, {
      method: "POST",
      body: JSON.stringify(fileData),
    }),
  deleteQuotationAttachment: (id: string, attachmentId: string) =>
    request<any>(`/quotations/${id}/attachments/${attachmentId}`, {
      method: "DELETE",
    }),
  acceptAndRequestArt: (
    id: string,
    data: {
      desiredDeadline: string;
      acceptedBy?: string;
      notes?: string;
      requestArt?: boolean;
      managerPin?: string;
      managerId?: string;
    }
  ) =>
    request<any>(`/quotations/${id}/accept-and-request-art`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getProductionGroups: (id: string) => request<any>(`/quotations/${id}/production-groups`),
  saveProductionGroups: (
    id: string,
    data: { groups: any[]; notes?: string; managerPin?: string; managerId?: string }
  ) =>
    request<any>(`/quotations/${id}/production-groups`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  updateQuotationPaymentStatus: (
    id: string,
    data: { confirmDeposit?: boolean; confirmRemainingPayment?: boolean; depositAmount?: number }
  ) =>
    request<any>(`/quotations/${id}/payment-status`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Design
  getDesignQueue: () => request<any[]>("/design/queue"),
  claimDesign: (quotationId: string) =>
    request<any>(`/design/${quotationId}/claim`, {
      method: "POST",
    }),
  submitArtworkVersion: (quotationId: string, versionData: { previewUrl: string; vectorUrl?: string; changeNotes?: string }) =>
    request<any>(`/design/${quotationId}/versions`, {
      method: "POST",
      body: JSON.stringify(versionData),
    }),
  getQuotationArtworks: (quotationId: string) =>
    request<any[]>(`/design/${quotationId}/artworks`),
  createQuotationArtwork: (
    quotationId: string,
    data: {
      code?: string;
      name: string;
      colorHint?: string;
      notes?: string;
      changeNotes?: string;
      files: Array<{
        fileRole: "PREVIEW" | "PRODUCTION" | "DETAIL";
        viewLabel?: string;
        fileName: string;
        originalName?: string;
        fileExtension?: string;
        fileSize?: number;
        fileUrl: string;
      }>;
      sendForApproval?: boolean;
    }
  ) =>
    request<any>(`/design/${quotationId}/artworks`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  addQuotationArtworkVersion: (
    quotationId: string,
    artworkId: string,
    data: {
      changeNotes?: string;
      files: Array<{
        fileRole: "PREVIEW" | "PRODUCTION" | "DETAIL";
        viewLabel?: string;
        fileName: string;
        originalName?: string;
        fileExtension?: string;
        fileSize?: number;
        fileUrl: string;
      }>;
      sendForApproval?: boolean;
    }
  ) =>
    request<any>(`/design/${quotationId}/artworks/${artworkId}/versions`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  deleteQuotationArtwork: (quotationId: string, artworkId: string) =>
    request<any>(`/design/${quotationId}/artworks/${artworkId}`, {
      method: "DELETE",
    }),
  submitArtworksForApproval: (quotationId: string, notes?: string) =>
    request<any>(`/design/${quotationId}/submit-for-approval`, {
      method: "POST",
      body: JSON.stringify({ notes }),
    }),

  // Uploads Seguros com FormData e suporte a progresso
  uploadReferenceFileWithProgress: (
    file: File,
    onProgress?: (progressPercent: number) => void
  ): Promise<any> => {
    return new Promise((resolve, reject) => {
      const token = getToken();
      const formData = new FormData();
      formData.append("file", file);

      const xhr = new XMLHttpRequest();
      const apiBase = getEffectiveApiUrl();
      xhr.open("POST", `${apiBase}/files/upload/references`);
      xhr.setRequestHeader("X-PCP-Launch-Id", CURRENT_LAUNCH_ID);

      if (token) {
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      }

      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded / event.total) * 100);
            onProgress(percent);
          }
        };
      }

      xhr.onload = () => {
        try {
          const response = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(response);
          } else {
            if (xhr.status === 401) {
              notifySessionUnauthorized(response.error);
            }
            reject(new Error(response.error || `Erro ${xhr.status} no upload.`));
          }
        } catch {
          reject(new Error("Resposta inválida do servidor durante upload."));
        }
      };

      xhr.onerror = () => {
        reject(new Error("Erro de conexão ao enviar arquivo. Verifique sua rede."));
      };

      xhr.send(formData);
    });
  },

  uploadReferenceFile: async (file: File) => {
    const token = getToken();
    const formData = new FormData();
    formData.append("file", file);
    const apiBase = getEffectiveApiUrl();
    const headers: Record<string, string> = { "X-PCP-Launch-Id": CURRENT_LAUNCH_ID };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}/files/upload/reference`, {
      method: "POST",
      headers,
      body: formData,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) notifySessionUnauthorized(data.error);
    if (!response.ok) throw new Error(data.error || "Falha no upload do arquivo de referência.");
    return data;
  },

  uploadArtworkFileWithProgress: (
    file: File,
    onProgress?: (progressPercent: number) => void
  ): Promise<any> => {
    return new Promise((resolve, reject) => {
      const token = getToken();
      const formData = new FormData();
      formData.append("file", file);

      const xhr = new XMLHttpRequest();
      const apiBase = getEffectiveApiUrl();
      xhr.open("POST", `${apiBase}/files/upload/artwork`);
      xhr.setRequestHeader("X-PCP-Launch-Id", CURRENT_LAUNCH_ID);

      if (token) {
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      }

      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded / event.total) * 100);
            onProgress(percent);
          }
        };
      }

      xhr.onload = () => {
        try {
          const response = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(response);
          } else {
            if (xhr.status === 401) {
              notifySessionUnauthorized(response.error);
            }
            reject(new Error(response.error || `Erro ${xhr.status} no upload da arte.`));
          }
        } catch {
          reject(new Error("Resposta inválida do servidor durante upload de arte."));
        }
      };

      xhr.onerror = () => {
        reject(new Error("Erro de conexão ao enviar arquivo de arte. Verifique sua rede."));
      };

      xhr.send(formData);
    });
  },

  uploadArtworkFile: async (file: File) => {
    const token = getToken();
    const formData = new FormData();
    formData.append("file", file);
    const apiBase = getEffectiveApiUrl();
    const headers: Record<string, string> = { "X-PCP-Launch-Id": CURRENT_LAUNCH_ID };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}/files/upload/artwork`, {
      method: "POST",
      headers,
      body: formData,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) notifySessionUnauthorized(data.error);
    if (!response.ok) throw new Error(data.error || "Falha no upload do arquivo de arte.");
    return data;
  },

  // Client Approval (suporta fluxo legado e aprovação multi-arte lado a lado com versão exata)
  submitClientApproval: (
    quotationId: string,
    data: {
      decision?: "APPROVED" | "REVISION_REQUESTED";
      approvedByPerson?: string;
      feedbackNotes: string;
      approvedArtworks?: Array<{ artworkId: string; versionId?: string; notes?: string }>;
      revisionArtworks?: Array<{ artworkId: string; notes: string }>;
    }
  ) =>
    request<any>(`/quotations/${quotationId}/client-approval`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Conversion to OP
  convertToOp: (
    quotationId: string,
    data: {
      promisedDeliveryDate: string;
      finalNegotiatedAmount?: number;
      discountAmount?: number;
      depositAmount?: number;
      confirmDeposit?: boolean;
      technicalNotes?: string;
    }
  ) =>
    request<any>(`/quotations/${quotationId}/convert-to-op`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // SAC Interno
  getSacQueue: () => request<any[]>("/sac/queue"),
  approveSacOp: (opId: string, data: { pin: string; notes?: string }) =>
    request<any>(`/sac/${opId}/approve`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  rejectSacOp: (opId: string, data: { pin: string; reason: string }) =>
    request<any>(`/sac/${opId}/reject`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  resubmitToSac: (opId: string, data: { correctionNotes: string }) =>
    request<any>(`/sac/${opId}/resubmit`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // --- ETAPA 3: FLUXO INDUSTRIAL DE PRODUÇÃO (SETORES 05 A 10) ---
  getProductionQueue: (sectorCode: string) =>
    request<{
      sector: any;
      totalBatches: number;
      waitingCount: number;
      inProgressCount: number;
      completedCount: number;
      reworkCount: number;
      batches: any[];
    }>(`/production/queue/${encodeURIComponent(sectorCode)}`),

  startProductionBatch: (batchId: string, data?: { pin?: string; notes?: string } | string) => {
    const payload = typeof data === "string" ? { notes: data } : data || {};
    return request<any>(`/production/batches/${batchId}/start`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  attachDiagramFile: (
    batchId: string,
    data: { fileName: string; fileUrl: string; fileVersion?: number; notes?: string }
  ) =>
    request<any>(`/production/batches/${batchId}/attach-diagram`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  completeAndForwardBatch: (batchId: string, data: any) =>
    request<any>(`/production/batches/${batchId}/complete-and-forward`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  returnProductionBatch: (
    batchId: string,
    data: { pin: string; targetSectorCode: string; reason: string }
  ) =>
    request<any>(`/production/batches/${batchId}/return`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  getBatchHistory: (batchId: string) =>
    request<any>(`/production/batches/${batchId}/history`),

  splitProductionBatch: (
    batchId: string,
    data: {
      splitQuantity: number;
      pin?: string;
      notes?: string;
      allocations?: Array<{ quotationItemId: string; quantity: number }>;
    }
  ) =>
    request<any>(`/batches/${batchId}/split`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Ficha Universal do Pedido (Acesso Multi-Setorial 01 a 14)
  getUniversalSheetByOrder: (opId: string) =>
    request<any>(`/universal-sheet/orders/${encodeURIComponent(opId)}`),

  getUniversalSheetByBatch: (batchId: string) =>
    request<any>(`/universal-sheet/by-batch/${encodeURIComponent(batchId)}`),

  getUniversalSheetByQuotation: (quotationId: string) =>
    request<any>(`/universal-sheet/quotations/${encodeURIComponent(quotationId)}`),

  adminEditProductionOrder: (opId: string, data: any) =>
    request<any>(`/universal-sheet/orders/${encodeURIComponent(opId)}/admin-edit`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  getDispatchManifest: (idOrNumber: string) =>
    request<any>(`/production/dispatch/manifests/${encodeURIComponent(idOrNumber)}`),

  getDispatchReport: (params?: { sewingPartnerId?: string; closingId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.sewingPartnerId) qs.set("sewingPartnerId", params.sewingPartnerId);
    if (params?.closingId) qs.set("closingId", params.closingId);
    const qStr = qs.toString();
    return request<{
      activePeriodStart: string | null;
      viewingClosing: any | null;
      items: any[];
      closedReports: any[];
    }>(`/production/dispatch/report${qStr ? `?${qStr}` : ""}`);
  },

  closeDispatchReport: (notes?: string) =>
    request<{ message: string; closing: any; activePeriodStart: string }>("/production/dispatch/report/close", {
      method: "POST",
      body: JSON.stringify({ notes }),
    }),

  downloadDispatchXlsx: async (sewingPartnerId?: string, closingId?: string) => {
    const token = getToken();
    const apiBase = getEffectiveApiUrl();
    const qsParams = new URLSearchParams();
    if (sewingPartnerId) qsParams.set("sewingPartnerId", sewingPartnerId);
    if (closingId) qsParams.set("closingId", closingId);
    const qs = qsParams.toString() ? `?${qsParams.toString()}` : "";
    const headers: Record<string, string> = { "X-PCP-Launch-Id": CURRENT_LAUNCH_ID };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}/production/dispatch/export-xlsx${qs}`, {
      method: "GET",
      headers,
    });
    if (response.status === 401) {
      notifySessionUnauthorized("Sessão expirada.");
      throw new Error("Sessão expirada.");
    }
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || "Falha ao exportar planilha de oficinas.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `oficinas-envios-devolucoes-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },

  getDeliveredOrdersReport: (closingId?: string) => {
    const qs = closingId ? `?closingId=${encodeURIComponent(closingId)}` : "";
    return request<{
      items: any[];
      includeValues: boolean;
      activePeriodStart: string | null;
      viewingClosing: any | null;
      closedReports: any[];
    }>(`/production/expedicao/delivered-orders${qs}`);
  },

  closeDeliveredOrdersReport: (notes?: string) =>
    request<{ message: string; closing: any; activePeriodStart: string }>("/production/expedicao/delivered-orders/close", {
      method: "POST",
      body: JSON.stringify({ notes }),
    }),

  downloadDeliveredOrdersXlsx: async (closingId?: string) => {
    const token = getToken();
    const apiBase = getEffectiveApiUrl();
    const qs = closingId ? `?closingId=${encodeURIComponent(closingId)}` : "";
    const headers: Record<string, string> = { "X-PCP-Launch-Id": CURRENT_LAUNCH_ID };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}/production/expedicao/delivered-export-xlsx${qs}`, {
      method: "GET",
      headers,
    });
    if (response.status === 401) {
      notifySessionUnauthorized("Sessão expirada.");
      throw new Error("Sessão expirada.");
    }
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || "Falha ao exportar planilha de pedidos entregues.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pedidos-entregues-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },

  // Preferência de Tema por conta de usuário (DARK | LIGHT)
  updateThemePreference: (themePreference: "DARK" | "LIGHT") =>
    request<{ success: boolean; themePreference: "DARK" | "LIGHT"; user: any }>("/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ themePreference }),
    }),

  // Meu Perfil (foto de perfil, senha de login e PIN de assinatura da própria conta)
  getProfile: () => request<{ user: any }>("/auth/profile"),

  uploadProfileAvatar: async (file: File) => {
    const token = getToken();
    const formData = new FormData();
    formData.append("file", file);
    const apiBase = getEffectiveApiUrl();
    const headers: Record<string, string> = { "X-PCP-Launch-Id": CURRENT_LAUNCH_ID };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}/auth/profile/avatar`, {
      method: "POST",
      headers,
      body: formData,
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) notifySessionUnauthorized(data.error);
    if (!response.ok) throw new Error(data.error || "Falha ao atualizar foto de perfil.");
    return data as { success: boolean; message: string; avatarUrl: string; user: any };
  },

  removeProfileAvatar: () =>
    request<{ success: boolean; message: string; avatarUrl: null; user: any }>("/auth/profile/avatar", {
      method: "DELETE",
    }),

  changeOwnPassword: (data: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    request<{ success: boolean; message: string }>("/auth/profile/password", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  updateOwnPin: (data: { currentPassword: string; pin: string; confirmPin: string }) =>
    request<{ success: boolean; message: string; user: any }>("/auth/profile/pin", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // Resolver lote por ID, batchNumber atual/antigo ou QR code antigo
  resolveBatchByCode: (identifier: string) =>
    request<any>(`/batches/resolve/${encodeURIComponent(identifier)}`),

  // Ficha de Impressão Completa da Ordem de Produção (validada no backend)
  getOpPrintSheet: (
    opId: string,
    options?: { includeValue?: boolean; batchId?: string | null }
  ) => {
    const qs = new URLSearchParams();
    if (options?.includeValue !== undefined) {
      qs.set("includeValue", options.includeValue ? "true" : "false");
    }
    if (options?.batchId) {
      qs.set("batchId", options.batchId);
    }
    const query = qs.toString();
    return request<any>(
      `/universal-sheet/orders/${encodeURIComponent(opId)}/print${query ? `?${query}` : ""}`
    );
  },

  getOpPrintSheetByQuotation: (
    quotationId: string,
    options?: { includeValue?: boolean; batchId?: string | null }
  ) => {
    const qs = new URLSearchParams();
    if (options?.includeValue !== undefined) {
      qs.set("includeValue", options.includeValue ? "true" : "false");
    }
    if (options?.batchId) {
      qs.set("batchId", options.batchId);
    }
    const query = qs.toString();
    return request<any>(
      `/universal-sheet/quotations/${encodeURIComponent(quotationId)}/print${query ? `?${query}` : ""}`
    );
  },

  // Dashboard & Riscos (Administrador Geral e Gestor)
  getDashboardOverview: (period: "days" | "weeks" | "months" | "years" = "days") =>
    request<any>(`/dashboard/overview?period=${encodeURIComponent(period)}`),

  // Fluxo de Trabalho e Rastreio Geral (Somente Consulta — Administradores e todos os Gestores)
  getWorkflowTracking: (params?: { search?: string; sectorCode?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set("search", params.search.trim());
    if (params?.sectorCode && params.sectorCode !== "ALL") qs.set("sectorCode", params.sectorCode);
    if (params?.status && params.status !== "ALL") qs.set("status", params.status);
    const query = qs.toString();
    return request<any>(`/dashboard/tracking${query ? `?${query}` : ""}`);
  },

  // Catálogo Oficial Labella Sports & Orçamentos Inteligentes
  getCatalogCategories: () =>
    request<any>("/catalog/categories").then((res: any) =>
      Array.isArray(res) ? res : res?.categories || []
    ),
  getCatalogProducts: (categoryId?: string, search?: string) => {
    const params = new URLSearchParams();
    if (categoryId) params.append("categoryId", categoryId);
    if (search) params.append("search", search);
    const qs = params.toString();
    return request<any>(`/catalog/products${qs ? `?${qs}` : ""}`).then((res: any) =>
      Array.isArray(res) ? res : res?.products || []
    );
  },
  getCatalogProduct: (id: string) =>
    request<any>(`/catalog/products/${encodeURIComponent(id)}`).then((res: any) =>
      res?.product || res
    ),
  getAdminCatalogProducts: (filters?: {
    categoryId?: string;
    search?: string;
    status?: "all" | "active" | "inactive";
  }) => {
    const params = new URLSearchParams();
    if (filters?.categoryId) params.append("categoryId", filters.categoryId);
    if (filters?.search) params.append("search", filters.search);
    if (filters?.status && filters.status !== "all") params.append("status", filters.status);
    const qs = params.toString();
    return request<{ products: any[]; summary: { total: number; active: number; inactive: number } }>(
      `/catalog/admin/products${qs ? `?${qs}` : ""}`
    );
  },
  createCatalogProduct: (data: {
    categoryId: string;
    code: string;
    name: string;
    description?: string | null;
    minQuantity?: number;
    basePrice: number | string;
    imageUrl?: string | null;
    availableFabrics?: string[];
    availableCollars?: string[];
    availableGenders?: string[];
    availableCustomizations?: Array<{ code?: string; name: string; price: number | string }>;
    requiresGenderAndGrid?: boolean;
    requiresInfesto?: boolean;
    isActive?: boolean;
  }) =>
    request<{ message: string; product: any }>("/catalog/products", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateCatalogProduct: (
    id: string,
    data: {
      categoryId?: string;
      code?: string;
      name?: string;
      description?: string | null;
      minQuantity?: number;
      basePrice?: number | string;
      imageUrl?: string | null;
      availableFabrics?: string[];
      availableCollars?: string[];
      availableGenders?: string[];
      availableCustomizations?: Array<{ code?: string; name: string; price: number | string }>;
      requiresGenderAndGrid?: boolean;
      requiresInfesto?: boolean;
      isActive?: boolean;
    }
  ) =>
    request<{ message: string; product: any }>(`/catalog/products/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  toggleCatalogProductStatus: (id: string, isActive: boolean) =>
    request<{ message: string; product: any }>(
      `/catalog/products/${encodeURIComponent(id)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ isActive }),
      }
    ),
  createCatalogCategory: (data: { code: string; name: string; description?: string | null }) =>
    request<{ category: any }>("/catalog/categories", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  calculateCatalogBudget: (data: {
    items: Array<{
      productId?: string;
      catalogProductId?: string;
      quantity: number;
      fabricType?: string;
      collarType?: string;
      customizations?: Array<string | { name: string; additionalPrice: number; quantity?: number }>;
    }>;
    discountAmount?: number;
  }) =>
    request<any>("/catalog/calculate-budget", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Desmembramento / Subdivisão de OP
  subdivideOrder: (
    opId: string,
    data: {
      subdivisions: Array<{
        quantity: number;
        notes?: string;
        sizeGrid?: Record<string, number>;
        allocations?: Array<{ quotationItemId: string; quantity: number }>;
      }>;
      pin: string;
      notes?: string;
    }
  ) =>
    request<any>(`/batches/production-orders/${encodeURIComponent(opId)}/subdivide`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // Autorização Gerencial por PIN (< 10 peças)
  getEligibleManagers: () =>
    request<Array<{ id: string; name: string; email: string; role: string }>>("/quotations/eligible-managers"),

  verifyManagerPin: (pin: string, managerId?: string) =>
    request<{ success: boolean; manager: { id: string; name: string; role: string } }>("/quotations/verify-manager-pin", {
      method: "POST",
      body: JSON.stringify({ pin, managerId }),
    }),

  // Obter URL autenticada com token da sessão atual para tags <img> e previews seguros
  getAuthenticatedFileUrl: (fileUrl: string): string => {
    if (!fileUrl) return "";
    const token = getToken();
    let cleanUrl = fileUrl.trim();
    const server = getServerUrl();
    if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
      if (!cleanUrl.startsWith("/")) {
        cleanUrl = `/${cleanUrl}`;
      }
      if (server) {
        cleanUrl = `${server}${cleanUrl}`;
      }
    }
    const separator = cleanUrl.includes("?") ? "&" : "?";
    const withToken =
      token && !cleanUrl.includes("token=")
        ? `${cleanUrl}${separator}token=${encodeURIComponent(token)}&launchId=${encodeURIComponent(CURRENT_LAUNCH_ID)}`
        : cleanUrl;
    const inlineSep = withToken.includes("?") ? "&" : "?";
    return withToken.includes("inline=") ? withToken : `${withToken}${inlineSep}inline=1`;
  },

  // Pré-carrega uma imagem protegida como Data URL (ideal para impressão A4 / PDF confiável)
  fetchAuthenticatedImageDataUrl: async (fileUrl: string): Promise<string | null> => {
    if (!fileUrl) return null;
    try {
      const token = getToken();
      let cleanUrl = fileUrl.trim();
      const server = getServerUrl();
      if (cleanUrl.startsWith("data:") || cleanUrl.startsWith("blob:")) {
        return cleanUrl;
      }
      if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
        if (!cleanUrl.startsWith("/")) {
          cleanUrl = `/${cleanUrl}`;
        }
        if (server && cleanUrl.startsWith("/api/")) {
          cleanUrl = `${server}${cleanUrl}`;
        }
      }
      const headers: Record<string, string> = {
        "X-PCP-Launch-Id": CURRENT_LAUNCH_ID,
      };
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
      const separator = cleanUrl.includes("?") ? "&" : "?";
      const fetchUrl = cleanUrl.includes("inline=") ? cleanUrl : `${cleanUrl}${separator}inline=1`;
      const response = await fetch(fetchUrl, { headers });
      if (!response.ok) return null;
      const blob = await response.blob();
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  },

  // Download seguro de anexos com streaming no navegador e preservação de permissões
  downloadFile: async (fileUrl: string, originalName?: string) => {
    if (!fileUrl) return;
    const token = getToken();

    let cleanUrl = fileUrl.trim();
    const server = getServerUrl();
    if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
      if (!cleanUrl.startsWith("/")) {
        cleanUrl = `/${cleanUrl}`;
      }
      if (server) {
        cleanUrl = `${server}${cleanUrl}`;
      }
    }

    const separator = cleanUrl.includes("?") ? "&" : "?";
    const authenticatedUrl = token
      ? `${cleanUrl}${separator}token=${encodeURIComponent(token)}&launchId=${encodeURIComponent(CURRENT_LAUNCH_ID)}`
      : cleanUrl;

    try {
      const checkRes = await fetch(authenticatedUrl, {
        method: "HEAD",
        headers: {
          "X-PCP-Launch-Id": CURRENT_LAUNCH_ID,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (!checkRes.ok) {
        if (checkRes.status === 401) {
          notifySessionUnauthorized("Sessão expirada ou encerrada. Faça login novamente.");
          return;
        }
        if (checkRes.status === 403) {
          alert("Acesso negado: Você não possui autorização para baixar este anexo.");
          return;
        }
        if (checkRes.status === 404) {
          alert("Arquivo não encontrado no servidor de armazenamento.");
          return;
        }
        const errText = await checkRes.text().catch(() => "");
        alert(`Erro ao baixar arquivo (${checkRes.status}): ${errText || "Falha na requisição."}`);
        return;
      }
    } catch (e: any) {
      console.warn("Pré-validação de download indisponível ou ignorada:", e);
    }

    const link = document.createElement("a");
    link.href = authenticatedUrl;
    if (originalName) {
      link.download = originalName;
    } else {
      link.setAttribute("download", "");
    }
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  },
};
