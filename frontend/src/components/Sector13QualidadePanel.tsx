import React, { useState, useEffect } from "react";
import {
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  FileText,
  TrendingDown,
  Building2,
  Calendar,
  Search,
  Filter,
  Plus,
  ArrowRight,
  RefreshCw,
  Info,
  Clock,
  Layers,
  Check,
  Eye,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket, joinSectorRoom } from "../services/socket.js";
import { User, DefectType, QualityDefectReport } from "../types.js";
import { UniversalOrderSheetModal } from "./UniversalOrderSheetModal.js";
import { UserAvatar } from "./UserAvatar.js";

interface Sector13QualidadePanelProps {
  currentUser: User | null;
}

export function Sector13QualidadePanel({ currentUser }: Sector13QualidadePanelProps) {
  const [activeSubTab, setActiveSubTab] = useState<"queue" | "indicators" | "defectTypes">("queue");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  // Fila de Lotes em Qualidade
  const [queueBatches, setQueueBatches] = useState<any[]>([]);
  const [queueMetrics, setQueueMetrics] = useState({
    totalBatches: 0,
    pendingCount: 0,
    reworkCount: 0,
    totalPieces: 0,
  });

  // Tipos de Defeito
  const [defectTypes, setDefectTypes] = useState<DefectType[]>([]);
  const [loadingTypes, setLoadingTypes] = useState(false);

  // Modal de Novo Tipo de Defeito (Admin/Gestor)
  const [isNewTypeModalOpen, setIsNewTypeModalOpen] = useState(false);
  const [newTypeCode, setNewTypeCode] = useState("");
  const [newTypeName, setNewTypeName] = useState("");
  const [isSubmittingType, setIsSubmittingType] = useState(false);

  // Modal de Inspeção
  const [selectedBatch, setSelectedBatch] = useState<any | null>(null);
  const [isInspectionModalOpen, setIsInspectionModalOpen] = useState(false);
  const [isSheetModalOpen, setIsSheetModalOpen] = useState(false);
  const [selectedSheetBatchId, setSelectedSheetBatchId] = useState<string | null>(null);
  const [inspectionResult, setInspectionResult] = useState<"APPROVED_TOTAL" | "APPROVED_PARTIAL" | "REJECTED_TOTAL">("APPROVED_TOTAL");
  const [totalApproved, setTotalApproved] = useState<number>(0);
  const [totalDefective, setTotalDefective] = useState<number>(0);
  const [reworkTargetSector, setReworkTargetSector] = useState<string>("COSTURA");
  const [reworkReason, setReworkReason] = useState<string>("");
  const [inspectionNotes, setInspectionNotes] = useState<string>("");
  const [inspectionPin, setInspectionPin] = useState<string>("");
  const [isSubmittingInspection, setIsSubmittingInspection] = useState(false);
  const [modalError, setModalError] = useState<string>("");

  // Composição detalhada do lote em inspeção (diferencia composição real, lote legado e erro de leitura)
  const [batchCompositionState, setBatchCompositionState] = useState<
    "IDLE" | "LOADING" | "COMPLETE" | "LEGACY_INCOMPLETE" | "LOAD_ERROR"
  >("IDLE");
  const [batchCompositionReason, setBatchCompositionReason] = useState<string | null>(null);
  const [batchCompositionLoadError, setBatchCompositionLoadError] = useState<string | null>(null);
  const [batchCompositionItems, setBatchCompositionItems] = useState<
    Array<{
      quotationItemId: string;
      availableQty: number;
      modelName: string;
      fabric: string;
      collar: string;
      gender: string;
      size: string;
      playerName: string;
      playerNumber: string;
    }>
  >([]);
  const [defectiveSelectionByItem, setDefectiveSelectionByItem] = useState<Record<string, number>>({});

  // Apontamento detalhado de defeitos no modal
  const [defectEntries, setDefectEntries] = useState<{ id: string; defectTypeId: string; size: string; quantity: number }[]>([]);
  const [currentDefectTypeId, setCurrentDefectTypeId] = useState<string>("");
  const [currentDefectSize, setCurrentDefectSize] = useState<string>("M");
  const [currentDefectQty, setCurrentDefectQty] = useState<number>(1);

  // Relatório de Indicadores
  const [defectReport, setDefectReport] = useState<QualityDefectReport | null>(null);
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [loadingReport, setLoadingReport] = useState(false);

  const isGestorOrAdmin = currentUser?.role === "ADMIN" || currentUser?.role === "GESTOR";

  // Carregar fila de lotes em Qualidade
  const loadQueue = async () => {
    try {
      setLoading(true);
      setError("");
      const res = await api.get<any>("/production/queue/QUALIDADE");
      const batches = res.batches || [];
      setQueueBatches(batches);

      const totalBatches = batches.length;
      const pendingCount = batches.filter((b: any) => b.batchStatus === "PENDING" || b.batchStatus === "WAITING").length;
      const reworkCount = batches.filter((b: any) => b.isUnderRework).length;
      const totalPieces = batches.reduce((sum: number, b: any) => sum + (b.quantity || 0), 0);

      setQueueMetrics({
        totalBatches,
        pendingCount,
        reworkCount,
        totalPieces,
      });
    } catch (err: any) {
      console.error("Erro ao carregar fila da Qualidade:", err);
      setError(err.message || "Erro ao carregar fila do Setor 13 (Qualidade).");
    } finally {
      setLoading(false);
    }
  };

  // Carregar tipos de defeito
  const loadDefectTypes = async () => {
    try {
      setLoadingTypes(true);
      const res = await api.get<any>("/production/quality/defect-types");
      setDefectTypes(res.defectTypes || []);
    } catch (err: any) {
      console.error("Erro ao carregar tipos de defeito:", err);
    } finally {
      setLoadingTypes(false);
    }
  };

  // Carregar relatório de defeitos por oficina
  const loadDefectReport = async () => {
    try {
      setLoadingReport(true);
      const params = new URLSearchParams();
      if (filterFrom) params.append("from", filterFrom);
      if (filterTo) params.append("to", filterTo);
      const query = params.toString() ? `?${params.toString()}` : "";

      const res = await api.get<QualityDefectReport>(`/production/quality/defect-report${query}`);
      setDefectReport(res);
    } catch (err: any) {
      console.error("Erro ao carregar relatório de defeitos:", err);
    } finally {
      setLoadingReport(false);
    }
  };

  useEffect(() => {
    loadQueue();
    loadDefectTypes();
    joinSectorRoom("QUALIDADE");
    const socket = getSocket();

    const handleRealtimeUpdate = () => {
      loadQueue();
    };
    const handleReconnect = () => {
      joinSectorRoom("QUALIDADE");
      loadQueue();
    };

    socket.on("connect", handleReconnect);
    socket.on("batch_moved", handleRealtimeUpdate);
    socket.on("quality_inspection_done", handleRealtimeUpdate);
    socket.on("batch_returned", handleRealtimeUpdate);
    socket.on("batch_split", handleRealtimeUpdate);
    socket.on("op_subdivided", handleRealtimeUpdate);
    socket.on("op_batches_renumbered", handleRealtimeUpdate);
    socket.on("batch_started", handleRealtimeUpdate);
    socket.on("user_profile_updated", handleRealtimeUpdate);

    return () => {
      socket.off("connect", handleReconnect);
      socket.off("batch_moved", handleRealtimeUpdate);
      socket.off("quality_inspection_done", handleRealtimeUpdate);
      socket.off("batch_returned", handleRealtimeUpdate);
      socket.off("batch_split", handleRealtimeUpdate);
      socket.off("op_subdivided", handleRealtimeUpdate);
      socket.off("op_batches_renumbered", handleRealtimeUpdate);
      socket.off("batch_started", handleRealtimeUpdate);
      socket.off("user_profile_updated", handleRealtimeUpdate);
    };
  }, []);

  useEffect(() => {
    if (activeSubTab === "indicators") {
      loadDefectReport();
    }
  }, [activeSubTab]);

  // Carregar (ou tentar recarregar) a composição detalhada do lote sem confundir erro de rede com lote legado
  const loadBatchComposition = async (batchId: string) => {
    setBatchCompositionState("LOADING");
    setBatchCompositionReason(null);
    setBatchCompositionLoadError(null);
    setBatchCompositionItems([]);
    setDefectiveSelectionByItem({});

    try {
      const sheet = await api.getUniversalSheetByBatch(batchId);
      const sheetBatches: any[] = Array.isArray(sheet?.batches) ? sheet.batches : [];
      const sheetItems: any[] = Array.isArray(sheet?.quotation?.items)
        ? sheet.quotation.items
        : Array.isArray(sheet?.items)
        ? sheet.items
        : [];
      const currentSheetBatch = sheetBatches.find((b) => b.id === batchId);

      if (!currentSheetBatch) {
        setBatchCompositionState("LOAD_ERROR");
        setBatchCompositionLoadError(
          "Os dados deste lote não foram retornados pela ficha universal. Tente novamente antes de aprovar parcialmente."
        );
        return;
      }

      const itemMap = new Map<string, any>(sheetItems.map((it) => [String(it.id), it]));

      if (currentSheetBatch.compositionStatus === "COMPLETE") {
        const rawAllocs: Array<{ quotationItemId: string; quantity: number }> = Array.isArray(
          currentSheetBatch.compositionAllocations
        )
          ? currentSheetBatch.compositionAllocations
          : [];
        const mapped = rawAllocs
          .map((alloc) => {
            const it = itemMap.get(String(alloc.quotationItemId));
            if (!it || alloc.quantity <= 0) return null;
            const resolvedModel =
              it.isCustomModel && it.customModelName
                ? String(it.customModelName)
                : String(it.productModel || it.modelName || it.productType || sheet?.productType || "Modelo");
            const resolvedFabric =
              it.isCustomFabric && it.customFabricName
                ? String(it.customFabricName)
                : String(it.fabricType || it.fabric || "");
            const resolvedCollar =
              it.isCustomCollar && it.customCollarName
                ? String(it.customCollarName)
                : String(it.collarType || it.collar || "");
            const rawName = it.customName ?? it.playerName ?? "";
            const rawNum = it.customNumber ?? it.playerNumber ?? "";
            return {
              quotationItemId: String(alloc.quotationItemId),
              availableQty: Number(alloc.quantity),
              modelName: resolvedModel,
              fabric: resolvedFabric,
              collar: resolvedCollar,
              gender: String(it.gender || ""),
              size: String(it.size || "U"),
              playerName: rawName !== null && rawName !== undefined ? String(rawName) : "",
              playerNumber: rawNum !== null && rawNum !== undefined ? String(rawNum) : "",
            };
          })
          .filter(Boolean) as Array<{
            quotationItemId: string;
            availableQty: number;
            modelName: string;
            fabric: string;
            collar: string;
            gender: string;
            size: string;
            playerName: string;
            playerNumber: string;
          }>;

        if (mapped.length > 0) {
          setBatchCompositionState("COMPLETE");
          setBatchCompositionReason(null);
          setBatchCompositionLoadError(null);
          setBatchCompositionItems(mapped);
          if (mapped[0]?.size) {
            setCurrentDefectSize(mapped[0].size);
          }
        } else {
          // Resposta marcou COMPLETE, mas itens não puderam ser mapeados -> tratar como falha de leitura (nunca como legado!)
          setBatchCompositionState("LOAD_ERROR");
          setBatchCompositionLoadError(
            "A ficha informou composição completa, mas os itens detalhados não puderam ser carregados. Tente novamente para preservar os vínculos."
          );
        }
      } else if (currentSheetBatch.compositionStatus === "INCOMPLETE") {
        setBatchCompositionState("LEGACY_INCOMPLETE");
        setBatchCompositionLoadError(null);
        setBatchCompositionReason(
          currentSheetBatch.compositionReason ||
            "Lote legado sem composição detalhada por peça registrada. Para evitar divergências, utilize a impressão da OP inteira."
        );
      } else {
        setBatchCompositionState("LOAD_ERROR");
        setBatchCompositionLoadError(
          "Não foi possível determinar a composição deste lote na resposta do servidor. Tente novamente."
        );
      }
    } catch (err: any) {
      console.error("Falha ao carregar composição detalhada do lote na Qualidade:", err);
      setBatchCompositionState("LOAD_ERROR");
      setBatchCompositionLoadError(
        err?.message ||
          "Falha de comunicação ao carregar a composição detalhada do lote. Tente novamente para preservar os vínculos registrados."
      );
    }
  };

  // Abrir modal de inspeção e carregar composição real do lote
  const handleOpenInspection = async (batch: any) => {
    setSelectedBatch(batch);
    setInspectionResult("APPROVED_TOTAL");
    setTotalApproved(batch.quantity);
    setTotalDefective(0);
    setReworkTargetSector("COSTURA");
    setReworkReason("");
    setInspectionNotes("");
    setInspectionPin("");
    setDefectEntries([]);
    setModalError("");
    const activeDefectType = defectTypes.find((dt) => dt.isActive) || defectTypes[0];
    setCurrentDefectTypeId(activeDefectType?.id || "");
    setCurrentDefectSize("M");
    setCurrentDefectQty(1);
    setIsInspectionModalOpen(true);

    await loadBatchComposition(batch.id);
  };

  const hasDetailedComposition =
    batchCompositionState === "COMPLETE" && batchCompositionItems.length > 0;
  const isLegacyBatchWithoutComposition = batchCompositionState === "LEGACY_INCOMPLETE";
  const isCompositionBlockedForPartial =
    inspectionResult === "APPROVED_PARTIAL" &&
    (batchCompositionState === "LOADING" || batchCompositionState === "LOAD_ERROR" || batchCompositionState === "IDLE");

  // Sincroniza totais quando a composição detalhada termina de carregar ou em erro de leitura
  useEffect(() => {
    if (!isInspectionModalOpen || !selectedBatch || inspectionResult !== "APPROVED_PARTIAL") return;
    if (hasDetailedComposition) {
      const sumSelected = Object.values(defectiveSelectionByItem).reduce((acc, q) => acc + q, 0);
      setTotalDefective(sumSelected);
      setTotalApproved(Math.max(0, selectedBatch.quantity - sumSelected));
    } else if (isLegacyBatchWithoutComposition && totalDefective === 0 && selectedBatch.quantity > 1) {
      const half = Math.max(1, Math.floor(selectedBatch.quantity / 2));
      setTotalApproved(selectedBatch.quantity - half);
      setTotalDefective(half);
    }
  }, [isInspectionModalOpen, selectedBatch, inspectionResult, hasDetailedComposition, isLegacyBatchWithoutComposition]);

  // Atualizar quantidade reprovada de um item específico do lote
  const updateDefectiveItemQty = (quotationItemId: string, nextQty: number, maxQty: number) => {
    const safeQty = Math.max(0, Math.min(maxQty, Math.floor(Number(nextQty) || 0)));
    setDefectiveSelectionByItem((prev) => {
      const updated = { ...prev };
      if (safeQty <= 0) {
        delete updated[quotationItemId];
      } else {
        updated[quotationItemId] = safeQty;
      }
      if (selectedBatch) {
        const sumDef = Object.values(updated).reduce((acc, q) => acc + q, 0);
        setTotalDefective(sumDef);
        setTotalApproved(Math.max(0, selectedBatch.quantity - sumDef));
      }
      return updated;
    });
  };

  // Preencher checklist de defeitos automaticamente a partir dos tamanhos das peças reprovadas selecionadas
  const handleAutoFillDefectsFromSelection = () => {
    const activeDefectType =
      defectTypes.find((dt) => dt.id === currentDefectTypeId && dt.isActive) ||
      defectTypes.find((dt) => dt.isActive) ||
      defectTypes[0];
    if (!activeDefectType) return;

    const bySize = new Map<string, number>();
    for (const item of batchCompositionItems) {
      const qty = defectiveSelectionByItem[item.quotationItemId] || 0;
      if (qty > 0) {
        bySize.set(item.size, (bySize.get(item.size) || 0) + qty);
      }
    }
    const generated = Array.from(bySize.entries()).map(([size, quantity], idx) => ({
      id: `auto-${size}-${idx}-${Date.now()}`,
      defectTypeId: activeDefectType.id,
      size,
      quantity,
    }));
    setDefectEntries(generated);
  };

  // Ajustar totais quando altera o resultado
  const handleResultChange = (newResult: "APPROVED_TOTAL" | "APPROVED_PARTIAL" | "REJECTED_TOTAL") => {
    setInspectionResult(newResult);
    setModalError("");
    if (!selectedBatch) return;

    if (newResult === "APPROVED_TOTAL") {
      setTotalApproved(selectedBatch.quantity);
      setTotalDefective(0);
      setDefectEntries([]);
      setDefectiveSelectionByItem({});
    } else if (newResult === "REJECTED_TOTAL") {
      setTotalApproved(0);
      setTotalDefective(selectedBatch.quantity);
      setDefectiveSelectionByItem({});
    } else if (newResult === "APPROVED_PARTIAL") {
      if (hasDetailedComposition) {
        // Com composição detalhada, o operador indica exatamente quais peças foram reprovadas
        const sumSelected = Object.values(defectiveSelectionByItem).reduce((acc, q) => acc + q, 0);
        setTotalDefective(sumSelected);
        setTotalApproved(Math.max(0, selectedBatch.quantity - sumSelected));
      } else if (isLegacyBatchWithoutComposition) {
        // Lote legado sem composição detalhada: mantém divisão manual por quantidade
        const half = Math.max(1, Math.floor(selectedBatch.quantity / 2));
        setTotalApproved(selectedBatch.quantity - half);
        setTotalDefective(half);
      } else {
        // Em carregamento ou falha de leitura: não assume lote legado nem libera quantidade manual
        setTotalApproved(selectedBatch.quantity);
        setTotalDefective(0);
      }
    }
  };

  // Adicionar defeito ao checklist
  const handleAddDefect = () => {
    if (!currentDefectTypeId || currentDefectQty <= 0) return;
    const newEntry = {
      id: Math.random().toString(36).substring(7),
      defectTypeId: currentDefectTypeId,
      size: currentDefectSize,
      quantity: Number(currentDefectQty),
    };
    setDefectEntries([...defectEntries, newEntry]);
  };

  // Remover defeito do checklist
  const handleRemoveDefect = (id: string) => {
    setDefectEntries(defectEntries.filter((d) => d.id !== id));
  };

  // Submeter inspeção de qualidade
  const handleSubmitInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBatch) return;

    setError("");
    setModalError("");
    setSuccessMessage("");

    // Validações no cliente
    if (totalApproved + totalDefective !== selectedBatch.quantity) {
      const msg = `A soma de aprovadas (${totalApproved}) e defeituosas (${totalDefective}) deve ser exatamente igual a ${selectedBatch.quantity}.`;
      setModalError(msg);
      setError(msg);
      return;
    }

    let defectiveAllocationsPayload: Array<{ quotationItemId: string; quantity: number }> | undefined;
    if (inspectionResult === "APPROVED_PARTIAL") {
      if (batchCompositionState === "LOADING" || batchCompositionState === "IDLE") {
        const msg = "Aguarde o carregamento da composição detalhada do lote antes de concluir a aprovação parcial.";
        setModalError(msg);
        setError(msg);
        return;
      }

      if (batchCompositionState === "LOAD_ERROR") {
        const msg =
          "Não foi possível carregar a composição do lote. Clique em 'Tentar novamente' para recarregar os dados e preservar os vínculos já registrados.";
        setModalError(msg);
        setError(msg);
        return;
      }

      if (totalApproved <= 0 || totalDefective <= 0) {
        const msg =
          hasDetailedComposition
            ? "Selecione ao menos uma peça reprovada (Retrabalho) e mantenha ao menos uma peça aprovada (Expedição)."
            : "Para aprovação parcial, é obrigatório haver ao menos uma peça aprovada e ao menos uma reprovada.";
        setModalError(msg);
        setError(msg);
        return;
      }

      if (hasDetailedComposition) {
        defectiveAllocationsPayload = Object.entries(defectiveSelectionByItem)
          .filter(([, qty]) => qty > 0)
          .map(([quotationItemId, quantity]) => ({ quotationItemId, quantity }));
        const sumAlloc = defectiveAllocationsPayload.reduce((acc, a) => acc + a.quantity, 0);
        if (defectiveAllocationsPayload.length === 0 || sumAlloc !== totalDefective) {
          const msg = `As peças reprovadas selecionadas (${sumAlloc} pçs) devem corresponder exatamente ao total de defeituosas (${totalDefective} pçs).`;
          setModalError(msg);
          setError(msg);
          return;
        }
      }
    }

    if (totalDefective > 0) {
      const sumDefects = defectEntries.reduce((sum, d) => sum + d.quantity, 0);
      if (sumDefects !== totalDefective) {
        const msg = `A soma das quantidades de defeitos apontados (${sumDefects}) deve ser igual ao total de defeituosas (${totalDefective}).`;
        setModalError(msg);
        setError(msg);
        return;
      }
      if (!reworkReason.trim()) {
        const msg = "Justificativa de retrabalho é obrigatória para peças reprovadas.";
        setModalError(msg);
        setError(msg);
        return;
      }
    }

    if (!inspectionPin || inspectionPin.length < 4) {
      const msg = "PIN de assinatura digital é obrigatório (mínimo 4 dígitos).";
      setModalError(msg);
      setError(msg);
      return;
    }

    try {
      setIsSubmittingInspection(true);
      const payload = {
        pin: inspectionPin,
        result: inspectionResult,
        totalApproved: Number(totalApproved),
        totalDefective: Number(totalDefective),
        reworkTargetSectorCode: totalDefective > 0 ? reworkTargetSector : undefined,
        reworkReason: totalDefective > 0 ? reworkReason : undefined,
        notes: inspectionNotes || undefined,
        defects: defectEntries.map((d) => ({
          defectTypeId: d.defectTypeId,
          size: d.size,
          quantity: d.quantity,
        })),
        defectiveAllocations: defectiveAllocationsPayload,
      };

      const res = await api.post<any>(`/production/batches/${selectedBatch.id}/quality-inspection`, payload);
      setSuccessMessage(res.message || "Inspeção de qualidade registrada com sucesso!");
      setIsInspectionModalOpen(false);
      loadQueue();
      if (activeSubTab === "indicators") loadDefectReport();
    } catch (err: any) {
      console.error("Erro ao enviar inspeção:", err);
      const msg = err.message || "Erro ao registrar inspeção de qualidade.";
      setModalError(msg);
      setError(msg);
    } finally {
      setIsSubmittingInspection(false);
    }
  };

  // Cadastrar novo tipo de defeito (Admin/Gestor)
  const handleCreateDefectType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTypeCode.trim() || !newTypeName.trim()) return;

    try {
      setIsSubmittingType(true);
      setError("");
      await api.post("/production/quality/defect-types", {
        code: newTypeCode,
        name: newTypeName,
      });
      setSuccessMessage("Novo tipo de defeito cadastrado com sucesso!");
      setIsNewTypeModalOpen(false);
      setNewTypeCode("");
      setNewTypeName("");
      loadDefectTypes();
    } catch (err: any) {
      console.error("Erro ao criar tipo de defeito:", err);
      setError(err.message || "Erro ao cadastrar tipo de defeito.");
    } finally {
      setIsSubmittingType(false);
    }
  };

  // Alternar status ativo/inativo do tipo de defeito
  const handleToggleDefectType = async (typeId: string) => {
    try {
      setError("");
      const res = await api.patch<any>(`/production/quality/defect-types/${typeId}/toggle`);
      setSuccessMessage(res.message || "Status alterado com sucesso!");
      loadDefectTypes();
    } catch (err: any) {
      console.error("Erro ao alternar status do tipo de defeito:", err);
      setError(err.message || "Erro ao atualizar tipo de defeito.");
    }
  };

  const sumDefectEntries = defectEntries.reduce((sum, d) => sum + d.quantity, 0);
  const availableDefectSizes = Array.from(
    new Set([
      ...batchCompositionItems.map((it) => it.size).filter(Boolean),
      "PP",
      "P",
      "M",
      "G",
      "GG",
      "XG",
      "XGG",
      "U",
    ])
  );

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-indigo-500/10 text-indigo-400 rounded-xl border border-indigo-500/20">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  SETOR 13
                </span>
                <h1 className="text-2xl font-bold text-white">Qualidade Pós-Costura</h1>
              </div>
              <p className="text-sm text-slate-400 mt-0.5">
                Inspeção minuciosa de peças, controle de defeitos por oficina, assinaturas digitais HMAC e retorno para retrabalho.
              </p>
            </div>
          </div>

          {/* Sub-Abas de Navegação Interna */}
          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setActiveSubTab("queue")}
              className={`flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                activeSubTab === "queue"
                  ? "bg-slate-800 text-white shadow-sm border border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Fila de Inspeção ({queueMetrics.totalBatches})
            </button>
            <button
              onClick={() => setActiveSubTab("indicators")}
              className={`flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                activeSubTab === "indicators"
                  ? "bg-slate-800 text-white shadow-sm border border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <TrendingDown className="w-3.5 h-3.5" />
              Indicadores por Oficina
            </button>
            <button
              onClick={() => setActiveSubTab("defectTypes")}
              className={`flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                activeSubTab === "defectTypes"
                  ? "bg-slate-800 text-white shadow-sm border border-slate-700"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Tipos de Defeito ({defectTypes.length})
            </button>
          </div>
        </div>

        {/* Mensagens de Sucesso ou Erro */}
        {error && (
          <div className="mt-4 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            <button onClick={() => setError("")} className="text-rose-400 hover:text-rose-200 font-bold">×</button>
          </div>
        )}

        {successMessage && (
          <div className="mt-4 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center justify-between text-sm">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
              <span>{successMessage}</span>
            </div>
            <button onClick={() => setSuccessMessage("")} className="text-emerald-400 hover:text-emerald-200 font-bold">×</button>
          </div>
        )}
      </div>

      {/* SUB-ABA 1: FILA DE INSPEÇÃO */}
      {activeSubTab === "queue" && (
        <div className="space-y-6">
          {/* Métricas Rápidas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
              <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Lotes para Inspecionar</div>
              <div className="text-2xl font-bold text-white mt-1">{queueMetrics.totalBatches}</div>
              <div className="text-xs text-slate-500 mt-0.5">Disponíveis na Qualidade</div>
            </div>
            <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
              <div className="text-[11px] font-semibold text-indigo-400 uppercase tracking-wider">Total de Peças a Inspecionar</div>
              <div className="text-2xl font-bold text-indigo-300 mt-1">{queueMetrics.totalPieces}</div>
              <div className="text-xs text-slate-500 mt-0.5">Soma física dos lotes</div>
            </div>
            <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
              <div className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider">Aguardando Avaliação</div>
              <div className="text-2xl font-bold text-amber-300 mt-1">{queueMetrics.pendingCount}</div>
              <div className="text-xs text-slate-500 mt-0.5">Status PENDING / WAITING</div>
            </div>
            <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
              <div className="text-[11px] font-semibold text-rose-400 uppercase tracking-wider">Lotes em Retrabalho</div>
              <div className="text-2xl font-bold text-rose-300 mt-1">{queueMetrics.reworkCount}</div>
              <div className="text-xs text-slate-500 mt-0.5">Vindos de correção</div>
            </div>
          </div>

          {/* Lista de Lotes em Inspeção */}
          <div className="bg-slate-900 rounded-2xl shadow-xl border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-indigo-400" />
                <h3 className="font-semibold text-white">Lotes Posicionados para Inspeção de Qualidade</h3>
              </div>
              <button
                onClick={loadQueue}
                disabled={loading}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors border border-slate-700"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                Atualizar Fila
              </button>
            </div>

            {loading ? (
              <div className="p-12 text-center text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto text-indigo-400 mb-2" />
                Carregando lotes da Qualidade...
              </div>
            ) : queueBatches.length === 0 ? (
              <div className="py-16 text-center">
                <CheckCircle2 className="h-10 w-10 text-slate-600 mx-auto mb-2" />
                <h4 className="text-sm font-semibold text-slate-300">Nenhum lote pendente de inspeção</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Todos os lotes vindos da Costura foram inspecionados ou encaminhados para a Expedição / Retrabalho.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-950 border-b border-slate-800 text-xs font-semibold text-slate-400">
                      <th className="py-3 px-4">Lote / OP</th>
                      <th className="py-3 px-4">Cliente / Produto</th>
                      <th className="py-3 px-4 text-center">Quantidade</th>
                      <th className="py-3 px-4">Status / Condição</th>
                      <th className="py-3 px-4">Entrada no Setor</th>
                      <th className="py-3 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {queueBatches.map((batch: any) => (
                      <tr key={batch.id} className="hover:bg-slate-800/40 transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-white">{batch.batchNumber}</div>
                          <div className="text-xs text-slate-400 font-mono">{batch.productionOrder?.opNumber}</div>
                          {batch.assignedOperator && (
                            <div className="mt-1 flex items-center gap-1.5">
                              <UserAvatar
                                name={batch.assignedOperator.name}
                                avatarUrl={batch.assignedOperator.avatarUrl}
                                size="xs"
                              />
                              <span className="text-[11px] font-semibold text-indigo-300 truncate max-w-[140px]">
                                {batch.assignedOperator.name}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="text-slate-200 font-medium">{batch.productionOrder?.customer?.companyName || "Cliente"}</div>
                          <div className="text-xs text-slate-400">{batch.productionOrder?.title || batch.productionOrder?.productType}</div>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                            {batch.quantity} pçs
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-col gap-1 items-start">
                            <span className="px-2 py-0.5 text-xs rounded font-medium bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              {batch.batchStatus}
                            </span>
                            {batch.isUnderRework && (
                              <span className="px-2 py-0.5 text-xs rounded font-medium bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                Em Retrabalho: {batch.reworkReason || "Reprovado anteriormente"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-400">
                          {new Date(batch.updatedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSheetBatchId(batch.id);
                              setIsSheetModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg text-sky-400 bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 transition-all mr-1.5"
                            title="Ver Ficha Universal do Pedido"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Ficha
                          </button>
                          <button
                            onClick={() => handleOpenInspection(batch)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg text-white bg-indigo-600 hover:bg-indigo-500 shadow-sm transition-all"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Inspecionar Lote
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-ABA 2: INDICADORES POR OFICINA */}
      {activeSubTab === "indicators" && (
        <div className="space-y-6">
          {/* Filtros de Período */}
          <div className="bg-slate-900 p-4 rounded-2xl border border-slate-800 shadow-xl flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <Calendar className="w-4 h-4 text-indigo-400" />
                <span>Período de Inspeção:</span>
              </div>
              <input
                type="date"
                value={filterFrom}
                onChange={(e) => setFilterFrom(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-indigo-500 focus:outline-none"
              />
              <span className="text-xs text-slate-400">até</span>
              <input
                type="date"
                value={filterTo}
                onChange={(e) => setFilterTo(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-indigo-500 focus:outline-none"
              />
              <button
                onClick={loadDefectReport}
                disabled={loadingReport}
                className="px-3 py-1.5 text-xs font-medium rounded-lg text-white bg-indigo-600 hover:bg-indigo-500 transition-colors"
              >
                Filtrar
              </button>
              {(filterFrom || filterTo) && (
                <button
                  onClick={() => { setFilterFrom(""); setFilterTo(""); setTimeout(loadDefectReport, 50); }}
                  className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
                >
                  Limpar
                </button>
              )}
            </div>
            <button
              onClick={loadDefectReport}
              disabled={loadingReport}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors border border-slate-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingReport ? "animate-spin" : ""}`} />
              Recarregar Relatório
            </button>
          </div>

          {/* Cards de Resumo Consolidado */}
          {defectReport && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
                <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Inspeções Realizadas</div>
                <div className="text-2xl font-bold text-white mt-1">{defectReport.summary.totalInspections}</div>
              </div>
              <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
                <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Peças Inspecionadas</div>
                <div className="text-2xl font-bold text-white mt-1">{defectReport.summary.totalInspected}</div>
              </div>
              <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
                <div className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider">Peças Aprovadas</div>
                <div className="text-2xl font-bold text-emerald-300 mt-1">{defectReport.summary.totalApproved}</div>
              </div>
              <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
                <div className="text-[11px] font-semibold text-rose-400 uppercase tracking-wider">Peças Defeituosas</div>
                <div className="text-2xl font-bold text-rose-300 mt-1">{defectReport.summary.totalDefective}</div>
              </div>
              <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-xl">
                <div className="text-[11px] font-semibold text-indigo-400 uppercase tracking-wider">Taxa Geral de Defeito</div>
                <div className={`text-2xl font-bold mt-1 ${defectReport.summary.defectRate > 5 ? "text-rose-400" : "text-emerald-400"}`}>
                  {defectReport.summary.defectRate}%
                </div>
              </div>
            </div>
          )}

          {/* Tabela de Oficinas */}
          <div className="bg-slate-900 rounded-2xl shadow-xl border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800">
              <h3 className="font-semibold text-white">Desempenho e Defeitos por Oficina de Costura</h3>
            </div>

            {loadingReport ? (
              <div className="p-12 text-center text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto text-indigo-400 mb-2" />
                Computando indicadores de qualidade...
              </div>
            ) : !defectReport || defectReport.workshops.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                <Info className="w-10 h-10 text-slate-600 mx-auto mb-2" />
                <p className="text-slate-400">Nenhum dado de inspeção encontrado para o período selecionado.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-950 border-b border-slate-800 text-xs font-semibold text-slate-400">
                      <th className="py-3 px-4">Oficina / Célula</th>
                      <th className="py-3 px-4 text-center">Tipo</th>
                      <th className="py-3 px-4 text-center">Inspecionadas</th>
                      <th className="py-3 px-4 text-center">Aprovadas</th>
                      <th className="py-3 px-4 text-center">Defeituosas</th>
                      <th className="py-3 px-4 text-center">Taxa de Defeito</th>
                      <th className="py-3 px-4">Principais Defeitos Apontados</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {defectReport.workshops.map((w, idx) => (
                      <tr key={idx} className="hover:bg-slate-800/40 text-slate-200">
                        <td className="py-3 px-4 font-semibold text-white">
                          {w.partnerName}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className={`px-2 py-0.5 text-xs rounded font-medium ${
                            w.partnerType === "INTERNAL" ? "bg-blue-500/20 text-blue-300 border border-blue-500/30" : "bg-purple-500/20 text-purple-300 border border-purple-500/30"
                          }`}>
                            {w.partnerType === "INTERNAL" ? "Interna" : "Externa"}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center font-medium text-slate-300">{w.totalInspected}</td>
                        <td className="py-3 px-4 text-center font-medium text-emerald-400">{w.totalApproved}</td>
                        <td className="py-3 px-4 text-center font-medium text-rose-400">{w.totalDefective}</td>
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex items-center gap-1.5">
                            <span className={`font-bold ${w.defectRate > 5 ? "text-rose-400" : "text-emerald-400"}`}>
                              {w.defectRate}%
                            </span>
                            <div className="w-16 bg-slate-800 h-2 rounded-full overflow-hidden">
                              <div
                                className={`h-full ${w.defectRate > 5 ? "bg-rose-500" : "bg-emerald-500"}`}
                                style={{ width: `${Math.min(w.defectRate, 100)}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {w.topDefects.length === 0 ? (
                            <span className="text-xs text-slate-500">Nenhum defeito</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {w.topDefects.slice(0, 3).map((d, dIdx) => (
                                <span
                                  key={dIdx}
                                  className="px-2 py-0.5 bg-rose-500/10 border border-rose-500/30 text-rose-300 rounded text-xs"
                                >
                                  {d.name}: {d.count} pçs
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-ABA 3: TIPOS DE DEFEITO */}
      {activeSubTab === "defectTypes" && (
        <div className="space-y-6">
          <div className="bg-slate-900 rounded-2xl shadow-xl border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-white">Catálogo de Tipos de Defeito</h3>
                <p className="text-xs text-slate-400">Tipos de anomalias padronizados para apontamento na inspeção.</p>
              </div>
              {isGestorOrAdmin && (
                <button
                  onClick={() => setIsNewTypeModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg text-white bg-indigo-600 hover:bg-indigo-500 shadow-sm transition-all"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Novo Tipo de Defeito
                </button>
              )}
            </div>

            {loadingTypes ? (
              <div className="p-12 text-center text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto text-indigo-400 mb-2" />
                Carregando tipos de defeito...
              </div>
            ) : defectTypes.length === 0 ? (
              <div className="p-12 text-center text-slate-500">
                Nenhum tipo de defeito cadastrado.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-950 border-b border-slate-800 text-xs font-semibold text-slate-400">
                      <th className="py-3 px-4">Código</th>
                      <th className="py-3 px-4">Descrição do Defeito</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {defectTypes.map((dt) => (
                      <tr key={dt.id} className="hover:bg-slate-800/40 text-slate-200">
                        <td className="py-3 px-4 font-mono font-bold text-xs text-indigo-300">{dt.code}</td>
                        <td className="py-3 px-4 text-white font-medium">{dt.name}</td>
                        <td className="py-3 px-4 text-center">
                          <span className={`px-2 py-0.5 text-xs rounded font-medium ${
                            dt.isActive ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-slate-800 text-slate-400 border border-slate-700"
                          }`}>
                            {dt.isActive ? "Ativo" : "Inativo"}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {isGestorOrAdmin && (
                            <button
                              onClick={() => handleToggleDefectType(dt.id)}
                              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                                dt.isActive
                                  ? "text-rose-400 hover:bg-rose-500/10 border border-rose-500/20"
                                  : "text-emerald-400 hover:bg-emerald-500/10 border border-emerald-500/20"
                              }`}
                            >
                              {dt.isActive ? "Desativar" : "Ativar"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL DE INSPEÇÃO DE QUALIDADE */}
      {isInspectionModalOpen && selectedBatch && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 my-4 text-white">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-6 h-6 text-indigo-400" />
                <div>
                  <h3 className="font-bold text-white text-lg">Inspeção de Qualidade — Lote {selectedBatch.batchNumber}</h3>
                  <p className="text-xs text-slate-400">
                    OP: {selectedBatch.productionOrder?.opNumber} • Total do Lote: <strong className="text-white">{selectedBatch.quantity} peças</strong>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsInspectionModalOpen(false)}
                className="text-slate-400 hover:text-white text-xl font-bold"
              >
                ×
              </button>
            </div>

            {modalError && (
              <div
                data-testid="quality-modal-error"
                className="mt-4 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 text-rose-400" />
                  <span>{modalError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setModalError("")}
                  className="text-rose-300 hover:text-white font-bold ml-2"
                >
                  ×
                </button>
              </div>
            )}

            <form onSubmit={handleSubmitInspection} className="mt-4 space-y-4">
              {/* Escolha da Decisão de Inspeção */}
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-2">Decisão de Inspeção:</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => handleResultChange("APPROVED_TOTAL")}
                    className={`p-3 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      inspectionResult === "APPROVED_TOTAL"
                        ? "border-emerald-500/50 bg-emerald-500/10 ring-2 ring-emerald-500/20"
                        : "border-slate-800 bg-slate-950 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-emerald-400">Aprovação Total</span>
                      {inspectionResult === "APPROVED_TOTAL" && <Check className="w-4 h-4 text-emerald-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">100% aprovado para Expedição</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleResultChange("APPROVED_PARTIAL")}
                    className={`p-3 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      inspectionResult === "APPROVED_PARTIAL"
                        ? "border-amber-500/50 bg-amber-500/10 ring-2 ring-amber-500/20"
                        : "border-slate-800 bg-slate-950 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-400">Aprovação Parcial</span>
                      {inspectionResult === "APPROVED_PARTIAL" && <Check className="w-4 h-4 text-amber-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">Fraciona aprovadas e retrabalho</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleResultChange("REJECTED_TOTAL")}
                    className={`p-3 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      inspectionResult === "REJECTED_TOTAL"
                        ? "border-rose-500/50 bg-rose-500/10 ring-2 ring-rose-500/20"
                        : "border-slate-800 bg-slate-950 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-rose-400">Reprovação Total</span>
                      {inspectionResult === "REJECTED_TOTAL" && <Check className="w-4 h-4 text-rose-400" />}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">Retorna lote inteiro</p>
                  </button>
                </div>
              </div>

              {/* Contagem de Peças Aprovadas e Defeituosas */}
              <div className="grid grid-cols-2 gap-4 bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Peças Aprovadas (Expedição):
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={selectedBatch.quantity}
                    value={totalApproved}
                    disabled={inspectionResult !== "APPROVED_PARTIAL" || !isLegacyBatchWithoutComposition}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setTotalApproved(val);
                      setTotalDefective(selectedBatch.quantity - val);
                    }}
                    className="w-full px-3 py-2 text-sm font-bold text-emerald-400 bg-slate-900 border border-slate-700 rounded-lg focus:border-emerald-500 focus:outline-none disabled:bg-slate-950 disabled:text-emerald-400/70"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Peças Reprovadas (Retrabalho):
                  </label>
                  <input
                    type="number"
                    min="0"
                    max={selectedBatch.quantity}
                    value={totalDefective}
                    disabled={inspectionResult !== "APPROVED_PARTIAL" || !isLegacyBatchWithoutComposition}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setTotalDefective(val);
                      setTotalApproved(selectedBatch.quantity - val);
                    }}
                    className="w-full px-3 py-2 text-sm font-bold text-rose-400 bg-slate-900 border border-slate-700 rounded-lg focus:border-rose-500 focus:outline-none disabled:bg-slate-950 disabled:text-rose-400/70"
                  />
                </div>
                <div className="col-span-2 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    Soma atual: <strong className="text-white">{totalApproved + totalDefective}</strong> / {selectedBatch.quantity} peças
                    {inspectionResult === "APPROVED_PARTIAL" && hasDetailedComposition && (
                      <span className="ml-2 text-indigo-300">(calculada automaticamente pelo saldo real das peças)</span>
                    )}
                  </span>
                  {totalApproved + totalDefective === selectedBatch.quantity ? (
                    <span className="text-emerald-400 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Soma coerente
                    </span>
                  ) : (
                    <span className="text-rose-400 font-semibold flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" /> Divergência na soma
                    </span>
                  )}
                </div>
              </div>

              {/* Seleção Exata de Peças Reprovadas na Aprovação Parcial */}
              {inspectionResult === "APPROVED_PARTIAL" && (
                <div className="p-4 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-indigo-300 uppercase tracking-wide">
                        Composição Real: Peças Reprovadas (Retrabalho) × Saldo Aprovado (Expedição)
                      </span>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Indique exatamente quais peças foram reprovadas. As demais permanecem no lote aprovado que segue para a Expedição.
                      </p>
                    </div>
                    {hasDetailedComposition && totalDefective > 0 && (
                      <button
                        type="button"
                        data-testid="btn-autofill-defects-from-selection"
                        onClick={handleAutoFillDefectsFromSelection}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-200 border border-indigo-500/40 transition-colors"
                      >
                        Preencher defeitos pelos tamanhos marcados
                      </button>
                    )}
                  </div>

                  {batchCompositionState === "LOADING" || batchCompositionState === "IDLE" ? (
                    <div
                      data-testid="quality-composition-loading"
                      className="py-4 text-center text-xs text-slate-400 flex items-center justify-center gap-2"
                    >
                      <RefreshCw className="w-4 h-4 animate-spin text-indigo-400" />
                      Carregando composição detalhada do lote...
                    </div>
                  ) : batchCompositionState === "LOAD_ERROR" ? (
                    <div
                      data-testid="quality-composition-load-error"
                      className="p-3.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs space-y-2.5"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <div className="font-bold text-rose-100">
                            Falha ao carregar a composição detalhada do lote
                          </div>
                          <p className="text-rose-200/90 leading-relaxed">
                            {batchCompositionLoadError ||
                              "Não foi possível consultar os vínculos de peças deste lote no servidor."}
                          </p>
                          <p className="text-[11px] text-rose-300/90">
                            Para preservar os vínculos já registrados (sem tratar como lote legado), a aprovação parcial fica bloqueada até que os dados sejam recarregados com sucesso.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="btn-retry-load-quality-composition"
                          onClick={() => loadBatchComposition(selectedBatch.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Tentar novamente
                        </button>
                      </div>
                    </div>
                  ) : hasDetailedComposition ? (
                    <div
                      data-testid="quality-partial-composition-panel"
                      className="max-h-60 overflow-y-auto space-y-1.5 pr-1"
                    >
                      {batchCompositionItems.map((item) => {
                        const selectedDefQty = defectiveSelectionByItem[item.quotationItemId] || 0;
                        const approvedRemainQty = item.availableQty - selectedDefQty;
                        const hasPersonalization = Boolean(item.playerName || item.playerNumber);

                        return (
                          <div
                            key={item.quotationItemId}
                            data-testid={`quality-piece-row-${item.quotationItemId}`}
                            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                              selectedDefQty > 0
                                ? "bg-rose-500/10 border-rose-500/40"
                                : "bg-slate-950 border-slate-800"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-white">{item.modelName}</span>
                                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono text-[11px]">
                                  Tam {item.size}
                                </span>
                                {item.gender && (
                                  <span className="text-[11px] text-slate-400">{item.gender}</span>
                                )}
                                {hasPersonalization && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-200 border border-indigo-500/30 font-semibold text-[11px]">
                                    {item.playerName || "Sem nome"}
                                    {item.playerNumber ? ` #${item.playerNumber}` : ""}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-x-3">
                                <span>No lote: <strong className="text-slate-200">{item.availableQty}</strong></span>
                                <span className="text-emerald-400">
                                  Expedição: <strong>{approvedRemainQty}</strong>
                                </span>
                                <span className="text-rose-400">
                                  Retrabalho: <strong>{selectedDefQty}</strong>
                                </span>
                              </div>
                            </div>

                            {item.availableQty === 1 ? (
                              <button
                                type="button"
                                data-testid={`quality-toggle-piece-${item.quotationItemId}`}
                                onClick={() =>
                                  updateDefectiveItemQty(
                                    item.quotationItemId,
                                    selectedDefQty === 1 ? 0 : 1,
                                    1
                                  )
                                }
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                                  selectedDefQty === 1
                                    ? "bg-rose-600 text-white border-rose-500"
                                    : "bg-slate-900 text-slate-300 border-slate-700 hover:border-rose-500/50"
                                }`}
                              >
                                {selectedDefQty === 1 ? "Reprovada (Retrabalho)" : "Marcar Reprovada"}
                              </button>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] text-slate-400">Reprovadas:</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDefectiveItemQty(
                                      item.quotationItemId,
                                      selectedDefQty - 1,
                                      item.availableQty
                                    )
                                  }
                                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                                >
                                  −
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={item.availableQty}
                                  value={selectedDefQty}
                                  data-testid={`quality-qty-piece-${item.quotationItemId}`}
                                  onChange={(e) =>
                                    updateDefectiveItemQty(
                                      item.quotationItemId,
                                      Number(e.target.value),
                                      item.availableQty
                                    )
                                  }
                                  className="w-14 px-1.5 py-1 text-center text-xs font-bold bg-slate-950 border border-slate-700 rounded text-rose-300"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDefectiveItemQty(
                                      item.quotationItemId,
                                      selectedDefQty + 1,
                                      item.availableQty
                                    )
                                  }
                                  className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold"
                                >
                                  +
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      data-testid="quality-legacy-composition-warning"
                      className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                        <span>
                          {batchCompositionReason ||
                            "Lote antigo sem composição detalhada registrada. A divisão parcial seguirá apenas por quantidade, sem estimativas."}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSheetBatchId(selectedBatch.id);
                          setIsSheetModalOpen(true);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-100 font-semibold whitespace-nowrap"
                      >
                        Abrir Ficha / OP Inteira
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Apontamento de Defeitos (se houver peças com defeito) */}
              {totalDefective > 0 && (
                <div className="p-4 bg-rose-500/10 rounded-xl border border-rose-500/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-rose-300 uppercase tracking-wide">
                      Checklist de Defeitos por Tamanho
                    </span>
                    <span className={`text-xs font-semibold ${sumDefectEntries === totalDefective ? "text-emerald-400" : "text-rose-400"}`}>
                      Apontados: {sumDefectEntries} / {totalDefective} peças
                    </span>
                  </div>

                  {/* Formulário para adicionar defeito */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <div className="sm:col-span-2">
                      <select
                        value={currentDefectTypeId}
                        onChange={(e) => setCurrentDefectTypeId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-rose-500 focus:outline-none"
                      >
                        {defectTypes.filter((dt) => dt.isActive).map((dt) => (
                          <option key={dt.id} value={dt.id} className="bg-slate-900 text-white">
                            {dt.name} ({dt.code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <select
                        value={currentDefectSize}
                        onChange={(e) => setCurrentDefectSize(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-rose-500 focus:outline-none"
                      >
                        {availableDefectSizes.map((sz) => (
                          <option key={sz} value={sz} className="bg-slate-900 text-white">Tam {sz}</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        min="1"
                        value={currentDefectQty}
                        onChange={(e) => setCurrentDefectQty(Math.max(1, Number(e.target.value)))}
                        className="w-16 px-2 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg font-bold text-center focus:border-rose-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddDefect}
                        className="flex-1 px-2.5 py-1.5 text-xs font-semibold bg-rose-600 text-white rounded-lg hover:bg-rose-500 transition-colors shadow-sm"
                      >
                        + Adicionar
                      </button>
                    </div>
                  </div>

                  {/* Lista de Defeitos Apontados */}
                  {defectEntries.length > 0 && (
                    <div className="space-y-1 mt-2">
                      {defectEntries.map((def) => {
                        const typeObj = defectTypes.find((t) => t.id === def.defectTypeId);
                        return (
                          <div
                            key={def.id}
                            className="flex items-center justify-between bg-slate-950 px-3 py-1.5 rounded-lg border border-slate-800 text-xs"
                          >
                            <span className="text-slate-300">
                              <strong className="text-white">{typeObj?.name || "Defeito"}</strong> — Tam {def.size}: <strong className="text-rose-400">{def.quantity} pçs</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveDefect(def.id)}
                              className="text-rose-400 hover:text-rose-300 font-bold px-1"
                            >
                              ×
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Seletor de Setor de Retrabalho */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">Setor de Retrabalho:</label>
                      <select
                        value={reworkTargetSector}
                        onChange={(e) => setReworkTargetSector(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg font-medium focus:border-rose-500 focus:outline-none"
                      >
                        <option value="COSTURA" className="bg-slate-900 text-white">12. Costura (Padrão)</option>
                        <option value="DESPACHE_OFICINA" className="bg-slate-900 text-white">11. Despache para Oficina</option>
                        <option value="SEPARACAO" className="bg-slate-900 text-white">10. Separação</option>
                        <option value="CALANDRA" className="bg-slate-900 text-white">09. Calandra</option>
                        <option value="INFESTO" className="bg-slate-900 text-white">08. Infesto</option>
                        <option value="IMPRESSAO" className="bg-slate-900 text-white">07. Impressão</option>
                        <option value="DIAGRAMACAO" className="bg-slate-900 text-white">06. Diagramação</option>
                        <option value="PRE_DIAGRAMACAO" className="bg-slate-900 text-white">05. Pré-Diagramação</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">Justificativa do Retrabalho:</label>
                      <input
                        type="text"
                        placeholder="Ex: Refazer costura torta na barra..."
                        value={reworkReason}
                        onChange={(e) => setReworkReason(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-rose-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Observações Gerais */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Observações da Inspeção (Opcional):</label>
                <textarea
                  rows={2}
                  placeholder="Informações técnicas adicionais observadas na inspeção..."
                  value={inspectionNotes}
                  onChange={(e) => setInspectionNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-indigo-500 focus:outline-none"
                />
              </div>

              {/* PIN de Assinatura Digital HMAC */}
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800">
                <label className="block text-xs font-semibold text-slate-200 mb-1">
                  PIN de Assinatura Digital do Inspetor:
                </label>
                <input
                  type="password"
                  maxLength={6}
                  placeholder="PIN de 4 a 6 dígitos"
                  value={inspectionPin}
                  onChange={(e) => setInspectionPin(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-900 border border-slate-700 text-white rounded-lg tracking-widest text-center focus:border-indigo-500 focus:outline-none"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Gera assinatura digital criptografada HMAC-SHA-256 e registra auditoria imutável.
                </p>
              </div>

              {/* Ações */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsInspectionModalOpen(false)}
                  disabled={isSubmittingInspection}
                  className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-white transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  data-testid="btn-submit-quality-inspection"
                  disabled={isSubmittingInspection || isCompositionBlockedForPartial}
                  className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-sm transition-all flex items-center gap-1.5"
                >
                  {isSubmittingInspection ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Registrando e Assinando...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Concluir Inspeção & Assinar
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE NOVO TIPO DE DEFEITO (ADMIN/GESTOR) */}
      {isNewTypeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 rounded-2xl shadow-xl border border-slate-800 max-w-md w-full p-6 text-white animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="font-bold text-white">Cadastrar Novo Tipo de Defeito</h3>
              <button onClick={() => setIsNewTypeModalOpen(false)} className="text-slate-400 hover:text-white text-xl font-bold">×</button>
            </div>

            <form onSubmit={handleCreateDefectType} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Código (Identificador Único):</label>
                <input
                  type="text"
                  placeholder="Ex: BOTAO_SOLTO, ZIPER_DEFEITUOSO"
                  value={newTypeCode}
                  onChange={(e) => setNewTypeCode(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-950 border border-slate-700 text-white rounded-lg uppercase focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Descrição do Defeito:</label>
                <input
                  type="text"
                  placeholder="Ex: Botão solto ou frouxo na gola polo"
                  value={newTypeName}
                  onChange={(e) => setNewTypeName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-950 border border-slate-700 text-white rounded-lg focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsNewTypeModalOpen(false)}
                  disabled={isSubmittingType}
                  className="px-4 py-2 text-xs text-slate-400 hover:text-white transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingType || !newTypeCode.trim() || !newTypeName.trim()}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg shadow-sm transition-all"
                >
                  {isSubmittingType ? "Cadastrando..." : "Cadastrar Tipo de Defeito"}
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
        currentUser={currentUser || { id: "", name: "Qualidade", role: "OPERADOR", hasPin: true }}
      />
    </div>
  );
}
