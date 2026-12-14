import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Search,
  RefreshCw,
  MapPin,
  Layers,
  Clock,
  Eye,
  Printer,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Radio,
  Filter,
  GitBranch,
  Package,
  History,
  Edit,
  Trash2,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket } from "../services/socket.js";
import { User } from "../types.js";
import { UniversalOrderSheetModal } from "./UniversalOrderSheetModal.js";
import { OpPrintSheetModal } from "./OpPrintSheetModal.js";
import { UserAvatar } from "./UserAvatar.js";

interface TrackingUser {
  id: string;
  name: string;
  role: string;
  avatarUrl?: string | null;
  isDeleted?: boolean;
}

interface TrackingHistoryEvent {
  id: string;
  batchId: string;
  batchNumber: string;
  subdivisionCode?: string | null;
  movementType: string;
  actionLabel: string;
  fromSectorName?: string | null;
  toSectorName?: string | null;
  occurredAt: string;
  notes?: string | null;
  author?: TrackingUser | null;
}

interface TrackingSector {
  id: string;
  sequenceOrder: number;
  code: string;
  name: string;
}

interface TrackingBatch {
  id: string;
  batchNumber: string;
  subdivisionCode?: string | null;
  quantity: number;
  batchStatus: string;
  isUnderRework: boolean;
  sectorId: string;
  sectorCode: string;
  sectorName: string;
  sequenceOrder: number;
  assignedOperator?: TrackingUser | null;
  lastMovementAt: string;
  canOperateInSector: boolean;
}

interface TrackingOrder {
  id: string;
  opNumber: string;
  quotationNumber?: string | null;
  title: string;
  customerName: string;
  teamName?: string | null;
  status: string;
  sacApprovalStatus: string;
  priority: string;
  totalQuantityOrdered: number;
  totalQuantityDelivered: number;
  percentDone?: number;
  percentDelivered?: number;
  promisedDeliveryDate?: string | null;
  situationCode: string;
  situationLabel: string;
  hasRework: boolean;
  hasMultipleSectors: boolean;
  currentSectors: TrackingSector[];
  lastMovementAt: string;
  lastMovementSummary: string;
  lastMovementAuthor?: TrackingUser | null;
  canOpenFullSheet: boolean;
  canPrintSheet: boolean;
  isSacReviewed?: boolean;
  printDocumentStatus?: string | null;
  printBlockedCode?: string | null;
  printBlockedReason?: string | null;
  history?: TrackingHistoryEvent[];
  batches: TrackingBatch[];
}

interface TrackingResponse {
  readOnlyTracking: boolean;
  isRestrictedGestor: boolean;
  authorizedSectorCodes: string[] | null;
  sectors: TrackingSector[];
  summary: {
    totalOrders: number;
    activeOrders: number;
    completedOrders: number;
    reworkOrders: number;
    multiSectorOrders: number;
    filteredCount: number;
  };
  orders: TrackingOrder[];
}

const BATCH_STATUS_LABELS: Record<string, string> = {
  WAITING: "Aguardando",
  PENDING: "Aguardando",
  IN_PROGRESS: "Em Produção",
  COMPLETED: "Concluído",
  REWORK: "Retrabalho",
  DELIVERED: "Entregue",
};

function formatDateTimeBR(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function getSituationBadgeClasses(code: string): string {
  switch (code) {
    case "COMPLETED":
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
    case "REWORK":
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    case "SAC_REJECTED":
      return "bg-orange-500/20 text-orange-300 border-orange-500/40";
    case "SAC_PENDING":
      return "bg-amber-500/20 text-amber-300 border-amber-500/40";
    case "IN_PROGRESS":
      return "bg-sky-500/20 text-sky-300 border-sky-500/40";
    case "CANCELLED":
      return "bg-slate-700/40 text-slate-400 border-slate-600";
    default:
      return "bg-indigo-500/20 text-indigo-300 border-indigo-500/40";
  }
}

function formatBatchLabel(batchNumber: string, subdivisionCode?: string | null): string {
  const bn = (batchNumber || "").trim();
  const sub = (subdivisionCode || "").trim();
  if (!sub) return bn;
  if (bn.endsWith(sub) || bn.includes(` - ${sub}`)) {
    return bn;
  }
  return `${bn} (${sub})`;
}

function getBatchBadgeClasses(batch: TrackingBatch): string {
  if (batch.isUnderRework || batch.batchStatus === "REWORK") {
    return "bg-rose-500/20 text-rose-300 border-rose-500/40";
  }
  if (batch.batchStatus === "DELIVERED") {
    return "bg-emerald-500/20 text-emerald-300 border-emerald-500/40";
  }
  if (batch.batchStatus === "IN_PROGRESS") {
    return "bg-sky-500/20 text-sky-300 border-sky-500/40";
  }
  return "bg-slate-800 text-slate-200 border-slate-700";
}

export function WorkflowTrackingPanel({ currentUser }: { currentUser: User }) {
  const [data, setData] = useState<TrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  // Filtros
  const [searchTerm, setSearchTerm] = useState("");
  const [sectorFilter, setSectorFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");

  // UI interativa
  const [expandedOpIds, setExpandedOpIds] = useState<Record<string, boolean>>({});
  const [highlightedOpId, setHighlightedOpId] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [lastRealtimeNotice, setLastRealtimeNotice] = useState<string>("");
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  // Modais condicionais (apenas para OPs permitidas pelas regras existentes)
  const [sheetOpId, setSheetOpId] = useState<string | null>(null);
  const [sheetInitialAction, setSheetInitialAction] = useState<"view" | "edit" | "delete" | null>(null);
  const [printOpId, setPrintOpId] = useState<string | null>(null);
  const [printBatchId, setPrintBatchId] = useState<string | null>(null);

  const filtersRef = useRef({ search: "", sectorCode: "ALL", status: "ALL" });
  filtersRef.current = {
    search: searchTerm,
    sectorCode: sectorFilter,
    status: statusFilter,
  };

  const fetchTracking = useCallback(async (isSilentRefresh = false) => {
    try {
      if (isSilentRefresh) setRefreshing(true);
      else setLoading(true);
      setError("");

      const res = await api.getWorkflowTracking({
        search: filtersRef.current.search,
        sectorCode: filtersRef.current.sectorCode,
        status: filtersRef.current.status,
      });
      setData(res);
      setLastSyncedAt(new Date());
    } catch (err: any) {
      setError(err.message || "Erro ao carregar Fluxo de Trabalho e Rastreio.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Recarrega quando busca/filtros mudam (com debounce leve na busca)
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchTracking(Boolean(data));
    }, searchTerm ? 200 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchTerm, sectorFilter, statusFilter]);

  // Atualização em tempo real via Socket.IO (sala dedicada tracking_GESTAO)
  // Remove apenas os listeners deste painel no unmount para manter a conexão compartilhada.
  useEffect(() => {
    const socket = getSocket();
    setSocketConnected(Boolean(socket.connected));

    const handleConnect = () => {
      setSocketConnected(true);
      fetchTracking(true);
    };

    const handleDisconnect = () => {
      setSocketConnected(false);
    };

    const handleTrackingUpdate = (payload: any) => {
      if (payload?.opId) {
        setHighlightedOpId(payload.opId);
        setTimeout(() => {
          setHighlightedOpId((prev) => (prev === payload.opId ? null : prev));
        }, 4500);
      }

      const refLabel = payload?.opNumber || payload?.batchNumber || "Pedido";
      const targetSector = payload?.toSectorName || payload?.toSectorCode || "";
      setLastRealtimeNotice(
        targetSector
          ? `Atualização em tempo real: ${refLabel} → ${targetSector}`
          : `Atualização em tempo real recebida (${refLabel})`
      );

      fetchTracking(true);
    };

    const handleSilentRefresh = () => {
      fetchTracking(true);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("op_tracking_updated", handleTrackingUpdate);
    socket.on("batch_split", handleTrackingUpdate);
    socket.on("op_subdivided", handleTrackingUpdate);
    socket.on("op_batches_renumbered", handleTrackingUpdate);
    socket.on("batch_started", handleTrackingUpdate);
    socket.on("batch_moved", handleTrackingUpdate);
    socket.on("op_status_changed", handleTrackingUpdate);
    socket.on("op_deleted", handleTrackingUpdate);
    socket.on("user_profile_updated", handleSilentRefresh);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("op_tracking_updated", handleTrackingUpdate);
      socket.off("batch_split", handleTrackingUpdate);
      socket.off("op_subdivided", handleTrackingUpdate);
      socket.off("op_batches_renumbered", handleTrackingUpdate);
      socket.off("batch_started", handleTrackingUpdate);
      socket.off("batch_moved", handleTrackingUpdate);
      socket.off("op_status_changed", handleTrackingUpdate);
      socket.off("op_deleted", handleTrackingUpdate);
      socket.off("user_profile_updated", handleSilentRefresh);
    };
  }, [fetchTracking]);

  const toggleExpandOp = (opId: string) => {
    setExpandedOpIds((prev) => ({ ...prev, [opId]: !prev[opId] }));
  };

  const orders = data?.orders || [];
  const sectors = data?.sectors || [];
  const summary = data?.summary;

  return (
    <div className="space-y-6" data-testid="workflow-tracking-panel">
      {/* CABEÇALHO DO PAINEL */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <MapPin className="h-5 w-5 text-cyan-400" />
              Fluxo de Trabalho & Rastreio Geral
            </h2>
            <span
              data-testid="tracking-realtime-badge"
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                socketConnected
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/40"
              }`}
            >
              <Radio className={`h-3 w-3 ${socketConnected ? "animate-pulse" : ""}`} />
              {socketConnected ? "Tempo Real Ativo" : "Reconectando..."}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Localize qualquer Ordem de Produção na fábrica em tempo real, com posição e status individual de todos os lotes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {lastSyncedAt && (
            <span className="text-[11px] text-slate-500 hidden sm:inline">
              Atualizado às {lastSyncedAt.toLocaleTimeString("pt-BR")}
            </span>
          )}
          <button
            type="button"
            onClick={() => fetchTracking(true)}
            disabled={refreshing}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* AVISO DE SEPARAÇÃO DE PERMISSÕES PARA GESTOR VINCULADO */}
      {data?.isRestrictedGestor && (
        <div
          data-testid="tracking-readonly-notice"
          className="flex items-start gap-3 rounded-xl border border-cyan-500/30 bg-cyan-950/20 px-4 py-3 text-xs text-cyan-200"
        >
          <Lock className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
          <div>
            <strong className="text-cyan-100">Rastreio Geral em Modo Consulta:</strong> Você pode localizar e acompanhar em tempo real a posição de todas as OPs da fábrica. Abrir ficha completa, imprimir, baixar anexos, aprovar ou movimentar lotes permanece liberado exclusivamente para os setores vinculados ao seu perfil ({currentUser.sectors?.map((s) => s.name).join(", ") || "seus setores"}).
          </div>
        </div>
      )}

      {/* NOTIFICAÇÃO DE EVENTO EM TEMPO REAL */}
      {lastRealtimeNotice && (
        <div
          data-testid="tracking-realtime-notice"
          className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/25 px-4 py-2 text-xs text-emerald-300"
        >
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            {lastRealtimeNotice}
          </span>
          <button
            type="button"
            onClick={() => setLastRealtimeNotice("")}
            className="text-[11px] text-emerald-400/80 hover:text-emerald-200"
          >
            Ocultar
          </button>
        </div>
      )}

      {/* CARDS RESUMO */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Total de OPs
            </span>
            <p className="mt-1 text-2xl font-black text-white font-mono">{summary.totalOrders}</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
              Em Produção
            </span>
            <p className="mt-1 text-2xl font-black text-sky-300 font-mono">{summary.activeOrders}</p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              Lotes em Setores Dif.
            </span>
            <p className="mt-1 text-2xl font-black text-amber-300 font-mono">
              {summary.multiSectorOrders}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
              Em Retrabalho
            </span>
            <p className="mt-1 text-2xl font-black text-rose-300 font-mono">
              {summary.reworkOrders}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
              Concluídas
            </span>
            <p className="mt-1 text-2xl font-black text-emerald-300 font-mono">
              {summary.completedOrders}
            </p>
          </div>
        </div>
      )}

      {/* BARRA DE BUSCA E FILTROS (OP, SETOR E STATUS) */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              data-testid="tracking-search-input"
              placeholder="Buscar por número da OP, cliente, equipe, pré-venda ou lote..."
              className="w-full rounded-xl bg-slate-950 border border-slate-700 pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />
          </div>

          <div className="md:col-span-4 relative">
            <Filter className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400 pointer-events-none" />
            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              data-testid="tracking-sector-filter"
              aria-label="Filtrar por setor"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 pl-8 pr-3 py-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="ALL">Todos os Setores (01 a 14)</option>
              {sectors.map((sec) => (
                <option key={sec.id} value={sec.code}>
                  {String(sec.sequenceOrder).padStart(2, "0")}. {sec.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              data-testid="tracking-status-filter"
              aria-label="Filtrar por status"
              className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
            >
              <option value="ALL">Todas as Situações</option>
              <option value="ACTIVE">Ativas em Produção</option>
              <option value="WAITING">Aguardando na Fila</option>
              <option value="IN_PROGRESS">Em Execução</option>
              <option value="SAC_PENDING">Aguardando Validação SAC</option>
              <option value="SAC_REJECTED">Reprovadas no SAC</option>
              <option value="REWORK">Em Retrabalho</option>
              <option value="SPLIT_SECTORS">Lotes em Setores Diferentes</option>
              <option value="COMPLETED">Concluídas / Entregues</option>
              <option value="CANCELLED">Canceladas</option>
            </select>
          </div>
        </div>

        {(searchTerm || sectorFilter !== "ALL" || statusFilter !== "ALL") && (
          <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400 border-t border-slate-800/80 pt-2.5">
            <span>
              Exibindo <strong className="text-white">{orders.length}</strong> OP(s) correspondente(s)
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchTerm("");
                setSectorFilter("ALL");
                setStatusFilter("ALL");
              }}
              className="text-cyan-400 hover:text-cyan-300 font-semibold"
            >
              Limpar filtros
            </button>
          </div>
        )}
      </div>

      {/* ERRO */}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* TABELA DE RASTREIO GERAL */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 shadow-xl overflow-hidden">
        {loading && !data ? (
          <div className="py-16 text-center text-xs text-slate-400">
            <RefreshCw className="h-6 w-6 animate-spin text-cyan-400 mx-auto mb-2" />
            Carregando localização das Ordens de Produção...
          </div>
        ) : orders.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-400">
            <Package className="h-9 w-9 text-slate-600 mx-auto mb-2" />
            <p className="font-semibold text-slate-300">Nenhuma OP encontrada</p>
            <p className="mt-1 text-slate-500">
              Ajuste os filtros de busca, setor ou situação para visualizar os pedidos.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse" data-testid="tracking-orders-table">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  <th className="py-3 px-3">Nº da OP</th>
                  <th className="py-3 px-3">Cliente / Equipe</th>
                  <th className="py-3 px-3">Situação</th>
                  <th className="py-3 px-3">Setor Atual / Lotes</th>
                  <th className="py-3 px-3">Última Movimentação</th>
                  <th className="py-3 px-3 text-right">Consulta / Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {orders.map((op) => {
                  const isExpanded = Boolean(expandedOpIds[op.id]);
                  const isHighlighted = highlightedOpId === op.id;

                  return (
                    <React.Fragment key={op.id}>
                      <tr
                        data-testid={`tracking-row-${op.opNumber}`}
                        className={`transition-colors ${
                          isHighlighted
                            ? "bg-emerald-500/15"
                            : isExpanded
                            ? "bg-slate-800/50"
                            : "hover:bg-slate-800/30"
                        }`}
                      >
                        {/* Nº DA OP */}
                        <td className="py-3 px-3 align-top">
                          <button
                            type="button"
                            onClick={() => toggleExpandOp(op.id)}
                            className="flex items-start gap-1.5 text-left group"
                            title="Expandir ou recolher detalhes dos lotes"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-slate-500 group-hover:text-cyan-400 shrink-0 mt-0.5" />
                            )}
                            <div>
                              <span className="font-mono text-sm font-extrabold text-white group-hover:text-cyan-300">
                                {op.opNumber}
                              </span>
                              {op.quotationNumber && (
                                <span className="block font-mono text-[10px] text-slate-400">
                                  Ref: {op.quotationNumber}
                                </span>
                              )}
                              <span className="block text-[10px] text-slate-500 mt-0.5">
                                {op.totalQuantityOrdered} pcs • {op.batches.length} lote(s)
                              </span>
                              {typeof op.percentDone === "number" && (
                                <span className="block text-[10px] text-sky-400 font-semibold mt-0.5">
                                  Rota: {op.percentDone}% · Entregue: {op.percentDelivered ?? 0}%
                                </span>
                              )}
                            </div>
                          </button>
                        </td>

                        {/* CLIENTE / EQUIPE */}
                        <td className="py-3 px-3 align-top">
                          <div className="font-semibold text-slate-100">{op.customerName}</div>
                          {op.teamName && (
                            <div className="text-[11px] text-cyan-300/90 font-medium mt-0.5">
                              Equipe: {op.teamName}
                            </div>
                          )}
                          {op.title && op.title !== op.teamName && (
                            <div className="text-[11px] text-slate-400 truncate max-w-[230px]">
                              {op.title}
                            </div>
                          )}
                        </td>

                        {/* SITUAÇÃO */}
                        <td className="py-3 px-3 align-top">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${getSituationBadgeClasses(
                              op.situationCode
                            )}`}
                          >
                            {op.hasRework && <AlertTriangle className="h-3 w-3" />}
                            {op.situationLabel}
                          </span>
                          {op.hasMultipleSectors && (
                            <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                              <GitBranch className="h-3 w-3" />
                              Lotes em {op.currentSectors.length} setores
                            </div>
                          )}
                        </td>

                        {/* SETOR ATUAL / SETOR E STATUS POR LOTE */}
                        <td className="py-3 px-3 align-top">
                          {op.hasMultipleSectors ? (
                            <div className="space-y-1.5">
                              {op.batches.map((b) => (
                                <div
                                  key={b.id}
                                  data-testid={`tracking-batch-${b.batchNumber}`}
                                  className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-950/70 border border-slate-800 px-2 py-1"
                                >
                                  <span className="font-mono text-[10px] font-bold text-slate-200">
                                    {formatBatchLabel(b.batchNumber, b.subdivisionCode)}
                                  </span>
                                  <span className="text-[10px] font-semibold text-cyan-300">
                                    {String(b.sequenceOrder).padStart(2, "0")}. {b.sectorName}
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-400">
                                    ({b.quantity} pcs)
                                  </span>
                                  <span
                                    className={`rounded border px-1.5 py-0.2 text-[9px] font-bold uppercase ${getBatchBadgeClasses(
                                      b
                                    )}`}
                                  >
                                    {b.isUnderRework
                                      ? "Retrabalho"
                                      : BATCH_STATUS_LABELS[b.batchStatus] || b.batchStatus}
                                  </span>
                                  {b.assignedOperator && (
                                    <span
                                      data-testid={`tracking-batch-owner-${b.id}`}
                                      className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/30 pl-0.5 pr-2 py-0.5 text-[10px] font-semibold text-sky-200"
                                      title={`Responsável atual: ${b.assignedOperator.name}`}
                                    >
                                      <UserAvatar
                                        name={b.assignedOperator.name}
                                        avatarUrl={b.assignedOperator.avatarUrl}
                                        size="xs"
                                      />
                                      <span className="truncate max-w-[110px]">
                                        {b.assignedOperator.name}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <div className="flex flex-wrap gap-1.5">
                                {op.currentSectors.length > 0 ? (
                                  op.currentSectors.map((sec) => (
                                    <span
                                      key={sec.id}
                                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 border border-slate-700 px-2.5 py-1 text-[11px] font-bold text-white"
                                    >
                                      <span className="font-mono text-[10px] text-cyan-400">
                                        {String(sec.sequenceOrder).padStart(2, "0")}
                                      </span>
                                      {sec.name}
                                    </span>
                                  ))
                                ) : (
                                  <span className="text-slate-500">Sem setor</span>
                                )}
                              </div>
                              {op.batches.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  {op.batches.map((b) => (
                                    <span
                                      key={b.id}
                                      data-testid={`tracking-batch-${b.batchNumber}`}
                                      className="inline-flex items-center gap-1.5 rounded bg-slate-950/70 border border-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-200"
                                    >
                                      <span>
                                        {formatBatchLabel(b.batchNumber, b.subdivisionCode)}{" "}
                                        <span className="text-slate-400">({b.quantity} pcs)</span>
                                      </span>
                                      {b.assignedOperator && (
                                        <span
                                          data-testid={`tracking-batch-owner-${b.id}`}
                                          className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/30 pl-0.5 pr-1.5 py-0.2 font-sans text-[10px] font-semibold text-sky-200"
                                          title={`Responsável atual: ${b.assignedOperator.name}`}
                                        >
                                          <UserAvatar
                                            name={b.assignedOperator.name}
                                            avatarUrl={b.assignedOperator.avatarUrl}
                                            size="xs"
                                          />
                                          <span className="truncate max-w-[110px]">
                                            {b.assignedOperator.name}
                                          </span>
                                        </span>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              )}
                              <button
                                type="button"
                                data-testid={`tracking-expand-${op.opNumber}`}
                                onClick={() => toggleExpandOp(op.id)}
                                className="text-[10px] text-cyan-400 hover:underline flex items-center gap-1 pt-0.5"
                              >
                                <History className="h-3 w-3" />
                                {isExpanded
                                  ? "Ocultar detalhes e histórico"
                                  : `Ver lotes e histórico (${op.history?.length || 0})`}
                              </button>
                            </div>
                          )}
                        </td>

                        {/* DATA E HORA DA ÚLTIMA MOVIMENTAÇÃO */}
                        <td className="py-3 px-3 align-top">
                          <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-slate-200">
                            <Clock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                            {formatDateTimeBR(op.lastMovementAt)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            {op.lastMovementSummary}
                          </div>
                          {op.lastMovementAuthor && (
                            <div
                              data-testid={`tracking-last-author-${op.opNumber}`}
                              className="mt-1.5 flex items-center gap-1.5"
                            >
                              <UserAvatar
                                name={op.lastMovementAuthor.name}
                                avatarUrl={op.lastMovementAuthor.avatarUrl}
                                size="xs"
                              />
                              <span className="text-[11px] font-semibold text-slate-200 truncate max-w-[160px]">
                                {op.lastMovementAuthor.name}
                              </span>
                              {op.lastMovementAuthor.isDeleted && (
                                <span className="rounded bg-slate-800 px-1.5 py-0.2 text-[9px] text-slate-400 border border-slate-700">
                                  Conta excluída
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* AÇÕES RESPEITANDO RIGOROSAMENTE AS PERMISSÕES EXISTENTES */}
                        <td className="py-3 px-3 align-top text-right">
                          {op.canOpenFullSheet || op.canPrintSheet ? (
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {op.canOpenFullSheet && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSheetInitialAction("view");
                                    setSheetOpId(op.id);
                                  }}
                                  data-testid={`tracking-btn-sheet-${op.opNumber}`}
                                  className="inline-flex items-center gap-1 rounded-lg bg-sky-950 hover:bg-sky-900 border border-sky-800 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition"
                                  title="Abrir Ficha Universal da OP"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  Ficha
                                </button>
                              )}
                              {currentUser?.role === "ADMIN" && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSheetInitialAction("edit");
                                      setSheetOpId(op.id);
                                    }}
                                    data-testid={`tracking-btn-edit-${op.opNumber}`}
                                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600/20 hover:bg-amber-600 border border-amber-500/40 px-2 py-1.5 text-[11px] font-semibold text-amber-300 hover:text-white transition"
                                    title="Editar Ficha da OP em qualquer setor (Exclusivo Administrador)"
                                  >
                                    <Edit className="h-3.5 w-3.5" />
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSheetInitialAction("delete");
                                      setSheetOpId(op.id);
                                    }}
                                    data-testid={`tracking-btn-delete-${op.opNumber}`}
                                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600/20 hover:bg-rose-600 border border-rose-500/40 px-2 py-1.5 text-[11px] font-semibold text-rose-300 hover:text-white transition"
                                    title="Excluir OP permanentemente (Exclusivo Administrador)"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    Excluir
                                  </button>
                                </>
                              )}
                              {op.canPrintSheet && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPrintBatchId(null);
                                    setPrintOpId(op.id);
                                  }}
                                  data-testid={`tracking-btn-print-${op.opNumber}`}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/40 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:text-white transition"
                                  title={
                                    op.isSacReviewed
                                      ? "Imprimir Ficha da OP (PEDIDO APROVADO)"
                                      : "Imprimir Ficha como ORÇAMENTO (aguardando confirmação do SAC)"
                                  }
                                >
                                  <Printer className="h-3.5 w-3.5" />
                                  Imprimir
                                </button>
                              )}
                            </div>
                          ) : (
                            <span
                              data-testid={`tracking-readonly-badge-${op.opNumber}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[10px] font-semibold text-slate-400"
                              title="Fora dos seus setores vinculados — visualização restrita ao rastreio de localização"
                            >
                              <Lock className="h-3 w-3 text-slate-500" />
                              Somente Consulta
                            </span>
                          )}
                        </td>
                      </tr>

                      {/* LINHA EXPANDIDA: DETALHE DE TODOS OS LOTES DA OP */}
                      {isExpanded && (
                        <tr className="bg-slate-950/60">
                          <td colSpan={6} className="px-4 py-3 border-t border-slate-800/80">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                              <Layers className="h-3.5 w-3.5 text-cyan-400" />
                              Detalhamento dos Lotes — {op.opNumber}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {op.batches.map((b) => (
                                <div
                                  key={b.id}
                                  className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 flex flex-col gap-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono text-xs font-bold text-white">
                                      {formatBatchLabel(b.batchNumber, b.subdivisionCode)}
                                    </span>
                                    <span className="font-mono text-[11px] font-semibold text-slate-300">
                                      {b.quantity} pcs
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-semibold text-cyan-300">
                                      {String(b.sequenceOrder).padStart(2, "0")}. {b.sectorName}
                                    </span>
                                    <span
                                      className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${getBatchBadgeClasses(
                                        b
                                      )}`}
                                    >
                                      {b.isUnderRework
                                        ? "Em Retrabalho"
                                        : BATCH_STATUS_LABELS[b.batchStatus] || b.batchStatus}
                                    </span>
                                  </div>
                                  {b.assignedOperator ? (
                                    <div className="flex items-center gap-2 rounded-lg bg-sky-500/10 border border-sky-500/20 px-2 py-1.5 mt-0.5">
                                      <UserAvatar
                                        name={b.assignedOperator.name}
                                        avatarUrl={b.assignedOperator.avatarUrl}
                                        size="xs"
                                      />
                                      <div className="min-w-0 leading-tight">
                                        <span className="block text-[9px] uppercase tracking-wider text-slate-400 font-semibold">
                                          Responsável atual
                                        </span>
                                        <span className="block text-[11px] font-bold text-sky-200 truncate">
                                          {b.assignedOperator.name}
                                        </span>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-slate-500 italic">
                                      Sem responsável atribuído nesta etapa
                                    </div>
                                  )}
                                  <div className="text-[10px] text-slate-400 flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                                    <span>Últ. mov.: {formatDateTimeBR(b.lastMovementAt)}</span>
                                    <div className="flex items-center gap-1.5">
                                      {op.canPrintSheet && op.batches.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setPrintBatchId(b.id);
                                            setPrintOpId(op.id);
                                          }}
                                          data-testid={`tracking-btn-print-batch-${b.id}`}
                                          className="inline-flex items-center gap-1 rounded bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/40 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 hover:text-white transition"
                                          title={`Imprimir Ficha do Lote ${b.subdivisionCode || b.batchNumber}`}
                                        >
                                          <Printer className="h-3 w-3" />
                                          {b.subdivisionCode || "Lote"}
                                        </button>
                                      )}
                                      {!b.canOperateInSector && (
                                        <span className="text-slate-500">Consulta</span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* HISTÓRICO DE AÇÕES E AUTORIA NO RASTREIO */}
                            <div
                              data-testid={`tracking-history-${op.opNumber}`}
                              className="mt-4 pt-3 border-t border-slate-800/80"
                            >
                              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                                <History className="h-3.5 w-3.5 text-sky-400" />
                                Histórico de Ações e Autoria ({op.history?.length || 0})
                              </div>

                              {!op.history || op.history.length === 0 ? (
                                <p className="text-[11px] text-slate-500 italic">
                                  Nenhuma movimentação operacional registrada ainda para esta OP.
                                </p>
                              ) : (
                                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                                  {op.history.map((ev) => (
                                    <div
                                      key={ev.id}
                                      data-testid={`tracking-history-item-${ev.id}`}
                                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2.5"
                                    >
                                      <div className="flex items-start gap-2.5 min-w-0">
                                        <UserAvatar
                                          name={ev.author?.name || "Sistema"}
                                          avatarUrl={ev.author?.avatarUrl}
                                          size="sm"
                                        />
                                        <div className="min-w-0">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-xs font-bold text-white">
                                              {ev.author?.name || "Sistema"}
                                            </span>
                                            {ev.author?.isDeleted && (
                                              <span className="rounded bg-slate-800 px-1.5 py-0.2 text-[9px] font-semibold text-slate-400 border border-slate-700">
                                                Conta excluída
                                              </span>
                                            )}
                                            <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-cyan-300 border border-slate-700">
                                              {formatBatchLabel(ev.batchNumber, ev.subdivisionCode)}
                                            </span>
                                          </div>
                                          <p className="text-xs text-slate-200 mt-0.5">
                                            {ev.actionLabel}
                                          </p>
                                          {ev.notes && (
                                            <p className="text-[11px] text-slate-400 mt-0.5 whitespace-pre-wrap break-words">
                                              {ev.notes}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      <div className="shrink-0 flex items-center gap-1.5 font-mono text-[11px] text-slate-400 sm:text-right pl-10 sm:pl-0">
                                        <Clock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                        <span>{formatDateTimeBR(ev.occurredAt)}</span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL FICHA UNIVERSAL (ABRE APENAS QUANDO op.canOpenFullSheet === true) */}
      <UniversalOrderSheetModal
        isOpen={Boolean(sheetOpId)}
        onClose={() => {
          setSheetOpId(null);
          setSheetInitialAction(null);
        }}
        opId={sheetOpId || undefined}
        currentUser={currentUser}
        initialAction={sheetInitialAction}
        onOrderUpdated={() => fetchTracking(true)}
        onOrderDeleted={() => fetchTracking(true)}
      />

      {/* MODAL DE IMPRESSÃO A4 (ABRE APENAS QUANDO op.canPrintSheet === true) */}
      <OpPrintSheetModal
        isOpen={Boolean(printOpId)}
        onClose={() => {
          setPrintOpId(null);
          setPrintBatchId(null);
        }}
        opId={printOpId || undefined}
        batchId={printBatchId}
        currentUser={currentUser}
      />
    </div>
  );
}
