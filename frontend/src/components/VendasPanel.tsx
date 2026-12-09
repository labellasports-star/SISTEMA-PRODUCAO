import React, { useState, useEffect } from "react";
import {
  ShoppingBag,
  CheckCircle2,
  AlertTriangle,
  Send,
  Calendar,
  DollarSign,
  Users,
  RefreshCw,
  FileCheck,
  Eye,
  Printer,
  Palette,
  Layers,
  Calculator,
  Shirt,
  Edit,
  RotateCcw,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket } from "../services/socket.js";
import { UniversalOrderSheetModal } from "./UniversalOrderSheetModal.js";
import { OpPrintSheetModal } from "./OpPrintSheetModal.js";
import { MultiArtworkApprovalModal } from "./MultiArtworkApprovalModal.js";
import { ProductionGroupsModal } from "./ProductionGroupsModal.js";
import { QuotationEditModal } from "./QuotationEditModal.js";

export function VendasPanel({ currentUser }: { currentUser?: any }) {
  const [quotations, setQuotations] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Catálogo ativo de modelagens & simulador de orçamento em Vendas
  const [catalogProducts, setCatalogProducts] = useState<any[]>([]);
  const [isCatalogLoading, setIsCatalogLoading] = useState(false);
  const [showCatalogCalculator, setShowCatalogCalculator] = useState(true);
  const [simProductId, setSimProductId] = useState("");
  const [simQty, setSimQty] = useState("10");
  const [simTpu3d, setSimTpu3d] = useState(false);
  const [simResult, setSimResult] = useState<any | null>(null);
  const [simError, setSimError] = useState("");
  const [isCalculatingSim, setIsCalculatingSim] = useState(false);

  // Ficha Universal
  const [isSheetModalOpen, setIsSheetModalOpen] = useState(false);
  const [sheetQuotationId, setSheetQuotationId] = useState<string | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printTarget, setPrintTarget] = useState<{ opId?: string; quotationId?: string } | null>(null);

  const canPrintConvertedQuotation = (q: any): boolean => {
    if (!q || !currentUser) return false;
    if (q?.productionOrder?.status === "CANCELLED") return false;
    if (currentUser.role === "ADMIN" || currentUser.role === "GESTOR") return true;
    if (currentUser.role === "VENDEDOR") {
      const sellerId = q.sellerId || q.seller?.id;
      return !sellerId || sellerId === currentUser.id;
    }
    if (currentUser.role === "OPERADOR") {
      const code = (currentUser.sectorCode || currentUser.sector?.code || "").toUpperCase();
      return code === "PRE_VENDA" || code === "VENDAS";
    }
    return false;
  };

  // Modal aprovação de cliente (legado e multi-arte)
  const [selectedForApproval, setSelectedForApproval] = useState<any | null>(null);
  const [multiArtApprovalTarget, setMultiArtApprovalTarget] = useState<any | null>(null);
  const [productionGroupsTargetId, setProductionGroupsTargetId] = useState<string | null>(null);
  const [editingQuotationId, setEditingQuotationId] = useState<string | null>(null);
  const [resubmitTarget, setResubmitTarget] = useState<any | null>(null);
  const [resubmitNotes, setResubmitNotes] = useState("");
  const [resubmitError, setResubmitError] = useState("");
  const [isResubmitting, setIsResubmitting] = useState(false);

  const isReturnedFromSac = (q: any): boolean =>
    Boolean(
      q?.productionOrder &&
        q.productionOrder.sacApprovalStatus === "REJECTED" &&
        (!Array.isArray(q.productionOrder.batches) ||
          q.productionOrder.batches.length === 0 ||
          q.productionOrder.batches.some(
            (b: any) => b.batchStatus !== "FINISHED" && b.currentSector?.code === "VENDAS"
          ))
    );

  const canEditReturnedFromSac = (q: any): boolean => {
    if (!isReturnedFromSac(q)) return false;
    if (!currentUser) return true;
    if (currentUser.role === "ADMIN") return true;
    if (currentUser.role === "VENDEDOR") {
      const sellerId = q.sellerId || q.seller?.id;
      return !sellerId || sellerId === currentUser.id;
    }
    if (currentUser.role === "GESTOR") return true;
    if (currentUser.role === "OPERADOR") {
      const code = (currentUser.sectorCode || currentUser.sector?.code || "").toUpperCase();
      return code === "VENDAS" || code === "PRE_VENDA";
    }
    return false;
  };
  const [decision, setDecision] = useState<"APPROVED" | "REVISION_REQUESTED">("APPROVED");
  const [approvedByPerson, setApprovedByPerson] = useState("");
  const [feedbackNotes, setFeedbackNotes] = useState("");
  const [approvalError, setApprovalError] = useState("");

  // Modal conversão em OP
  const [selectedForConversion, setSelectedForConversion] = useState<any | null>(null);
  const [promisedDeliveryDate, setPromisedDeliveryDate] = useState("");
  const [finalNegotiatedAmount, setFinalNegotiatedAmount] = useState("");
  const [technicalNotes, setTechnicalNotes] = useState("");
  const [conversionError, setConversionError] = useState("");
  const [isConverting, setIsConverting] = useState(false);

  const loadData = async () => {
    setIsLoading(true);
    try {
      // Buscar orçamentos em estágios de aprovação de arte ou prontos para conversão
      const all = await api.getQuotations();
      const filtered = all
        .filter(
          (q) =>
            q.status === "AGUARDANDO_APROVACAO_ARTE" ||
            q.status === "ORCAMENTO_APROVADO" ||
            q.status === "CONVERTIDA_VENDA"
        )
        .sort((a, b) => {
          const aRet = a?.productionOrder?.sacApprovalStatus === "REJECTED" ? 1 : 0;
          const bRet = b?.productionOrder?.sacApprovalStatus === "REJECTED" ? 1 : 0;
          if (aRet !== bRet) return bRet - aRet;
          return 0;
        });
      setQuotations(filtered);
    } catch (err) {
      console.error("Erro ao carregar vendas:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const loadCatalogProducts = async () => {
    setIsCatalogLoading(true);
    try {
      const list = await api.getCatalogProducts();
      const activeList = Array.isArray(list) ? list : [];
      setCatalogProducts(activeList);
      setSimProductId((prev) => {
        if (prev && activeList.some((p: any) => p.id === prev)) return prev;
        return activeList[0]?.id || "";
      });
    } catch (err) {
      console.error("Erro ao carregar catálogo ativo em Vendas:", err);
    } finally {
      setIsCatalogLoading(false);
    }
  };

  const handleCalculateBudgetSim = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimError("");
    setSimResult(null);
    if (!simProductId) {
      setSimError("Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.");
      return;
    }
    const qty = parseInt(simQty, 10);
    if (!Number.isInteger(qty) || qty < 1) {
      setSimError("Informe uma quantidade válida (mínimo 1 peça).");
      return;
    }
    setIsCalculatingSim(true);
    try {
      const res = await api.calculateCatalogBudget({
        items: [
          {
            catalogProductId: simProductId,
            quantity: qty,
            customizations: simTpu3d ? ["Escudo TPU 3D"] : [],
          },
        ],
      });
      setSimResult(res);
    } catch (err: any) {
      setSimError(err.message || "Erro ao calcular orçamento.");
    } finally {
      setIsCalculatingSim(false);
    }
  };

  useEffect(() => {
    loadData();
    loadCatalogProducts();
  }, []);

  useEffect(() => {
    const socket = getSocket();
    const handleUpdate = () => {
      loadData();
    };
    const handleCatalogUpdate = () => {
      loadCatalogProducts();
    };

    socket.on("artwork_version_submitted", handleUpdate);
    socket.on("client_approval_updated", handleUpdate);
    socket.on("quotation_status_changed", handleUpdate);
    socket.on("op_returned_from_sac", handleUpdate);
    socket.on("catalog_updated", handleCatalogUpdate);

    return () => {
      socket.off("artwork_version_submitted", handleUpdate);
      socket.off("client_approval_updated", handleUpdate);
      socket.off("quotation_status_changed", handleUpdate);
      socket.off("op_returned_from_sac", handleUpdate);
      socket.off("catalog_updated", handleCatalogUpdate);
    };
  }, []);

  const handleClientApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForApproval) return;
    setApprovalError("");
    try {
      await api.submitClientApproval(selectedForApproval.id, {
        decision,
        approvedByPerson,
        feedbackNotes,
      });

      setSelectedForApproval(null);
      setFeedbackNotes("");
      setApprovedByPerson("");
      await loadData();
    } catch (err: any) {
      setApprovalError(err.message || "Erro ao registrar decisão do cliente.");
    }
  };

  const handleConvertToOp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForConversion) return;
    setConversionError("");
    setIsConverting(true);
    try {
      await api.convertToOp(selectedForConversion.id, {
        promisedDeliveryDate: new Date(promisedDeliveryDate).toISOString(),
        finalNegotiatedAmount: parseFloat(finalNegotiatedAmount) || undefined,
        technicalNotes,
      });

      setSelectedForConversion(null);
      setPromisedDeliveryDate("");
      setTechnicalNotes("");
      await loadData();
      alert("Sucesso! Ordem de Produção gerada e encaminhada ao SAC Interno.");
    } catch (err: any) {
      setConversionError(err.message || "Erro ao converter em OP.");
    } finally {
      setIsConverting(false);
    }
  };

  const handleResubmitToSac = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resubmitTarget?.productionOrder?.id) return;
    setResubmitError("");
    if (resubmitNotes.trim().length < 3) {
      setResubmitError("Descreva as correções realizadas antes de reenviar ao SAC Interno (mínimo 3 caracteres).");
      return;
    }
    setIsResubmitting(true);
    try {
      await api.resubmitToSac(resubmitTarget.productionOrder.id, {
        correctionNotes: resubmitNotes.trim(),
      });
      const opLabel = resubmitTarget.productionOrder.opNumber || resubmitTarget.quotationNumber;
      setResubmitTarget(null);
      setResubmitNotes("");
      await loadData();
      alert(`OP ${opLabel} reenviada com sucesso ao SAC Interno para conferência!`);
    } catch (err: any) {
      setResubmitError(err.message || "Erro ao reenviar OP ao SAC Interno.");
    } finally {
      setIsResubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <ShoppingBag className="h-6 w-6 text-emerald-400" />
            Painel de Vendas — Validação de Arte & Conversão em OP
          </h2>
          <p className="text-xs text-slate-400">
            Registro formal do retorno do cliente e geração oficial da Ordem de Produção com lotes fracionáveis.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCatalogCalculator((v) => !v)}
            data-testid="btn-toggle-vendas-catalog"
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-sky-300 hover:bg-slate-700 transition border border-slate-700"
          >
            <Calculator className="h-3.5 w-3.5" />
            Catálogo & Orçamento ({catalogProducts.length})
          </button>
          <button
            onClick={() => {
              loadData();
              loadCatalogProducts();
            }}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 transition border border-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading || isCatalogLoading ? "animate-spin" : ""}`} />
            Atualizar Lista ({quotations.length})
          </button>
        </div>
      </div>

      {/* CONSULTA DE CATÁLOGO ATIVO & CALCULADORA DE ORÇAMENTO EM VENDAS */}
      {showCatalogCalculator && (
        <div
          data-testid="vendas-catalog-section"
          className="rounded-2xl border border-slate-800 bg-slate-900/90 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
              <Shirt className="h-4 w-4" />
              Catálogo Oficial de Modelagens Ativas — Consulta & Cálculo de Orçamento
            </h3>
            <span className="text-[11px] text-slate-400">
              {catalogProducts.length} modelagem(ns) ativa(s) disponível(is)
            </span>
          </div>

          {catalogProducts.length === 0 && !isCatalogLoading ? (
            <div
              data-testid="empty-catalog-warning-vendas"
              className="rounded-xl border border-amber-500/40 bg-amber-950/30 px-4 py-3 text-xs text-amber-200 font-medium flex items-center gap-2"
            >
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.</span>
            </div>
          ) : (
            <form
              onSubmit={handleCalculateBudgetSim}
              className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            >
              <div className="sm:col-span-5">
                <label className="text-[11px] text-slate-300 font-medium block mb-1">
                  Modelagem Ativa *
                </label>
                <select
                  data-testid="vendas-select-catalog-model"
                  value={simProductId}
                  onChange={(e) => {
                    setSimProductId(e.target.value);
                    setSimResult(null);
                  }}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                >
                  {catalogProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — R$ {Number(p.basePrice || 0).toFixed(2).replace(".", ",")} ({p.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-300 font-medium block mb-1">
                  Quantidade *
                </label>
                <input
                  type="number"
                  min={1}
                  data-testid="vendas-input-sim-qty"
                  value={simQty}
                  onChange={(e) => setSimQty(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono text-white"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 cursor-pointer w-full">
                  <input
                    type="checkbox"
                    checked={simTpu3d}
                    onChange={(e) => setSimTpu3d(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  Escudo TPU 3D (+R$ 15)
                </label>
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={isCalculatingSim || !simProductId}
                  data-testid="vendas-btn-calculate-budget"
                  className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3 py-2 text-xs font-bold text-white transition"
                >
                  {isCalculatingSim ? "Calculando..." : "Calcular"}
                </button>
              </div>
            </form>
          )}

          {simError && (
            <div className="rounded-lg bg-rose-500/15 border border-rose-500/40 px-3 py-2 text-xs text-rose-200">
              {simError}
            </div>
          )}

          {simResult && (
            <div
              data-testid="vendas-sim-result"
              className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="text-slate-200">
                <strong>{simResult.items?.[0]?.productName}</strong> · {simResult.totalQuantity} pçs × R${" "}
                {Number(simResult.items?.[0]?.unitPrice || 0).toFixed(2).replace(".", ",")}
              </div>
              <div className="font-mono text-sm font-bold text-emerald-400">
                Total: R$ {Number(simResult.finalTotal || 0).toFixed(2).replace(".", ",")}
              </div>
            </div>
          )}
        </div>
      )}

      {/* LISTA DE PEDIDOS */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {quotations.map((item) => {
          const isApproved = item.isArtworkApproved;
          const isConverted = item.status === "CONVERTIDA_VENDA";
          const returnedBySac = isReturnedFromSac(item);
          const allowEditReturned = canEditReturnedFromSac(item);

          return (
            <div
              key={item.id}
              data-testid={`vendas-card-${item.id}`}
              className={`rounded-2xl border p-5 shadow-xl transition relative overflow-hidden ${
                returnedBySac
                  ? "bg-rose-950/15 border-rose-500/70 shadow-rose-500/15"
                  : isConverted
                  ? "bg-slate-900/60 border-emerald-500/30"
                  : isApproved
                  ? "bg-slate-900 border-emerald-500/60 shadow-emerald-500/10"
                  : "bg-slate-900 border-slate-800"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-xs font-bold text-sky-400">
                  {item.quotationNumber}
                </span>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    returnedBySac
                      ? "bg-rose-500/25 text-rose-200 border border-rose-500/50"
                      : isConverted
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : isApproved
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                  }`}
                >
                  {returnedBySac
                    ? `Devolvida SAC · ${item.productionOrder?.opNumber || "OP"}`
                    : isConverted
                    ? item.productionOrder?.opNumber || "OP Gerada"
                    : isApproved
                    ? "Arte Aprovada"
                    : "Aguardando Cliente"}
                </span>
              </div>

              <h3 className="mt-2 text-base font-bold text-white">{item.teamName}</h3>
              <p className="text-xs text-slate-400">
                Cliente: <strong className="text-slate-300">{item.customer.companyName}</strong> ({item.customer.contactName})
              </p>

              {returnedBySac && (
                <div
                  data-testid={`sac-return-alert-${item.id}`}
                  className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/40 p-2.5 text-xs text-rose-100 space-y-1"
                >
                  <div className="flex items-center gap-1.5 font-bold text-rose-300 uppercase text-[10px] tracking-wider">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Retornada pelo SAC Interno — Edição Liberada
                  </div>
                  <p className="text-rose-100/90 leading-snug">
                    <strong>Motivo:</strong> {item.productionOrder?.sacRejectionReason || "Ajuste solicitado pelo SAC Interno."}
                  </p>
                </div>
              )}

              <div className="mt-3 flex items-center justify-between text-xs text-slate-300 pt-2 border-t border-slate-800/80">
                <span className="flex items-center gap-1">
                  <Users className="h-3.5 w-3.5 text-slate-500" />
                  {item.totalQuantity} pcs
                </span>
                <span className="font-semibold text-emerald-400">
                  R$ {item.budgetAmount.toFixed(2)}
                </span>
              </div>

              {/* Botões de Ação */}
              <div className="mt-4 pt-4 border-t border-slate-800/80 flex flex-col gap-2">
                {!isConverted && !isApproved && (
                  <button
                    onClick={() => {
                      if (Array.isArray(item.artworks) && item.artworks.length > 0) {
                        setMultiArtApprovalTarget(item);
                      } else {
                        setSelectedForApproval(item);
                        setApprovedByPerson(item.customer.contactName);
                      }
                    }}
                    className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition shadow-lg shadow-indigo-600/30"
                  >
                    {Array.isArray(item.artworks) && item.artworks.length > 0 ? (
                      <>
                        <Palette className="h-3.5 w-3.5" />
                        Avaliar Artes Lado a Lado ({item.artworks.length})
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" />
                        Registrar Parecer do Cliente
                      </>
                    )}
                  </button>
                )}

                {!isConverted && isApproved && (
                  <>
                    {Array.isArray(item.artworks) && item.artworks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMultiArtApprovalTarget(item)}
                        className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600 text-purple-200 hover:text-white border border-purple-500/40 py-1.5 text-xs font-semibold transition"
                      >
                        <Palette className="h-3.5 w-3.5" />
                        Gerenciar Artes ({item.artworks.filter((a: any) => a.status === "APPROVED").length}/{item.artworks.length} aprov.)
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setProductionGroupsTargetId(item.id)}
                      className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 py-2 text-xs font-bold text-white transition shadow-md shadow-sky-600/25"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Grupos de Produção ({item.productionGroups?.length || 0})
                    </button>

                    <button
                      onClick={() => {
                        setSelectedForConversion(item);
                        setFinalNegotiatedAmount(item.budgetAmount.toString());
                        if (item.desiredDeadline) {
                          setPromisedDeliveryDate(item.desiredDeadline.split("T")[0]);
                        }
                      }}
                      className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition shadow-lg shadow-emerald-600/30"
                    >
                      <FileCheck className="h-4 w-4" />
                      Converter em OP Oficial
                    </button>
                  </>
                )}

                {isConverted && allowEditReturned && (
                  <div className="space-y-2 pb-1">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid={`btn-edit-returned-op-${item.id}`}
                        onClick={() => setEditingQuotationId(item.id)}
                        className="flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 py-2 text-xs font-bold text-white transition shadow-md shadow-amber-600/20"
                      >
                        <Edit className="h-3.5 w-3.5" />
                        Editar Ficha
                      </button>
                      <button
                        type="button"
                        data-testid={`btn-edit-groups-returned-op-${item.id}`}
                        onClick={() => setProductionGroupsTargetId(item.id)}
                        className="flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 py-2 text-xs font-bold text-white transition shadow-md shadow-sky-600/20"
                      >
                        <Layers className="h-3.5 w-3.5" />
                        Grupos / Grade
                      </button>
                    </div>

                    {Array.isArray(item.artworks) && item.artworks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMultiArtApprovalTarget(item)}
                        className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-purple-600/20 hover:bg-purple-600 text-purple-200 hover:text-white border border-purple-500/40 py-1.5 text-xs font-semibold transition"
                      >
                        <Palette className="h-3.5 w-3.5" />
                        Gerenciar Artes ({item.artworks.filter((a: any) => a.status === "APPROVED").length}/{item.artworks.length} aprov.)
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid={`btn-resubmit-sac-${item.id}`}
                      onClick={() => {
                        setResubmitTarget(item);
                        setResubmitNotes("");
                        setResubmitError("");
                      }}
                      className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 py-2 text-xs font-bold text-white transition shadow-lg shadow-rose-600/25"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reenviar ao SAC Interno
                    </button>
                  </div>
                )}

                {canPrintConvertedQuotation(item) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrintTarget({
                        opId: item.productionOrder?.id || undefined,
                        quotationId: item.productionOrder?.id ? undefined : item.id,
                      });
                      setIsPrintModalOpen(true);
                    }}
                    data-testid={`btn-print-op-vendas-${item.id}`}
                    className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition shadow-lg shadow-emerald-600/25"
                    title="Imprimir Ficha (A4 / PDF)"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {item.productionOrder?.id
                      ? item.productionOrder?.sacApprovalStatus === "APPROVED" &&
                        item.productionOrder?.sacReviewedById &&
                        item.productionOrder?.sacReviewedAt
                        ? "Imprimir Ficha da OP"
                        : "Imprimir Ficha (Orçamento)"
                      : "Imprimir Orçamento"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSheetQuotationId(item.id);
                    setIsSheetModalOpen(true);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition border border-slate-700"
                  title="Abrir Ficha Universal do Pedido"
                >
                  <Eye className="h-3.5 w-3.5 text-sky-400" />
                  Ver Ficha Completa
                </button>
              </div>
            </div>
          );
        })}

        {quotations.length === 0 && (
          <div className="col-span-full py-16 text-center rounded-2xl bg-slate-900 border border-slate-800">
            <ShoppingBag className="h-10 w-10 text-slate-600 mx-auto mb-2" />
            <h4 className="text-sm font-semibold text-slate-300">Nenhum pedido para validação</h4>
            <p className="text-xs text-slate-500 mt-1">Os pedidos aparecerão aqui após o Designer anexar a arte.</p>
          </div>
        )}
      </div>

      {/* MODAL REGISTRAR PARECER DO CLIENTE */}
      {selectedForApproval && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-2">
              Retorno do Cliente — {selectedForApproval.teamName}
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Informe a resposta do cliente após a apresentação do mockup de arte.
            </p>

            {approvalError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {approvalError}
              </div>
            )}

            <form onSubmit={handleClientApproval} className="space-y-4">
              <div>
                <label className="text-xs text-slate-300 font-medium">Decisão do Cliente</label>
                <div className="grid grid-cols-2 gap-3 mt-1">
                  <button
                    type="button"
                    onClick={() => setDecision("APPROVED")}
                    className={`py-2.5 rounded-lg border text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
                      decision === "APPROVED"
                        ? "bg-emerald-600 border-emerald-500 text-white"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Arte 100% Aprovada
                  </button>

                  <button
                    type="button"
                    onClick={() => setDecision("REVISION_REQUESTED")}
                    className={`py-2.5 rounded-lg border text-xs font-semibold transition flex items-center justify-center gap-1.5 ${
                      decision === "REVISION_REQUESTED"
                        ? "bg-rose-600 border-rose-500 text-white"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                    }`}
                  >
                    <AlertTriangle className="h-4 w-4" />
                    Solicitar Alterações
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-medium">Nome de Quem Aprovou / Falou pelo Cliente</label>
                <input
                  type="text"
                  value={approvedByPerson}
                  onChange={(e) => setApprovedByPerson(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  placeholder="Nome do responsável"
                />
              </div>

              <div>
                <label className="text-xs text-slate-300 font-medium">Observações / Parecer do Cliente</label>
                <textarea
                  rows={3}
                  required
                  value={feedbackNotes}
                  onChange={(e) => setFeedbackNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  placeholder={
                    decision === "APPROVED"
                      ? "Ex: Aprovado via WhatsApp pelo diretor do time em 02/11."
                      : "Descreva exatamente o que precisa ser alterado pelo designer..."
                  }
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedForApproval(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30"
                >
                  Salvar Parecer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CONVERSÃO EM OP */}
      {selectedForConversion && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-2">
              Gerar Ordem de Produção (OP) — {selectedForConversion.teamName}
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              A conversão criará a OP principal com lote fracionável e a encaminhará para o SAC Interno.
            </p>

            {conversionError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30">
                {conversionError}
              </div>
            )}

            <form onSubmit={handleConvertToOp} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Prazo de Entrega Acordado</label>
                  <input
                    type="date"
                    required
                    value={promisedDeliveryDate}
                    onChange={(e) => setPromisedDeliveryDate(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Valor Fechado (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={finalNegotiatedAmount}
                    onChange={(e) => setFinalNegotiatedAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-medium">Instruções Técnicas para o SAC / Produção</label>
                <textarea
                  rows={3}
                  value={technicalNotes}
                  onChange={(e) => setTechnicalNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                  placeholder="Observações sobre embalagem, tecido prioritário ou cuidados especiais..."
                />
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedForConversion(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isConverting}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition shadow-lg shadow-emerald-600/30 disabled:opacity-50"
                >
                  {isConverting ? "Gerando OP..." : "Confirmar & Gerar OP Oficial"}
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
          setSheetQuotationId(null);
        }}
        quotationId={sheetQuotationId || undefined}
        currentUser={currentUser || { id: "", name: "Vendas", role: "VENDEDOR", hasPin: true }}
      />

      {/* MODAL APROVAÇÃO MULTI-ARTE LADO A LADO */}
      <MultiArtworkApprovalModal
        isOpen={Boolean(multiArtApprovalTarget)}
        onClose={() => setMultiArtApprovalTarget(null)}
        quotation={multiArtApprovalTarget}
        onUpdated={loadData}
      />

      {/* MODAL GRUPOS DE PRODUÇÃO */}
      <ProductionGroupsModal
        isOpen={Boolean(productionGroupsTargetId)}
        onClose={() => setProductionGroupsTargetId(null)}
        quotationId={productionGroupsTargetId}
        onSaved={loadData}
      />

      {/* MODAL DE EDIÇÃO DA FICHA DEVOLVIDA PELO SAC */}
      <QuotationEditModal
        isOpen={Boolean(editingQuotationId)}
        onClose={() => setEditingQuotationId(null)}
        quotationId={editingQuotationId}
        currentUser={currentUser}
        onOpenProductionGroups={(qid) => setProductionGroupsTargetId(qid)}
        onSaved={async () => {
          await loadData();
        }}
      />

      {/* MODAL DE REENVIO AO SAC INTERNO APÓS CORREÇÃO */}
      {resubmitTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2 mb-1.5">
              <RotateCcw className="h-5 w-5 text-sky-400" />
              Reenviar {resubmitTarget.productionOrder?.opNumber || "OP"} ao SAC Interno
            </h3>
            <p className="text-xs text-slate-400 mb-3">
              Motivo do retorno anterior:{" "}
              <strong className="text-rose-300">
                {resubmitTarget.productionOrder?.sacRejectionReason || "Ajuste solicitado pelo SAC"}
              </strong>
            </p>
            {resubmitError && (
              <div className="mb-3 rounded-lg bg-rose-500/15 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                {resubmitError}
              </div>
            )}
            <form onSubmit={handleResubmitToSac} className="space-y-4">
              <div>
                <label className="text-xs text-slate-300 font-medium">
                  Descreva as correções realizadas *
                </label>
                <textarea
                  rows={3}
                  required
                  value={resubmitNotes}
                  onChange={(e) => setResubmitNotes(e.target.value)}
                  placeholder="Ex: Corrigida a grade de tamanhos e observação do cliente conforme apontamento do SAC."
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setResubmitTarget(null)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isResubmitting}
                  className="rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-bold text-white transition disabled:opacity-50"
                >
                  {isResubmitting ? "Reenviando..." : "Confirmar Reenvio ao SAC"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DE IMPRESSÃO A4 DA FICHA DA OP */}
      <OpPrintSheetModal
        isOpen={isPrintModalOpen}
        onClose={() => {
          setIsPrintModalOpen(false);
          setPrintTarget(null);
        }}
        opId={printTarget?.opId}
        quotationId={printTarget?.quotationId}
        currentUser={currentUser}
      />
    </div>
  );
}
