import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Printer,
  X,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Palette,
  DollarSign,
  EyeOff,
} from "lucide-react";
import { api } from "../services/api.js";
import { User } from "../types.js";

interface OpPrintSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  opId?: string;
  quotationId?: string;
  batchId?: string | null;
  currentUser?: Partial<User> | null;
}

const GENDER_SHORT_LABELS: Record<string, string> = {
  MASCULINO: "Masc",
  FEMININO: "Fem",
  INFANTIL: "Inf",
  UNISSEX: "Unis",
};

function formatDateBR(dateValue?: string | null): string {
  if (!dateValue) return "Não definida";
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return String(dateValue);
  return d.toLocaleDateString("pt-BR");
}

function formatCurrencyBR(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(Number(value || 0));
}

function canRoleViewOrderValues(role?: string | null): boolean {
  return role === "ADMIN" || role === "GESTOR" || role === "VENDEDOR";
}

export function OpPrintSheetModal({
  isOpen,
  onClose,
  opId,
  quotationId,
  batchId = null,
  currentUser,
}: OpPrintSheetModalProps) {
  const userCanSeeValues = canRoleViewOrderValues(currentUser?.role);

  // Passo de escolha antes de imprimir ("choose" -> pergunta sobre valor; "preview" -> documento A4 pronto)
  const [step, setStep] = useState<"choose" | "preview">(userCanSeeValues ? "choose" : "preview");
  const [includeValue, setIncludeValue] = useState<boolean>(false);
  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(batchId || null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<any | null>(null);
  const [artworkDataUrl, setArtworkDataUrl] = useState<string | null>(null);
  const [artworkLoading, setArtworkLoading] = useState(false);
  const [artworkLoadFailed, setArtworkLoadFailed] = useState(false);

  // Resetar fluxo sempre que o modal abrir
  useEffect(() => {
    if (!isOpen) return;
    setSelectedBatchId(batchId || null);
    setError("");
    setSheet(null);
    setArtworkDataUrl(null);
    setArtworkLoadFailed(false);
    if (userCanSeeValues) {
      setStep("choose");
      setIncludeValue(false);
    } else {
      setStep("preview");
      setIncludeValue(false);
    }
  }, [isOpen, opId, quotationId, batchId, userCanSeeValues]);

  // Marca o body para o CSS @media print ocultar #root e exibir apenas #pcp-print-portal
  useEffect(() => {
    if (!isOpen) return;
    document.body.classList.add("pcp-printing-op-sheet");
    const prevTitle = document.title;

    return () => {
      document.body.classList.remove("pcp-printing-op-sheet");
      document.title = prevTitle;
    };
  }, [isOpen]);

  // Atualiza título do documento para sugerir nome limpo ao salvar como PDF
  useEffect(() => {
    if (!isOpen || !sheet?.printSheet?.orderInfo?.displayOrderNumber) return;
    const prevTitle = document.title;
    const cleanNum = String(sheet.printSheet.orderInfo.displayOrderNumber)
      .replace(/[\\/:*?"<>|]/g, "-")
      .replace(/\s+/g, "-");
    const docStatusSlug =
      sheet.printSheet?.documentTitle === "PEDIDO APROVADO" ? "PEDIDO-APROVADO" : "ORCAMENTO";
    const valueSuffix = sheet.printSheet?.order?.valueIncluded ? "com-valor" : "sem-valor";
    document.title = `${docStatusSlug}-${cleanNum}-${valueSuffix}-Labella-Sports`;
    return () => {
      document.title = prevTitle;
    };
  }, [isOpen, sheet]);

  // Carrega dados estruturados e validados no backend assim que estiver no passo "preview"
  useEffect(() => {
    if (!isOpen || step !== "preview") return;
    let cancelled = false;

    const loadPrintSheet = async () => {
      setLoading(true);
      setError("");
      setArtworkDataUrl(null);
      setArtworkLoadFailed(false);

      const effectiveIncludeValue = userCanSeeValues ? includeValue : false;

      try {
        let data: any = null;
        if (opId) {
          data = await api.getOpPrintSheet(opId, {
            includeValue: effectiveIncludeValue,
            batchId: selectedBatchId,
          });
        } else if (quotationId) {
          data = await api.getOpPrintSheetByQuotation(quotationId, {
            includeValue: effectiveIncludeValue,
            batchId: selectedBatchId,
          });
        } else {
          throw new Error("Identificador da Ordem de Produção não informado.");
        }

        if (cancelled) return;
        setSheet(data);

        // Regra estrita: usa APENAS a arte oficialmente aprovada
        const approvedPreviewUrl =
          data?.printSheet?.order?.approvedArtworkUrl ||
          data?.artwork?.approvedVersion?.previewUrl ||
          null;

        if (approvedPreviewUrl) {
          setArtworkLoading(true);
          const dataUrl = await api.fetchAuthenticatedImageDataUrl(approvedPreviewUrl);
          if (!cancelled) {
            if (dataUrl) {
              setArtworkDataUrl(dataUrl);
            } else {
              setArtworkLoadFailed(true);
            }
            setArtworkLoading(false);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setSheet(null);
          setError(err.message || "Não foi possível carregar a Ficha de Impressão da OP.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadPrintSheet();
    return () => {
      cancelled = true;
    };
  }, [isOpen, step, opId, quotationId, includeValue, selectedBatchId, userCanSeeValues]);

  if (!isOpen) return null;

  const handleChooseValueOption = (withValue: boolean) => {
    setIncludeValue(userCanSeeValues ? withValue : false);
    setStep("preview");
  };

  const handlePrint = () => {
    window.print();
  };

  const ps = sheet?.printSheet || null;
  const orderInfo = ps?.orderInfo || null;
  const orderBlock = ps?.order || null;
  const documentTitle: string =
    ps?.documentTitle || orderInfo?.documentTitle || orderBlock?.statusLabel || "ORÇAMENTO";
  const isApprovedOrderDocument = documentTitle.toUpperCase() === "PEDIDO APROVADO";
  const batchComposition = ps?.batchComposition || null;
  const isIncompleteBatchComposition = batchComposition?.status === "INCOMPLETE";
  const printItems: Array<{ index: number; name: string; modelName: string; quantity: number }> =
    ps?.items || [];
  const totalPieces: number = ps?.totalPieces ?? sheet?.totalQuantityOrdered ?? 0;
  const personalizationsByModel: Array<{
    modelIndex: number;
    modelName: string;
    entries: Array<{
      id: string;
      gender: string;
      size: string;
      quantity: number;
      customName: string | null;
      customNumber: string | null;
    }>;
  }> = ps?.observations?.personalizationsByModel || [];
  const generalObservations: string[] = ps?.observations?.generalObservations || [];
  const batches: any[] = sheet?.batches || [];
  const hasApprovedArtworkRef = Boolean(orderBlock?.approvedArtworkUrl);
  const showOrderValue = Boolean(
    userCanSeeValues &&
      orderBlock?.valueIncluded &&
      orderBlock?.finalValue !== undefined &&
      orderBlock?.finalValue !== null
  );

  const totalPersonalizationCount = personalizationsByModel.reduce(
    (acc, group) => acc + group.entries.length,
    0
  );

  // Passo 1: Diálogo de escolha sobre inclusão do valor antes de imprimir (somente para quem tem permissão de valor)
  if (step === "choose" && userCanSeeValues) {
    const promptPortal = (
      <div
        id="pcp-print-portal"
        className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-label="Opções de Impressão da Ficha da OP"
        data-testid="op-print-value-prompt"
      >
        <div className="no-print w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                <Printer className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white">Imprimir Ficha da OP</h2>
                <p className="text-xs text-slate-400">
                  A escolha será aplicada tanto na impressão quanto no PDF.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:bg-slate-700 hover:text-white transition"
              title="Cancelar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="py-5">
            <p
              className="text-sm font-semibold text-white text-center"
              data-testid="op-print-value-question"
            >
              Deseja incluir o valor do pedido na impressão?
            </p>
            <p className="mt-1.5 text-xs text-slate-400 text-center">
              Na opção sem valor, nenhum valor financeiro será exibido na ficha impressa ou no PDF.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              data-testid="btn-print-with-value"
              onClick={() => handleChooseValueOption(true)}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-3 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 transition"
            >
              <DollarSign className="h-4 w-4" />
              Imprimir com valor
            </button>

            <button
              type="button"
              data-testid="btn-print-without-value"
              onClick={() => handleChooseValueOption(false)}
              className="flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-3 text-xs font-bold text-white shadow-lg shadow-sky-600/25 transition"
            >
              <EyeOff className="h-4 w-4" />
              Imprimir sem valor
            </button>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-800 text-right">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 transition"
            >
              Cancelar
            </button>
          </div>
        </div>
      </div>
    );

    return createPortal(promptPortal, document.body);
  }

  const portalContent = (
    <div
      id="pcp-print-portal"
      className="fixed inset-0 z-[70] overflow-y-auto bg-slate-950/90 p-2 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Impressão da Ficha de Ordem de Produção"
    >
      {/* BARRA SUPERIOR DE AÇÕES (OCULTA NA IMPRESSÃO / PDF) */}
      <div className="no-print sticky top-0 z-20 mx-auto mb-3 flex w-full max-w-[210mm] flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-slate-100 shadow-2xl">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
            <Printer className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white truncate">
              {documentTitle} {orderInfo?.displayOrderNumber ? `— ${orderInfo.displayOrderNumber}` : ""}
            </h2>
            <p className="text-[11px] text-slate-400">
              Formato A4 (escala 100%) • {showOrderValue ? "Com valor do pedido" : "Sem valor do pedido"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Seletor de Lote quando houver desmembramento */}
          {batches.length > 1 && (
            <select
              data-testid="select-print-batch-scope"
              value={selectedBatchId || ""}
              onChange={(e) => setSelectedBatchId(e.target.value || null)}
              aria-label="Escopo da impressão"
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">
                OP inteira ({batches.map((b) => b.subdivisionCode).filter(Boolean).join(", ")})
              </option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  Lote {b.subdivisionCode || b.batchNumber} ({b.quantity} pcs)
                  {b.compositionStatus === "INCOMPLETE" ? " — composição incompleta" : ""}
                </option>
              ))}
            </select>
          )}

          {/* Alternância Com valor / Sem valor (apenas para quem tem permissão) */}
          {userCanSeeValues && (
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                data-testid="toggle-print-with-value"
                onClick={() => setIncludeValue(true)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  includeValue
                    ? "bg-emerald-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Com valor
              </button>
              <button
                type="button"
                data-testid="toggle-print-without-value"
                onClick={() => setIncludeValue(false)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  !includeValue
                    ? "bg-sky-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Sem valor
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handlePrint}
            disabled={loading || !!error || !sheet || artworkLoading || isIncompleteBatchComposition}
            data-testid="btn-confirm-print-op"
            className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-600/30 hover:bg-emerald-500 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {artworkLoading ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Printer className="h-4 w-4" />
            )}
            {artworkLoading ? "Carregando Arte..." : "Imprimir / Salvar PDF"}
          </button>

          <button
            type="button"
            onClick={onClose}
            data-testid="btn-close-print-op"
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition"
          >
            <X className="h-4 w-4" />
            Fechar
          </button>
        </div>
      </div>

      {/* ESTADO DE CARREGAMENTO / ERRO */}
      {loading && (
        <div className="no-print mx-auto flex max-w-[210mm] flex-col items-center justify-center rounded-xl bg-white p-14 text-slate-700 shadow-2xl">
          <RefreshCw className="h-7 w-7 animate-spin text-sky-600 mb-2.5" />
          <p className="text-sm font-semibold">Validando revisão da ficha e preparando impressão A4...</p>
        </div>
      )}

      {!loading && error && (
        <div
          data-testid="op-print-error-box"
          className="no-print mx-auto max-w-[210mm] rounded-xl border border-rose-300 bg-rose-50 p-5 text-rose-900 shadow-xl"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-rose-900">Impressão bloqueada ou indisponível</h3>
              <p className="mt-1 text-xs text-rose-800">{error}</p>
            </div>
          </div>
        </div>
      )}

      {/* AVISO DE COMPOSIÇÃO INCOMPLETA DE LOTE ANTIGO (NUNCA IMPRIME OP INTEIRA SOB CABEÇALHO DE LOTE) */}
      {!loading && !error && sheet && ps && isIncompleteBatchComposition && (
        <div
          data-testid="print-batch-incomplete-notice"
          className="no-print mx-auto max-w-[210mm] rounded-xl border-2 border-amber-400 bg-amber-50 p-6 text-slate-900 shadow-2xl space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h3 className="text-base font-extrabold text-slate-950">
                Composição do lote {batchComposition?.subdivisionCode || ""} incompleta ({batchComposition?.quantity || 0} peças)
              </h3>
              <p className="text-xs text-slate-700 leading-relaxed">
                {batchComposition?.message ||
                  "Este lote foi desmembrado contendo apenas a quantidade total, sem a identificação das modelagens e personalizações vinculadas a ele."}
              </p>
              <p className="text-xs font-semibold text-slate-800">
                Para evitar divergências na produção, não imprimimos o conteúdo da OP inteira com cabeçalho de lote nem atribuímos peças por estimativa.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-amber-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 transition"
            >
              Fechar
            </button>
            <button
              type="button"
              data-testid="btn-switch-to-whole-op"
              onClick={() => setSelectedBatchId(null)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-md transition"
            >
              <Printer className="h-4 w-4" />
              Imprimir OP inteira ({batchComposition?.wholeOpNumber || orderInfo?.opNumber})
            </button>
          </div>
        </div>
      )}

      {/* DOCUMENTO A4 OFICIAL — EXATAMENTE 4 BLOCOS */}
      {!loading && !error && sheet && ps && orderInfo && orderBlock && !isIncompleteBatchComposition && (
        <div
          className="pcp-op-print-document mx-auto w-full max-w-[210mm] rounded-xl border border-slate-300 bg-white p-4 sm:p-5 text-slate-900 shadow-2xl space-y-3"
          data-testid="op-print-document"
        >
          {/* ================================================================
              BLOCO 1: INFORMAÇÕES DO PEDIDO
              ================================================================ */}
          <section
            data-testid="print-block-order-info"
            className="pcp-print-avoid-break rounded-lg border border-slate-900 overflow-hidden"
          >
            <div className="bg-slate-900 px-3 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-white">
                  INFORMAÇÕES DO PEDIDO
                </h2>
                <span
                  data-testid="print-document-title"
                  className={`rounded px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                    isApprovedOrderDocument
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-amber-400 text-slate-950"
                  }`}
                >
                  {documentTitle}
                </span>
              </div>
              <span
                data-testid="print-branch-name"
                className="text-[10px] font-bold uppercase tracking-wider text-slate-200"
              >
                Filial: {orderInfo.branch}
              </span>
            </div>

            {/* Faixa Logo + Número Orçamento/OP/Lote + Emissão + Previsão */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-300 bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/logo-pcp-v2.png"
                  alt="Logo Labella Sports"
                  data-testid="print-system-logo"
                  className="h-12 w-12 rounded-lg object-contain shrink-0"
                />
                <div className="min-w-0">
                  <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500">
                    {orderInfo.isConvertedToOp === false ? "Número do Orçamento" : "Número do Pedido / OP"}
                  </span>
                  <div
                    data-testid="print-op-number"
                    className="font-mono text-[18px] font-black text-slate-950 leading-tight"
                  >
                    {orderInfo.displayOrderNumber}
                  </div>
                  {orderInfo.batchesSummaryLabel && (
                    <div className="mt-0.5 text-[10px] text-slate-700">
                      <span
                        data-testid="print-batches-summary"
                        className="font-semibold text-slate-900"
                      >
                        {orderInfo.batchesSummaryLabel}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 shrink-0 text-right">
                <div className="rounded border border-slate-300 bg-white px-2.5 py-1.5">
                  <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                    Emissão do Pedido
                  </span>
                  <span className="font-mono text-[11.5px] font-bold text-slate-950">
                    {formatDateBR(orderInfo.issuedAt)}
                  </span>
                </div>
                <div className="rounded border-2 border-slate-900 bg-amber-50 px-2.5 py-1.5">
                  <span className="block text-[8.5px] font-extrabold uppercase tracking-wider text-amber-900">
                    Previsão de Entrega
                  </span>
                  <span className="font-mono text-[12px] font-black text-slate-950">
                    {formatDateBR(orderInfo.estimatedDeliveryDate)}
                  </span>
                </div>
              </div>
            </div>

            {/* Grade compacta de Cliente, Equipe, Contato, Arte-finalista e Vendedor */}
            <div className="grid grid-cols-12 divide-x divide-y divide-slate-200 bg-white text-[10.5px] leading-snug">
              <div className="col-span-6 px-2.5 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Cliente
                </span>
                <p className="font-bold text-slate-950 break-words">{orderInfo.customerName}</p>
              </div>

              <div className="col-span-6 px-2.5 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Equipe
                </span>
                <p className="font-bold text-slate-950 break-words">{orderInfo.teamName}</p>
              </div>

              <div className="col-span-2 px-2 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Telefone
                </span>
                <p className="font-semibold text-slate-900 font-mono whitespace-nowrap text-[10px]">
                  {orderInfo.customerPhone}
                </p>
              </div>

              <div className="col-span-4 px-2.5 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  E-mail do Cliente
                </span>
                <p className="font-semibold text-slate-900 break-words text-[10px]">
                  {orderInfo.customerEmail}
                </p>
              </div>

              <div className="col-span-3 px-2.5 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Arte-finalista
                </span>
                <p className="font-bold text-slate-950 break-words" data-testid="print-art-finalist">
                  {orderInfo.artFinalistName}
                </p>
              </div>

              <div className="col-span-3 px-2.5 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Vendedor
                </span>
                <p className="font-bold text-slate-950 break-words" data-testid="print-seller">
                  {orderInfo.sellerName}
                </p>
              </div>
            </div>
          </section>

          {/* ================================================================
              BLOCO 2: PEDIDO
              ================================================================ */}
          <section
            data-testid="print-block-order"
            className="pcp-print-avoid-break rounded-lg border border-slate-400 overflow-hidden"
          >
            <div className="bg-slate-100 border-b border-slate-300 px-3 py-1.5 flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-950">
                PEDIDO
              </h2>
              <span
                data-testid="print-order-status"
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${
                  isApprovedOrderDocument
                    ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                    : "border-amber-600 bg-amber-50 text-amber-900"
                }`}
              >
                {orderBlock.statusLabel}
              </span>
            </div>

            <div className="grid grid-cols-12 divide-x divide-slate-200 bg-white">
              {/* Coluna Esquerda: Etapas (Vendedor, Arte-finalista, SAC Interno) + Valor Final (opcional) */}
              <div className="col-span-5 p-2.5 flex flex-col justify-between gap-2.5">
                <div>
                  <span className="block text-[9px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                    Status das Etapas
                  </span>
                  <div className="space-y-1.5" data-testid="print-stages-list">
                    {(orderBlock.stages || []).map((st: any) => {
                      const isApproved = st.statusLabel === "Aprovado";
                      const isDelivered = st.statusLabel === "Arte entregue";
                      return (
                        <div
                          key={st.key}
                          data-testid={`print-stage-${st.key}`}
                          className="rounded border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[10px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900">{st.label}</span>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.2 text-[9.5px] font-bold uppercase ${
                                isApproved
                                  ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                                  : isDelivered
                                  ? "bg-sky-100 text-sky-900 border border-sky-300"
                                  : "bg-amber-100 text-amber-900 border border-amber-300"
                              }`}
                            >
                              {isApproved ? (
                                <CheckCircle2 className="h-3 w-3" />
                              ) : isDelivered ? (
                                <Palette className="h-3 w-3" />
                              ) : (
                                <Clock className="h-3 w-3" />
                              )}
                              {st.statusLabel}
                            </span>
                          </div>
                          {st.actorName && (
                            <p className="mt-0.5 text-[9.5px] text-slate-700 font-medium truncate">
                              Responsável: <strong className="text-slate-950">{st.actorName}</strong>
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Valor Final do Pedido — exibido SOMENTE se o usuário optou por incluí-lo */}
                {showOrderValue && (
                  <div
                    data-testid="print-order-final-value"
                    className="rounded-lg border-2 border-slate-900 bg-slate-50 px-3 py-2 flex items-center justify-between"
                  >
                    <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-700">
                      Valor Final do Pedido
                    </span>
                    <span className="font-mono text-[15px] font-black text-slate-950">
                      {formatCurrencyBR(orderBlock.finalValue)}
                    </span>
                  </div>
                )}
              </div>

              {/* Coluna Direita: Imagem da Arte Aprovada */}
              <div className="col-span-7 p-2.5 flex flex-col" data-testid="print-artwork-box">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                    Arte Aprovada
                  </span>
                </div>

                <div className="flex-1 flex items-center justify-center rounded border border-slate-200 bg-slate-50 p-2 min-h-[175px]">
                  {artworkLoading ? (
                    <span className="text-[10.5px] text-slate-500">Carregando prévia da arte...</span>
                  ) : hasApprovedArtworkRef && artworkDataUrl && !artworkLoadFailed ? (
                    <img
                      src={artworkDataUrl}
                      alt="Arte oficial aprovada"
                      data-testid="print-approved-artwork-img"
                      className="max-h-[210px] w-auto max-w-full object-contain rounded"
                    />
                  ) : (
                    <div
                      data-testid="print-artwork-unavailable"
                      className="text-center px-3 py-4 text-[10.5px] text-slate-600"
                    >
                      <AlertTriangle className="h-5 w-5 text-amber-600 mx-auto mb-1" />
                      <p className="font-semibold text-slate-800">
                        Prévia da arte oficial indisponível.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* ================================================================
              BLOCO 3: ITENS DO PEDIDO
              ================================================================ */}
          <section
            data-testid="print-block-items"
            className="rounded-lg border border-slate-400 overflow-hidden"
          >
            <div className="pcp-print-keep-with-next bg-slate-100 border-b border-slate-300 px-3 py-1.5 flex items-center justify-between">
              <h2 className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-950">
                ITENS DO PEDIDO
              </h2>
              <span className="text-[10px] font-bold text-slate-700">
                {printItems.length} modelagem(ns)
              </span>
            </div>

            <table className="w-full text-[11px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-300 text-[9.5px] uppercase tracking-wider text-slate-700">
                  <th className="px-3 py-1.5 text-left font-bold">Modelagem</th>
                  <th className="px-3 py-1.5 text-right font-bold w-[120px]">Quantidade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {printItems.map((it) => (
                  <tr key={`${it.index}-${it.name}`} data-testid={`print-item-row-${it.index}`}>
                    <td className="px-3 py-1.5 font-semibold text-slate-950">{it.name}</td>
                    <td className="px-3 py-1.5 text-right font-mono font-bold text-slate-950">
                      {it.quantity} {it.quantity === 1 ? "peça" : "peças"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-400 font-extrabold text-slate-950">
                  <td className="px-3 py-1.5 text-left uppercase text-[10.5px]">Total de Peças</td>
                  <td
                    data-testid="print-total-pieces"
                    className="px-3 py-1.5 text-right font-mono text-[12px] font-black"
                  >
                    {totalPieces} {totalPieces === 1 ? "peça" : "peças"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </section>

          {/* ================================================================
              BLOCO 4: OBSERVAÇÕES DO PEDIDO
              ================================================================ */}
          <section
            data-testid="print-block-observations"
            className="rounded-lg border border-slate-400 overflow-hidden"
          >
            <div className="pcp-print-keep-with-next bg-slate-100 border-b border-slate-300 px-3 py-1.5 flex items-center justify-between">
              <h2 className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-950">
                OBSERVAÇÕES DO PEDIDO
              </h2>
              {totalPersonalizationCount > 0 && (
                <span className="text-[10px] font-bold text-slate-700">
                  {totalPersonalizationCount} personalização(ões)
                </span>
              )}
            </div>

            <div className="p-2.5 bg-white space-y-2.5">
              {/* Personalizações de Nomes e Números agrupadas por modelagem */}
              <div>
                <h3 className="pcp-print-keep-with-next text-[9.5px] font-extrabold uppercase tracking-wider text-slate-600 mb-1.5">
                  Personalizações (Nomes e Números por Modelagem)
                </h3>

                {personalizationsByModel.length === 0 ? (
                  <p className="text-[10.5px] text-slate-600 italic">
                    Nenhuma personalização de nome ou número registrada neste pedido.
                  </p>
                ) : (
                  <div className="space-y-2" data-testid="print-personalizations-section">
                    {personalizationsByModel.map((group) => {
                      const useTwoCols =
                        group.entries.length > 4 ||
                        (totalPersonalizationCount > 6 && group.entries.length >= 3);
                      const pairs: Array<{ left: any; right: any | null }> = [];
                      if (useTwoCols) {
                        for (let i = 0; i < group.entries.length; i += 2) {
                          pairs.push({
                            left: group.entries[i],
                            right: i + 1 < group.entries.length ? group.entries[i + 1] : null,
                          });
                        }
                      }

                      return (
                        <div
                          key={`${group.modelIndex}-${group.modelName}`}
                          className="rounded border border-slate-300 overflow-hidden"
                        >
                          <div className="pcp-print-keep-with-next bg-slate-50 border-b border-slate-300 px-2.5 py-1 flex items-center justify-between text-[10px]">
                            <span className="font-extrabold text-slate-950">
                              Modelagem: {group.modelName}
                            </span>
                            <span className="text-[9.5px] font-semibold text-slate-600">
                              {group.entries.length} item(ns)
                            </span>
                          </div>

                          {useTwoCols ? (
                            <table className="w-full text-[9.5px] leading-tight">
                              <thead>
                                <tr className="bg-slate-100/70 border-b border-slate-300 text-[9px] uppercase text-slate-700">
                                  <th className="px-1.5 py-1 text-left border-r border-slate-200">Gên / Tam</th>
                                  <th className="px-1.5 py-1 text-left border-r border-slate-200">Nome</th>
                                  <th className="px-1.5 py-1 text-center border-r border-slate-200 w-[38px]">Nº</th>
                                  <th className="px-1 py-1 text-center border-r-2 border-slate-400 w-[28px]">Qtd</th>
                                  <th className="px-1.5 py-1 text-left border-r border-slate-200">Gên / Tam</th>
                                  <th className="px-1.5 py-1 text-left border-r border-slate-200">Nome</th>
                                  <th className="px-1.5 py-1 text-center border-r border-slate-200 w-[38px]">Nº</th>
                                  <th className="px-1 py-1 text-center w-[28px]">Qtd</th>
                                </tr>
                              </thead>
                              <tbody>
                                {pairs.map((pair, idx) => (
                                  <tr
                                    key={idx}
                                    className={`border-b border-slate-200 ${
                                      idx % 2 === 1 ? "bg-slate-50/50" : "bg-white"
                                    }`}
                                  >
                                    <td className="px-1.5 py-0.5 whitespace-nowrap border-r border-slate-200 text-slate-800">
                                      {GENDER_SHORT_LABELS[pair.left.gender] || pair.left.gender} ·{" "}
                                      <strong className="font-mono text-slate-950">{pair.left.size}</strong>
                                    </td>
                                    <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                                      {pair.left.customName || "—"}
                                    </td>
                                    <td className="px-1.5 py-0.5 text-center font-mono font-black text-slate-950 border-r border-slate-200">
                                      {pair.left.customNumber !== null ? String(pair.left.customNumber) : "—"}
                                    </td>
                                    <td className="px-1 py-0.5 text-center font-mono font-bold text-slate-800 border-r-2 border-slate-400">
                                      {pair.left.quantity}
                                    </td>

                                    {pair.right ? (
                                      <>
                                        <td className="px-1.5 py-0.5 whitespace-nowrap border-r border-slate-200 text-slate-800">
                                          {GENDER_SHORT_LABELS[pair.right.gender] || pair.right.gender} ·{" "}
                                          <strong className="font-mono text-slate-950">{pair.right.size}</strong>
                                        </td>
                                        <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                                          {pair.right.customName || "—"}
                                        </td>
                                        <td className="px-1.5 py-0.5 text-center font-mono font-black text-slate-950 border-r border-slate-200">
                                          {pair.right.customNumber !== null ? String(pair.right.customNumber) : "—"}
                                        </td>
                                        <td className="px-1 py-0.5 text-center font-mono font-bold text-slate-800">
                                          {pair.right.quantity}
                                        </td>
                                      </>
                                    ) : (
                                      <>
                                        <td className="border-r border-slate-200" />
                                        <td className="border-r border-slate-200" />
                                        <td className="border-r border-slate-200" />
                                        <td />
                                      </>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          ) : (
                            <table className="w-full text-[10px]">
                              <thead>
                                <tr className="bg-slate-100/70 border-b border-slate-300 text-[9px] uppercase text-slate-700">
                                  <th className="px-2 py-1 text-left border-r border-slate-200 w-[110px]">
                                    Gênero / Tam
                                  </th>
                                  <th className="px-2 py-1 text-left border-r border-slate-200">Nome</th>
                                  <th className="px-2 py-1 text-center border-r border-slate-200 w-[64px]">
                                    Número
                                  </th>
                                  <th className="px-2 py-1 text-center w-[48px]">Qtd</th>
                                </tr>
                              </thead>
                              <tbody>
                                {group.entries.map((entry, idx) => (
                                  <tr
                                    key={entry.id || idx}
                                    className={`border-b border-slate-200 ${
                                      idx % 2 === 1 ? "bg-slate-50/50" : "bg-white"
                                    }`}
                                  >
                                    <td className="px-2 py-0.5 text-slate-800 border-r border-slate-200">
                                      {GENDER_SHORT_LABELS[entry.gender] || entry.gender} ·{" "}
                                      <strong className="font-mono text-slate-950">{entry.size}</strong>
                                    </td>
                                    <td className="px-2 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                                      {entry.customName || "—"}
                                    </td>
                                    <td className="px-2 py-0.5 text-center font-mono font-black text-slate-950 border-r border-slate-200">
                                      {entry.customNumber !== null ? String(entry.customNumber) : "—"}
                                    </td>
                                    <td className="px-2 py-0.5 text-center font-mono font-bold text-slate-800">
                                      {entry.quantity}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Observações Gerais Registradas no Pedido */}
              <div className="pt-2 border-t border-slate-200" data-testid="print-general-observations">
                <h3 className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-600 mb-1">
                  Observações Gerais
                </h3>
                {generalObservations.length === 0 ? (
                  <p className="text-[10.5px] text-slate-600 italic">
                    Nenhuma observação geral registrada neste pedido.
                  </p>
                ) : (
                  <ul className="space-y-1 text-[10.5px] text-slate-900 leading-snug">
                    {generalObservations.map((obs, idx) => (
                      <li key={idx} className="whitespace-pre-wrap">
                        • {obs}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );

  return createPortal(portalContent, document.body);
}
