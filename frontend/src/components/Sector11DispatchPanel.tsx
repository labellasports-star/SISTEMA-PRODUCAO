import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  Truck,
  Scissors,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  History,
  FileText,
  Printer,
  Calendar,
  Lock,
  X,
  Search,
  RefreshCw,
  Clock,
  ShieldCheck,
  Building2,
  User as UserIcon,
  Eye,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api, getServerUrl } from "../services/api.js";
import { getSocket, joinSectorRoom } from "../services/socket.js";
import { User, SewingPartner, DispatchManifest } from "../types.js";
import { UniversalOrderSheetModal } from "./UniversalOrderSheetModal.js";
import { UserAvatar } from "./UserAvatar.js";
import { formatCalendarDateBR } from "../utils/dateUtils.js";

interface Sector11DispatchPanelProps {
  currentUser: User;
}

export function Sector11DispatchPanel({ currentUser }: Sector11DispatchPanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [queueData, setQueueData] = useState<any>(null);
  const [partners, setPartners] = useState<SewingPartner[]>([]);
  const [filterTab, setFilterTab] = useState<"ALL" | "WAITING" | "IN_PROGRESS" | "DISPATCHED">("ALL");
  const [showDispatchReport, setShowDispatchReport] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportData, setReportData] = useState<{
    activePeriodStart: string | null;
    viewingClosing: any | null;
    items: any[];
    closedReports: any[];
  }>({ activePeriodStart: null, viewingClosing: null, items: [], closedReports: [] });
  const [selectedClosingId, setSelectedClosingId] = useState<string>("");
  const [closingNotes, setClosingNotes] = useState("");
  const [isClosingReport, setIsClosingReport] = useState(false);

  const loadDispatchReport = async (closingId?: string) => {
    try {
      setReportLoading(true);
      const res = await api.getDispatchReport(closingId ? { closingId } : undefined);
      setReportData(res);
    } catch (err: any) {
      setError(err.message || "Erro ao carregar relatório de envios.");
    } finally {
      setReportLoading(false);
    }
  };

  const handleCloseDispatchReport = async () => {
    if (!window.confirm("Confirmar fechamento do relatório atual? Os envios até este momento serão arquivados no histórico e a lista principal passará a exibir apenas novos envios após o fechamento.")) {
      return;
    }
    try {
      setIsClosingReport(true);
      const res = await api.closeDispatchReport(closingNotes.trim() || undefined);
      setSuccessMsg(res.message);
      setClosingNotes("");
      setSelectedClosingId("");
      await loadDispatchReport();
    } catch (err: any) {
      setError(err.message || "Erro ao fechar relatório.");
    } finally {
      setIsClosingReport(false);
    }
  };

  // Modais
  const [selectedBatch, setSelectedBatch] = useState<any>(null);
  const [isDispatchModalOpen, setIsDispatchModalOpen] = useState(false);
  const [isManifestModalOpen, setIsManifestModalOpen] = useState(false);
  const [isReturnModalOpen, setIsReturnModalOpen] = useState(false);
  const [isSheetModalOpen, setIsSheetModalOpen] = useState(false);
  const [selectedSheetBatchId, setSelectedSheetBatchId] = useState<string | null>(null);
  const [activeManifest, setActiveManifest] = useState<DispatchManifest | null>(null);

  // Form State do Despache
  const [selectedPartnerId, setSelectedPartnerId] = useState("");
  const [expectedReturnDate, setExpectedReturnDate] = useState("");
  const [sizeGrid, setSizeGrid] = useState<Record<string, number>>({});
  const [gridLoadedFromSheet, setGridLoadedFromSheet] = useState(false);
  const [customSizeToAdd, setCustomSizeToAdd] = useState("");
  const [operatorPin, setOperatorPin] = useState("");
  const [dispatchNotes, setDispatchNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const EXTRA_SIZE_OPTIONS = [
    "2ANOS", "4ANOS", "6ANOS", "8ANOS", "10ANOS", "12ANOS", "14ANOS", "16ANOS",
    "PP", "P", "M", "G", "GG", "XG", "XXG", "XGG", "X1", "X2", "X3", "X4", "X5", "X6", "U",
  ];

  const GENDER_SHORT: Record<string, string> = {
    MASCULINO: "Masc.",
    FEMININO: "Fem.",
    INFANTIL: "Inf.",
    UNISSEX: "Unissex",
  };

  const extractRealBatchSizeGrid = (batch: any): { grid: Record<string, number>; fromSheet: boolean } => {
    if (
      batch?.resolvedSizeGrid &&
      typeof batch.resolvedSizeGrid === "object" &&
      Object.keys(batch.resolvedSizeGrid).length > 0
    ) {
      const clean: Record<string, number> = {};
      let sum = 0;
      for (const [k, v] of Object.entries(batch.resolvedSizeGrid)) {
        const qty = Number(v) || 0;
        if (k.trim() && qty > 0) {
          clean[k.trim()] = qty;
          sum += qty;
        }
      }
      if (sum === Number(batch.quantity || 0) && sum > 0) {
        return { grid: clean, fromSheet: true };
      }
    }

    // Fallback defensivo para lote único 1/1 usando os itens reais da cotação
    const opBatches = batch?.productionOrder?.batches || [];
    const qItems = batch?.productionOrder?.quotation?.items || [];
    if (opBatches.length <= 1 && qItems.length > 0) {
      const clean: Record<string, number> = {};
      let sum = 0;
      for (const it of qItems) {
        const qty = Number(it.quantity || 0);
        const sz = String(it.size || "").trim();
        if (sz && qty > 0) {
          clean[sz] = (clean[sz] || 0) + qty;
          sum += qty;
        }
      }
      if (sum === Number(batch.quantity || 0) && sum > 0) {
        return { grid: clean, fromSheet: true };
      }
    }

    return {
      grid: { PP: 0, P: 0, M: 0, G: 0, GG: 0, XG: 0 },
      fromSheet: false,
    };
  };

  // Form State de Devolução / Retrabalho
  const [returnTargetSector, setReturnTargetSector] = useState("SEPARACAO");
  const [returnReason, setReturnReason] = useState("");
  const [returnPin, setReturnPin] = useState("");

  const totalGridPieces = Object.values(sizeGrid).reduce((acc, qty) => acc + (Number(qty) || 0), 0);

  // Carregar dados da fila e oficinas ativas
  const loadData = async () => {
    try {
      setLoading(true);
      setError("");

      // 1. Fila do Setor 11 (DESPACHE_OFICINA ou COSTURA seq 11)
      let queueRes = null;
      try {
        queueRes = await api.get("/production/queue/DESPACHE_OFICINA");
      } catch {
        queueRes = await api.get("/production/queue/COSTURA");
      }
      setQueueData(queueRes);

      // 2. Oficinas cadastradas
      const partnersRes = await api.get("/sewing-partners");
      const activePartners = Array.isArray(partnersRes)
        ? partnersRes.filter((p: any) => p.isActive)
        : [];
      setPartners(activePartners);
      if (activePartners.length > 0 && !selectedPartnerId) {
        setSelectedPartnerId(activePartners[0].id);
      }
    } catch (err: any) {
      console.error("Erro ao carregar dados do setor 11:", err);
      setError(err.message || "Erro ao carregar fila de despache para oficinas.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();

    // Data padrão de retorno: 7 dias a partir de hoje às 17h
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 7);
    defaultDate.setHours(17, 0, 0, 0);
    setExpectedReturnDate(defaultDate.toISOString().slice(0, 16));

    joinSectorRoom("DESPACHE_OFICINA");
    const socket = getSocket();

    const handleRealtimeUpdate = () => {
      loadData();
    };
    const handleReconnect = () => {
      joinSectorRoom("DESPACHE_OFICINA");
      loadData();
    };

    socket.on("connect", handleReconnect);
    socket.on("batch_dispatched", handleRealtimeUpdate);
    socket.on("batch_moved", handleRealtimeUpdate);
    socket.on("batch_returned", handleRealtimeUpdate);
    socket.on("batch_started", handleRealtimeUpdate);
    socket.on("batch_split", handleRealtimeUpdate);
    socket.on("op_subdivided", handleRealtimeUpdate);
    socket.on("op_batches_renumbered", handleRealtimeUpdate);
    socket.on("user_profile_updated", handleRealtimeUpdate);
    socket.on("sewing_partners_updated", handleRealtimeUpdate);
    socket.on("op_deleted", handleRealtimeUpdate);

    return () => {
      // Remove apenas os listeners deste painel, preservando a conexão Socket.IO compartilhada
      socket.off("connect", handleReconnect);
      socket.off("batch_dispatched", handleRealtimeUpdate);
      socket.off("batch_moved", handleRealtimeUpdate);
      socket.off("batch_returned", handleRealtimeUpdate);
      socket.off("batch_started", handleRealtimeUpdate);
      socket.off("batch_split", handleRealtimeUpdate);
      socket.off("op_subdivided", handleRealtimeUpdate);
      socket.off("op_batches_renumbered", handleRealtimeUpdate);
      socket.off("user_profile_updated", handleRealtimeUpdate);
      socket.off("sewing_partners_updated", handleRealtimeUpdate);
      socket.off("op_deleted", handleRealtimeUpdate);
    };
  }, []);

  // Iniciar lote no setor
  const handleStartBatch = async (batchId: string) => {
    try {
      setSubmitting(true);
      await api.post(`/production/batches/${batchId}/start`, { notes: "Iniciada separação para envio a oficina" });
      setSuccessMsg("Lote iniciado com sucesso no setor de Despache.");
      setTimeout(() => setSuccessMsg(""), 4000);
      loadData();
    } catch (err: any) {
      alert(err.message || "Erro ao iniciar lote.");
    } finally {
      setSubmitting(false);
    }
  };

  // Abrir modal de despache carregando automaticamente a grade e peças reais do lote
  const handleOpenDispatchModal = (batch: any) => {
    setSelectedBatch(batch);
    const { grid, fromSheet } = extractRealBatchSizeGrid(batch);
    setSizeGrid(grid);
    setGridLoadedFromSheet(fromSheet);
    setCustomSizeToAdd("");
    setOperatorPin("");
    setDispatchNotes("");
    setIsDispatchModalOpen(true);
  };

  const handleAddSizeToGrid = (sz: string) => {
    const clean = sz.trim().toUpperCase();
    if (!clean) return;
    if (!(clean in sizeGrid)) {
      setSizeGrid((prev) => ({ ...prev, [clean]: 0 }));
    }
    setCustomSizeToAdd("");
  };

  // Submeter Despache
  const handleConfirmDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch) return;

    if (totalGridPieces !== selectedBatch.quantity) {
      alert(`Atenção: A soma da grade (${totalGridPieces} peças) deve ser exatamente igual à quantidade do lote (${selectedBatch.quantity} peças).`);
      return;
    }

    if (!operatorPin || operatorPin.length < 4) {
      alert("Informe seu PIN de assinatura digital (mínimo 4 dígitos).");
      return;
    }

    const cleanSizeGrid: Record<string, number> = {};
    for (const [k, v] of Object.entries(sizeGrid)) {
      const qty = Number(v) || 0;
      if (k.trim() && qty > 0) {
        cleanSizeGrid[k.trim()] = qty;
      }
    }

    try {
      setSubmitting(true);
      const res = await api.post(`/production/batches/${selectedBatch.id}/dispatch`, {
        sewingPartnerId: selectedPartnerId,
        expectedReturnDate: new Date(expectedReturnDate).toISOString(),
        sizeGridBreakdown: cleanSizeGrid,
        pin: operatorPin,
        notes: dispatchNotes || undefined,
      });

      setIsDispatchModalOpen(false);
      setActiveManifest(res.manifest);
      setIsManifestModalOpen(true);
      setSuccessMsg(`Lote despachado com sucesso! Romaneio ${res.manifest.manifestNumber} gerado.`);
      loadData();
    } catch (err: any) {
      alert(err.message || "Erro ao realizar despache para oficina.");
    } finally {
      setSubmitting(false);
    }
  };

  // Visualizar Romaneio já emitido
  const handleViewManifest = async (batchId: string) => {
    try {
      const manifest = await api.get(`/production/dispatch/manifests/by-batch/${batchId}`);
      setActiveManifest(manifest);
      setIsManifestModalOpen(true);
    } catch (err: any) {
      alert(err.message || "Nenhum romaneio de envio encontrado para este lote.");
    }
  };

  // Reimpressão do Romaneio com auditoria
  const handleReprintManifest = async (manifestId: string) => {
    try {
      setSubmitting(true);
      const res = await api.post(`/production/dispatch/manifests/${manifestId}/reprint`, {
        reason: "Reimpressão solicitada no terminal de despacho",
      });
      setActiveManifest(res.manifest);
      setSuccessMsg(`Reimpressão registrada com sucesso! Total de vias: ${res.manifest.reprintCount}.`);
      document.body.classList.add("pcp-printing-op-sheet");
      const cleanup = () => {
        document.body.classList.remove("pcp-printing-op-sheet");
        window.removeEventListener("afterprint", cleanup);
      };
      window.addEventListener("afterprint", cleanup);
      setTimeout(() => {
        window.print();
        setTimeout(cleanup, 1500);
      }, 60);
    } catch (err: any) {
      alert(err.message || "Erro ao registrar reimpressão.");
    } finally {
      setSubmitting(false);
    }
  };

  // Devolução para retrabalho
  const handleConfirmReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch) return;

    try {
      setSubmitting(true);
      await api.post(`/production/batches/${selectedBatch.id}/return`, {
        pin: returnPin,
        targetSectorCode: returnTargetSector,
        reason: returnReason,
      });

      setIsReturnModalOpen(false);
      setSuccessMsg("Lote devolvido com sucesso para conferência anterior.");
      loadData();
    } catch (err: any) {
      alert(err.message || "Erro ao devolver lote.");
    } finally {
      setSubmitting(false);
    }
  };

  const batches = queueData?.batches || [];
  const filteredBatches = batches.filter((b: any) => {
    if (filterTab === "WAITING") return b.batchStatus === "WAITING";
    if (filterTab === "IN_PROGRESS") return b.batchStatus === "IN_PROGRESS";
    if (filterTab === "DISPATCHED") return b.batchStatus === "COMPLETED" || b.dispatchManifests?.length > 0;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Cabeçalho do Setor 11 */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <Truck className="w-8 h-8" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  SETOR 11
                </span>
                <h1 className="text-2xl font-bold text-white">Despache para Oficina de Costura</h1>
              </div>
              <p className="text-slate-400 text-sm mt-1">
                Remessas com Romaneio de Envio sequencial, controle de grade, prazo e assinatura digital HMAC.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                const next = !showDispatchReport;
                setShowDispatchReport(next);
                if (next) loadDispatchReport(selectedClosingId || undefined);
              }}
              data-testid="btn-toggle-dispatch-report"
              className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition border ${
                showDispatchReport
                  ? "bg-amber-600 text-white border-amber-500"
                  : "bg-amber-600/20 text-amber-300 hover:bg-amber-600/30 border-amber-500/30"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Relatório de Envios
            </button>
            <button
              onClick={() => api.downloadDispatchXlsx(undefined, selectedClosingId || undefined).catch((err) => setError(err.message))}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600/20 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-600/30 transition border border-emerald-500/30"
            >
              <FileText className="w-3.5 h-3.5" />
              Exportar Planilha (.xlsx)
            </button>
            <button
              onClick={loadData}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 transition border border-slate-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              Atualizar
            </button>
          </div>
        </div>

        {/* Mensagens de Sucesso ou Erro */}
        {successMsg && (
          <div className="mt-4 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center gap-2 text-sm">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}
        {error && (
          <div className="mt-4 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-center gap-2 text-sm">
            <AlertTriangle className="w-5 h-5 text-rose-400 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Contadores da Fila */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-6">
          <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Total na Fila</span>
            <div className="text-2xl font-bold text-white mt-1">{queueData?.totalBatches || 0}</div>
          </div>
          <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
            <span className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider">Aguardando Envio</span>
            <div className="text-2xl font-bold text-amber-300 mt-1">{queueData?.waitingCount || 0}</div>
          </div>
          <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
            <span className="text-[11px] font-semibold text-sky-400 uppercase tracking-wider">Em Separação</span>
            <div className="text-2xl font-bold text-sky-300 mt-1">{queueData?.inProgressCount || 0}</div>
          </div>
          <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800">
            <span className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">Oficinas Ativas</span>
            <div className="text-2xl font-bold text-emerald-300 mt-1">{partners.length}</div>
          </div>
        </div>

        {/* Tabs de Filtro */}
        <div className="flex border-b border-slate-800 mt-6 gap-2">
          <button
            onClick={() => setFilterTab("ALL")}
            className={`pb-3 px-3 text-sm font-medium border-b-2 transition ${
              filterTab === "ALL"
                ? "border-amber-400 text-amber-400 font-semibold"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            Todos os Lotes ({batches.length})
          </button>
          <button
            onClick={() => setFilterTab("WAITING")}
            className={`pb-3 px-3 text-sm font-medium border-b-2 transition ${
              filterTab === "WAITING"
                ? "border-amber-400 text-amber-400 font-semibold"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            Aguardando ({queueData?.waitingCount || 0})
          </button>
          <button
            onClick={() => setFilterTab("IN_PROGRESS")}
            className={`pb-3 px-3 text-sm font-medium border-b-2 transition ${
              filterTab === "IN_PROGRESS"
                ? "border-amber-400 text-amber-400 font-semibold"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            Em Preparação ({queueData?.inProgressCount || 0})
          </button>
        </div>
      </div>

      {/* Listagem de Lotes do Setor 11 */}
      {filteredBatches.length === 0 ? (
        <div className="col-span-full py-16 text-center rounded-2xl bg-slate-900 border border-slate-800">
          <Truck className="h-10 w-10 text-slate-600 mx-auto mb-2" />
          <h4 className="text-sm font-semibold text-slate-300">Nenhum lote neste estágio no momento</h4>
          <p className="text-xs text-slate-500 mt-1">Lotes concluídos na Separação (Setor 10) aparecerão aqui automaticamente.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredBatches.map((batch: any) => (
            <div
              key={batch.id}
              className="rounded-2xl bg-slate-900 border border-slate-800 hover:border-amber-500/40 transition p-5 flex flex-col justify-between shadow-xl"
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-xs font-bold text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded">
                      {batch.batchNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSheetBatchId(batch.id);
                        setIsSheetModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 px-2 py-0.5 text-xs font-semibold border border-sky-500/20 transition"
                      title="Abrir Ficha Universal do Pedido"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Ficha
                    </button>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      batch.batchStatus === "WAITING"
                        ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                        : batch.batchStatus === "IN_PROGRESS"
                        ? "bg-sky-500/20 text-sky-300 border border-sky-500/30"
                        : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                    }`}
                  >
                    {batch.batchStatus === "WAITING"
                      ? "Aguardando"
                      : batch.batchStatus === "IN_PROGRESS"
                      ? "Em Preparo"
                      : "Concluído"}
                  </span>
                </div>

                <h3 className="font-semibold text-white text-base line-clamp-1">
                  {batch.productionOrder?.title || "Ordem de Produção"}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  OP: <strong className="font-mono text-slate-300">{batch.productionOrder?.opNumber}</strong>
                </p>
                <p className="text-xs text-slate-400">
                  Cliente: <span className="text-slate-300">{batch.productionOrder?.customer?.companyName || "N/D"}</span>
                </p>

                {batch.assignedOperator && (
                  <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-amber-500/10 border border-amber-500/20 px-2.5 py-1.5">
                    <UserAvatar
                      name={batch.assignedOperator.name}
                      avatarUrl={batch.assignedOperator.avatarUrl}
                      size="sm"
                    />
                    <div className="min-w-0 leading-tight">
                      <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                        Responsável atual
                      </span>
                      <span className="block text-xs font-bold text-amber-300 truncate">
                        {batch.assignedOperator.name}
                      </span>
                    </div>
                  </div>
                )}

                <div className="mt-4 p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400 font-medium">Quantidade:</span>
                    <span className="font-bold text-amber-400">{batch.quantity} peças</span>
                  </div>
                  {batch.resolvedSizeGrid && Object.keys(batch.resolvedSizeGrid).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800/70">
                      {Object.entries(batch.resolvedSizeGrid).map(([sz, qty]) => (
                        <span
                          key={sz}
                          className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[11px] font-mono text-slate-200"
                        >
                          <span className="text-slate-400">{sz}:</span>{" "}
                          <strong className="text-amber-300">{String(qty)}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Ações do Lote */}
              <div className="mt-5 pt-4 border-t border-slate-800 flex flex-col gap-2">
                {batch.batchStatus === "WAITING" && (
                  <button
                    onClick={() => handleStartBatch(batch.id)}
                    disabled={submitting}
                    className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-sm font-medium transition flex items-center justify-center gap-1.5 border border-slate-700"
                  >
                    Iniciar Preparação
                  </button>
                )}

                {batch.batchStatus === "IN_PROGRESS" &&
                  batch.assignedOperator?.id &&
                  batch.assignedOperator.id !== currentUser.id && (
                    <button
                      onClick={() => handleStartBatch(batch.id)}
                      disabled={submitting}
                      className="w-full py-2 bg-sky-600/20 hover:bg-sky-600 text-sky-300 hover:text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 border border-sky-500/30"
                    >
                      <UserIcon className="w-3.5 h-3.5" />
                      Assumir Preparação
                    </button>
                  )}

                <button
                  onClick={() => handleOpenDispatchModal(batch)}
                  className="w-full py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-sm font-medium transition flex items-center justify-center gap-1.5 shadow-sm"
                >
                  <Truck className="w-4 h-4" />
                  Despachar para Oficina
                </button>

                <div className="flex gap-2">
                  <button
                    onClick={() => handleViewManifest(batch.id)}
                    className="flex-1 py-1.5 border border-slate-700 bg-slate-800 text-slate-300 rounded-lg hover:bg-slate-700 text-xs font-medium transition flex items-center justify-center gap-1"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Romaneio
                  </button>
                  <button
                    onClick={() => {
                      setSelectedBatch(batch);
                      setReturnPin("");
                      setReturnReason("");
                      setIsReturnModalOpen(true);
                    }}
                    className="flex-1 py-1.5 border border-rose-500/30 bg-rose-500/10 text-rose-300 rounded-lg hover:bg-rose-500/20 text-xs font-medium transition flex items-center justify-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Devolver
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* RELATÓRIO DE ENVIOS PARA OFICINAS + FECHAMENTO DE PERÍODO */}
      {showDispatchReport && (
        <div className="bg-slate-900 rounded-2xl border border-amber-500/30 shadow-xl overflow-hidden">
          <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/60">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-400" />
                {reportData.viewingClosing
                  ? `Relatório Fechado em ${new Date(reportData.viewingClosing.closedAt).toLocaleString("pt-BR")}`
                  : "Planilha de Envios para Oficinas (Período Aberto)"}
              </h3>
              <p className="text-[11px] text-slate-400">
                {reportData.viewingClosing
                  ? `Fechado por ${reportData.viewingClosing.closedByName} (${reportData.viewingClosing.totalManifests} remessa(s), ${reportData.viewingClosing.totalPieces} pçs).`
                  : reportData.activePeriodStart
                  ? `Exibindo envios após o último fechamento (${new Date(reportData.activePeriodStart).toLocaleString("pt-BR")}) e romaneios anteriores com saldo pendente ou devolução no período.`
                  : "Exibindo todos os envios registrados até o momento (nenhum fechamento realizado ainda)."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {reportData.viewingClosing ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedClosingId("");
                    loadDispatchReport();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold"
                >
                  Voltar ao Período Aberto
                </button>
              ) : (
                <>
                  <input
                    type="text"
                    placeholder="Obs. do fechamento (opcional)"
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white w-48"
                  />
                  <button
                    type="button"
                    disabled={isClosingReport}
                    onClick={handleCloseDispatchReport}
                    data-testid="btn-close-dispatch-report"
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {isClosingReport ? "Fechando..." : "Fechar Relatório"}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => api.downloadDispatchXlsx(undefined, selectedClosingId || undefined).catch((err) => setError(err.message))}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                <FileText className="w-3.5 h-3.5" />
                Baixar .xlsx
              </button>
            </div>
          </div>

          {reportLoading ? (
            <div className="p-8 text-center text-xs text-slate-400">Carregando relatório de envios...</div>
          ) : reportData.items.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              Nenhum envio registrado neste período.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3">OP / Lote</th>
                    <th className="py-2.5 px-3">Romaneio</th>
                    <th className="py-2.5 px-3">Oficina</th>
                    <th className="py-2.5 px-3">Data Envio</th>
                    <th className="py-2.5 px-3">Prev. Retorno</th>
                    <th className="py-2.5 px-3">Peças Enviadas</th>
                    <th className="py-2.5 px-3 text-center">Env / OK / Falt / Danif / Saldo</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {reportData.items.map((it) => (
                    <tr key={it.manifestId} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-mono">
                        <span className="font-bold text-white">{it.opNumber}</span>
                        <span className="block text-[10px] text-slate-400">Lote {it.subdivisionCode}</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-amber-300 font-semibold">
                        {it.manifestNumber}
                        {it.isCarryOver && (
                          <span className="block text-[10px] font-sans text-sky-400">
                            Período anterior (saldo/retorno)
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-200 font-medium">{it.sewingPartnerName}</td>
                      <td className="py-2.5 px-3 text-slate-300">{it.sentAtFormatted}</td>
                      <td className="py-2.5 px-3 text-slate-300">{it.expectedReturnFormatted}</td>
                      <td className="py-2.5 px-3 text-slate-200 max-w-xs truncate" title={it.sentDescription}>
                        {it.sentDescription}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[11px]">
                        <span className="text-white font-bold">{it.totalQuantity}</span> /{" "}
                        <span className="text-emerald-400">{it.okSum}</span> /{" "}
                        <span className="text-amber-400">{it.missingSum}</span> /{" "}
                        <span className="text-rose-400">{it.damagedSum}</span> /{" "}
                        <span className="text-sky-300 font-bold">{it.pendingBalance}</span>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                          {it.receiptStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {reportData.closedReports.length > 0 && (
            <div className="p-3 border-t border-slate-800 bg-slate-950/50 space-y-2">
              <div className="text-[11px] font-bold uppercase text-slate-400">
                Histórico de Relatórios Fechados ({reportData.closedReports.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {reportData.closedReports.map((cl) => (
                  <button
                    key={cl.id}
                    type="button"
                    onClick={() => {
                      setSelectedClosingId(cl.id);
                      loadDispatchReport(cl.id);
                    }}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                      selectedClosingId === cl.id
                        ? "border-amber-500 bg-amber-500/20 text-amber-200 font-bold"
                        : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    {new Date(cl.closedAt).toLocaleString("pt-BR")} · {cl.totalManifests} rem. ({cl.totalPieces} pçs)
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: Form de Despache para Oficina */}
      {isDispatchModalOpen && selectedBatch && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 max-w-2xl w-full p-6 my-8 text-white">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center border border-amber-500/20">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Despachar Lote para Oficina de Costura</h3>
                  <p className="text-xs text-slate-400 font-mono">
                    Lote: {selectedBatch.batchNumber} ({selectedBatch.quantity} peças)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsDispatchModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmDispatch} className="space-y-5 mt-5">
              {/* Seleção de Oficina */}
              <div>
                <label className="block text-sm font-semibold text-slate-300 mb-1.5">
                  Oficina Parceira de Costura *
                </label>
                <select
                  value={selectedPartnerId}
                  onChange={(e) => setSelectedPartnerId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-700 bg-slate-950 text-white text-sm focus:border-amber-500 focus:outline-none"
                  required
                >
                  {partners.map((p) => (
                    <option key={p.id} value={p.id} className="bg-slate-900 text-white">
                      {p.name} ({p.type === "INTERNAL" ? "Célula Interna" : "Terceirizada"}) - R$ {p.basePricePerPc.toFixed(2)}/peça
                    </option>
                  ))}
                </select>
              </div>

              {/* Data Prevista de Retorno */}
              <div>
                <label className="block text-sm font-semibold text-slate-300 mb-1.5">
                  Prazo Acordado de Retorno *
                </label>
                <div className="relative">
                  <input
                    type="datetime-local"
                    value={expectedReturnDate}
                    onChange={(e) => setExpectedReturnDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-700 bg-slate-950 text-white text-sm focus:border-amber-500 focus:outline-none"
                    required
                  />
                  <Calendar className="w-4 h-4 text-slate-400 absolute right-3 top-3 pointer-events-none" />
                </div>
                <p className="text-xs text-slate-400 mt-1">O prazo deve ser uma data e horário futuro.</p>
              </div>

              {/* Grade de Tamanhos (preenchida automaticamente com as peças reais do lote) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="text-sm font-semibold text-slate-300 block">
                      Grade de Tamanhos Enviada *
                    </label>
                    {gridLoadedFromSheet && (
                      <span className="text-[11px] text-emerald-400">
                        Peças e tamanhos carregados automaticamente da ficha do lote
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {gridLoadedFromSheet && (
                      <button
                        type="button"
                        onClick={() => {
                          const { grid } = extractRealBatchSizeGrid(selectedBatch);
                          setSizeGrid(grid);
                        }}
                        className="text-[11px] text-sky-400 hover:text-sky-300 underline"
                      >
                        Restaurar da ficha
                      </button>
                    )}
                    <span
                      data-testid="dispatch-grid-total-badge"
                      className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                        totalGridPieces === selectedBatch.quantity
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                          : "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                      }`}
                    >
                      Total: {totalGridPieces} / {selectedBatch.quantity} peças
                    </span>
                  </div>
                </div>

                {/* Resumo automático das peças reais vinculadas ao lote */}
                {Array.isArray(selectedBatch.resolvedItems) && selectedBatch.resolvedItems.length > 0 && (
                  <div
                    data-testid="dispatch-auto-items-summary"
                    className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-1.5"
                  >
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-amber-400">
                      Peças registradas neste lote ({selectedBatch.resolvedItems.length} item(ns)):
                    </span>
                    <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                      {selectedBatch.resolvedItems.map((it: any, idx: number) => (
                        <div
                          key={it.id || idx}
                          className="flex items-center justify-between gap-2 text-xs text-slate-200 rounded bg-slate-900/70 px-2.5 py-1 border border-slate-800/80"
                        >
                          <span className="truncate">
                            <strong>{it.productModel}</strong>
                            {it.colorName ? ` · ${it.colorName}` : ""}
                            {" · "}
                            <span className="text-slate-400">{GENDER_SHORT[it.gender] || it.gender}</span>
                            {" · "}
                            <strong className="text-sky-300">{it.size}</strong>
                            {(it.customName || it.customNumber) && (
                              <span className="text-amber-300 ml-1">
                                ({[it.customName, it.customNumber].filter(Boolean).join(" #")})
                              </span>
                            )}
                          </span>
                          <span className="font-mono font-bold text-emerald-300 shrink-0">
                            {it.quantity} pç
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!gridLoadedFromSheet && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-200">
                    Lote legado sem composição detalhada registrada. Informe manualmente as quantidades por tamanho abaixo.
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                  {Object.keys(sizeGrid).map((sizeKey) => (
                    <div key={sizeKey} className="p-2.5 rounded-lg border border-slate-800 bg-slate-950 text-center">
                      <span className="block text-xs font-bold text-sky-300 mb-1 uppercase">{sizeKey}</span>
                      <input
                        type="number"
                        min="0"
                        data-testid={`dispatch-size-input-${sizeKey}`}
                        value={sizeGrid[sizeKey]}
                        onChange={(e) =>
                          setSizeGrid({
                            ...sizeGrid,
                            [sizeKey]: Math.max(0, parseInt(e.target.value, 10) || 0),
                          })
                        }
                        className="w-full text-center px-1 py-1 rounded border border-slate-700 font-mono text-sm bg-slate-900 text-white focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  ))}
                </div>

                {/* Adicionar outro tamanho manualmente se necessário */}
                <div className="flex items-center gap-2 pt-1">
                  <select
                    value={customSizeToAdd}
                    onChange={(e) => {
                      if (e.target.value) handleAddSizeToGrid(e.target.value);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 focus:border-amber-500 focus:outline-none"
                  >
                    <option value="">+ Adicionar outro tamanho à grade...</option>
                    {EXTRA_SIZE_OPTIONS.filter((s) => !(s in sizeGrid)).map((s) => (
                      <option key={s} value={s} className="bg-slate-900 text-white">
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Observações */}
              <div>
                <label className="block text-sm font-semibold text-slate-300 mb-1">
                  Observações / Instruções para a Costura
                </label>
                <textarea
                  value={dispatchNotes}
                  onChange={(e) => setDispatchNotes(e.target.value)}
                  placeholder="Ex: Atenção ao vivo na gola, linha reforçada..."
                  className="w-full px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-950 text-white text-sm focus:border-amber-500 focus:outline-none"
                  rows={2}
                />
              </div>

              {/* Assinatura Digital PIN */}
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30">
                <div className="flex items-center gap-2 mb-2 text-amber-300 font-semibold text-sm">
                  <Lock className="w-4 h-4 text-amber-400" />
                  Assinatura Digital do Expedidor (PIN) *
                </div>
                <input
                  type="password"
                  maxLength={6}
                  value={operatorPin}
                  onChange={(e) => setOperatorPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="Digite seu PIN de 4 a 6 dígitos"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-amber-500/40 bg-slate-950 text-white font-mono text-sm tracking-widest text-center focus:border-amber-400 focus:outline-none"
                  required
                />
                <p className="text-xs text-amber-400/80 mt-1">
                  A assinatura HMAC-SHA-256 será atrelada ao romaneio com o seu PIN autenticado.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsDispatchModalOpen(false)}
                  className="px-4 py-2.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-sm font-medium transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || totalGridPieces !== selectedBatch.quantity}
                  className="px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold flex items-center gap-2 transition disabled:opacity-50 shadow-sm"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {submitting ? "Despachando..." : "Confirmar e Gerar Romaneio"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Visualização e Impressão do Romaneio de Envio */}
      {isManifestModalOpen && activeManifest && createPortal(
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto print:static print:inset-auto print:block print:p-0 print:bg-white">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 max-w-3xl w-full p-8 my-8 print:my-0 print:max-w-none print:w-full print:p-6 print:border-none print:shadow-none print:bg-white text-white">
            {/* Controles de Fechamento / Impressão */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-800 mb-6 print:hidden">
              <span className="text-xs font-bold px-2.5 py-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                VIA DE REMESSA OFICIAL
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleReprintManifest(activeManifest.id)}
                  disabled={submitting}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-sm font-medium flex items-center gap-2 transition border border-slate-700"
                >
                  <Printer className="w-4 h-4" />
                  Imprimir / Reimprimir
                </button>
                <button
                  onClick={() => setIsManifestModalOpen(false)}
                  className="text-slate-400 hover:text-white p-2"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* CONTEÚDO IMPRIMÍVEL DO ROMANEIO */}
            <div className="border border-slate-800 rounded-xl p-6 bg-slate-950 space-y-6 print:bg-white print:border-slate-300 print:text-black">
              {/* Cabeçalho */}
              <div className="flex items-start justify-between border-b border-slate-800 pb-5 print:border-slate-300">
                <div>
                  <h2 className="text-xl font-black text-white uppercase tracking-tight print:text-black">
                    Romaneio de Envio de Costura
                  </h2>
                  <p className="text-xs text-slate-400 font-medium print:text-slate-600">PCP Industrial — Gestão de Produção e Rastreabilidade</p>
                  <div className="text-sm font-mono font-bold text-amber-400 mt-2 print:text-amber-800">
                    Nº: {activeManifest.manifestNumber}
                  </div>
                </div>

                <div className="flex flex-col items-center">
                  {/* QR Code de Autenticidade (abre o romaneio no PCP após login pelo endereço acessível na rede) */}
                  <div className="p-1.5 bg-white border border-slate-300 rounded-lg shadow-sm">
                    <QRCodeSVG
                      value={`${(window.location.protocol.startsWith("http") && !["localhost", "127.0.0.1"].includes(window.location.hostname) ? window.location.origin : getServerUrl() || window.location.origin).replace(/\/+$/, "")}/?romaneio=${encodeURIComponent(activeManifest.manifestNumber)}`}
                      size={110}
                      level="M"
                    />
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 mt-1 uppercase print:text-slate-600">QR de Autenticidade</span>
                </div>
              </div>

              {/* Informações da Oficina e da OP */}
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div className="p-3 bg-slate-900 rounded-lg border border-slate-800 space-y-1 print:bg-slate-50 print:border-slate-300 print:text-black">
                  <span className="font-bold text-slate-200 block text-xs uppercase mb-1 print:text-black">Dados da Oficina:</span>
                  <p><strong>Nome:</strong> {activeManifest.sewingPartner?.name}</p>
                  <p><strong>Contato:</strong> {activeManifest.sewingPartner?.contactPerson || "N/A"}</p>
                  <p><strong>Telefone:</strong> {activeManifest.sewingPartner?.phone || "N/A"}</p>
                  <p><strong>Endereço:</strong> {activeManifest.sewingPartner?.address || "N/A"}</p>
                </div>

                <div className="p-3 bg-slate-900 rounded-lg border border-slate-800 space-y-1 print:bg-slate-50 print:border-slate-300 print:text-black">
                  <span className="font-bold text-slate-200 block text-xs uppercase mb-1 print:text-black">Dados do Lote:</span>
                  <p><strong>OP:</strong> {activeManifest.productionOrder?.opNumber}</p>
                  <p><strong>Lote:</strong> {activeManifest.opBatch?.batchNumber || "Lote de Produção"}</p>
                  <p><strong>Cliente:</strong> {activeManifest.productionOrder?.customer?.companyName || "N/D"}</p>
                  <p>
                    <strong>Prazo de Retorno:</strong>{" "}
                    <span className="text-amber-400 font-bold print:text-amber-800">
                      {formatCalendarDateBR(activeManifest.expectedReturnDate)}
                    </span>
                  </p>
                </div>
              </div>

              {/* Peças Efetivamente Enviadas (Snapshot imutável do Despacho) */}
              {(() => {
                let sentItems: Array<{ description?: string; modelName?: string; color?: string; size?: string; quantity?: number }> = [];
                try {
                  if (activeManifest.sentItemsSnapshotJson) {
                    sentItems = JSON.parse(activeManifest.sentItemsSnapshotJson);
                  }
                } catch {}
                if (!Array.isArray(sentItems) || sentItems.length === 0) return null;
                return (
                  <div>
                    <h4 className="text-xs font-bold text-slate-300 uppercase mb-2 print:text-black">
                      Peças Enviadas no Romaneio (Snapshot Imutável)
                    </h4>
                    <div className="border border-slate-800 rounded-lg overflow-hidden print:border-slate-300">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-900 text-slate-300 font-bold print:bg-slate-100 print:text-black">
                          <tr>
                            <th className="py-1.5 px-3 border-r border-slate-800 print:border-slate-300">Descrição / Modelagem</th>
                            <th className="py-1.5 px-3 border-r border-slate-800 print:border-slate-300">Cor</th>
                            <th className="py-1.5 px-3 border-r border-slate-800 print:border-slate-300 text-center">Tam.</th>
                            <th className="py-1.5 px-3 text-right">Qtd.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 print:divide-slate-300">
                          {sentItems.map((it, idx) => (
                            <tr key={idx} className="text-slate-200 print:text-black">
                              <td className="py-1.5 px-3 border-r border-slate-800 print:border-slate-300">
                                {it.description || it.modelName || "Peça"}
                              </td>
                              <td className="py-1.5 px-3 border-r border-slate-800 print:border-slate-300">
                                {it.color || "—"}
                              </td>
                              <td className="py-1.5 px-3 border-r border-slate-800 print:border-slate-300 text-center font-mono">
                                {it.size || "—"}
                              </td>
                              <td className="py-1.5 px-3 text-right font-mono font-bold">
                                {it.quantity ?? 0}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* Grade de Tamanhos */}
              <div>
                <h4 className="text-xs font-bold text-slate-300 uppercase mb-2 print:text-black">Grade de Peças Despachadas</h4>
                <div className="border border-slate-800 rounded-lg overflow-hidden print:border-slate-300">
                  <table className="w-full text-xs text-center">
                    <thead className="bg-slate-900 text-slate-300 font-bold print:bg-slate-100 print:text-black">
                      <tr>
                        {Object.keys(JSON.parse(activeManifest.sizeGridBreakdown || "{}")).map((sz) => (
                          <th key={sz} className="py-2 border-r last:border-none border-slate-800 uppercase print:border-slate-300">
                            {sz}
                          </th>
                        ))}
                        <th className="py-2 bg-amber-500/20 text-amber-300 font-black border-l border-slate-800 print:bg-amber-100 print:text-amber-900 print:border-slate-300">TOTAL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 print:divide-slate-300">
                      <tr>
                        {Object.values(JSON.parse(activeManifest.sizeGridBreakdown || "{}")).map((qty: any, idx) => (
                          <td key={idx} className="py-2.5 font-mono border-r last:border-none border-slate-800 font-bold text-slate-200 print:border-slate-300 print:text-black">
                            {qty}
                          </td>
                        ))}
                        <td className="py-2.5 font-mono font-black text-amber-300 bg-amber-500/10 print:text-amber-900 print:bg-amber-50">
                          {activeManifest.totalQuantity}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Assinatura Digital Criptográfica */}
              <div className="p-2.5 bg-slate-900 rounded-lg border border-slate-800 text-[10px] text-slate-400 font-mono break-all print:bg-slate-50 print:border-slate-300 print:text-slate-600">
                <strong>Assinatura Digital HMAC-SHA-256:</strong> {activeManifest.digitalSignatureHash}
                <div className="mt-0.5 text-slate-500 print:text-slate-600">
                  Emitido por: {activeManifest.createdBy?.name || currentUser.name} em {new Date(activeManifest.createdAt).toLocaleString("pt-BR")}
                  {activeManifest.reprintCount > 0 && ` (Reimpressão Nº ${activeManifest.reprintCount})`}
                </div>
              </div>

              {/* Linhas de Assinatura Física */}
              <div className="grid grid-cols-2 gap-8 pt-8">
                <div className="text-center">
                  <div className="border-t border-slate-700 pt-1.5 text-xs text-slate-300 font-semibold print:border-slate-400 print:text-black">
                    Expedição / PCP da Fábrica
                  </div>
                  <div className="text-[10px] text-slate-500 print:text-slate-600">Assinatura do Expedidor</div>
                </div>
                <div className="text-center">
                  <div className="border-t border-slate-700 pt-1.5 text-xs text-slate-300 font-semibold print:border-slate-400 print:text-black">
                    {activeManifest.sewingPartner?.name}
                  </div>
                  <div className="text-[10px] text-slate-500 print:text-slate-600">Assinatura do Responsável na Oficina</div>
                </div>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL 3: Devolução para Retrabalho */}
      {isReturnModalOpen && selectedBatch && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-2xl shadow-xl border border-rose-500/30 max-w-md w-full p-6 text-white">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="font-bold text-white flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-400" />
                Devolução de Lote (Retrabalho)
              </h3>
              <button onClick={() => setIsReturnModalOpen(false)}>
                <X className="w-5 h-5 text-slate-400 hover:text-white" />
              </button>
            </div>
            <form onSubmit={handleConfirmReturn} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Setor de Destino *</label>
                <select
                  value={returnTargetSector}
                  onChange={(e) => setReturnTargetSector(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-white text-sm focus:border-rose-500 focus:outline-none"
                  required
                >
                  <option value="SEPARACAO" className="bg-slate-900 text-white">Setor 10: Separação</option>
                  <option value="CALANDRA" className="bg-slate-900 text-white">Setor 09: Calandra</option>
                  <option value="INFESTO" className="bg-slate-900 text-white">Setor 08: Infesto</option>
                  <option value="IMPRESSAO" className="bg-slate-900 text-white">Setor 07: Impressão</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Motivo Detalhado *</label>
                <textarea
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Descreva o motivo da devolução..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-white text-sm focus:border-rose-500 focus:outline-none"
                  rows={3}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">PIN de Assinatura *</label>
                <input
                  type="password"
                  value={returnPin}
                  onChange={(e) => setReturnPin(e.target.value)}
                  placeholder="PIN"
                  className="w-full px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-white text-sm font-mono text-center tracking-widest focus:border-rose-500 focus:outline-none"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsReturnModalOpen(false)}
                  className="px-4 py-2 border border-slate-700 text-slate-300 hover:bg-slate-800 rounded-lg text-sm transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-sm font-bold transition"
                >
                  Confirmar Devolução
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL FICHA UNIVERSAL DO PEDIDO */}
      <UniversalOrderSheetModal
        isOpen={isSheetModalOpen}
        onClose={() => {
          setIsSheetModalOpen(false);
          setSelectedSheetBatchId(null);
        }}
        batchId={selectedSheetBatchId || undefined}
        currentUser={currentUser}
      />
    </div>
  );
}
