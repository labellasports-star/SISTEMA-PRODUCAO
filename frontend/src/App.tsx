import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Users,
  Scissors,
  History,
  ShieldCheck,
  KeyRound,
  LogOut,
  RefreshCw,
  Plus,
  CheckCircle2,
  AlertTriangle,
  Server,
  Building2,
  Lock,
  Palette,
  ShieldAlert,
  ShoppingBag,
  Kanban,
  Layers,
  Printer,
  Flame,
  Boxes,
  FileCheck,
  Truck,
  TrendingUp,
  Trash2,
  MapPin,
  Sun,
  Moon,
  ChevronDown,
  Check,
  User as UserIcon,
  Shirt,
  Menu,
  X,
} from "lucide-react";
import {
  api,
  getToken,
  removeToken,
  setToken,
  getServerUrl,
  setServerUrl,
  onSessionUnauthorized,
  onUpdateRequired,
  checkMandatoryUpdate,
  applyMandatoryWebUpdate,
  MandatoryUpdateState,
  getSavedActiveTab,
  setSavedActiveTab,
} from "./services/api.js";
import { MandatoryUpdateOverlay } from "./components/MandatoryUpdateOverlay.tsx";
import { getSocket, disconnectSocket } from "./services/socket.js";
import { Sector, User, SewingPartner, AuditLog } from "./types.js";
import { AdminDashboard } from "./components/AdminDashboard.tsx";
import { WorkflowTrackingPanel } from "./components/WorkflowTrackingPanel.tsx";
import { PreVendaKanban } from "./components/PreVendaKanban.tsx";
import { DesignerPanel } from "./components/DesignerPanel.tsx";
import { VendasPanel } from "./components/VendasPanel.tsx";
import { SacInternoPanel } from "./components/SacInternoPanel.tsx";
import { ProductionSectorPanel } from "./components/ProductionSectorPanel.tsx";
import { Sector11DispatchPanel } from "./components/Sector11DispatchPanel.tsx";
import { Sector12CosturaPanel } from "./components/Sector12CosturaPanel.tsx";
import { Sector13QualidadePanel } from "./components/Sector13QualidadePanel.tsx";
import { Sector14ExpedicaoPanel } from "./components/Sector14ExpedicaoPanel.tsx";
import { MyProfilePanel } from "./components/MyProfilePanel.tsx";
import { UserAvatar } from "./components/UserAvatar.tsx";
import { AdminCatalogPanel } from "./components/AdminCatalogPanel.tsx";
import { formatCalendarDateBR } from "./utils/dateUtils.js";

export type TabType =
  | "dashboard"
  | "tracking"
  | "prevenda"
  | "design"
  | "vendas"
  | "sac"
  | "pre_diagramacao"
  | "diagramacao"
  | "impressao"
  | "infesto"
  | "calandra"
  | "separacao"
  | "despache"
  | "costura"
  | "qualidade"
  | "expedicao"
  | "sectors"
  | "modelagens"
  | "users"
  | "sewing"
  | "audit"
  | "profile"
  | "pin";

function mapSectorCodeToTab(rawCode?: string | null): TabType | null {
  const code = (rawCode || "").trim().toUpperCase();
  if (code === "PRE_VENDA") return "prevenda";
  if (code === "DESIGN" || code === "DESIGNER") return "design";
  if (code === "VENDAS") return "vendas";
  if (code === "SAC_INTERNO") return "sac";
  if (code === "PRE_DIAGRAMACAO") return "pre_diagramacao";
  if (code === "DIAGRAMACAO") return "diagramacao";
  if (code === "IMPRESSAO") return "impressao";
  if (code === "INFESTO") return "infesto";
  if (code === "CALANDRA") return "calandra";
  if (code === "SEPARACAO") return "separacao";
  if (code === "DESPACHE_OFICINA" || code === "DESPACHE") return "despache";
  if (code === "COSTURA") return "costura";
  if (code === "QUALIDADE" || code === "EMBALAGEM") return "qualidade";
  if (code === "EXPEDICAO" || code === "ENTREGA") return "expedicao";
  return null;
}

function getGestorBoundSectorCodes(user: User): string[] {
  if (user.role !== "GESTOR") return [];
  if (Array.isArray(user.sectors) && user.sectors.length > 0) {
    return user.sectors.map((s) => s.code.toUpperCase());
  }
  if (Array.isArray(user.sectorCodes) && user.sectorCodes.length > 0) {
    return user.sectorCodes.map((c) => c.toUpperCase());
  }
  return [];
}

export function getDefaultTabForUser(user: User): TabType {
  if (user.role === "DESIGNER") return "design";
  if (user.role === "VENDEDOR") return "prevenda";

  if (user.role === "GESTOR") {
    const boundCodes = getGestorBoundSectorCodes(user);
    if (boundCodes.length > 0) {
      for (const code of boundCodes) {
        const mapped = mapSectorCodeToTab(code);
        if (mapped) return mapped;
      }
    }
    return "dashboard";
  }

  if (user.role === "ADMIN") {
    return "dashboard";
  }

  const mappedPrimary = mapSectorCodeToTab(user.sectorCode || user.sector?.code);
  if (mappedPrimary) return mappedPrimary;

  const name = (user.sectorName || user.sector?.name || "").toLowerCase();
  if (name.includes("sac")) return "sac";
  if (name.includes("pré-diag") || name.includes("pre-diag")) return "pre_diagramacao";
  if (name.includes("diagrama")) return "diagramacao";
  if (name.includes("impress")) return "impressao";
  if (name.includes("infesto")) return "infesto";
  if (name.includes("calandra")) return "calandra";
  if (name.includes("separa")) return "separacao";
  if (name.includes("despache") || name.includes("oficina")) return "despache";
  if (name.includes("costura")) return "costura";
  if (name.includes("qualidade")) return "qualidade";
  if (name.includes("expedição") || name.includes("expedicao") || name.includes("entrega")) return "expedicao";
  if (name.includes("design") || name.includes("arte")) return "design";
  if (name.includes("venda")) return "prevenda";

  return "pin";
}

export function canAccessTab(tab: TabType, user: User | null): boolean {
  if (!user) return false;
  if (tab === "profile" || tab === "pin") return true;

  if (user.role === "ADMIN") return true;

  if (user.role === "GESTOR") {
    // Gestor NÃO tem acesso ao gerenciamento de usuários nem ao catálogo de modelagens (apenas Administrador)
    if (tab === "users" || tab === "modelagens") return false;
    // Fluxo de Trabalho e Rastreio Geral (somente consulta) disponível para TODOS os Gestores
    if (tab === "tracking") return true;
    const boundCodes = getGestorBoundSectorCodes(user);
    // Gestor legado/geral (sem setores específicos vinculados) preserva acesso amplo a todos os setores
    if (boundCodes.length === 0) {
      return true;
    }
    // Gestor com setores vinculados acompanha apenas os setores escolhidos (+ oficinas se vinculado a Despache/Costura)
    const allowedTabs = new Set<TabType>();
    for (const code of boundCodes) {
      const mapped = mapSectorCodeToTab(code);
      if (mapped) allowedTabs.add(mapped);
      if (code === "DESPACHE_OFICINA" || code === "DESPACHE" || code === "COSTURA") {
        allowedTabs.add("sewing");
      }
    }
    return allowedTabs.has(tab);
  }

  if (tab === "dashboard" || tab === "tracking") return false;

  if (user.role === "DESIGNER") {
    return tab === "design";
  }

  if (user.role === "VENDEDOR") {
    return tab === "prevenda" || tab === "vendas";
  }

  if (user.role === "OPERADOR") {
    const code = (user.sectorCode || user.sector?.code || "").toUpperCase();
    if (code === "PRE_VENDA") return tab === "prevenda";
    if (code === "VENDAS") return tab === "vendas" || tab === "prevenda";
    if (code === "SAC_INTERNO") return tab === "sac";
    if (code === "PRE_DIAGRAMACAO") return tab === "pre_diagramacao";
    if (code === "DIAGRAMACAO") return tab === "diagramacao";
    if (code === "IMPRESSAO") return tab === "impressao";
    if (code === "INFESTO") return tab === "infesto";
    if (code === "CALANDRA") return tab === "calandra";
    if (code === "SEPARACAO") return tab === "separacao";
    if (code === "DESPACHE_OFICINA" || code === "DESPACHE") return tab === "despache";
    if (code === "COSTURA") return tab === "costura";
    if (code === "QUALIDADE" || code === "EMBALAGEM") return tab === "qualidade";
    if (code === "EXPEDICAO" || code === "ENTREGA") return tab === "expedicao";

    const name = (user.sectorName || user.sector?.name || "").toLowerCase();
    if (name.includes("sac") && tab === "sac") return true;
    if ((name.includes("pré-diag") || name.includes("pre-diag")) && tab === "pre_diagramacao") return true;
    if (name.includes("diagrama") && tab === "diagramacao") return true;
    if (name.includes("impress") && tab === "impressao") return true;
    if (name.includes("infesto") && tab === "infesto") return true;
    if (name.includes("calandra") && tab === "calandra") return true;
    if (name.includes("separa") && tab === "separacao") return true;
    if ((name.includes("despache") || name.includes("oficina")) && tab === "despache") return true;
    if (name.includes("costura") && tab === "costura") return true;
    if (name.includes("qualidade") && tab === "qualidade") return true;
    if ((name.includes("expedição") || name.includes("expedicao") || name.includes("entrega")) && tab === "expedicao") return true;
  }

  return false;
}

export function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<TabType>("prevenda");
  const [pendingRomaneioCode, setPendingRomaneioCode] = useState<string | null>(() => {
    try {
      const code = new URLSearchParams(window.location.search).get("romaneio");
      return code ? code.trim() : null;
    } catch {
      return null;
    }
  });
  const [deepLinkManifest, setDeepLinkManifest] = useState<any | null>(null);
  const [deepLinkManifestError, setDeepLinkManifestError] = useState<string | null>(null);

  // Preferência de Tema por usuário ("DARK" padrão quando não escolhido ou deslogado)
  const [themePreference, setThemePreference] = useState<"DARK" | "LIGHT">("DARK");
  const [isSavingTheme, setIsSavingTheme] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const [isSectorsPopoverOpen, setIsSectorsPopoverOpen] = useState(false);
  const sectorsPopoverRef = useRef<HTMLDivElement | null>(null);
  const sectorsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sectorsListRef = useRef<HTMLUListElement | null>(null);

  // Estado dos formulários e dados
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [usersList, setUsersList] = useState<User[]>([]);
  const [sewingPartners, setSewingPartners] = useState<SewingPartner[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [serverHealth, setServerHealth] = useState<any>(null);

  // Login form
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [loginError, setLoginError] = useState("");
  const [isSubmittingLogin, setIsSubmittingLogin] = useState(false);

  // Aviso de atualização publicada no GitHub:
  // - Antes de entrar (tela de login): bloqueio obrigatório via MandatoryUpdateOverlay
  // - Já logado/trabalhando: aviso não bloqueante preservando sessão e fichas abertas
  const [mandatoryUpdate, setMandatoryUpdate] = useState<MandatoryUpdateState | null>(null);
  const [softUpdateDismissed, setSoftUpdateDismissed] = useState(false);
  const [isApplyingSoftUpdate, setIsApplyingSoftUpdate] = useState(false);

  const verifyAppVersion = async () => {
    const result = await checkMandatoryUpdate();
    if (result.updateRequired) {
      setMandatoryUpdate((prev) => {
        if (!prev || prev.requiredVersion !== result.requiredVersion) {
          setSoftUpdateDismissed(false);
        }
        return result;
      });
    } else if (!result.unreachable) {
      setMandatoryUpdate(null);
      setSoftUpdateDismissed(false);
    }
  };

  const handleApplySoftUpdate = async () => {
    if (!mandatoryUpdate || isApplyingSoftUpdate) return;
    setIsApplyingSoftUpdate(true);
    await applyMandatoryWebUpdate(mandatoryUpdate.requiredVersion);
  };

  // Configuração do Servidor Central
  const [showServerModal, setShowServerModal] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(
    getServerUrl() ||
      (typeof window !== "undefined"
        ? `${window.location.protocol}//${window.location.hostname || "192.168.15.15"}:4000`
        : "http://192.168.15.15:4000")
  );
  const [serverTestStatus, setServerTestStatus] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const [isTestingServer, setIsTestingServer] = useState(false);

  const handleTestServer = async () => {
    setIsTestingServer(true);
    setServerTestStatus(null);
    try {
      let target = serverUrlInput.trim().replace(/\/+$/, "");
      if (!target.startsWith("http://") && !target.startsWith("https://")) {
        target = `http://${target}`;
      }
      const t0 = performance.now();
      const res = await fetch(`${target}/api/health`, {
        signal: AbortSignal.timeout(5000),
      });
      const elapsed = Math.round(performance.now() - t0);
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        setServerTestStatus({
          success: true,
          message: `Conectado com sucesso ao PCP Industrial! Resposta em ${elapsed}ms (${
            json.system || "OK"
          }).`,
        });
      } else {
        setServerTestStatus({
          success: false,
          message: `Servidor respondeu com status ${res.status}. Verifique o IP e a porta.`,
        });
      }
    } catch (e: any) {
      setServerTestStatus({
        success: false,
        message: `Não foi possível conectar: ${
          e.message || "Tempo limite excedido ou rede inacessível."
        }`,
      });
    } finally {
      setIsTestingServer(false);
    }
  };

  const handleSaveServer = () => {
    setServerUrl(serverUrlInput);
    setShowServerModal(false);
    window.location.reload();
  };

  const handleResetServer = () => {
    setServerUrl("");
    setServerUrlInput(`http://${window.location.hostname || "192.168.15.15"}:4000`);
    setShowServerModal(false);
    window.location.reload();
  };

  const renderServerModal = () => {
    if (!showServerModal) return null;
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
        <div className="w-full max-w-md rounded-2xl bg-slate-900 p-6 border border-slate-700 shadow-2xl">
          <div className="flex items-center justify-between pb-4 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <div className="pcp-keep-dark flex h-11 w-11 items-center justify-center rounded-xl overflow-hidden border border-slate-700/60 shadow-inner">
                <img
                  src="/logo-pcp-v2.png"
                  alt="Labella Sports"
                  className="h-full w-full object-contain"
                />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Configurar Servidor Central</h3>
                <p className="text-xs text-slate-400">PCP Industrial - Rede Local Labella Sports</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowServerModal(false)}
              className="text-slate-400 hover:text-white text-lg p-1"
            >
              ✕
            </button>
          </div>

          <div className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-300 mb-1">
                Endereço IP / URL do Servidor Central
              </label>
              <input
                type="text"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="http://192.168.15.15:4000"
                className="w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2.5 text-white placeholder-slate-500 text-sm focus:border-sky-500 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Endereço do computador da fábrica que atua como servidor central (ex: <code>http://192.168.15.15:4000</code>).
              </p>
            </div>

            {serverTestStatus && (
              <div
                className={`flex items-start gap-2 rounded-lg p-3 text-xs border ${
                  serverTestStatus.success
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                    : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                }`}
              >
                {serverTestStatus.success ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
                )}
                <span>{serverTestStatus.message}</span>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleTestServer}
                disabled={isTestingServer}
                className="flex-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-semibold text-sky-400 border border-slate-700 transition disabled:opacity-50"
              >
                {isTestingServer ? "Testando..." : "Testar Conexão"}
              </button>
              <button
                type="button"
                onClick={handleResetServer}
                className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs text-slate-400 border border-slate-700 transition"
                title="Restaurar endereço padrão detectado"
              >
                Restaurar Padrão
              </button>
            </div>

            <div className="pt-2 border-t border-slate-800 flex gap-2">
              <button
                type="button"
                onClick={() => setShowServerModal(false)}
                className="flex-1 rounded-lg bg-slate-800 hover:bg-slate-700 py-2.5 text-xs font-semibold text-slate-300 transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveServer}
                className="flex-1 rounded-lg bg-sky-600 hover:bg-sky-500 py-2.5 text-xs font-semibold text-white shadow transition"
              >
                Salvar e Conectar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // Modal novo usuário
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [newUserName, setNewUserName] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState("OPERADOR");
  const [newUserSectorId, setNewUserSectorId] = useState("");
  const [newUserSectorIds, setNewUserSectorIds] = useState<string[]>([]);
  const [newUserPin, setNewUserPin] = useState("");
  const [userModalError, setUserModalError] = useState("");

  // Modal nova oficina e remoção de oficina (EXCLUSIVO ADMIN)
  const [isSewingModalOpen, setIsSewingModalOpen] = useState(false);
  const [newPartnerName, setNewPartnerName] = useState("");
  const [newPartnerType, setNewPartnerType] = useState<"INTERNAL" | "EXTERNAL">("EXTERNAL");
  const [newPartnerDoc, setNewPartnerDoc] = useState("");
  const [newPartnerPerson, setNewPartnerPerson] = useState("");
  const [newPartnerPhone, setNewPartnerPhone] = useState("");
  const [newPartnerAddress, setNewPartnerAddress] = useState("");
  const [newPartnerPrice, setNewPartnerPrice] = useState("4.50");
  const [sewingModalError, setSewingModalError] = useState("");
  const [deletingPartner, setDeletingPartner] = useState<SewingPartner | null>(null);
  const [deletePartnerError, setDeletePartnerError] = useState("");
  const [isDeletingPartner, setIsDeletingPartner] = useState(false);
  const [sewingFeedbackMsg, setSewingFeedbackMsg] = useState("");

  // Teste de PIN
  const [testPinInput, setTestPinInput] = useState("");
  const [pinResult, setPinResult] = useState<{ success?: boolean; message?: string } | null>(null);

  // Edição de usuário
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState("OPERADOR");
  const [editSectorId, setEditSectorId] = useState("");
  const [editSectorIds, setEditSectorIds] = useState<string[]>([]);
  const [editPassword, setEditPassword] = useState("");
  const [editPin, setEditPin] = useState("");
  const [editIsActive, setEditIsActive] = useState(true);
  const [editModalError, setEditModalError] = useState("");
  const [userSearchTerm, setUserSearchTerm] = useState("");

  // Exclusão de usuário (confirmação com nome e e-mail)
  const [deletingUser, setDeletingUser] = useState<User | null>(null);
  const [deleteUserError, setDeleteUserError] = useState("");
  const [isDeletingUser, setIsDeletingUser] = useState(false);

  // Menu hambúrguer lateral esquerdo de navegação de setores
  const [isNavMenuOpen, setIsNavMenuOpen] = useState(false);

  const toggleSectorSelection = (
    sectorId: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    setter((prev) =>
      prev.includes(sectorId) ? prev.filter((id) => id !== sectorId) : [...prev, sectorId]
    );
  };

  const applyHtmlTheme = (nextTheme: "DARK" | "LIGHT") => {
    const root = document.documentElement;
    root.classList.add("pcp-theme-switching");
    root.setAttribute("data-theme", nextTheme === "LIGHT" ? "light" : "dark");
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        root.classList.remove("pcp-theme-switching");
      });
    });
  };

  // Aplicar atributo data-theme no documento raiz imediatamente
  useEffect(() => {
    applyHtmlTheme(themePreference);
  }, [themePreference]);

  // Fechar menu do usuário ao clicar fora ou pressionar Escape
  useEffect(() => {
    if (!isUserMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isUserMenuOpen]);

  // Fechar painel de setores do cabeçalho ao clicar fora ou pressionar Escape (com retorno de foco ao botão)
  useEffect(() => {
    if (!isSectorsPopoverOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (sectorsPopoverRef.current && !sectorsPopoverRef.current.contains(event.target as Node)) {
        setIsSectorsPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsSectorsPopoverOpen(false);
        sectorsTriggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isSectorsPopoverOpen]);

  // Fechar menu hambúrguer lateral ao pressionar Escape
  useEffect(() => {
    if (!isNavMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsNavMenuOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isNavMenuOpen]);

  const handleSelectTheme = async (nextTheme: "DARK" | "LIGHT") => {
    if (isSavingTheme) return;
    const previousTheme = themePreference;
    // Aplica imediatamente na interface (sem flicker de transições parciais)
    setThemePreference(nextTheme);
    applyHtmlTheme(nextTheme);

    if (!currentUser) return;
    setIsSavingTheme(true);
    try {
      const res = await api.updateThemePreference(nextTheme);
      const savedTheme = res.themePreference === "LIGHT" ? "LIGHT" : "DARK";
      setThemePreference(savedTheme);
      setCurrentUser((prev) => (prev ? { ...prev, themePreference: savedTheme } : prev));
    } catch (err: any) {
      setThemePreference(previousTheme);
      applyHtmlTheme(previousTheme);
      alert(err?.message || "Não foi possível salvar a preferência de tema.");
    } finally {
      setIsSavingTheme(false);
    }
  };

  // Escutar revogação de acesso ou encerramento remoto da sessão (API 401 ou Socket.IO session_revoked)
  useEffect(() => {
    const unsubscribe = onSessionUnauthorized((reason) => {
      disconnectSocket();
      setIsUserMenuOpen(false);
      setThemePreference("DARK");
      setCurrentUser(null);
      if (reason) {
        setLoginError(reason);
      }
    });
    return unsubscribe;
  }, []);

  // Verificação contínua de versão publicada: bloqueia entrada / solicita atualização após qualquer alteração no servidor
  useEffect(() => {
    verifyAppVersion();

    const unsubscribeUpdate = onUpdateRequired((info) => {
      setMandatoryUpdate(info);
    });

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        verifyAppVersion();
      }
    };

    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        verifyAppVersion();
      }
    }, 45 * 1000);

    return () => {
      unsubscribeUpdate();
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.clearInterval(intervalId);
    };
  }, []);

  // Checar autenticação vinculada à abertura atual (suporta F5 sem restaurar sessões fechadas)
  useEffect(() => {
    async function checkAuth() {
      const token = getToken();
      if (!token) {
        setIsLoadingAuth(false);
        return;
      }
      try {
        const res = await api.getMe();
        setCurrentUser(res.user);
        setThemePreference(res.user?.themePreference === "LIGHT" ? "LIGHT" : "DARK");
        const savedTab = getSavedActiveTab() as TabType | null;
        if (savedTab && canAccessTab(savedTab, res.user)) {
          setActiveTab(savedTab);
        } else {
          setActiveTab(getDefaultTabForUser(res.user));
        }
      } catch {
        removeToken();
        disconnectSocket();
        setThemePreference("DARK");
        setCurrentUser(null);
      } finally {
        setIsLoadingAuth(false);
      }
    }
    checkAuth();
  }, []);

  // Sincronizar aba atual no sessionStorage da janela aberta (preserva tela atual em F5)
  useEffect(() => {
    if (currentUser && activeTab) {
      setSavedActiveTab(activeTab);
    }
  }, [currentUser, activeTab]);

  // Manter conexão Socket.IO unificada e renovação transparente enquanto a janela permanecer aberta
  // (resiste a minimizar, trocar de tela, F5 e bloqueio/desbloqueio do Windows)
  useEffect(() => {
    if (!currentUser) {
      disconnectSocket();
      return;
    }

    // Garante que o Socket.IO usa imediatamente a mesma sessão autenticada
    const socket = getSocket();

    const handleUserProfileUpdated = (payload?: { userId?: string }) => {
      if (!payload?.userId || payload.userId === currentUser.id) {
        api
          .getMe()
          .then((res) => {
            if (res?.user) {
              setCurrentUser(res.user);
            }
          })
          .catch(() => {});
      }
      if (currentUser.role === "ADMIN") {
        api
          .getUsers()
          .then((usersData) => setUsersList(usersData))
          .catch(() => {});
      }
    };

    socket.on("user_profile_updated", handleUserProfileUpdated);

    const triggerSilentRefresh = () => {
      if (document.visibilityState === "visible") {
        api.refreshSessionIfNeeded(false).then((updatedUser) => {
          if (updatedUser) {
            setCurrentUser(updatedUser);
          }
        });
      }
    };

    const intervalId = window.setInterval(() => {
      api.refreshSessionIfNeeded(false).then((updatedUser) => {
        if (updatedUser) {
          setCurrentUser(updatedUser);
        }
      });
    }, 5 * 60 * 1000);

    document.addEventListener("visibilitychange", triggerSilentRefresh);
    window.addEventListener("focus", triggerSilentRefresh);

    return () => {
      socket.off("user_profile_updated", handleUserProfileUpdated);
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", triggerSilentRefresh);
      window.removeEventListener("focus", triggerSilentRefresh);
    };
  }, [currentUser?.id, currentUser?.role]);

  // Carregar dados quando autenticado
  const loadData = async () => {
    try {
      const [sectorsData, healthData] = await Promise.all([
        api.getSectors(),
        api.checkHealth(),
      ]);
      setSectors(sectorsData);
      setServerHealth(healthData);

      if (currentUser?.role === "ADMIN") {
        const [usersData, sewingData, auditData] = await Promise.all([
          api.getUsers().catch(() => []),
          api.getSewingPartners().catch(() => []),
          api.getAuditLogs(50).catch(() => []),
        ]);
        setUsersList(usersData);
        setSewingPartners(sewingData);
        setAuditLogs(auditData);
      } else if (currentUser?.role === "GESTOR") {
        const [sewingData, auditData] = await Promise.all([
          api.getSewingPartners().catch(() => []),
          api.getAuditLogs(50).catch(() => []),
        ]);
        setUsersList([]);
        setSewingPartners(sewingData);
        setAuditLogs(auditData);
      }
    } catch (err) {
      console.error("Erro ao carregar dados:", err);
    }
  };

  useEffect(() => {
    if (currentUser) {
      if (!canAccessTab(activeTab, currentUser)) {
        setActiveTab(getDefaultTabForUser(currentUser));
      }
      loadData();
    }
  }, [currentUser]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    setIsSubmittingLogin(true);
    try {
      // Verifica no servidor antes de autenticar se houve alguma alteração publicada
      const versionCheck = await checkMandatoryUpdate();
      if (versionCheck.updateRequired) {
        setMandatoryUpdate(versionCheck);
        return;
      }

      const res = await api.login({ email: emailInput, password: passwordInput });
      setToken(res.token);
      setCurrentUser(res.user);
      setThemePreference(res.user?.themePreference === "LIGHT" ? "LIGHT" : "DARK");
      const defaultTab = getDefaultTabForUser(res.user);
      setActiveTab(defaultTab);
      setSavedActiveTab(defaultTab);
      setPasswordInput("");
    } catch (err: any) {
      if (err?.code === "UPDATE_REQUIRED") {
        return;
      }
      setLoginError(err.message || "Falha ao realizar login.");
    } finally {
      setIsSubmittingLogin(false);
    }
  };

  // Lista ordenada e deduplicada de setores vinculados à conta (preserva integralmente vínculos e permissões)
  const linkedSectors = useMemo(() => {
    if (!currentUser) {
      return [] as Array<{ id?: string; name: string; code?: string; sequenceOrder?: number }>;
    }
    const list: Array<{ id?: string; name: string; code?: string; sequenceOrder?: number }> = [];
    const seen = new Set<string>();
    if (Array.isArray(currentUser.sectors) && currentUser.sectors.length > 0) {
      const sorted = [...currentUser.sectors].sort(
        (a, b) => (a.sequenceOrder ?? 999) - (b.sequenceOrder ?? 999)
      );
      for (const s of sorted) {
        const name = (s?.name || "").trim();
        if (!name) continue;
        const key = (s.id || s.code || name).toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          list.push({ id: s.id, name, code: s.code, sequenceOrder: s.sequenceOrder });
        }
      }
    }
    if (list.length === 0) {
      const singleName = (currentUser.sectorName || currentUser.sector?.name || "").trim();
      if (singleName) {
        list.push({
          id: currentUser.sectorId || currentUser.sector?.id || undefined,
          name: singleName,
          code: currentUser.sectorCode || currentUser.sector?.code || undefined,
          sequenceOrder: currentUser.sector?.sequenceOrder,
        });
      }
    }
    return list;
  }, [currentUser]);

  const handleSectorsListKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const items = Array.from(
      e.currentTarget.querySelectorAll<HTMLLIElement>('li[tabindex="0"]')
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLLIElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(currentIndex + 1 + items.length) % items.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const handleLogout = async () => {
    setIsUserMenuOpen(false);
    setIsSectorsPopoverOpen(false);
    await api.logout();
    disconnectSocket();
    setThemePreference("DARK");
    setCurrentUser(null);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserModalError("");
    try {
      await api.createUser({
        name: newUserName,
        email: newUserEmail,
        password: newUserPassword,
        role: newUserRole,
        sectorId: newUserRole === "GESTOR" ? newUserSectorIds[0] || null : newUserSectorId || null,
        sectorIds: newUserRole === "GESTOR" ? newUserSectorIds : undefined,
        signaturePin: newUserPin.trim() ? newUserPin.trim() : undefined,
      });
      setIsUserModalOpen(false);
      setNewUserName("");
      setNewUserEmail("");
      setNewUserPassword("");
      setNewUserSectorId("");
      setNewUserSectorIds([]);
      setNewUserPin("");
      await loadData();
    } catch (err: any) {
      setUserModalError(err.message || "Erro ao cadastrar usuário.");
    }
  };

  const handleOpenEditUser = (user: User) => {
    setEditingUser(user);
    setEditName(user.name);
    setEditRole(user.role);
    setEditSectorId(user.sectorId || "");
    const restoredSectorIds =
      user.role === "GESTOR"
        ? (user.sectors && user.sectors.length > 0
            ? user.sectors.map((s) => s.id)
            : user.sectorIds && user.sectorIds.length > 0
            ? user.sectorIds
            : [])
        : [];
    setEditSectorIds(restoredSectorIds);
    setEditPassword("");
    setEditPin("");
    setEditIsActive(user.isActive);
    setEditModalError("");
  };

  const handleUpdateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setEditModalError("");
    try {
      await api.updateUser(editingUser.id, {
        name: editName,
        role: editRole,
        sectorId: editRole === "GESTOR" ? editSectorIds[0] || null : editSectorId || null,
        sectorIds: editRole === "GESTOR" ? editSectorIds : [],
        isActive: editIsActive,
        password: editPassword || undefined,
        signaturePin: editPin || undefined,
      });
      setEditingUser(null);
      await loadData();
    } catch (err: any) {
      setEditModalError(err.message || "Erro ao atualizar usuário.");
    }
  };

  const handleOpenDeleteUser = (user: User) => {
    setDeletingUser(user);
    setDeleteUserError("");
  };

  const handleConfirmDeleteUser = async () => {
    if (!deletingUser) return;
    setDeleteUserError("");
    setIsDeletingUser(true);
    try {
      await api.deleteUser(deletingUser.id);
      setDeletingUser(null);
      await loadData();
    } catch (err: any) {
      setDeleteUserError(err.message || "Erro ao excluir usuário.");
    } finally {
      setIsDeletingUser(false);
    }
  };

  const handleCreateSewingPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    setSewingModalError("");
    try {
      await api.createSewingPartner({
        name: newPartnerName.trim(),
        type: newPartnerType,
        documentNumber: newPartnerDoc.trim() || undefined,
        contactPerson: newPartnerPerson.trim() || undefined,
        phone: newPartnerPhone.trim() || undefined,
        address: newPartnerAddress.trim() || undefined,
        basePricePerPc: parseFloat(newPartnerPrice) || 0,
      });
      setIsSewingModalOpen(false);
      setNewPartnerName("");
      setNewPartnerDoc("");
      setNewPartnerPerson("");
      setNewPartnerPhone("");
      setNewPartnerAddress("");
      setNewPartnerPrice("4.50");
      setSewingFeedbackMsg("Oficina de costura cadastrada com sucesso.");
      setTimeout(() => setSewingFeedbackMsg(""), 5000);
      await loadData();
    } catch (err: any) {
      setSewingModalError(err.message || "Erro ao cadastrar oficina.");
    }
  };

  const handleOpenDeleteSewingPartner = (partner: SewingPartner) => {
    setDeletingPartner(partner);
    setDeletePartnerError("");
  };

  const handleConfirmDeleteSewingPartner = async () => {
    if (!deletingPartner) return;
    setDeletePartnerError("");
    setIsDeletingPartner(true);
    try {
      const res = await api.deleteSewingPartner(deletingPartner.id);
      setDeletingPartner(null);
      setSewingFeedbackMsg(res.message || "Oficina removida com sucesso.");
      setTimeout(() => setSewingFeedbackMsg(""), 6000);
      await loadData();
    } catch (err: any) {
      setDeletePartnerError(err.message || "Erro ao remover oficina de costura.");
    } finally {
      setIsDeletingPartner(false);
    }
  };

  const handleTestPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinResult(null);
    try {
      const res = await api.verifyPin(testPinInput);
      setPinResult({ success: true, message: res.message });
    } catch (err: any) {
      setPinResult({ success: false, message: err.message });
    }
  };

  useEffect(() => {
    if (!currentUser || !pendingRomaneioCode) return;
    let cancelled = false;
    (async () => {
      try {
        setDeepLinkManifestError(null);
        const res = await api.getDispatchManifest(pendingRomaneioCode);
        const resolvedManifest = res?.manifest || (res?.manifestNumber ? res : null);
        if (!cancelled && resolvedManifest) {
          setDeepLinkManifest(resolvedManifest);
          setPendingRomaneioCode(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setDeepLinkManifestError(err?.message || "Acesso negado ou romaneio não encontrado.");
          setPendingRomaneioCode(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser, pendingRomaneioCode]);

  if (isLoadingAuth) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 text-slate-300 p-6">
        <div className="relative mb-6">
          <img
            src="/logo-pcp-v2.png"
            alt="Labella Sports PCP Industrial"
            className="h-28 w-28 object-contain rounded-2xl drop-shadow-[0_10px_25px_rgba(204,0,20,0.3)]"
          />
        </div>
        <div className="flex items-center gap-3">
          <RefreshCw className="h-5 w-5 animate-spin text-[#CC0014]" />
          <span className="font-semibold text-base text-slate-200">Iniciando Sistema PCP Industrial...</span>
        </div>
        <p className="mt-2 text-xs text-slate-500">Labella Sports • Sistema de Produção</p>
      </div>
    );
  }

  // TELA DE LOGIN
  if (!currentUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 p-4">
        <div className="w-full max-w-md rounded-2xl bg-slate-800/90 p-8 shadow-2xl border border-slate-700/60 backdrop-blur-md">
          <div className="text-center mb-6">
            <div className="mx-auto flex items-center justify-center mb-3">
              <img
                src="/logo-pcp-v2.png"
                alt="Labella Sports PCP Industrial"
                className="h-28 w-28 object-contain rounded-2xl drop-shadow-[0_8px_20px_rgba(0,0,0,0.5)] transition-transform hover:scale-105 duration-200"
              />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">PCP Industrial</h1>
            <p className="mt-1 text-sm text-slate-400">Sistema de Gestão & Rastreabilidade de Uniformes</p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400 border border-emerald-500/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                {getServerUrl() ? `Servidor: ${getServerUrl()}` : "Servidor LAN: 192.168.15.15:4000"}
              </div>
              <button
                type="button"
                onClick={() => {
                  setServerTestStatus(null);
                  setShowServerModal(true);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-slate-700/60 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-300 border border-slate-600/50 transition cursor-pointer"
                title="Configurar IP ou Endereço do Servidor Central"
              >
                <Server className="h-3 w-3 text-sky-400" />
                Configurar
              </button>
            </div>
          </div>

          {loginError && (
            <div className="mb-4 flex items-center gap-2 rounded-lg bg-rose-500/15 p-3 text-sm text-rose-300 border border-rose-500/30">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-300">E-mail Corporativo</label>
              <input
                type="email"
                required
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 text-sm"
                placeholder="seu.email@empresa.com"
              />
            </div>

            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-300">Senha de Acesso</label>
              <input
                type="password"
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2.5 text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 text-sm"
                placeholder="••••••••"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmittingLogin || Boolean(mandatoryUpdate)}
              className="w-full rounded-lg bg-sky-600 py-3 text-sm font-semibold text-white shadow-lg shadow-sky-600/30 hover:bg-sky-500 active:scale-[0.99] transition disabled:opacity-50"
            >
              {isSubmittingLogin ? "Autenticando..." : "Entrar no Sistema"}
            </button>
          </form>

          {import.meta.env.DEV && (
            <div className="mt-6 border-t border-slate-700/60 pt-4">
              <p className="text-xs font-semibold text-slate-300 mb-2.5 text-center uppercase tracking-wider">
                Acesso Rápido por Perfil / Setor (Modo Desenvolvimento):
              </p>
              <div className="grid grid-cols-2 gap-1.5 text-xs max-h-60 overflow-y-auto pr-1">
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("admin@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-purple-400">👑 Administrador</span>
                  <span className="text-[10px] text-slate-400 truncate">admin@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("gestor@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-amber-400">👔 Gestor Geral</span>
                  <span className="text-[10px] text-slate-400 truncate">gestor@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("vendedor@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-emerald-400">💼 Vendedor (01/03)</span>
                  <span className="text-[10px] text-slate-400 truncate">vendedor@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("designer@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-pink-400">🎨 Designer (02)</span>
                  <span className="text-[10px] text-slate-400 truncate">designer@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("sac@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-amber-400">🛡️ SAC Interno (04)</span>
                  <span className="text-[10px] text-slate-400 truncate">sac@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("prediag@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-sky-400">📐 Pré-Diag (05)</span>
                  <span className="text-[10px] text-slate-400 truncate">prediag@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("diagramacao@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-indigo-400">📄 Diagramação (06)</span>
                  <span className="text-[10px] text-slate-400 truncate">diagramacao@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("impressao@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-blue-400">🖨️ Impressão (07)</span>
                  <span className="text-[10px] text-slate-400 truncate">impressao@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("infesto@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-teal-400">✂️ Infesto (08)</span>
                  <span className="text-[10px] text-slate-400 truncate">infesto@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEmailInput("calandra@fabrica.com");
                    setPasswordInput("");
                  }}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-amber-500">🔥 Calandra (09)</span>
                  <span className="text-[10px] text-slate-400 truncate">calandra@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEmailInput("separacao@fabrica.com")}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-emerald-400">📦 Separação (10)</span>
                  <span className="text-[10px] text-slate-400 truncate">separacao@fabrica.com</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEmailInput("despache@fabrica.com")}
                  className="p-2 rounded-lg bg-slate-900/80 hover:bg-slate-700/80 text-left border border-slate-700/70 flex flex-col transition"
                >
                  <span className="font-bold text-purple-400">🚚 Despache (11)</span>
                  <span className="text-[10px] text-slate-400 truncate">despache@fabrica.com</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400 text-center mt-3">
                Informe a senha pessoal cadastrada para acessar o sistema.
              </p>
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-slate-700/50 text-center">
            <a
              href="/download/instalador"
              download="Instalador-PCP-Labella-Sports.exe"
              className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 transition"
              title="Baixar instalador desktop para computadores da fábrica"
            >
              <Truck className="h-3.5 w-3.5 text-sky-400" />
              <span>Baixar Aplicativo Windows (.exe) para esta Estação</span>
            </a>
          </div>
        </div>
        {renderServerModal()}
        {mandatoryUpdate && (
          <MandatoryUpdateOverlay
            updateInfo={mandatoryUpdate}
            isAuthenticated={false}
            onRecheck={verifyAppVersion}
          />
        )}
      </div>
    );
  }

  // Definição estruturada das seções do menu lateral hambúrguer (filtradas por RBAC)
  const navSections: Array<{
    title: string;
    items: Array<{
      id: TabType;
      label: string;
      icon: React.ReactNode;
      badge?: number;
      testId?: string;
      activeClass: string;
    }>;
  }> = [
    {
      title: "Acompanhamento & Gestão",
      items: [
        {
          id: "dashboard",
          label: "Dashboard Geral",
          icon: <TrendingUp className="h-4 w-4 text-amber-400 shrink-0" />,
          activeClass: "bg-amber-500/15 border-amber-400/50 text-amber-300",
        },
        {
          id: "tracking",
          label: "Fluxo de Trabalho & Rastreio",
          icon: <MapPin className="h-4 w-4 text-cyan-400 shrink-0" />,
          testId: "tab-workflow-tracking",
          activeClass: "bg-cyan-500/15 border-cyan-400/50 text-cyan-300",
        },
      ],
    },
    {
      title: "Comercial, Arte & SAC (01–04)",
      items: [
        {
          id: "prevenda",
          label: "01. Pré-Venda (Kanban)",
          icon: <Kanban className="h-4 w-4 text-sky-400 shrink-0" />,
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "design",
          label: "02. Designer / Arte",
          icon: <Palette className="h-4 w-4 text-pink-400 shrink-0" />,
          activeClass: "bg-pink-500/15 border-pink-400/50 text-pink-300",
        },
        {
          id: "vendas",
          label: "03. Vendas & OP",
          icon: <ShoppingBag className="h-4 w-4 text-emerald-400 shrink-0" />,
          activeClass: "bg-emerald-500/15 border-emerald-400/50 text-emerald-300",
        },
        {
          id: "sac",
          label: "04. SAC Interno",
          icon: <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0" />,
          activeClass: "bg-amber-500/15 border-amber-400/50 text-amber-300",
        },
      ],
    },
    {
      title: "Produção Fabril (05–14)",
      items: [
        {
          id: "pre_diagramacao",
          label: "05. Pré-Diagramação",
          icon: <Layers className="h-4 w-4 text-sky-400 shrink-0" />,
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "diagramacao",
          label: "06. Diagramação",
          icon: <FileCheck className="h-4 w-4 text-indigo-400 shrink-0" />,
          activeClass: "bg-indigo-500/15 border-indigo-400/50 text-indigo-300",
        },
        {
          id: "impressao",
          label: "07. Impressão",
          icon: <Printer className="h-4 w-4 text-blue-400 shrink-0" />,
          activeClass: "bg-blue-500/15 border-blue-400/50 text-blue-300",
        },
        {
          id: "infesto",
          label: "08. Infesto",
          icon: <Scissors className="h-4 w-4 text-teal-400 shrink-0" />,
          activeClass: "bg-teal-500/15 border-teal-400/50 text-teal-300",
        },
        {
          id: "calandra",
          label: "09. Calandra",
          icon: <Flame className="h-4 w-4 text-amber-400 shrink-0" />,
          activeClass: "bg-amber-500/15 border-amber-400/50 text-amber-300",
        },
        {
          id: "separacao",
          label: "10. Separação",
          icon: <Boxes className="h-4 w-4 text-emerald-400 shrink-0" />,
          activeClass: "bg-emerald-500/15 border-emerald-400/50 text-emerald-300",
        },
        {
          id: "despache",
          label: "11. Despache Oficina",
          icon: <Truck className="h-4 w-4 text-purple-400 shrink-0" />,
          activeClass: "bg-purple-500/15 border-purple-400/50 text-purple-300",
        },
        {
          id: "costura",
          label: "12. Costura",
          icon: <Scissors className="h-4 w-4 text-pink-400 shrink-0" />,
          activeClass: "bg-pink-500/15 border-pink-400/50 text-pink-300",
        },
        {
          id: "qualidade",
          label: "13. Qualidade",
          icon: <ShieldCheck className="h-4 w-4 text-indigo-400 shrink-0" />,
          activeClass: "bg-indigo-500/15 border-indigo-400/50 text-indigo-300",
        },
        {
          id: "expedicao",
          label: "14. Expedição",
          icon: <Truck className="h-4 w-4 text-purple-400 shrink-0" />,
          activeClass: "bg-purple-500/15 border-purple-400/50 text-purple-300",
        },
      ],
    },
    {
      title: "Administração & Cadastros",
      items: [
        {
          id: "sectors",
          label: "14 Setores Fabris",
          icon: <Building2 className="h-4 w-4 text-slate-300 shrink-0" />,
          badge: sectors.length,
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "modelagens",
          label: "Modelagens",
          icon: <Shirt className="h-4 w-4 text-sky-400 shrink-0" />,
          testId: "tab-admin-modelagens",
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "users",
          label: "Usuários & RBAC",
          icon: <Users className="h-4 w-4 text-slate-300 shrink-0" />,
          badge: usersList.length,
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "sewing",
          label: "Oficinas de Costura",
          icon: <Scissors className="h-4 w-4 text-slate-300 shrink-0" />,
          badge: sewingPartners.length,
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "audit",
          label: "Auditoria",
          icon: <History className="h-4 w-4 text-slate-300 shrink-0" />,
          badge: auditLogs.length,
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
      ],
    },
    {
      title: "Minha Conta",
      items: [
        {
          id: "profile",
          label: "Meu Perfil",
          icon: <UserIcon className="h-4 w-4 text-sky-400 shrink-0" />,
          testId: "tab-my-profile",
          activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-300",
        },
        {
          id: "pin",
          label: "Validação do PIN",
          icon: <KeyRound className="h-4 w-4 text-amber-400 shrink-0" />,
          activeClass: "bg-amber-500/15 border-amber-400/50 text-amber-300",
        },
      ],
    },
  ];

  const visibleNavSections = navSections
    .map((sec) => ({
      ...sec,
      items: sec.items.filter((it) => canAccessTab(it.id, currentUser)),
    }))
    .filter((sec) => sec.items.length > 0);

  const activeNavItem =
    visibleNavSections.flatMap((s) => s.items).find((it) => it.id === activeTab) || null;

  const handleSelectNavTab = (tab: TabType) => {
    setActiveTab(tab);
    setIsNavMenuOpen(false);
  };

  // TELA LOGADA COM NAVEGAÇÃO EM MENU HAMBÚRGUER LATERAL E PAINÉIS
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* NAVBAR SUPERIOR */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/95 backdrop-blur-md px-2.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {/* Botão Menu Hambúrguer (Superior Esquerdo) */}
          <button
            type="button"
            data-testid="btn-hamburger-menu"
            onClick={() => {
              setIsSectorsPopoverOpen(false);
              setIsUserMenuOpen(false);
              setIsNavMenuOpen((prev) => !prev);
            }}
            aria-label="Abrir menu de setores e navegação"
            aria-expanded={isNavMenuOpen}
            aria-controls="pcp-nav-drawer"
            title="Menu de Setores e Módulos"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
              isNavMenuOpen
                ? "bg-sky-600 text-white border-sky-500 shadow-lg shadow-sky-600/25"
                : "bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700"
            }`}
          >
            {isNavMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <div className="pcp-keep-dark flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl overflow-hidden border border-slate-700/60 shadow-sm">
            <img
              src="/logo-pcp-v2.png"
              alt="Logo PCP Labella Sports"
              className="h-full w-full object-contain"
            />
          </div>

          <div className="min-w-0">
            <h1 className="text-sm sm:text-base font-bold tracking-tight text-white flex items-center gap-2 truncate">
              <span className="truncate">PCP Industrial</span>
              <span className="hidden xs:inline-flex rounded bg-red-600/20 px-2 py-0.5 text-[11px] font-medium text-red-400 border border-red-500/30 shrink-0">
                Labella Sports
              </span>
            </h1>
            <p className="text-[11px] text-slate-400 hidden lg:block truncate">
              Gestão de Produção, Rastreabilidade & Operação por Setor
            </p>
          </div>

          {/* Indicador da Tela / Setor Atual (clique também abre o menu) */}
          {activeNavItem && (
            <button
              type="button"
              data-testid="active-tab-indicator"
              onClick={() => setIsNavMenuOpen(true)}
              title="Clique para trocar de setor"
              className="hidden sm:inline-flex items-center gap-2 ml-1 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-100 transition cursor-pointer max-w-[240px]"
            >
              {activeNavItem.icon}
              <span className="truncate">{activeNavItem.label}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Status do Servidor Local */}
          <button
            type="button"
            onClick={() => {
              setServerTestStatus(null);
              setShowServerModal(true);
            }}
            title="Clique para Configurar ou Testar Conexão com o Servidor Central"
            className="hidden xl:flex items-center gap-2 rounded-lg bg-slate-800 hover:bg-slate-700/80 px-3 py-1.5 text-xs text-slate-300 border border-slate-700 transition cursor-pointer"
          >
            <Server className="h-4 w-4 text-emerald-400" />
            <span>
              Servidor LAN:{" "}
              <strong>{getServerUrl() || "192.168.15.15:4000"}</strong>
            </span>
          </button>

          {/* Atalho discreto para atualizar quando o usuário minimizou o aviso não bloqueante */}
          {mandatoryUpdate && softUpdateDismissed && (
            <button
              type="button"
              data-testid="btn-header-soft-update"
              onClick={() => setSoftUpdateDismissed(false)}
              title={`Nova versão oficial disponível: v${mandatoryUpdate.requiredVersion}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-600/20 hover:bg-sky-600 px-2.5 py-1.5 text-[11px] font-bold text-sky-200 hover:text-white transition cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">Nova versão</span>
            </button>
          )}

          {/* Selo compacto azul de Setores Vinculados (1 setor: nome; vários: resumo + popover acessível por clique/toque/teclado) */}
          {linkedSectors.length > 0 && (
            <div className="relative" ref={sectorsPopoverRef} data-testid="header-sectors-container">
              <button
                ref={sectorsTriggerRef}
                type="button"
                data-testid="header-sectors-trigger"
                data-sector-mode={linkedSectors.length === 1 ? "single" : "multiple"}
                onClick={() => {
                  setIsUserMenuOpen(false);
                  setIsSectorsPopoverOpen((prev) => !prev);
                }}
                aria-haspopup="dialog"
                aria-expanded={isSectorsPopoverOpen}
                aria-controls="header-sectors-popover"
                title={
                  linkedSectors.length === 1
                    ? `Setor vinculado: ${linkedSectors[0].name}`
                    : `${linkedSectors.length} setores vinculados — clique ou pressione Enter para ver todos`
                }
                className="pcp-sectors-pill inline-flex items-center gap-1.5 rounded-lg border border-sky-400/45 bg-sky-500/15 hover:bg-sky-500/25 px-2 sm:px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition cursor-pointer whitespace-nowrap max-w-[116px] sm:max-w-[205px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                {linkedSectors.length === 1 ? (
                  <span className="truncate">{linkedSectors[0].name}</span>
                ) : (
                  <span className="whitespace-nowrap">
                    {linkedSectors.length} setores
                    <span className="hidden sm:inline"> vinculados</span>
                  </span>
                )}
                {linkedSectors.length > 1 && (
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 text-sky-300 transition-transform ${
                      isSectorsPopoverOpen ? "rotate-180" : ""
                    }`}
                  />
                )}
              </button>

              {isSectorsPopoverOpen && (
                <div
                  id="header-sectors-popover"
                  role="dialog"
                  aria-modal="false"
                  aria-label="Setores vinculados à conta"
                  data-testid="header-sectors-popover"
                  className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-auto sm:mt-2 w-72 sm:w-80 max-w-[calc(100vw-1rem)] rounded-xl border border-sky-500/35 bg-slate-900 shadow-2xl z-50 overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/90 px-3.5 py-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <Layers className="h-4 w-4 shrink-0 text-sky-400" />
                      <span className="text-xs font-bold text-white truncate">
                        {linkedSectors.length === 1
                          ? "Setor vinculado"
                          : `Setores vinculados (${linkedSectors.length})`}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="btn-close-sectors-popover"
                      aria-label="Fechar lista de setores"
                      onClick={() => {
                        setIsSectorsPopoverOpen(false);
                        sectorsTriggerRef.current?.focus();
                      }}
                      className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <ul
                    ref={sectorsListRef}
                    role="list"
                    onKeyDown={handleSectorsListKeyDown}
                    className="max-h-64 overflow-y-auto overscroll-contain p-2 space-y-1"
                  >
                    {linkedSectors.map((sec, idx) => (
                      <li
                        key={sec.id || sec.code || `${sec.name}-${idx}`}
                        tabIndex={0}
                        data-testid={`header-sector-item-${idx}`}
                        className="pcp-sectors-item flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                      >
                        <span className="pcp-sectors-item-index inline-flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded bg-sky-500/20 px-1 font-mono text-[10px] font-bold text-sky-300">
                          {String(sec.sequenceOrder ?? idx + 1).padStart(2, "0")}
                        </span>
                        <span className="min-w-0 flex-1 font-medium leading-snug break-words">
                          {sec.name}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Menu do Usuário Logado (com escolha de Tema Claro / Escuro) */}
          <div className="relative" ref={userMenuRef}>
            <button
              type="button"
              data-testid="user-menu-trigger"
              onClick={() => {
                setIsSectorsPopoverOpen(false);
                setIsUserMenuOpen((prev) => !prev);
              }}
              aria-haspopup="menu"
              aria-expanded={isUserMenuOpen}
              title="Abrir menu da conta, Meu Perfil e escolha de Tema"
              className="flex items-center gap-1.5 sm:gap-2 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 px-2 sm:px-2.5 py-1.5 text-xs text-slate-200 border border-slate-700 transition cursor-pointer"
            >
              <div className="relative shrink-0">
                <UserAvatar
                  name={currentUser.name}
                  avatarUrl={currentUser.avatarUrl}
                  size="sm"
                  testId="header-user-avatar"
                />
                <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 border-2 border-slate-900" />
              </div>
              <span className="hidden sm:inline font-semibold max-w-[140px] truncate">{currentUser.name}</span>
              <span className="hidden md:inline rounded bg-slate-700 px-1.5 py-0.5 text-[10px] uppercase font-bold text-slate-300">
                {currentUser.role}
              </span>
              <span
                className="inline-flex items-center gap-1 rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300 border border-slate-700/80"
                title={`Tema atual: ${themePreference === "LIGHT" ? "Claro" : "Escuro"}`}
              >
                {themePreference === "LIGHT" ? (
                  <Sun className="h-3 w-3 text-amber-400" />
                ) : (
                  <Moon className="h-3 w-3 text-sky-400" />
                )}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
                  isUserMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {isUserMenuOpen && (
              <div
                role="menu"
                data-testid="user-menu-dropdown"
                className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-slate-700 bg-slate-900 shadow-2xl z-50 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/60">
                  <div className="flex items-center gap-3">
                    <UserAvatar
                      name={currentUser.name}
                      avatarUrl={currentUser.avatarUrl}
                      size="md"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">{currentUser.name}</p>
                      <p className="text-[11px] text-slate-400 truncate">{currentUser.email}</p>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-300 border border-slate-700">
                      {currentUser.role}
                    </span>
                    {linkedSectors.length > 0 && (
                      <span className="pcp-sectors-pill rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200 border border-sky-400/40">
                        {linkedSectors.length === 1
                          ? linkedSectors[0].name
                          : `${linkedSectors.length} setores vinculados`}
                      </span>
                    )}
                  </div>
                </div>

                {/* Seção Tema */}
                <div className="px-4 py-3 border-b border-slate-800" data-testid="user-menu-theme-section">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Tema
                    </span>
                    <span className="text-[10px] font-medium text-slate-500">
                      {isSavingTheme
                        ? "Salvando..."
                        : themePreference === "LIGHT"
                        ? "Claro ativo"
                        : "Escuro ativo"}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={themePreference === "LIGHT"}
                      data-testid="theme-option-light"
                      disabled={isSavingTheme}
                      onClick={() => handleSelectTheme("LIGHT")}
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold border transition cursor-pointer ${
                        themePreference === "LIGHT"
                          ? "bg-sky-600 text-white border-sky-500 shadow-sm"
                          : "bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-700"
                      }`}
                    >
                      <Sun className="h-3.5 w-3.5" />
                      <span>Claro</span>
                      {themePreference === "LIGHT" && <Check className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={themePreference === "DARK"}
                      data-testid="theme-option-dark"
                      disabled={isSavingTheme}
                      onClick={() => handleSelectTheme("DARK")}
                      className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold border transition cursor-pointer ${
                        themePreference === "DARK"
                          ? "bg-sky-600 text-white border-sky-500 shadow-sm"
                          : "bg-slate-800/80 text-slate-300 border-slate-700 hover:bg-slate-700"
                      }`}
                    >
                      <Moon className="h-3.5 w-3.5" />
                      <span>Escuro</span>
                      {themePreference === "DARK" && <Check className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Atalhos da conta */}
                <div className="p-2 flex flex-col gap-1">
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="menu-item-profile"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      setActiveTab("profile");
                    }}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-slate-800 hover:text-white transition text-left"
                  >
                    <UserIcon className="h-3.5 w-3.5 text-sky-400" />
                    Meu Perfil
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      setActiveTab("pin");
                    }}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition text-left"
                  >
                    <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                    Validar PIN de Assinatura
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleLogout}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-600/15 transition text-left"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sair da Sessão
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            onClick={handleLogout}
            title="Sair da Sessão"
            className="flex items-center gap-1 rounded-lg bg-rose-600/20 p-2 text-rose-400 hover:bg-rose-600 hover:text-white transition border border-rose-500/30"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* MENU LATERAL HAMBÚRGUER (DRAWER À ESQUERDA COM TODOS OS SETORES PERMITIDOS) */}
      {isNavMenuOpen && (
        <div className="fixed inset-0 z-40 flex" role="dialog" aria-modal="true" aria-label="Menu de setores">
          {/* Backdrop */}
          <div
            data-testid="nav-drawer-backdrop"
            onClick={() => setIsNavMenuOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px] transition-opacity"
          />

          {/* Painel Lateral Esquerdo */}
          <aside
            id="pcp-nav-drawer"
            data-testid="nav-drawer"
            className="relative z-50 w-72 sm:w-80 max-w-[85vw] h-full max-h-[100dvh] bg-slate-900 border-r border-slate-800 shadow-2xl flex flex-col"
          >
            {/* Cabeçalho do Drawer */}
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-800 bg-slate-950/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="pcp-keep-dark flex h-9 w-9 shrink-0 items-center justify-center rounded-lg overflow-hidden border border-slate-700/60">
                  <img
                    src="/logo-pcp-v2.png"
                    alt="PCP Labella Sports"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white uppercase tracking-wider truncate">
                    Menu de Setores
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {currentUser.name} · {currentUser.role}
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-testid="btn-close-nav-drawer"
                onClick={() => setIsNavMenuOpen(false)}
                aria-label="Fechar menu"
                className="shrink-0 flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/70 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Lista Vertical de Setores e Módulos */}
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {visibleNavSections.map((section) => (
                <div key={section.title} className="space-y-1">
                  <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {section.title}
                  </p>
                  <div className="space-y-1">
                    {section.items.map((item) => {
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={item.testId || `nav-item-${item.id}`}
                          onClick={() => handleSelectNavTab(item.id)}
                          className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold border transition text-left cursor-pointer ${
                            isActive
                              ? `${item.activeClass} shadow-sm`
                              : "border-transparent text-slate-300 hover:bg-slate-800/80 hover:text-white"
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            {item.icon}
                            <span className="truncate">{item.label}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {typeof item.badge === "number" && (
                              <span className="rounded-md bg-slate-800/90 border border-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                                {item.badge}
                              </span>
                            )}
                            {isActive && (
                              <span className="h-2 w-2 rounded-full bg-current" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>

            {/* Rodapé do Drawer */}
            <div className="px-4 py-3 border-t border-slate-800 bg-slate-950/50 flex items-center justify-between text-[11px] text-slate-400">
              <span>Labella Sports · PCP</span>
              <button
                type="button"
                onClick={() => {
                  setIsNavMenuOpen(false);
                  handleLogout();
                }}
                className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300 font-semibold transition"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sair
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* CONTEÚDO PRINCIPAL */}
      <main className={`flex-1 p-4 sm:p-8 ${activeTab === "dashboard" || activeTab === "tracking" ? "max-w-[1700px]" : "max-w-7xl"} mx-auto w-full`}>
        {/* DASHBOARD ANALÍTICO EXECUTIVO (ADMIN GERAL & GESTOR) */}
        {activeTab === "dashboard" && (
          <AdminDashboard
            currentUser={currentUser}
            onNavigateToSector={(sectorCode) => {
              const code = sectorCode.toUpperCase();
              if (code === "PRE_VENDA") setActiveTab("prevenda");
              else if (code === "DESIGNER" || code === "DESIGN") setActiveTab("design");
              else if (code === "VENDAS") setActiveTab("vendas");
              else if (code === "SAC_INTERNO") setActiveTab("sac");
              else if (code === "PRE_DIAGRAMACAO") setActiveTab("pre_diagramacao");
              else if (code === "DIAGRAMACAO") setActiveTab("diagramacao");
              else if (code === "IMPRESSAO") setActiveTab("impressao");
              else if (code === "INFESTO") setActiveTab("infesto");
              else if (code === "CALANDRA") setActiveTab("calandra");
              else if (code === "SEPARACAO") setActiveTab("separacao");
              else if (code === "DESPACHE_OFICINA" || code === "DESPACHE") setActiveTab("despache");
              else if (code === "COSTURA") setActiveTab("costura");
              else if (code === "QUALIDADE") setActiveTab("qualidade");
              else if (code === "EXPEDICAO") setActiveTab("expedicao");
            }}
          />
        )}

        {/* FLUXO DE TRABALHO E RASTREIO GERAL (ADMINISTRADORES E TODOS OS GESTORES) */}
        {activeTab === "tracking" && <WorkflowTrackingPanel currentUser={currentUser} />}

        {/* MÓDULO COMERCIAL (ETAPA 2) */}
        {activeTab === "prevenda" && <PreVendaKanban currentUser={currentUser} />}
        {activeTab === "design" && <DesignerPanel currentUser={currentUser} />}
        {activeTab === "vendas" && <VendasPanel currentUser={currentUser} />}
        {activeTab === "sac" && <SacInternoPanel currentUser={currentUser} />}

        {/* FLUXO INDUSTRIAL DE PRODUÇÃO (ETAPA 3: SETORES 05 A 10) */}
        {activeTab === "pre_diagramacao" && (
          <ProductionSectorPanel
            sectorCode="PRE_DIAGRAMACAO"
            sectorName="Pré-Diagramação"
            sectorNumber="05"
            currentUser={currentUser}
          />
        )}
        {activeTab === "diagramacao" && (
          <ProductionSectorPanel
            sectorCode="DIAGRAMACAO"
            sectorName="Diagramação & Encaixe"
            sectorNumber="06"
            currentUser={currentUser}
          />
        )}
        {activeTab === "impressao" && (
          <ProductionSectorPanel
            sectorCode="IMPRESSAO"
            sectorName="Impressão Sublimática"
            sectorNumber="07"
            currentUser={currentUser}
          />
        )}
        {activeTab === "infesto" && (
          <ProductionSectorPanel
            sectorCode="INFESTO"
            sectorName="Infesto & Corte"
            sectorNumber="08"
            currentUser={currentUser}
          />
        )}
        {activeTab === "calandra" && (
          <ProductionSectorPanel
            sectorCode="CALANDRA"
            sectorName="Calandra (Termotransferência)"
            sectorNumber="09"
            currentUser={currentUser}
          />
        )}
        {activeTab === "separacao" && (
          <ProductionSectorPanel
            sectorCode="SEPARACAO"
            sectorName="Separação & Conferência"
            sectorNumber="10"
            currentUser={currentUser}
          />
        )}
        {activeTab === "despache" && (
          <Sector11DispatchPanel currentUser={currentUser} />
        )}
        {activeTab === "costura" && (
          <Sector12CosturaPanel currentUser={currentUser} />
        )}
        {activeTab === "qualidade" && (
          <Sector13QualidadePanel currentUser={currentUser} />
        )}
        {activeTab === "expedicao" && (
          <Sector14ExpedicaoPanel currentUser={currentUser} />
        )}

        {/* ABA 1: SETORES */}
        {activeTab === "sectors" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  Estrutura Industrial dos 14 Setores
                </h2>
                <p className="text-sm text-slate-400">
                  Fluxo linear sequenciado de produção com persistência relacional e rastreabilidade total.
                </p>
              </div>
              <button
                onClick={loadData}
                className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 transition border border-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Atualizar Setores
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {sectors.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl bg-slate-900 border border-slate-800 p-5 hover:border-slate-700 transition relative overflow-hidden group shadow-lg"
                >
                  <div className="flex items-start justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400 font-mono font-bold text-sm border border-sky-500/30">
                      {s.sequenceOrder.toString().padStart(2, "0")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {s.allowsExternalDispatch && (
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-400 border border-amber-500/30">
                          Despache Costura
                        </span>
                      )}
                      {s.allowsReworkOrigin && (
                        <span className="rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-400 border border-rose-500/30">
                          Origem Retrabalho
                        </span>
                      )}
                      <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-400 border border-emerald-500/30">
                        Ativo
                      </span>
                    </div>
                  </div>

                  <h3 className="mt-3 text-base font-bold text-white group-hover:text-sky-400 transition">
                    {s.name}
                  </h3>
                  <p className="mt-1 text-xs text-slate-400 line-clamp-2">{s.description}</p>

                  <div className="mt-4 pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                    <span>Código: <strong className="font-mono text-slate-300">{s.code}</strong></span>
                    <span>Operadores: <strong className="text-white">{s.activeUsersCount}</strong></span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ABA MODELAGENS (EXCLUSIVO ADMINISTRADOR) */}
        {activeTab === "modelagens" && currentUser?.role === "ADMIN" && (
          <AdminCatalogPanel currentUser={currentUser} />
        )}

        {/* ABA 2: USUÁRIOS & RBAC (EXCLUSIVO ADMINISTRADOR) */}
        {activeTab === "users" && currentUser?.role === "ADMIN" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Controle de Usuários e Permissões (RBAC)</h2>
                <p className="text-sm text-slate-400">
                  Gerenciamento de Administradores, Gestores, Operadores, Vendedores e Designers.
                </p>
              </div>
              <div className="flex items-center gap-3 w-full sm:w-auto">
                <input
                  type="text"
                  placeholder="Buscar colaborador..."
                  value={userSearchTerm}
                  onChange={(e) => setUserSearchTerm(e.target.value)}
                  className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none w-full sm:w-64"
                />
                <button
                  onClick={() => {
                    setUserModalError("");
                    setNewUserSectorIds([]);
                    setIsUserModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-sky-600/30 hover:bg-sky-500 transition shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  Novo Usuário
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden shadow-lg">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800/60 uppercase tracking-wider text-slate-400 border-b border-slate-800 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Colaborador</th>
                      <th className="px-4 py-3">E-mail</th>
                      <th className="px-4 py-3">Perfil (Role)</th>
                      <th className="px-4 py-3">Setor Vinculado</th>
                      <th className="px-4 py-3">PIN Assinatura</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 text-slate-300">
                    {usersList
                      .filter(
                        (u) =>
                          u.name.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
                          u.email.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
                          u.role.toLowerCase().includes(userSearchTerm.toLowerCase())
                      )
                      .map((u) => (
                        <tr key={u.id} className="hover:bg-slate-800/30 transition">
                          <td className="px-4 py-3 font-semibold text-white">
                            <div className="flex items-center gap-2">
                              <UserAvatar name={u.name} avatarUrl={u.avatarUrl} size="xs" />
                              <span>{u.name}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-400">{u.email}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                u.role === "ADMIN"
                                  ? "bg-purple-500/20 text-purple-400 border border-purple-500/30"
                                  : u.role === "GESTOR"
                                  ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                                  : u.role === "OPERADOR"
                                  ? "bg-sky-500/20 text-sky-400 border border-sky-500/30"
                                  : "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                              }`}
                            >
                              {u.role}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {u.role === "GESTOR" ? (
                              u.sectors && u.sectors.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {u.sectors.map((s) => (
                                    <span
                                      key={s.id}
                                      className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/30"
                                    >
                                      {s.sequenceOrder}. {s.name}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400 italic">
                                  Todos os setores (Acesso Geral)
                                  {u.sector ? ` • Ref: ${u.sector.sequenceOrder}. ${u.sector.name}` : ""}
                                </span>
                              )
                            ) : u.sector ? (
                              <span className="text-slate-300">
                                {u.sector.sequenceOrder}. {u.sector.name}
                              </span>
                            ) : (
                              <span className="text-slate-500 italic">Geral / Sem setor</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {u.hasPin ? (
                              <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Cadastrado
                              </span>
                            ) : (
                              <span className="text-slate-500">Pendente</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {u.isActive ? (
                              <span className="rounded bg-emerald-500/10 text-emerald-400 px-2 py-0.5 font-semibold text-[10px]">
                                Ativo
                              </span>
                            ) : (
                              <span className="rounded bg-rose-500/10 text-rose-400 px-2 py-0.5 font-semibold text-[10px]">
                                Inativo
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => handleOpenEditUser(u)}
                                className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 border border-slate-700 transition"
                              >
                                Editar
                              </button>
                              {(() => {
                                const isSelf = u.id === currentUser.id;
                                const activeAdminsCount = usersList.filter(
                                  (usr) => usr.role === "ADMIN" && usr.isActive
                                ).length;
                                const isOnlyActiveAdmin =
                                  u.role === "ADMIN" && u.isActive && activeAdminsCount <= 1;
                                const disabledDelete = isSelf || isOnlyActiveAdmin;
                                return (
                                  <button
                                    type="button"
                                    disabled={disabledDelete}
                                    onClick={() => handleOpenDeleteUser(u)}
                                    title={
                                      isSelf
                                        ? "Você não pode excluir a própria conta"
                                        : isOnlyActiveAdmin
                                        ? "Não é possível excluir o único administrador ativo"
                                        : `Excluir usuário ${u.name}`
                                    }
                                    className="inline-flex items-center gap-1 rounded bg-rose-600/15 hover:bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:text-white border border-rose-500/30 transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-rose-600/15 disabled:hover:text-rose-300"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    Excluir usuário
                                  </button>
                                );
                              })()}
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ABA 3: OFICINAS DE COSTURA */}
        {activeTab === "sewing" && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Cadastro de Oficinas de Costura</h2>
                <p className="text-sm text-slate-400">
                  Gerenciamento de células internas e parceiros terceirizados com valor por peça e rastreio.
                </p>
              </div>
              {currentUser?.role === "ADMIN" && (
                <button
                  type="button"
                  data-testid="btn-new-sewing-partner"
                  onClick={() => {
                    setSewingModalError("");
                    setIsSewingModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-sky-600/30 hover:bg-sky-500 transition"
                >
                  <Plus className="h-4 w-4" />
                  Nova Oficina
                </button>
              )}
            </div>

            {sewingFeedbackMsg && (
              <div
                data-testid="sewing-feedback-banner"
                className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-300 flex items-center gap-2"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{sewingFeedbackMsg}</span>
              </div>
            )}

            {sewingPartners.length === 0 ? (
              <div className="rounded-xl bg-slate-900 border border-slate-800 p-8 text-center text-sm text-slate-400">
                Nenhuma oficina de costura ativa cadastrada.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {sewingPartners.map((p) => {
                  const totalDispatches = Math.max(
                    p._count?.dispatches || 0,
                    p._count?.dispatchManifests || 0
                  );
                  return (
                    <div
                      key={p.id}
                      data-testid={`sewing-partner-card-${p.id}`}
                      className="rounded-xl bg-slate-900 border border-slate-800 p-5 shadow-lg flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              p.type === "INTERNAL"
                                ? "bg-sky-500/20 text-sky-400 border border-sky-500/30"
                                : "bg-indigo-500/20 text-indigo-400 border border-indigo-500/30"
                            }`}
                          >
                            {p.type === "INTERNAL" ? "Célula Interna" : "Oficina Terceirizada"}
                          </span>
                          <span className="text-emerald-400 font-bold text-sm">
                            R$ {Number(p.basePricePerPc || 0).toFixed(2)} / pc
                          </span>
                        </div>

                        <h3 className="mt-3 text-base font-bold text-white">{p.name}</h3>
                        <div className="mt-2 space-y-1 text-xs text-slate-400">
                          {p.documentNumber && (
                            <p>
                              CNPJ/CPF: <span className="text-slate-300">{p.documentNumber}</span>
                            </p>
                          )}
                          {p.contactPerson && (
                            <p>
                              Contato: <span className="text-slate-300">{p.contactPerson}</span>
                            </p>
                          )}
                          {p.phone && (
                            <p>
                              Telefone: <span className="text-slate-300">{p.phone}</span>
                            </p>
                          )}
                          {p.address && (
                            <p>
                              Endereço: <span className="text-slate-300">{p.address}</span>
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-400">
                        <div>
                          <span>Remessas: </span>
                          <strong className="text-white">{totalDispatches}</strong>
                        </div>
                        {currentUser?.role === "ADMIN" && (
                          <button
                            type="button"
                            data-testid={`btn-delete-sewing-partner-${p.id}`}
                            onClick={() => handleOpenDeleteSewingPartner(p)}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-500/10 hover:bg-rose-600 border border-rose-500/30 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:text-white transition"
                            title="Remover oficina de costura (Exclusivo Administrador)"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remover
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ABA 4: TRILHA DE AUDITORIA */}
        {activeTab === "audit" && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-white">Trilha de Auditoria Imutável</h2>
              <p className="text-sm text-slate-400">
                Registro criptográfico e sequencial de logins, alterações cadastrais e movimentações.
              </p>
            </div>

            <div className="rounded-xl bg-slate-900 border border-slate-800 overflow-hidden shadow-lg">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800/60 uppercase tracking-wider text-slate-400 border-b border-slate-800 font-semibold">
                    <tr>
                      <th className="px-4 py-3">Data / Hora</th>
                      <th className="px-4 py-3">Ação Registrada</th>
                      <th className="px-4 py-3">Entidade</th>
                      <th className="px-4 py-3">Usuário</th>
                      <th className="px-4 py-3">Endereço IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 text-slate-300">
                    {auditLogs.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-800/30 transition">
                        <td className="px-4 py-3 font-mono text-slate-400">
                          {new Date(l.createdAt).toLocaleString("pt-BR")}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-mono font-semibold text-sky-400">{l.action}</span>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{l.entityName}</td>
                        <td className="px-4 py-3 font-semibold text-white">
                          {l.user ? l.user.name : "Sistema"}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-400">{l.ipAddress || "LAN"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ABA MEU PERFIL */}
        {activeTab === "profile" && (
          <MyProfilePanel
            currentUser={currentUser}
            onUserUpdated={(updatedUser) => {
              setCurrentUser((prev) => ({ ...(prev || updatedUser), ...updatedUser }));
              if (currentUser.role === "ADMIN") {
                setUsersList((prev) =>
                  prev.map((u) => (u.id === updatedUser.id ? { ...u, ...updatedUser } : u))
                );
              }
            }}
          />
        )}

        {/* ABA 5: VALIDAÇÃO DE PIN */}
        {activeTab === "pin" && (
          <div className="max-w-xl mx-auto space-y-6">
            <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 sm:p-8 shadow-xl">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400 border border-sky-500/30">
                  <KeyRound className="h-6 w-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Simulador de Assinatura por PIN</h3>
                  <p className="text-xs text-slate-400">
                    Validação do PIN individual do operador autenticado ({currentUser.name})
                  </p>
                </div>
              </div>

              <form onSubmit={handleTestPin} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Digite seu PIN de 4 a 6 dígitos:
                  </label>
                  <input
                    type="password"
                    maxLength={6}
                    value={testPinInput}
                    onChange={(e) => setTestPinInput(e.target.value.replace(/\D/g, ""))}
                    className="mt-1 w-full text-center tracking-[0.5em] font-mono text-2xl rounded-xl bg-slate-950 border border-slate-700 py-3 text-white focus:border-sky-500 focus:outline-none"
                    placeholder="••••••"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Insira o PIN de assinatura do seu usuário cadastrado.
                  </p>
                </div>

                <button
                  type="submit"
                  className="w-full rounded-xl bg-sky-600 py-3 text-sm font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30 flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="h-5 w-5" />
                  Verificar Assinatura Operacional
                </button>
              </form>

              {pinResult && (
                <div
                  className={`mt-4 p-4 rounded-xl border flex items-center gap-3 text-sm ${
                    pinResult.success
                      ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                      : "bg-rose-500/15 border-rose-500/30 text-rose-300"
                  }`}
                >
                  {pinResult.success ? (
                    <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="h-6 w-6 shrink-0 text-rose-400" />
                  )}
                  <div>
                    <strong className="block font-semibold">
                      {pinResult.success ? "Assinatura Autorizada!" : "Assinatura Bloqueada!"}
                    </strong>
                    <span>{pinResult.message}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* MODAL CRIAR USUÁRIO */}
      {isUserModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-white mb-4">Cadastrar Novo Usuário & Operador</h3>
            {userModalError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {userModalError}
              </div>
            )}
            <form onSubmit={handleCreateUser} className="space-y-3">
              <div>
                <label className="text-xs text-slate-300 font-medium">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">E-mail</label>
                  <input
                    type="email"
                    required
                    value={newUserEmail}
                    onChange={(e) => setNewUserEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Senha</label>
                  <input
                    type="password"
                    required
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Mínimo 6 dígitos"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Perfil (Role)</label>
                  <select
                    value={newUserRole}
                    onChange={(e) => {
                      const newRole = e.target.value;
                      setNewUserRole(newRole);
                      if (newRole === "VENDEDOR") {
                        const vSec = sectors.find((s) => s.code === "VENDAS" || s.code === "PRE_VENDA");
                        if (vSec) setNewUserSectorId(vSec.id);
                      } else if (newRole === "DESIGNER") {
                        const dSec = sectors.find((s) => s.code === "DESIGN" || s.code === "DESIGNER");
                        if (dSec) setNewUserSectorId(dSec.id);
                      } else if (newRole === "GESTOR") {
                        setNewUserSectorIds(newUserSectorId ? [newUserSectorId] : []);
                      }
                    }}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="OPERADOR">OPERADOR</option>
                    <option value="GESTOR">GESTOR</option>
                    <option value="VENDEDOR">VENDEDOR</option>
                    <option value="DESIGNER">DESIGNER</option>
                    <option value="ADMIN">ADMINISTRADOR</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">PIN de Assinatura (4-6 dígitos)</label>
                  <input
                    type="password"
                    maxLength={6}
                    value={newUserPin}
                    onChange={(e) => setNewUserPin(e.target.value.replace(/\D/g, ""))}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Ex: 4 a 6 dígitos"
                  />
                </div>
              </div>

              {newUserRole === "GESTOR" ? (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs text-slate-300 font-medium">
                      Setores de Atuação do Gestor ({newUserSectorIds.length} selecionado{newUserSectorIds.length === 1 ? "" : "s"})
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNewUserSectorIds(sectors.map((s) => s.id))}
                        className="text-[11px] text-sky-400 hover:text-sky-300 font-medium"
                      >
                        Selecionar todos
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewUserSectorIds([])}
                        className="text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        Limpar (Geral)
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto rounded-lg bg-slate-950 border border-slate-700 p-2.5">
                    {sectors.map((s) => {
                      const checked = newUserSectorIds.includes(s.id);
                      return (
                        <label
                          key={s.id}
                          className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-xs cursor-pointer border transition ${
                            checked
                              ? "bg-amber-500/15 border-amber-500/40 text-amber-200 font-medium"
                              : "bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSectorSelection(s.id, setNewUserSectorIds)}
                            className="rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-500"
                          />
                          <span className="truncate">
                            {s.sequenceOrder}. {s.name}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Selecione um ou mais setores para restringir o acompanhamento do gestor. Deixe sem marcação para Gestor Geral (acesso a todos os setores).
                  </p>
                </div>
              ) : (
                <div>
                  <label className="text-xs text-slate-300 font-medium">Setor de Atuação</label>
                  <select
                    value={newUserSectorId}
                    onChange={(e) => setNewUserSectorId(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="">Geral / Sem setor fixo</option>
                    {sectors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.sequenceOrder}. {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="mt-6 flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsUserModalOpen(false)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30"
                >
                  Salvar Usuário
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CRIAR OFICINA DE COSTURA (EXCLUSIVO ADMIN) */}
      {isSewingModalOpen && currentUser?.role === "ADMIN" && (
        <div
          data-testid="modal-create-sewing-partner"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-4">Cadastrar Oficina de Costura</h3>
            {sewingModalError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {sewingModalError}
              </div>
            )}
            <form onSubmit={handleCreateSewingPartner} className="space-y-3">
              <div>
                <label className="text-xs text-slate-300 font-medium">Nome da Oficina / Célula *</label>
                <input
                  type="text"
                  required
                  data-testid="input-sewing-name"
                  value={newPartnerName}
                  onChange={(e) => setNewPartnerName(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  placeholder="Ex: Confecções Estrela ou Célula Interna B"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Tipo</label>
                  <select
                    data-testid="select-sewing-type"
                    value={newPartnerType}
                    onChange={(e) => setNewPartnerType(e.target.value as any)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="EXTERNAL">Oficina Terceirizada</option>
                    <option value="INTERNAL">Célula Interna</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Preço Base por Peça (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    data-testid="input-sewing-price"
                    value={newPartnerPrice}
                    onChange={(e) => setNewPartnerPrice(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Responsável / Contato</label>
                  <input
                    type="text"
                    data-testid="input-sewing-person"
                    value={newPartnerPerson}
                    onChange={(e) => setNewPartnerPerson(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Telefone</label>
                  <input
                    type="text"
                    data-testid="input-sewing-phone"
                    value={newPartnerPhone}
                    onChange={(e) => setNewPartnerPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">CNPJ / CPF (opcional)</label>
                  <input
                    type="text"
                    data-testid="input-sewing-doc"
                    value={newPartnerDoc}
                    onChange={(e) => setNewPartnerDoc(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="00.000.000/0001-00"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Endereço (opcional)</label>
                  <input
                    type="text"
                    data-testid="input-sewing-address"
                    value={newPartnerAddress}
                    onChange={(e) => setNewPartnerAddress(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Rua, nº, bairro"
                  />
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsSewingModalOpen(false)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  data-testid="btn-submit-sewing-partner"
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30"
                >
                  Salvar Oficina
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CONFIRMAR REMOÇÃO DE OFICINA DE COSTURA (EXCLUSIVO ADMIN) */}
      {deletingPartner && currentUser?.role === "ADMIN" && (
        <div
          data-testid="modal-confirm-delete-sewing-partner"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-rose-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-400 shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Remover Oficina de Costura</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Confirme a remoção de <strong className="text-white">{deletingPartner.name}</strong>.
                </p>
              </div>
            </div>

            {Math.max(
              deletingPartner._count?.dispatches || 0,
              deletingPartner._count?.dispatchManifests || 0
            ) > 0 ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200 leading-relaxed">
                Esta oficina possui romaneios/remessas históricos vinculados a OPs existentes. Ela será{" "}
                <strong>removida da lista ativa e do despache</strong>, preservando o histórico dos romaneios já emitidos.
              </div>
            ) : (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-200 leading-relaxed">
                Esta oficina não possui remessas vinculadas e será{" "}
                <strong>excluída permanentemente</strong> do sistema.
              </div>
            )}

            {deletePartnerError && (
              <div className="rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {deletePartnerError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={isDeletingPartner}
                onClick={() => setDeletingPartner(null)}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingPartner}
                data-testid="btn-confirm-delete-sewing-partner"
                onClick={handleConfirmDeleteSewingPartner}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 px-4 py-2 text-xs font-bold text-white transition"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isDeletingPartner ? "Removendo..." : "Confirmar Remoção"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL EDITAR USUÁRIO */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-white">Editar Colaborador</h3>
              <span className="text-xs font-mono text-slate-400">{editingUser.email}</span>
            </div>
            {editModalError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {editModalError}
              </div>
            )}
            <form onSubmit={handleUpdateUser} className="space-y-3">
              <div>
                <label className="text-xs text-slate-300 font-medium">Nome Completo</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Perfil (Role)</label>
                  <select
                    value={editRole}
                    onChange={(e) => {
                      const nextRole = e.target.value;
                      setEditRole(nextRole);
                      if (nextRole === "GESTOR" && editSectorIds.length === 0 && editingUser.role !== "GESTOR" && editSectorId) {
                        setEditSectorIds([editSectorId]);
                      }
                    }}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="OPERADOR">OPERADOR</option>
                    <option value="GESTOR">GESTOR</option>
                    <option value="VENDEDOR">VENDEDOR</option>
                    <option value="DESIGNER">DESIGNER</option>
                    <option value="ADMIN">ADMINISTRADOR</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Status da Conta</label>
                  <select
                    value={editIsActive ? "active" : "inactive"}
                    onChange={(e) => setEditIsActive(e.target.value === "active")}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="active">Ativo (Permitir Acesso)</option>
                    <option value="inactive">Inativo (Bloquear Acesso)</option>
                  </select>
                </div>
              </div>

              {editRole === "GESTOR" ? (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs text-slate-300 font-medium">
                      Setores de Atuação do Gestor ({editSectorIds.length} selecionado{editSectorIds.length === 1 ? "" : "s"})
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditSectorIds(sectors.map((s) => s.id))}
                        className="text-[11px] text-sky-400 hover:text-sky-300 font-medium"
                      >
                        Selecionar todos
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditSectorIds([])}
                        className="text-[11px] text-slate-400 hover:text-slate-200"
                      >
                        Limpar (Geral)
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto rounded-lg bg-slate-950 border border-slate-700 p-2.5">
                    {sectors.map((s) => {
                      const checked = editSectorIds.includes(s.id);
                      return (
                        <label
                          key={s.id}
                          className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-xs cursor-pointer border transition ${
                            checked
                              ? "bg-amber-500/15 border-amber-500/40 text-amber-200 font-medium"
                              : "bg-slate-900/60 border-slate-800 text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSectorSelection(s.id, setEditSectorIds)}
                            className="rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-500"
                          />
                          <span className="truncate">
                            {s.sequenceOrder}. {s.name}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    Sem marcação = Gestor Geral com acesso preservado a todos os setores. Marque um ou mais setores para vincular este gestor apenas aos setores selecionados.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="text-xs text-slate-300 font-medium">Setor de Atuação</label>
                  <select
                    value={editSectorId}
                    onChange={(e) => setEditSectorId(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="">Geral / Sem setor fixo</option>
                    {sectors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.sequenceOrder}. {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="pt-2 border-t border-slate-800">
                <p className="text-[11px] text-slate-400 mb-2 italic">
                  Preencha os campos abaixo apenas se desejar redefinir as credenciais:
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Nova Senha (Opcional)</label>
                    <input
                      type="password"
                      value={editPassword}
                      onChange={(e) => setEditPassword(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                      placeholder="Deixe em branco p/ manter"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Novo PIN (Opcional)</label>
                    <input
                      type="password"
                      maxLength={6}
                      value={editPin}
                      onChange={(e) => setEditPin(e.target.value.replace(/\D/g, ""))}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                      placeholder="4-6 dígitos"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30"
                >
                  Atualizar Colaborador
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CONFIRMAR EXCLUSÃO DE USUÁRIO */}
      {deletingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-rose-500/40 p-6 shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400 border border-rose-500/30 shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Excluir usuário</h3>
                <p className="text-xs text-slate-400">Confirme a remoção definitiva de acesso desta conta</p>
              </div>
            </div>

            <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-1.5 text-xs mb-4">
              <p className="text-slate-400">
                Nome: <strong className="text-white text-sm">{deletingUser.name}</strong>
              </p>
              <p className="text-slate-400">
                E-mail: <strong className="font-mono text-rose-300">{deletingUser.email}</strong>
              </p>
              <p className="text-slate-400">
                Perfil: <strong className="text-slate-200">{deletingUser.role}</strong>
              </p>
            </div>

            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-200 leading-relaxed mb-4">
              Ao confirmar, a conta será removida da lista de usuários e da seleção de responsáveis, todas as sessões ativas serão encerradas imediatamente e novos logins serão bloqueados. Pedidos, assinaturas e trilhas de auditoria já registrados serão preservados.
            </div>

            {deleteUserError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {deleteUserError}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => {
                  setDeletingUser(null);
                  setDeleteUserError("");
                }}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={handleConfirmDeleteUser}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition shadow-lg shadow-rose-600/30 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {isDeletingUser ? "Excluindo..." : "Confirmar exclusão"}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal de Configuração do Servidor Central */}
      {renderServerModal()}
      {/* Aviso não bloqueante de atualização publicada (preserva sessão ativa e fichas abertas) */}
      {mandatoryUpdate && !softUpdateDismissed && (
        <div
          role="status"
          aria-live="polite"
          data-testid="soft-update-notice"
          className="no-print fixed bottom-4 right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-sky-500/45 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-md space-y-3"
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300 border border-sky-500/40">
                <RefreshCw className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white leading-snug">
                  Nova versão disponível (v{mandatoryUpdate.requiredVersion})
                </p>
                <p className="mt-0.5 text-[11px] text-slate-300 leading-relaxed">
                  Sua sessão e formulários abertos continuam preservados. Salve sua ficha antes de atualizar.
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Minimizar aviso de atualização"
              data-testid="btn-soft-update-dismiss"
              onClick={() => setSoftUpdateDismissed(true)}
              className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-1 text-slate-300 hover:bg-slate-700 hover:text-white transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setSoftUpdateDismissed(true)}
              className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition"
            >
              Continuar trabalhando
            </button>
            <button
              type="button"
              disabled={isApplyingSoftUpdate}
              data-testid="btn-soft-update-apply"
              onClick={handleApplySoftUpdate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 px-3.5 py-1.5 text-[11px] font-bold text-white shadow-md shadow-sky-600/25 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isApplyingSoftUpdate ? "animate-spin" : ""}`} />
              {isApplyingSoftUpdate ? "Atualizando..." : "Atualizar agora"}
            </button>
          </div>
        </div>
      )}

      {/* MODAL DEEP-LINK ROMANEIO (?romaneio=...) */}
      {(deepLinkManifest || deepLinkManifestError) && (
        <div
          data-testid="romaneio-deeplink-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white">
                {deepLinkManifest
                  ? `Romaneio ${deepLinkManifest.manifestNumber}`
                  : "Consulta de Romaneio"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setDeepLinkManifest(null);
                  setDeepLinkManifestError(null);
                }}
                className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {deepLinkManifestError ? (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
                {deepLinkManifestError}
              </div>
            ) : deepLinkManifest ? (
              <div className="space-y-3 text-xs text-slate-200">
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950/70 p-3 border border-slate-800">
                  <div><strong>OP:</strong> {deepLinkManifest.productionOrder?.opNumber || "—"}</div>
                  <div><strong>Lote:</strong> {deepLinkManifest.opBatch?.batchNumber || "—"}</div>
                  <div><strong>Oficina:</strong> {deepLinkManifest.sewingPartner?.name || "—"}</div>
                  <div><strong>Previsão Retorno:</strong> {formatCalendarDateBR(deepLinkManifest.expectedReturnDate)}</div>
                </div>
                {(() => {
                  let sentItems: any[] = [];
                  try {
                    if (deepLinkManifest.sentItemsSnapshotJson) {
                      sentItems = JSON.parse(deepLinkManifest.sentItemsSnapshotJson);
                    }
                  } catch {}
                  if (!Array.isArray(sentItems) || sentItems.length === 0) return null;
                  return (
                    <div className="border border-slate-800 rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-950 text-slate-300">
                          <tr>
                            <th className="py-1.5 px-3 text-left">Peça / Modelagem</th>
                            <th className="py-1.5 px-3 text-left">Cor</th>
                            <th className="py-1.5 px-3 text-center">Tam.</th>
                            <th className="py-1.5 px-3 text-right">Qtd.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {sentItems.map((it, idx) => (
                            <tr key={idx}>
                              <td className="py-1.5 px-3">{it.description || it.modelName || "Peça"}</td>
                              <td className="py-1.5 px-3">{it.color || "—"}</td>
                              <td className="py-1.5 px-3 text-center font-mono">{it.size || "—"}</td>
                              <td className="py-1.5 px-3 text-right font-mono font-bold">{it.quantity ?? 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
