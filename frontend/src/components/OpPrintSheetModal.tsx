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
import { formatCalendarDateBR } from "../utils/dateUtils.js";

interface OpPrintSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  opId?: string;
  quotationId?: string;
  batchId?: string | null;
  currentUser?: Partial<User> | null;
}

const GENDER_SHORT_LABELS: Record<string, string> = {
  MASCULINO: "Masc.",
  FEMININO: "Fem.",
  INFANTIL: "Inf.",
  UNISSEX: "Unis.",
};

function formatDateBR(dateValue?: string | null): string {
  if (!dateValue) return "Não definida";
  return formatCalendarDateBR(dateValue, "Não definida");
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
  const [groupArtworkDataUrls, setGroupArtworkDataUrls] = useState<Record<string, string>>({});
  const [artworkLoading, setArtworkLoading] = useState(false);
  const [artworkLoadFailed, setArtworkLoadFailed] = useState(false);

  // Resetar fluxo sempre que o modal abrir
  useEffect(() => {
    if (!isOpen) return;
    setSelectedBatchId(batchId || null);
    setError("");
    setSheet(null);
    setArtworkDataUrl(null);
    setGroupArtworkDataUrls({});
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

  // Carrega dados estruturados e pré-carrega todas as imagens das artes aprovadas em Data URL (PDF/impressão confiável)
  useEffect(() => {
    if (!isOpen || step !== "preview") return;
    let cancelled = false;

    const loadPrintSheet = async () => {
      setLoading(true);
      setError("");
      setArtworkDataUrl(null);
      setGroupArtworkDataUrls({});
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

        // Coletar todas as URLs de prévia das artes aprovadas (legada + grupos de produção)
        const urlsToLoad = new Set<string>();
        const approvedPreviewUrl =
          data?.printSheet?.order?.approvedArtworkUrl ||
          data?.artwork?.approvedVersion?.previewUrl ||
          null;
        if (approvedPreviewUrl) urlsToLoad.add(approvedPreviewUrl);

        const flatGroups: any[] = data?.printSheet?.flatGroups || [];
        for (const grp of flatGroups) {
          if (grp.primaryPreviewUrl) urlsToLoad.add(grp.primaryPreviewUrl);
          for (const pf of (grp.previewFiles || []).slice(0, 2)) {
            if (pf?.fileUrl) urlsToLoad.add(pf.fileUrl);
          }
        }
        const approvedSummary: any[] = data?.printSheet?.order?.approvedArtworksSummary || [];
        for (const artSum of approvedSummary) {
          if (artSum?.primaryPreviewUrl) urlsToLoad.add(artSum.primaryPreviewUrl);
        }

        if (urlsToLoad.size > 0) {
          setArtworkLoading(true);
          const loadedEntries = await Promise.all(
            Array.from(urlsToLoad).map(async (url) => {
              const dataUrl = await api.fetchAuthenticatedImageDataUrl(url);
              return [url, dataUrl] as const;
            })
          );

          if (!cancelled) {
            const urlMap: Record<string, string> = {};
            for (const [url, dUrl] of loadedEntries) {
              if (dUrl) urlMap[url] = dUrl;
            }
            setGroupArtworkDataUrls(urlMap);
            if (approvedPreviewUrl) {
              if (urlMap[approvedPreviewUrl]) {
                setArtworkDataUrl(urlMap[approvedPreviewUrl]);
              } else {
                setArtworkLoadFailed(true);
              }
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

  // Novo agrupamento estruturado: Modelagem → Cor → Arte Aprovada
  const hasStructuredGroups = Boolean(ps?.hasStructuredGroups && Array.isArray(ps?.modelSections) && ps.modelSections.length > 0);
  const modelSections: any[] = ps?.modelSections || [];
  const flatGroups: any[] = ps?.flatGroups || [];
  const legacyLinkAudit = ps?.legacyLinkAudit || sheet?.legacyLinkAudit || null;
  const approvedArtworksSummary: any[] = orderBlock?.approvedArtworksSummary || [];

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

  const totalPersonalizationCount = hasStructuredGroups
    ? flatGroups.reduce((acc, g) => acc + (g.personalizations?.length || 0), 0)
    : personalizationsByModel.reduce((acc, group) => acc + group.entries.length, 0);

  // Passo 1: Diálogo de escolha sobre inclusão do valor antes de imprimir (somente para quem tem permissão de valor)
  if (step === "choose" && userCanSeeValues) {
    const promptPortal = (
      <div
        id="pcp-print-portal"
        className="fixed inset-0 z-[70] pcp-modal-backdrop flex items-center justify-center bg-slate-950/85 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Opções de Impressão da Ficha da OP"
        data-testid="op-print-value-prompt"
      >
        <div className="no-print w-full max-w-md max-h-[94dvh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 sm:p-6 text-slate-100 shadow-2xl">
          <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                <Printer className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-white">Imprimir Ficha da OP</h2>
                <p className="text-xs text-slate-400">
                  A escolha será aplicada tanto na impressão quanto no PDF.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cancelar"
              className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white transition"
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
      className="fixed inset-0 z-[70] pcp-modal-backdrop overflow-y-auto bg-slate-950/90 p-2 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Impressão da Ficha de Ordem de Produção"
    >
      {/* BARRA SUPERIOR DE AÇÕES (OCULTA NA IMPRESSÃO / PDF) */}
      <div className="no-print sticky top-0 z-20 mx-auto mb-3 flex w-full max-w-[210mm] flex-wrap items-center justify-between gap-2.5 sm:gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-3 sm:px-4 py-2.5 text-slate-100 shadow-2xl">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
            <Printer className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white truncate">
              {documentTitle} {orderInfo?.displayOrderNumber ? `— ${orderInfo.displayOrderNumber}` : ""}
            </h2>
            <p className="text-[11px] text-slate-400">
              Formato A4 (escala 100%) • {showOrderValue ? "Com valor do pedido" : "Sem valor do pedido"}
              {hasStructuredGroups ? ` • ${modelSections.length} modelagem(ns) · ${flatGroups.length} grupo(s)` : ""}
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

          {/* Alternância Com valor / Sem valor */}
          {userCanSeeValues && (
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                data-testid="toggle-print-with-value"
                onClick={() => setIncludeValue(true)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  includeValue ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                Com valor
              </button>
              <button
                type="button"
                data-testid="toggle-print-without-value"
                onClick={() => setIncludeValue(false)}
                className={`rounded-md px-2.5 py-1 font-semibold transition ${
                  !includeValue ? "bg-sky-600 text-white" : "text-slate-400 hover:text-white"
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
            {artworkLoading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
            {artworkLoading ? "Carregando Artes..." : "Imprimir / Salvar PDF"}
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

      {/* AVISO DE COMPOSIÇÃO INCOMPLETA DE LOTE ANTIGO */}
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

      {/* DOCUMENTO A4 OFICIAL — 4 BLOCOS PRESERVADOS (COMPACTO PARA ATÉ 2 PÁGINAS COM 3 MODELAGENS E 8 ARTES) */}
      {!loading && !error && sheet && ps && orderInfo && orderBlock && !isIncompleteBatchComposition && (
        <div className="mx-auto w-full max-w-[210mm] overflow-x-auto pb-2 print:overflow-visible print:max-w-none print:pb-0">
        <div
          className={`pcp-op-print-document mx-auto w-full min-w-[680px] md:min-w-0 print:min-w-0 max-w-[210mm] rounded-xl border border-slate-300 bg-white text-slate-900 shadow-2xl ${
            hasStructuredGroups ? "p-3 sm:p-4 space-y-2" : "p-4 sm:p-5 space-y-3"
          }`}
          data-testid="op-print-document"
        >
          {/* ================================================================
              BLOCO 1: INFORMAÇÕES DO PEDIDO
              ================================================================ */}
          <section
            data-testid="print-block-order-info"
            className="pcp-print-avoid-break rounded-lg border border-slate-900 overflow-hidden"
          >
            <div className="bg-slate-900 px-2.5 py-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-white">
                  INFORMAÇÕES DO PEDIDO
                </h2>
                <span
                  data-testid="print-document-title"
                  className={`rounded px-2 py-0.2 text-[9.5px] font-black uppercase tracking-wider ${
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
                className="text-[9.5px] font-bold uppercase tracking-wider text-slate-200"
              >
                Filial: {orderInfo.branch}
              </span>
            </div>

            {/* Faixa Logo + Número Orçamento/OP/Lote + Emissão + Previsão */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-300 bg-slate-50 px-2.5 py-1.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/logo-pcp-v2.png"
                  alt="Logo Labella Sports"
                  data-testid="print-system-logo"
                  className="h-10 w-10 rounded-lg object-contain shrink-0"
                />
                <div className="min-w-0">
                  <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                    {orderInfo.isConvertedToOp === false ? "Número do Orçamento" : "Número do Pedido / OP"}
                  </span>
                  <div
                    data-testid="print-op-number"
                    className="font-mono text-[16px] font-black text-slate-950 leading-tight"
                  >
                    {orderInfo.displayOrderNumber}
                  </div>
                  {orderInfo.batchesSummaryLabel && (
                    <div className="text-[9.5px] text-slate-700">
                      <span data-testid="print-batches-summary" className="font-semibold text-slate-900">
                        {orderInfo.batchesSummaryLabel}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 shrink-0 text-right">
                <div className="rounded border border-slate-300 bg-white px-2 py-1">
                  <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                    Emissão do Pedido
                  </span>
                  <span className="font-mono text-[11px] font-bold text-slate-950">
                    {formatDateBR(orderInfo.issuedAt)}
                  </span>
                </div>
                <div className="rounded border-2 border-slate-900 bg-amber-50 px-2 py-1">
                  <span className="block text-[8px] font-extrabold uppercase tracking-wider text-amber-900">
                    Previsão de Entrega
                  </span>
                  <span className="font-mono text-[11.5px] font-black text-slate-950">
                    {formatDateBR(orderInfo.estimatedDeliveryDate)}
                  </span>
                </div>
              </div>
            </div>

            {/* Grade compacta de Cliente, Equipe, Contato, Arte-finalista e Vendedor */}
            <div className="grid grid-cols-12 divide-x divide-y divide-slate-200 bg-white text-[9.5px] leading-tight">
              <div className="col-span-6 px-2 py-1">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  Cliente
                </span>
                <p className="font-bold text-slate-950 break-words">{orderInfo.customerName}</p>
              </div>

              <div className="col-span-6 px-2 py-1">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  Equipe
                </span>
                <p className="font-bold text-slate-950 break-words">{orderInfo.teamName}</p>
              </div>

              <div className="col-span-2 px-2 py-1">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  Telefone
                </span>
                <p className="font-semibold text-slate-900 font-mono whitespace-nowrap text-[9px]">
                  {orderInfo.customerPhone}
                </p>
              </div>

              <div className="col-span-4 px-2 py-1">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  E-mail do Cliente
                </span>
                <p className="font-semibold text-slate-900 break-words text-[9px]">
                  {orderInfo.customerEmail}
                </p>
              </div>

              <div className="col-span-3 px-2 py-1">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  Arte-finalista
                </span>
                <p className="font-bold text-slate-950 break-words" data-testid="print-art-finalist">
                  {orderInfo.artFinalistName}
                </p>
              </div>

              <div className="col-span-3 px-2 py-1">
                <span className="block text-[8px] font-bold uppercase tracking-wider text-slate-500">
                  Vendedor
                </span>
                <p className="font-bold text-slate-950 break-words" data-testid="print-seller">
                  {orderInfo.sellerName}
                </p>
              </div>
            </div>
          </section>

          {/* ================================================================
              BLOCO 2: PEDIDO (COMPACTO NO MODO MULTI-ARTE; COMPLETO NO LEGADO)
              ================================================================ */}
          <section
            data-testid="print-block-order"
            className="pcp-print-avoid-break rounded-lg border border-slate-400 overflow-hidden"
          >
            <div className="bg-slate-100 border-b border-slate-300 px-2.5 py-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-slate-950">
                  PEDIDO
                </h2>
                {hasStructuredGroups && (
                  <span className="text-[9px] font-semibold text-slate-600">
                    ({approvedArtworksSummary.length || flatGroups.length} arte(s) vinculada(s) diretamente aos grupos abaixo)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {hasStructuredGroups && showOrderValue && (
                  <div
                    data-testid="print-order-final-value"
                    className="rounded border border-slate-900 bg-white px-2 py-0.5 font-mono text-[10px] font-black text-slate-950 flex flex-wrap items-center gap-2"
                  >
                    {Number(orderBlock.discountAmount || 0) > 0 && (
                      <span className="text-slate-600 font-semibold">
                        Sub: {formatCurrencyBR(orderBlock.subtotalAmount ?? (Number(orderBlock.finalValue || 0) + Number(orderBlock.discountAmount || 0)))} · Desc: -{formatCurrencyBR(orderBlock.discountAmount)}
                      </span>
                    )}
                    <span>Valor Final: {formatCurrencyBR(orderBlock.finalValue)}</span>
                    {Number(orderBlock.depositAmount || 0) > 0 && (
                      <span className="text-emerald-800 font-semibold">
                        Entrada{orderBlock.depositConfirmed ? " (Rec.)" : " (Comb.)"}: {formatCurrencyBR(orderBlock.depositAmount)}
                      </span>
                    )}
                    <span className={orderBlock.remainingPaid ? "text-emerald-800" : "text-amber-800"}>
                      {orderBlock.remainingPaid ? "Quitado" : `Saldo Ret.: ${formatCurrencyBR(orderBlock.remainingBalance ?? Math.max(0, Number(orderBlock.finalValue || 0) - (orderBlock.depositConfirmed ? Number(orderBlock.depositAmount || 0) : 0)))}`}
                    </span>
                  </div>
                )}
                <span
                  data-testid="print-order-status"
                  className={`rounded-full border px-2 py-0.2 text-[9.5px] font-extrabold uppercase tracking-wider ${
                    isApprovedOrderDocument
                      ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                      : "border-amber-600 bg-amber-50 text-amber-900"
                  }`}
                >
                  {orderBlock.statusLabel}
                </span>
              </div>
            </div>

            {hasStructuredGroups ? (
              /* Faixa horizontal compacta das 3 etapas para liberar máximo espaço A4 aos grupos */
              <div className="grid grid-cols-3 divide-x divide-slate-200 bg-white" data-testid="print-stages-list">
                {(orderBlock.stages || []).map((st: any) => {
                  const isApproved = st.statusLabel === "Aprovado";
                  const isDelivered = st.statusLabel === "Arte entregue";
                  return (
                    <div
                      key={st.key}
                      data-testid={`print-stage-${st.key}`}
                      className="px-2.5 py-1.5 text-[9.5px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-900">{st.label}</span>
                        <span
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 text-[8.5px] font-bold uppercase ${
                            isApproved
                              ? "bg-emerald-100 text-emerald-900 border border-emerald-300"
                              : isDelivered
                              ? "bg-sky-100 text-sky-900 border border-sky-300"
                              : "bg-amber-100 text-amber-900 border border-amber-300"
                          }`}
                        >
                          {isApproved ? (
                            <CheckCircle2 className="h-2.5 w-2.5" />
                          ) : isDelivered ? (
                            <Palette className="h-2.5 w-2.5" />
                          ) : (
                            <Clock className="h-2.5 w-2.5" />
                          )}
                          {st.statusLabel}
                        </span>
                      </div>
                      {st.actorName && (
                        <p className="mt-0.5 text-[8.5px] text-slate-700 font-medium truncate">
                          Resp.: <strong className="text-slate-950">{st.actorName}</strong>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Layout clássico do Bloco 2 para fichas legadas (1 arte única) */
              <div className="grid grid-cols-12 divide-x divide-slate-200 bg-white">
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

                  {showOrderValue && (
                    <div
                      data-testid="print-order-final-value"
                      className="rounded-lg border-2 border-slate-900 bg-slate-50 px-3 py-2 space-y-1"
                    >
                      {Number(orderBlock.discountAmount || 0) > 0 && (
                        <div className="flex items-center justify-between text-[10px] text-slate-600">
                          <span>Subtotal: {formatCurrencyBR(orderBlock.subtotalAmount ?? (Number(orderBlock.finalValue || 0) + Number(orderBlock.discountAmount || 0)))}</span>
                          <span className="text-rose-700 font-bold">Desconto: -{formatCurrencyBR(orderBlock.discountAmount)}</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-slate-700">
                          Valor Final do Pedido
                        </span>
                        <span className="font-mono text-[15px] font-black text-slate-950">
                          {formatCurrencyBR(orderBlock.finalValue)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] pt-1 border-t border-slate-200">
                        <span className="text-slate-700">
                          Entrada ({orderBlock.depositConfirmed ? "Recebida" : "Combinada"}):{" "}
                          <strong>{formatCurrencyBR(orderBlock.depositAmount || 0)}</strong>
                        </span>
                        <span className={orderBlock.remainingPaid ? "text-emerald-700 font-bold" : "text-amber-800 font-bold"}>
                          {orderBlock.remainingPaid
                            ? "Saldo Quitado"
                            : `Saldo Retirada: ${formatCurrencyBR(orderBlock.remainingBalance ?? Math.max(0, Number(orderBlock.finalValue || 0) - (orderBlock.depositConfirmed ? Number(orderBlock.depositAmount || 0) : 0)))}`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="col-span-7 p-2.5 flex flex-col" data-testid="print-artwork-box">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">
                      Arte Aprovada
                    </span>
                  </div>

                  <div className="flex-1 flex items-center justify-center rounded border border-slate-200 bg-slate-50 p-2 min-h-[175px]">
                    {artworkLoading ? (
                      <span className="text-[10.5px] text-slate-500">Carregando prévia da arte...</span>
                    ) : hasApprovedArtworkRef && (artworkDataUrl || (!artworkLoadFailed && orderBlock?.approvedArtworkUrl)) ? (
                      <img
                        src={artworkDataUrl || api.getAuthenticatedFileUrl(orderBlock.approvedArtworkUrl)}
                        alt="Arte oficial aprovada"
                        data-testid="print-approved-artwork-img"
                        onError={() => setArtworkLoadFailed(true)}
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
            )}
          </section>

          {/* AVISO EXPLÍCITO PARA FICHAS LEGADAS SEM VÍNCULO ENTRE COR, ARTE E PEÇA */}
          {legacyLinkAudit?.hasUnlinkedItems && legacyLinkAudit?.warningMessage && (
            <div
              data-testid="print-legacy-missing-links-warning"
              className="pcp-print-avoid-break rounded-lg border-2 border-amber-500 bg-amber-50 px-3 py-2 text-[9.5px] text-amber-950 flex items-start gap-2"
            >
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <strong className="uppercase tracking-wider">Conferência Obrigatória — Ficha Legada sem Vínculo Cor/Arte/Peça:</strong>{" "}
                <span>{legacyLinkAudit.warningMessage}</span>
              </div>
            </div>
          )}

          {/* ================================================================
              BLOCO 3: ITENS DO PEDIDO (AGRUPADO POR MODELAGEM → COR → ARTE APROVADA)
              ================================================================ */}
          <section
            data-testid="print-block-items"
            className="rounded-lg border border-slate-400 overflow-hidden"
          >
            <div className="pcp-print-keep-with-next bg-slate-100 border-b border-slate-300 px-2.5 py-1 flex items-center justify-between">
              <h2 className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-slate-950">
                {hasStructuredGroups
                  ? "ITENS DO PEDIDO — MODELAGEM → COR → ARTE APROVADA"
                  : "ITENS DO PEDIDO"}
              </h2>
              <span className="text-[9.5px] font-bold text-slate-700 font-mono">
                {hasStructuredGroups
                  ? `${modelSections.length} modelagem(ns) · ${flatGroups.length} grupo(s) · Total: ${totalPieces} pcs`
                  : `${printItems.length} modelagem(ns)`}
              </span>
            </div>

            {hasStructuredGroups ? (
              <div className="p-2 bg-white space-y-2" data-testid="print-hierarchical-groups">
                {modelSections.map((sec: any) => {
                  const secGroups: any[] = sec.groups || [];
                  const useTwoCols = secGroups.length >= 2;
                  return (
                    <div
                      key={`${sec.modelIndex}-${sec.modelName}`}
                      data-testid={`print-model-section-${sec.modelIndex}`}
                      className="space-y-1.5"
                    >
                      {/* Cabeçalho da Modelagem */}
                      <div className="pcp-print-keep-with-next flex items-center justify-between rounded bg-slate-800 px-2.5 py-1 text-white">
                        <span className="text-[10px] font-extrabold uppercase tracking-wide">
                          {sec.modelIndex}. {sec.modelName}
                        </span>
                        <span className="font-mono text-[10px] font-black">
                          Subtotal: {sec.totalQuantity} {sec.totalQuantity === 1 ? "peça" : "peças"}
                        </span>
                      </div>

                      {/* Grupos desta Modelagem (Cor + Arte Aprovada) */}
                      <div className={`grid gap-1.5 ${useTwoCols ? "grid-cols-2" : "grid-cols-1"}`}>
                        {secGroups.map((grp: any) => {
                          const previewsToShow = (grp.previewFiles || []).slice(0, 2);
                          const isCompactDense = flatGroups.length > 4;
                          const singleImgClass = isCompactDense ? "h-[64px] w-[64px]" : "h-[92px] w-[92px]";
                          const multiImgClass = isCompactDense ? "h-[52px] w-[52px]" : "h-[74px] w-[74px]";
                          const mainRawUrl = grp.primaryPreviewUrl || orderBlock?.approvedArtworkUrl || null;
                          const mainResolvedSrc = mainRawUrl
                            ? groupArtworkDataUrls[mainRawUrl] || api.getAuthenticatedFileUrl(mainRawUrl)
                            : null;
                          const persList: any[] = grp.personalizations || [];
                          const specParts: string[] = [];
                          if (grp.fabricName) specParts.push(`Tecido: ${grp.fabricName}`);
                          if (grp.collarName) specParts.push(`Gola: ${grp.collarName}`);
                          if (grp.printPosition) specParts.push(`Estampa: ${grp.printPosition}`);
                          if (grp.optionals) specParts.push(`Opc.: ${grp.optionals}`);

                          return (
                            <div
                              key={grp.id}
                              data-testid={`print-prod-group-${grp.groupIndex}`}
                              className="pcp-print-avoid-break rounded border border-slate-400 bg-white overflow-hidden flex flex-col"
                            >
                              {/* Cabeçalho do Grupo: Cor + Código/Versão da Arte + Quantidade */}
                              <div className="bg-slate-100 border-b border-slate-300 px-2 py-1 flex items-center justify-between gap-1.5">
                                <div className="min-w-0 flex items-center gap-1 flex-wrap">
                                  <span className="rounded bg-slate-900 text-white px-1.5 py-0.2 text-[8.5px] font-extrabold uppercase">
                                    {grp.colorName}
                                  </span>
                                  <span className="font-mono text-[9px] font-black text-slate-950">
                                    {grp.artworkCode || "Arte"}
                                    {grp.artworkVersionNumber ? ` v${grp.artworkVersionNumber}` : ""}
                                  </span>
                                  {grp.artworkName && grp.artworkName !== grp.artworkCode && (
                                    <span className="text-[8.5px] font-semibold text-slate-700 truncate max-w-[160px]">
                                      · {grp.artworkName.replace(new RegExp(`^${grp.artworkCode}\\s*[—–-]?\\s*`, "i"), "")}
                                    </span>
                                  )}
                                </div>
                                <span className="rounded bg-emerald-100 border border-emerald-400 px-1.5 py-0.2 font-mono text-[9.5px] font-black text-emerald-950 shrink-0">
                                  {grp.totalQuantity} {grp.totalQuantity === 1 ? "pç" : "pçs"}
                                </span>
                              </div>

                              {/* Miolo do Grupo: Prévia(s) + Especificações + Grade */}
                              <div className="p-1.5 flex items-start gap-2">
                                {/* Prévia visual da arte aprovada (até 2 vistas ex: Frente/Costas) */}
                                <div className="flex items-center gap-1 shrink-0">
                                  {previewsToShow.length > 0 ? (
                                    previewsToShow.map((pf: any, pIdx: number) => {
                                      const imgUrl =
                                        groupArtworkDataUrls[pf.fileUrl] ||
                                        (pf.fileUrl ? api.getAuthenticatedFileUrl(pf.fileUrl) : null);
                                      return (
                                        <div
                                          key={pf.id || pIdx}
                                          className="flex flex-col items-center rounded border border-slate-300 bg-slate-50 p-0.5"
                                        >
                                          {imgUrl ? (
                                            <img
                                              src={imgUrl}
                                              alt={`${grp.artworkLabel} ${pf.viewLabel || ""}`}
                                              data-testid={`print-group-artwork-img-${grp.groupIndex}-${pIdx}`}
                                              className={`${
                                                previewsToShow.length > 1 ? multiImgClass : singleImgClass
                                              } object-contain rounded-sm`}
                                            />
                                          ) : (
                                            <div className={`${singleImgClass} flex items-center justify-center text-[7.5px] text-slate-400`}>
                                              {artworkLoading ? "Carregando..." : "Sem img"}
                                            </div>
                                          )}
                                          {pf.viewLabel && (
                                            <span className="text-[7px] font-bold uppercase text-slate-600 leading-none mt-0.5 max-w-[90px] truncate">
                                              {pf.viewLabel}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })
                                  ) : mainResolvedSrc ? (
                                    <div className="rounded border border-slate-300 bg-slate-50 p-0.5">
                                      <img
                                        src={mainResolvedSrc}
                                        alt={grp.artworkLabel}
                                        data-testid={`print-group-artwork-img-${grp.groupIndex}-0`}
                                        className={`${singleImgClass} object-contain rounded-sm`}
                                      />
                                    </div>
                                  ) : (
                                    <div className="h-[64px] w-[64px] rounded border border-amber-300 bg-amber-50 flex items-center justify-center text-center text-[7.5px] font-bold text-amber-800 p-1">
                                      {artworkLoading ? "Carregando..." : "Sem prévia"}
                                    </div>
                                  )}
                                </div>

                                {/* Especificações + Grade Compacta */}
                                <div className="flex-1 min-w-0 space-y-1 text-[8.5px] leading-tight">
                                  {specParts.length > 0 && (
                                    <p className="text-slate-800">
                                      {specParts.join(" · ")}
                                    </p>
                                  )}
                                  {grp.observations && (
                                    <p className="text-slate-700 italic">
                                      <strong>Obs.:</strong> {grp.observations}
                                    </p>
                                  )}

                                  {/* Grade por gênero e tamanho */}
                                  <div className="space-y-0.5 pt-0.5">
                                    {(grp.gradeByGender || []).map((gRow: any) => {
                                      const sizeChips = (grp.sizesOrder || [])
                                        .filter((sz: string) => Number(gRow.quantities?.[sz] || 0) > 0)
                                        .map((sz: string) => `${sz}:${gRow.quantities[sz]}`);
                                      return (
                                        <div key={gRow.gender} className="flex items-center flex-wrap gap-1">
                                          <span className="font-bold text-slate-700 text-[8px] uppercase">
                                            {GENDER_SHORT_LABELS[gRow.gender] || gRow.gender}
                                          </span>
                                          {sizeChips.map((chip: string) => (
                                            <span
                                              key={chip}
                                              className="rounded border border-slate-300 bg-slate-50 px-1 py-0.2 font-mono text-[8.5px] font-bold text-slate-950"
                                            >
                                              {chip}
                                            </span>
                                          ))}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </div>

                              {/* Tabela de Nomes e Números DIRETO dentro do grupo */}
                              {persList.length > 0 && (
                                <div className="border-t border-slate-300 bg-slate-50/40">
                                  <table className="w-full text-[8.5px] leading-tight">
                                    <thead>
                                      <tr className="bg-slate-100 border-b border-slate-300 text-[7.5px] uppercase text-slate-700">
                                        <th className="px-1.5 py-0.5 text-left border-r border-slate-200 w-[56px]">
                                          Gên/Tam
                                        </th>
                                        <th className="px-1.5 py-0.5 text-left border-r border-slate-200">Nome</th>
                                        <th className="px-1.5 py-0.5 text-center w-[34px]">Nº</th>
                                        {persList.length >= 4 && (
                                          <>
                                            <th className="px-1.5 py-0.5 text-left border-l-2 border-slate-400 border-r border-slate-200 w-[56px]">
                                              Gên/Tam
                                            </th>
                                            <th className="px-1.5 py-0.5 text-left border-r border-slate-200">Nome</th>
                                            <th className="px-1.5 py-0.5 text-center w-[34px]">Nº</th>
                                          </>
                                        )}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {persList.length >= 4
                                        ? Array.from({ length: Math.ceil(persList.length / 2) }, (_, rIdx) => {
                                            const left = persList[rIdx * 2];
                                            const right = persList[rIdx * 2 + 1] || null;
                                            return (
                                              <tr
                                                key={rIdx}
                                                className={`border-b border-slate-200 ${
                                                  rIdx % 2 === 1 ? "bg-slate-50" : "bg-white"
                                                }`}
                                              >
                                                <td className="px-1.5 py-0.5 whitespace-nowrap border-r border-slate-200">
                                                  {GENDER_SHORT_LABELS[left.gender] || left.gender}{" "}
                                                  <strong className="font-mono">{left.size}</strong>
                                                </td>
                                                <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200 truncate max-w-[95px]">
                                                  {left.customName || "—"}
                                                </td>
                                                <td className="px-1.5 py-0.5 text-center font-mono font-black text-slate-950">
                                                  {left.customNumber !== null ? String(left.customNumber) : "—"}
                                                </td>
                                                {right ? (
                                                  <>
                                                    <td className="px-1.5 py-0.5 whitespace-nowrap border-l-2 border-slate-400 border-r border-slate-200">
                                                      {GENDER_SHORT_LABELS[right.gender] || right.gender}{" "}
                                                      <strong className="font-mono">{right.size}</strong>
                                                    </td>
                                                    <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200 truncate max-w-[95px]">
                                                      {right.customName || "—"}
                                                    </td>
                                                    <td className="px-1.5 py-0.5 text-center font-mono font-black text-slate-950">
                                                      {right.customNumber !== null ? String(right.customNumber) : "—"}
                                                    </td>
                                                  </>
                                                ) : (
                                                  <>
                                                    <td className="border-l-2 border-slate-400 border-r border-slate-200" />
                                                    <td className="border-r border-slate-200" />
                                                    <td />
                                                  </>
                                                )}
                                              </tr>
                                            );
                                          })
                                        : persList.map((entry: any, eIdx: number) => (
                                            <tr
                                              key={entry.id || eIdx}
                                              className={`border-b border-slate-200 ${
                                                eIdx % 2 === 1 ? "bg-slate-50" : "bg-white"
                                              }`}
                                            >
                                              <td className="px-1.5 py-0.5 whitespace-nowrap border-r border-slate-200">
                                                {GENDER_SHORT_LABELS[entry.gender] || entry.gender}{" "}
                                                <strong className="font-mono">{entry.size}</strong>
                                              </td>
                                              <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                                                {entry.customName || "—"}
                                              </td>
                                              <td className="px-1.5 py-0.5 text-center font-mono font-black text-slate-950">
                                                {entry.customNumber !== null ? String(entry.customNumber) : "—"}
                                              </td>
                                            </tr>
                                          ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {/* Rodapé total consolidado */}
                <div className="flex items-center justify-between rounded bg-slate-100 border-t-2 border-slate-500 px-2.5 py-1 text-slate-950">
                  <span className="text-[10px] font-extrabold uppercase">Total de Peças</span>
                  <span data-testid="print-total-pieces" className="font-mono text-[11.5px] font-black">
                    {totalPieces} {totalPieces === 1 ? "peça" : "peças"}
                  </span>
                </div>
              </div>
            ) : (
              /* Tabela clássica do Bloco 3 para fichas legadas */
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
            )}
          </section>

          {/* ================================================================
              BLOCO 4: OBSERVAÇÕES DO PEDIDO
              ================================================================ */}
          <section
            data-testid="print-block-observations"
            className="pcp-print-avoid-break rounded-lg border border-slate-400 overflow-hidden"
          >
            <div className="pcp-print-keep-with-next bg-slate-100 border-b border-slate-300 px-2.5 py-1 flex items-center justify-between">
              <h2 className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-slate-950">
                OBSERVAÇÕES DO PEDIDO
              </h2>
              {totalPersonalizationCount > 0 && (
                <span className="text-[9.5px] font-bold text-slate-700">
                  {totalPersonalizationCount} personalização(ões)
                  {hasStructuredGroups ? " (vinculadas direto em cada grupo acima)" : ""}
                </span>
              )}
            </div>

            <div className="p-2 bg-white space-y-2">
              {/* Em fichas legadas (sem grupos estruturados), exibe tabela geral por modelagem */}
              {!hasStructuredGroups && (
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
              )}

              {/* Observações Gerais Registradas no Pedido */}
              <div
                className={hasStructuredGroups ? "" : "pt-2 border-t border-slate-200"}
                data-testid="print-general-observations"
              >
                <h3 className="text-[9px] font-extrabold uppercase tracking-wider text-slate-600 mb-0.5">
                  Observações Gerais
                </h3>
                {generalObservations.length === 0 ? (
                  <p className="text-[9.5px] text-slate-600 italic">
                    Nenhuma observação geral registrada neste pedido.
                  </p>
                ) : (
                  <ul className="space-y-0.5 text-[9.5px] text-slate-900 leading-snug">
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
        </div>
      )}
    </div>
  );

  return createPortal(portalContent, document.body);
}
