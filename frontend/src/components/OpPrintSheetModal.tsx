import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Printer,
  X,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Paperclip,
  Layers,
  Palette,
  Package,
  User as UserIcon,
} from "lucide-react";
import { api } from "../services/api.js";

interface OpPrintSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  opId?: string;
  quotationId?: string;
}

const GENDER_LABELS: Record<string, string> = {
  MASCULINO: "Masculino",
  FEMININO: "Feminino",
  INFANTIL: "Infantil",
  UNISSEX: "Unissex",
};

const GENDER_SHORT_LABELS: Record<string, string> = {
  MASCULINO: "Masc",
  FEMININO: "Fem",
  INFANTIL: "Inf",
  UNISSEX: "Unis",
};

const BATCH_STATUS_LABELS: Record<string, string> = {
  WAITING: "Aguardando",
  PENDING: "Aguardando",
  IN_PROGRESS: "Em Produção",
  COMPLETED: "Concluído",
  REWORK: "Retrabalho",
  DELIVERED: "Entregue",
};

const OP_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Ativa",
  COMPLETED: "Concluída",
  CANCELLED: "Cancelada",
};

const SAC_STATUS_LABELS: Record<string, string> = {
  PENDING_REVIEW: "Aguard. SAC",
  APPROVED: "Liberada SAC",
  REJECTED: "Devolvida SAC",
};

const FILE_TYPE_SHORT_LABELS: Record<string, string> = {
  REFERENCE: "Referência",
  ARTWORK_PREVIEW: "Arte",
  ARTWORK_VECTOR: "Vetor",
  CLIENT_PROOF: "Prova",
};

function formatDateBR(dateValue?: string | null): string {
  if (!dateValue) return "Não definido";
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return String(dateValue);
  return d.toLocaleDateString("pt-BR");
}

function formatDateTimeShortBR(dateValue?: string | null): string {
  if (!dateValue) return "—";
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return String(dateValue);
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "—";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function OpPrintSheetModal({
  isOpen,
  onClose,
  opId,
  quotationId,
}: OpPrintSheetModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<any | null>(null);
  const [artworkDataUrl, setArtworkDataUrl] = useState<string | null>(null);
  const [artworkLoading, setArtworkLoading] = useState(false);
  const [artworkLoadFailed, setArtworkLoadFailed] = useState(false);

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
    if (!isOpen || !sheet?.opNumber) return;
    const prevTitle = document.title;
    document.title = `Ficha-${sheet.opNumber}-Labella-Sports`;
    return () => {
      document.title = prevTitle;
    };
  }, [isOpen, sheet?.opNumber]);

  // Carrega dados estruturados e validados no backend
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const loadPrintSheet = async () => {
      setLoading(true);
      setError("");
      setSheet(null);
      setArtworkDataUrl(null);
      setArtworkLoadFailed(false);

      try {
        let data: any = null;
        if (opId) {
          data = await api.getOpPrintSheet(opId);
        } else if (quotationId) {
          data = await api.getOpPrintSheetByQuotation(quotationId);
        } else {
          throw new Error("Identificador da Ordem de Produção não informado.");
        }

        if (cancelled) return;
        setSheet(data);

        // Regra estrita: usa APENAS a arte oficialmente aprovada (nunca exibe versão não aprovada)
        const approvedVer = data?.artwork?.approvedVersion || null;
        const approvedPreviewUrl =
          approvedVer?.previewUrl ||
          (data?.quotation?.isArtworkApproved ? data?.artworkUrl : null) ||
          null;

        if (approvedPreviewUrl) {
          setArtworkLoading(true);
          const dataUrl = await api.fetchAuthenticatedImageDataUrl(approvedPreviewUrl);
          if (!cancelled) {
            if (dataUrl) {
              setArtworkDataUrl(dataUrl);
            } else {
              // Se a prévia autenticada não pôde ser obtida, sinaliza indisponibilidade
              setArtworkLoadFailed(true);
            }
            setArtworkLoading(false);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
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
  }, [isOpen, opId, quotationId]);

  if (!isOpen) return null;

  const handlePrint = () => {
    window.print();
  };

  // Apenas a versão oficialmente aprovada da arte
  const approvedVersion = sheet?.artwork?.approvedVersion || null;
  const hasApprovedArtworkRef = Boolean(
    approvedVersion?.previewUrl || (sheet?.quotation?.isArtworkApproved && sheet?.artworkUrl)
  );
  const modelGroups: any[] = sheet?.modelGroups || [];
  const allPersonalizations: any[] = sheet?.allPersonalizations || [];
  const attachments: any[] = sheet?.attachments || [];
  const batches: any[] = sheet?.batches || [];
  const guidelines: Array<{ source: string; text: string }> = sheet?.productionGuidelines || [];
  const deadlineDate = sheet?.promisedDeliveryDate || sheet?.quotation?.desiredDeadline || null;

  // Usa tabela de 2 colunas para personalizações quando houver mais de 6 peças personalizadas
  const useTwoColPersonalizations = allPersonalizations.length > 6;
  const pairedPersonalizations: Array<{
    left: { item: any; idx: number };
    right: { item: any; idx: number } | null;
  }> = [];

  if (useTwoColPersonalizations) {
    for (let i = 0; i < allPersonalizations.length; i += 2) {
      pairedPersonalizations.push({
        left: { item: allPersonalizations[i], idx: i },
        right:
          i + 1 < allPersonalizations.length
            ? { item: allPersonalizations[i + 1], idx: i + 1 }
            : null,
      });
    }
  }

  // Decide se Lotes e Anexos ficam lado a lado (mais compacto) ou empilhados (quando muito extensos)
  const stackBottomBlocks = batches.length > 6 || attachments.length > 6;
  const hasBriefingOrGuidelines = Boolean(sheet?.briefing) || guidelines.length > 0;

  const portalContent = (
    <div
      id="pcp-print-portal"
      className="fixed inset-0 z-[70] overflow-y-auto bg-slate-950/90 p-2 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Impressão da Ficha de Ordem de Produção"
    >
      {/* BARRA SUPERIOR DE AÇÕES (OCULTA NA IMPRESSÃO) */}
      <div className="no-print sticky top-0 z-20 mx-auto mb-3 flex w-full max-w-[210mm] flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-slate-100 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            <Printer className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              Ficha de Impressão da OP {sheet?.opNumber ? `— ${sheet.opNumber}` : ""}
            </h2>
            <p className="text-[11px] text-slate-400">
              Layout A4 compacto (escala 100%) • Use o diálogo padrão para imprimir ou salvar como PDF
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePrint}
            disabled={loading || !!error || !sheet || artworkLoading}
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
          <p className="text-sm font-semibold">Validando permissões e preparando Ficha da OP em A4...</p>
        </div>
      )}

      {!loading && error && (
        <div className="no-print mx-auto max-w-[210mm] rounded-xl border border-rose-300 bg-rose-50 p-5 text-rose-900 shadow-xl">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-rose-900">Não foi possível abrir a Ficha de Impressão</h3>
              <p className="mt-1 text-xs text-rose-800">{error}</p>
            </div>
          </div>
        </div>
      )}

      {/* DOCUMENTO A4 COMPACTO (FUNDO CLARO · ESCALA 100%) */}
      {!loading && !error && sheet && (
        <div
          className="pcp-op-print-document mx-auto w-full max-w-[210mm] rounded-xl border border-slate-300 bg-white p-4 sm:p-5 text-slate-900 shadow-2xl"
          data-testid="op-print-document"
        >
          {/* 1. CABEÇALHO COMPACTO UNIFICADO (LOGO + OP + CLIENTE + EQUIPE + CONTATO + VENDEDOR + PRAZO) */}
          <header className="pcp-print-avoid-break rounded-lg border border-slate-900 overflow-hidden">
            {/* Faixa Superior: Logo + Título + Número OP + Prazo + Total */}
            <div className="flex items-center justify-between gap-2.5 border-b border-slate-300 bg-slate-50 px-2.5 py-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src="/logo-pcp.svg"
                  alt="Labella Sports"
                  className="h-11 w-11 rounded object-contain border border-slate-300 bg-black p-0.5 shrink-0"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-red-700">
                      Labella Sports · PCP Industrial
                    </span>
                    <span className="text-[9px] text-slate-500">
                      • Emissão: {formatDateTimeShortBR(sheet.createdAt)}
                    </span>
                  </div>
                  <h1 className="text-[15px] font-black tracking-tight text-slate-950 leading-tight">
                    FICHA DE ORDEM DE PRODUÇÃO
                  </h1>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[9.5px] text-slate-700">
                    <span className="rounded border border-slate-300 bg-white px-1.5 py-0.2 font-bold uppercase text-slate-800">
                      {OP_STATUS_LABELS[sheet.status] || sheet.status}
                    </span>
                    <span className="rounded border border-slate-300 bg-white px-1.5 py-0.2 font-semibold text-slate-700">
                      {SAC_STATUS_LABELS[sheet.sacApprovalStatus] || sheet.sacApprovalStatus || "SAC"}
                      {sheet.sacReviewedBy?.name ? ` (${sheet.sacReviewedBy.name})` : ""}
                    </span>
                    {sheet.priority && (
                      <span
                        className={`rounded border px-1.5 py-0.2 font-bold uppercase ${
                          sheet.priority === "URGENTE" || sheet.priority === "ALTA"
                            ? "border-red-500 bg-red-50 text-red-800"
                            : "border-slate-300 bg-white text-slate-700"
                        }`}
                      >
                        Prior.: {sheet.priority}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-stretch gap-2 shrink-0">
                <div className="flex flex-col justify-center items-end text-right pr-2 border-r border-slate-300">
                  <span className="text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                    Nº da OP
                  </span>
                  <span className="font-mono text-[17px] font-black text-slate-950 leading-none">
                    {sheet.opNumber}
                  </span>
                  {sheet.quotation?.quotationNumber && (
                    <span className="text-[9.5px] font-semibold text-slate-700 mt-0.5">
                      Pré-Venda: <strong className="font-mono">{sheet.quotation.quotationNumber}</strong>
                    </span>
                  )}
                </div>

                <div className="flex flex-col justify-center items-center rounded border-2 border-slate-900 bg-amber-50 px-2.5 py-1 text-center min-w-[96px]">
                  <span className="text-[8.5px] font-extrabold uppercase tracking-wider text-amber-900 leading-none">
                    Prazo Entrega
                  </span>
                  <span className="font-mono text-[13px] font-black text-slate-950 leading-tight mt-0.5">
                    {formatDateBR(deadlineDate)}
                  </span>
                  <span className="text-[9.5px] font-extrabold text-slate-900 leading-none mt-0.5">
                    Total: {sheet.totalQuantityOrdered} pcs
                  </span>
                </div>
              </div>
            </div>

            {/* Faixa Inferior do Cabeçalho: Cliente, Equipe, Contato e Vendedor em grade compacta */}
            <div className="grid grid-cols-12 divide-x divide-slate-200 bg-white text-[10px] leading-snug">
              <div className="col-span-3 px-2 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Cliente / Empresa
                </span>
                <p className="font-bold text-slate-950 break-words">
                  {sheet.customer?.companyName || "Não informado"}
                </p>
                {sheet.customer?.cityState && (
                  <p className="text-[9px] text-slate-600">{sheet.customer.cityState}</p>
                )}
              </div>

              <div className="col-span-3 px-2 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Equipe / Projeto
                </span>
                <p className="font-bold text-slate-950 break-words">
                  {sheet.quotation?.teamName || sheet.title || "—"}
                </p>
                {sheet.title && sheet.quotation?.teamName && sheet.title !== sheet.quotation.teamName && (
                  <p className="text-[9px] text-slate-600 break-words">{sheet.title}</p>
                )}
              </div>

              <div className="col-span-4 px-2 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Contato
                </span>
                <p className="font-semibold text-slate-950 break-words">
                  {sheet.customer?.contactName || "—"}
                  {sheet.customer?.phone ? ` · ${sheet.customer.phone}` : ""}
                </p>
                {sheet.customer?.email && (
                  <p className="text-[9px] text-slate-700 break-all">{sheet.customer.email}</p>
                )}
              </div>

              <div className="col-span-2 px-2 py-1.5">
                <span className="block text-[8.5px] font-bold uppercase tracking-wider text-slate-500">
                  Vendedor
                </span>
                <p className="font-semibold text-slate-950 break-words">
                  {sheet.seller?.name || "—"}
                </p>
                <p className="text-[9px] text-slate-600 break-words">
                  {sheet.seller?.phone || (sheet.designer?.name ? `Des.: ${sheet.designer.name}` : "—")}
                </p>
              </div>
            </div>
          </header>

          {/* 2. MODELOS, ESPECIFICAÇÕES E GRADE POR GÊNERO E TAMANHO */}
          <section className="mt-2.5">
            <div className="pcp-print-keep-with-next flex items-center justify-between border-b border-slate-800 pb-0.5 mb-1.5">
              <h2 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-950">
                <Package className="h-3.5 w-3.5 text-slate-800" />
                1. Modelos, Especificações e Grade por Gênero e Tamanho
              </h2>
              <span className="text-[10.5px] font-extrabold text-slate-950">
                {modelGroups.length || 1} modelagem(ns) · Total Geral: {sheet.totalQuantityOrdered} peças
                {sheet.quotation?.budgetAmount !== undefined
                  ? ` · R$ ${Number(sheet.quotation.budgetAmount).toFixed(2).replace(".", ",")}`
                  : ""}
              </span>
            </div>

            {modelGroups.length > 0 ? (
              <div className="space-y-1.5">
                {modelGroups.map((group: any, groupIdx: number) => (
                  <div
                    key={group.key || groupIdx}
                    className="rounded border border-slate-300 bg-white overflow-hidden"
                  >
                    {/* Cabeçalho compacto do modelo: Nome + Tecido + Gola + Opcionais + Subtotal */}
                    <div className="pcp-print-keep-with-next bg-slate-100 px-2 py-1 border-b border-slate-300 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[10px] leading-tight min-w-0">
                        <span className="font-extrabold uppercase text-slate-950">
                          M{groupIdx + 1}: {group.isCustomModel ? `Outros: ${group.modelName}` : group.modelName}
                        </span>
                        <span className="text-slate-700">
                          <strong className="text-slate-900">Tecido:</strong> {group.fabricName}
                        </span>
                        <span className="text-slate-700">
                          <strong className="text-slate-900">Gola:</strong> {group.collarName}
                        </span>
                        <span className="text-slate-700">
                          <strong className="text-slate-900">Opcionais:</strong>{" "}
                          {group.optionals || "Padrão"}
                        </span>
                      </div>
                      <span className="rounded bg-slate-900 px-1.5 py-0.2 font-mono text-[10px] font-bold text-white shrink-0">
                        {group.totalQuantity} pcs
                        {group.subtotalAmount !== undefined
                          ? ` · R$ ${Number(group.subtotalAmount).toFixed(2).replace(".", ",")}`
                          : ""}
                      </span>
                    </div>

                    {/* Tabela Grade por Gênero x Tamanho */}
                    <table className="w-full text-[10px]">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-300 text-[9.5px] text-slate-700">
                          <th className="px-2 py-0.5 text-left font-bold border-r border-slate-200 w-[135px]">
                            Gênero / Modelagem
                          </th>
                          {(group.sizesOrder || []).map((sz: string) => (
                            <th
                              key={sz}
                              className="px-1.5 py-0.5 text-center font-bold border-r border-slate-200 min-w-[28px]"
                            >
                              {sz}
                            </th>
                          ))}
                          <th className="px-2 py-0.5 text-right font-extrabold bg-slate-100 text-slate-950 w-[64px]">
                            Qtd Linha
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {(group.gradeByGender || []).map((row: any) => (
                          <tr key={row.gender} className="border-b border-slate-200">
                            <td className="px-2 py-0.5 font-semibold text-slate-900 border-r border-slate-200">
                              {GENDER_LABELS[row.gender] || row.gender}
                            </td>
                            {(group.sizesOrder || []).map((sz: string) => {
                              const qty = row.quantities?.[sz] || 0;
                              return (
                                <td
                                  key={sz}
                                  className={`px-1.5 py-0.5 text-center font-mono border-r border-slate-200 ${
                                    qty > 0 ? "font-bold text-slate-950 bg-white" : "text-slate-300"
                                  }`}
                                >
                                  {qty > 0 ? qty : "—"}
                                </td>
                              );
                            })}
                            <td className="px-2 py-0.5 text-right font-mono font-extrabold bg-slate-50 text-slate-950">
                              {row.totalQuantity}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-950">
                          <td className="px-2 py-0.5 text-left text-[9.5px] uppercase border-r border-slate-300">
                            Total do Modelo
                          </td>
                          {(group.sizesOrder || []).map((sz: string) => (
                            <td
                              key={sz}
                              className="px-1.5 py-0.5 text-center font-mono border-r border-slate-300"
                            >
                              {group.sizeTotals?.[sz] || 0}
                            </td>
                          ))}
                          <td className="px-2 py-0.5 text-right font-mono font-black">
                            {group.totalQuantity}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[10px] text-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  Produto: {sheet.productType || sheet.title} — Total: {sheet.totalQuantityOrdered} peças
                </span>
                {sheet.consolidatedSizeGrid && Object.keys(sheet.consolidatedSizeGrid).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(sheet.consolidatedSizeGrid).map(([sz, qty]: [string, any]) => (
                      <span
                        key={sz}
                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold"
                      >
                        {sz}: {qty}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3. PERSONALIZAÇÃO INDIVIDUAL (TABELA COMPACTA EM 1 OU 2 COLUNAS) */}
          <section className="mt-2.5">
            <div className="pcp-print-keep-with-next flex items-center justify-between border-b border-slate-800 pb-0.5 mb-1.5">
              <h2 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-950">
                <UserIcon className="h-3.5 w-3.5 text-slate-800" />
                2. Personalização Individual (Nome e Número por Modelo e Tamanho)
              </h2>
              <span className="text-[10px] font-bold text-slate-700">
                {allPersonalizations.length} item(ns) personalizado(s)
              </span>
            </div>

            {allPersonalizations.length === 0 ? (
              <p className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] text-slate-600">
                Nenhuma peça com nome ou número individual informado neste pedido.
              </p>
            ) : useTwoColPersonalizations ? (
              /* TABELA COMPACTA DE 2 COLUNAS (PRESERVA TODOS OS DADOS + PAGINAÇÃO LIMPA) */
              <table
                className="w-full border border-slate-300 text-[9.5px] leading-tight"
                data-testid="op-print-personalizations-table"
              >
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-[9px] uppercase text-slate-800">
                    <th className="px-1 py-1 text-center border-r border-slate-300 w-[22px]">#</th>
                    <th className="px-1.5 py-1 text-left border-r border-slate-300">Modelo</th>
                    <th className="px-1 py-1 text-center border-r border-slate-300 w-[56px]">Gên/Tam</th>
                    <th className="px-1.5 py-1 text-left border-r border-slate-300">Nome</th>
                    <th className="px-1 py-1 text-center border-r border-slate-300 w-[30px]">Nº</th>
                    <th className="px-1 py-1 text-center border-r-2 border-slate-400 w-[22px]">Qtd</th>

                    <th className="px-1 py-1 text-center border-r border-slate-300 w-[22px]">#</th>
                    <th className="px-1.5 py-1 text-left border-r border-slate-300">Modelo</th>
                    <th className="px-1 py-1 text-center border-r border-slate-300 w-[56px]">Gên/Tam</th>
                    <th className="px-1.5 py-1 text-left border-r border-slate-300">Nome</th>
                    <th className="px-1 py-1 text-center border-r border-slate-300 w-[30px]">Nº</th>
                    <th className="px-1 py-1 text-center w-[22px]">Qtd</th>
                  </tr>
                </thead>
                <tbody>
                  {pairedPersonalizations.map((pair, rowIdx) => (
                    <tr
                      key={rowIdx}
                      className={`border-b border-slate-200 ${rowIdx % 2 === 1 ? "bg-slate-50/70" : "bg-white"}`}
                    >
                      {/* Coluna Esquerda */}
                      <td
                        className="px-1 py-0.5 text-center font-mono text-[9px] text-slate-500 border-r border-slate-200"
                        data-testid="op-print-pers-item"
                      >
                        {String(pair.left.idx + 1).padStart(2, "0")}
                      </td>
                      <td className="px-1.5 py-0.5 font-semibold text-slate-950 border-r border-slate-200">
                        {modelGroups.length > 1 && pair.left.item.modelGroupIndex
                          ? `M${pair.left.item.modelGroupIndex} · ${pair.left.item.modelName}`
                          : pair.left.item.modelName}
                      </td>
                      <td className="px-1 py-0.5 text-center whitespace-nowrap text-slate-800 border-r border-slate-200">
                        {GENDER_SHORT_LABELS[pair.left.item.gender] || pair.left.item.gender} ·{" "}
                        <strong className="font-mono text-slate-950">{pair.left.item.size}</strong>
                      </td>
                      <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                        {pair.left.item.customName || "—"}
                      </td>
                      <td
                        className="px-1 py-0.5 text-center font-mono text-[10.5px] font-black text-slate-950 border-r border-slate-200"
                        data-testid={`custom-number-${pair.left.idx}`}
                      >
                        {pair.left.item.customNumber !== null && pair.left.item.customNumber !== undefined
                          ? String(pair.left.item.customNumber)
                          : "—"}
                      </td>
                      <td className="px-1 py-0.5 text-center font-mono font-bold text-slate-800 border-r-2 border-slate-400">
                        {pair.left.item.quantity}
                      </td>

                      {/* Coluna Direita */}
                      {pair.right ? (
                        <>
                          <td
                            className="px-1 py-0.5 text-center font-mono text-[9px] text-slate-500 border-r border-slate-200"
                            data-testid="op-print-pers-item"
                          >
                            {String(pair.right.idx + 1).padStart(2, "0")}
                          </td>
                          <td className="px-1.5 py-0.5 font-semibold text-slate-950 border-r border-slate-200">
                            {modelGroups.length > 1 && pair.right.item.modelGroupIndex
                              ? `M${pair.right.item.modelGroupIndex} · ${pair.right.item.modelName}`
                              : pair.right.item.modelName}
                          </td>
                          <td className="px-1 py-0.5 text-center whitespace-nowrap text-slate-800 border-r border-slate-200">
                            {GENDER_SHORT_LABELS[pair.right.item.gender] || pair.right.item.gender} ·{" "}
                            <strong className="font-mono text-slate-950">{pair.right.item.size}</strong>
                          </td>
                          <td className="px-1.5 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                            {pair.right.item.customName || "—"}
                          </td>
                          <td
                            className="px-1 py-0.5 text-center font-mono text-[10.5px] font-black text-slate-950 border-r border-slate-200"
                            data-testid={`custom-number-${pair.right.idx}`}
                          >
                            {pair.right.item.customNumber !== null &&
                            pair.right.item.customNumber !== undefined
                              ? String(pair.right.item.customNumber)
                              : "—"}
                          </td>
                          <td className="px-1 py-0.5 text-center font-mono font-bold text-slate-800">
                            {pair.right.item.quantity}
                          </td>
                        </>
                      ) : (
                        <td colSpan={6} className="bg-slate-50/40"></td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              /* TABELA COMPACTA DE 1 COLUNA (ATÉ 6 PERSONALIZAÇÕES) */
              <table
                className="w-full border border-slate-300 text-[10px] leading-tight"
                data-testid="op-print-personalizations-table"
              >
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-300 text-[9.5px] uppercase text-slate-800">
                    <th className="px-1.5 py-1 text-center border-r border-slate-300 w-8">#</th>
                    <th className="px-2 py-1 text-left border-r border-slate-300">Modelo</th>
                    <th className="px-2 py-1 text-left border-r border-slate-300 w-24">Gênero</th>
                    <th className="px-1.5 py-1 text-center border-r border-slate-300 w-14">Tam.</th>
                    <th className="px-2 py-1 text-left border-r border-slate-300">Nome na Peça</th>
                    <th className="px-1.5 py-1 text-center border-r border-slate-300 w-16">Número</th>
                    <th className="px-1.5 py-1 text-center w-10">Qtd</th>
                  </tr>
                </thead>
                <tbody>
                  {allPersonalizations.map((p: any, idx: number) => (
                    <tr
                      key={p.id || idx}
                      className={`border-b border-slate-200 ${idx % 2 === 1 ? "bg-slate-50/70" : "bg-white"}`}
                    >
                      <td
                        className="px-1.5 py-0.5 text-center font-mono text-[9.5px] text-slate-500 border-r border-slate-200"
                        data-testid="op-print-pers-item"
                      >
                        {String(idx + 1).padStart(2, "0")}
                      </td>
                      <td className="px-2 py-0.5 font-semibold text-slate-950 border-r border-slate-200">
                        {modelGroups.length > 1 && p.modelGroupIndex
                          ? `M${p.modelGroupIndex} · ${p.modelName}`
                          : p.modelName}
                      </td>
                      <td className="px-2 py-0.5 text-slate-800 border-r border-slate-200">
                        {GENDER_LABELS[p.gender] || p.gender}
                      </td>
                      <td className="px-1.5 py-0.5 text-center font-mono font-bold text-slate-950 border-r border-slate-200">
                        {p.size}
                      </td>
                      <td className="px-2 py-0.5 font-bold uppercase text-slate-950 border-r border-slate-200">
                        {p.customName || "—"}
                      </td>
                      <td
                        className="px-1.5 py-0.5 text-center font-mono text-[11px] font-black text-slate-950 border-r border-slate-200"
                        data-testid={`custom-number-${idx}`}
                      >
                        {p.customNumber !== null && p.customNumber !== undefined ? String(p.customNumber) : "—"}
                      </td>
                      <td className="px-1.5 py-0.5 text-center font-mono font-bold text-slate-900">
                        {p.quantity}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* 4. ARTE APROVADA AO LADO DO BRIEFING E ORIENTAÇÕES TÉCNICAS */}
          <section className="mt-2.5">
            <div className="pcp-print-keep-with-next flex items-center justify-between border-b border-slate-800 pb-0.5 mb-1.5">
              <h2 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-950">
                <Palette className="h-3.5 w-3.5 text-slate-800" />
                3. Arte Aprovada, Briefing e Orientações Técnicas
              </h2>
              {approvedVersion ? (
                <span className="rounded border border-emerald-700 bg-emerald-50 px-1.5 py-0.2 text-[9.5px] font-bold text-emerald-900">
                  Versão v{approvedVersion.versionNumber} — APROVADA
                </span>
              ) : (
                <span className="rounded border border-amber-600 bg-amber-50 px-1.5 py-0.2 text-[9.5px] font-bold text-amber-900">
                  Sem versão aprovada
                </span>
              )}
            </div>

            <div className="grid grid-cols-12 gap-2.5 items-stretch">
              {/* Coluna Esquerda: APENAS Arte Aprovada em tamanho legível */}
              <div
                className={`${
                  hasBriefingOrGuidelines ? "col-span-7" : "col-span-12"
                } pcp-print-avoid-break rounded border border-slate-300 bg-white p-2 flex flex-col`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-200 pb-1 mb-1.5 text-[9.5px] text-slate-700">
                  <span className="font-bold text-slate-950">
                    {approvedVersion
                      ? `Arte v${approvedVersion.versionNumber} (Aprovada)`
                      : "Arte Aprovada"}
                  </span>
                  {sheet.quotation?.isArtworkApproved ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                      {sheet.quotation?.artworkApprovedBy || "Cliente"}
                      {sheet.quotation?.artworkApprovalDate
                        ? ` (${formatDateBR(sheet.quotation.artworkApprovalDate)})`
                        : ""}
                    </span>
                  ) : (
                    <span className="text-amber-800 font-semibold">Sem aprovação formal</span>
                  )}
                  {(approvedVersion?.designer?.name || sheet.designer?.name) && (
                    <span className="text-slate-600">
                      Des.: <strong>{approvedVersion?.designer?.name || sheet.designer?.name}</strong>
                    </span>
                  )}
                </div>

                <div className="flex-1 flex flex-col items-center justify-center rounded border border-slate-200 bg-slate-50 p-1.5 min-h-[155px]">
                  {artworkDataUrl && !artworkLoadFailed ? (
                    <img
                      src={artworkDataUrl}
                      alt={`Arte Aprovada ${sheet.opNumber}`}
                      data-testid="op-print-artwork-img"
                      onError={() => setArtworkLoadFailed(true)}
                      className="max-h-[225px] w-auto max-w-full object-contain rounded border border-slate-200 bg-white"
                    />
                  ) : (
                    <div
                      className="py-5 px-3 text-center text-[10px] text-slate-600"
                      data-testid="op-print-artwork-unavailable"
                    >
                      {artworkLoading ? (
                        <span>Carregando prévia da arte aprovada...</span>
                      ) : (
                        <>
                          <AlertTriangle className="h-4 w-4 text-amber-600 mx-auto mb-1" />
                          <p className="font-bold text-slate-800">
                            Prévia da arte aprovada indisponível
                          </p>
                          <p className="text-[9.5px] text-slate-600 mt-0.5">
                            {hasApprovedArtworkRef
                              ? "O arquivo de imagem da versão aprovada não pôde ser carregado."
                              : "Nenhuma versão oficialmente aprovada da arte foi encontrada nesta ficha."}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {approvedVersion?.changeNotes && (
                  <p className="mt-1 text-[9.5px] text-slate-700 leading-tight">
                    <strong>Notas v{approvedVersion.versionNumber}:</strong> {approvedVersion.changeNotes}
                  </p>
                )}
              </div>

              {/* Coluna Direita: Briefing + Observações Técnicas e Orientações */}
              {hasBriefingOrGuidelines && (
                <div className="col-span-5 rounded border border-slate-300 bg-slate-50/70 p-2 flex flex-col gap-1.5 text-[10px] leading-snug">
                  {sheet.briefing && (
                    <div className="pcp-print-avoid-break rounded border border-slate-200 bg-white p-1.5">
                      <span className="block text-[9px] font-extrabold uppercase tracking-wider text-slate-600">
                        Briefing de Design
                      </span>
                      <div className="mt-0.5 text-[9.5px] text-slate-700">
                        <span>
                          <strong>Cores:</strong> {sheet.briefing.predominantColors || "N/I"}
                        </span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span>
                          <strong>Estampa:</strong> {sheet.briefing.printType || "N/I"}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-slate-900">
                        {sheet.briefing.briefingText || "Sem descrição."}
                      </p>
                    </div>
                  )}

                  <div className="rounded border border-slate-200 bg-white p-1.5 flex-1">
                    <span className="block text-[9px] font-extrabold uppercase tracking-wider text-slate-600 mb-1">
                      Observações Técnicas e Orientações
                    </span>
                    {guidelines.length > 0 ? (
                      <div className="space-y-1">
                        {guidelines.map((g, idx) => (
                          <div
                            key={idx}
                            className="pcp-print-avoid-break border-l-2 border-slate-700 pl-1.5 text-[9.5px] leading-tight"
                          >
                            <span className="font-bold text-slate-700">{g.source}: </span>
                            <span className="whitespace-pre-wrap text-slate-950">{g.text}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[9.5px] text-slate-500">
                        Nenhuma observação técnica adicional registrada.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* 5. BLOCOS COMPACTOS: LOTES DA OP E ANEXOS DE REFERÊNCIA */}
          <section className="mt-2.5 grid grid-cols-12 gap-2.5 items-start">
            {/* Lotes da OP */}
            <div className={stackBottomBlocks ? "col-span-12" : "col-span-7"}>
              <div className="pcp-print-keep-with-next flex items-center justify-between border-b border-slate-800 pb-0.5 mb-1">
                <h2 className="flex items-center gap-1 text-[10.5px] font-extrabold uppercase tracking-wide text-slate-950">
                  <Layers className="h-3.5 w-3.5 text-slate-800" />
                  4. Lotes, Setor Atual e Status
                </h2>
                <span className="text-[9.5px] font-bold text-slate-700">{batches.length} lote(s)</span>
              </div>

              {batches.length > 0 ? (
                <table className="w-full border border-slate-300 text-[9.5px] leading-tight">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 text-[9px] uppercase text-slate-800">
                      <th className="px-1.5 py-0.5 text-left border-r border-slate-300">Lote</th>
                      <th className="px-1 py-0.5 text-center border-r border-slate-300 w-10">Qtd</th>
                      <th className="px-1.5 py-0.5 text-left border-r border-slate-300">Setor Atual</th>
                      <th className="px-1.5 py-0.5 text-left border-r border-slate-300">Status</th>
                      <th className="px-1.5 py-0.5 text-left">Últ. Mov.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((b: any) => (
                      <tr key={b.id} className="border-b border-slate-200">
                        <td className="px-1.5 py-0.5 font-mono font-bold text-slate-950 border-r border-slate-200 whitespace-nowrap">
                          {b.batchNumber}
                          {b.subdivisionCode &&
                            !String(b.batchNumber || "").endsWith(String(b.subdivisionCode)) && (
                              <span className="ml-1 rounded bg-slate-200 px-1 py-0.2 font-sans text-[8.5px] font-bold text-slate-800">
                                {b.subdivisionCode}
                              </span>
                            )}
                        </td>
                        <td className="px-1 py-0.5 text-center font-mono font-bold text-slate-950 border-r border-slate-200">
                          {b.quantity}
                        </td>
                        <td className="px-1.5 py-0.5 font-semibold text-slate-900 border-r border-slate-200">
                          {b.currentSector
                            ? `${String(b.currentSector.sequenceOrder || 0).padStart(2, "0")}. ${b.currentSector.name}`
                            : "—"}
                          {b.sewingPartnerName && (
                            <span className="block text-[8.5px] font-normal text-slate-600">
                              Oficina: {b.sewingPartnerName}
                            </span>
                          )}
                        </td>
                        <td className="px-1.5 py-0.5 border-r border-slate-200">
                          <span
                            className={`inline-block rounded px-1 py-0.2 text-[8.5px] font-bold uppercase ${
                              b.isUnderRework
                                ? "bg-red-100 text-red-900 border border-red-400"
                                : b.batchStatus === "DELIVERED"
                                ? "bg-emerald-100 text-emerald-900 border border-emerald-400"
                                : "bg-slate-100 text-slate-900 border border-slate-300"
                            }`}
                          >
                            {b.isUnderRework
                              ? "Retrabalho"
                              : BATCH_STATUS_LABELS[b.batchStatus] || b.batchStatus}
                          </span>
                          {b.reworkReason && (
                            <span className="block text-[8.5px] text-red-800">
                              {b.reworkReason}
                            </span>
                          )}
                        </td>
                        <td className="px-1.5 py-0.5 text-[9px] text-slate-700 whitespace-nowrap">
                          {formatDateTimeShortBR(b.lastMovementAt || b.updatedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[9.5px] text-slate-600">
                  Nenhum lote localizado para esta OP.
                </p>
              )}
            </div>

            {/* Anexos de Referência */}
            <div className={stackBottomBlocks ? "col-span-12" : "col-span-5"}>
              <div className="pcp-print-keep-with-next flex items-center justify-between border-b border-slate-800 pb-0.5 mb-1">
                <h2 className="flex items-center gap-1 text-[10.5px] font-extrabold uppercase tracking-wide text-slate-950">
                  <Paperclip className="h-3.5 w-3.5 text-slate-800" />
                  5. Anexos de Referência
                </h2>
                <span className="text-[9.5px] font-bold text-slate-700">
                  {attachments.length} arq.
                </span>
              </div>

              {attachments.length > 0 ? (
                <table className="w-full border border-slate-300 text-[9.5px] leading-tight">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-300 text-[9px] uppercase text-slate-800">
                      <th className="px-1.5 py-0.5 text-left border-r border-slate-300">Arquivo</th>
                      <th className="px-1 py-0.5 text-center border-r border-slate-300 w-16">Tipo</th>
                      <th className="px-1 py-0.5 text-right w-14">Tam.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attachments.map((att: any) => (
                      <tr key={att.id} className="border-b border-slate-200">
                        <td className="px-1.5 py-0.5 font-semibold text-slate-950 border-r border-slate-200 break-words">
                          {att.originalName || att.fileName}
                        </td>
                        <td className="px-1 py-0.5 text-center text-slate-700 border-r border-slate-200 whitespace-nowrap">
                          {FILE_TYPE_SHORT_LABELS[att.fileType] || att.fileType}
                        </td>
                        <td className="px-1 py-0.5 text-right font-mono text-slate-700 whitespace-nowrap">
                          {formatFileSize(att.fileSize)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[9.5px] text-slate-600">
                  Sem anexos de referência cadastrados.
                </p>
              )}
            </div>
          </section>

          {/* 6. RODAPÉ COMPACTO DE CONFERÊNCIA E EMISSÃO */}
          <footer className="pcp-print-avoid-break mt-3 border-t border-slate-800 pt-2">
            <div className="grid grid-cols-3 gap-4 pt-3 text-center text-[9px] text-slate-700">
              <div className="border-t border-slate-400 pt-0.5 font-semibold">
                Comercial / Pré-Venda
              </div>
              <div className="border-t border-slate-400 pt-0.5 font-semibold">
                SAC Interno / PCP
              </div>
              <div className="border-t border-slate-400 pt-0.5 font-semibold">
                Produção / Expedição
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center justify-between text-[9px] text-slate-500">
              <span>
                PCP Industrial Labella Sports · OP {sheet.opNumber}
                {sheet.quotation?.quotationNumber ? ` · ${sheet.quotation.quotationNumber}` : ""}
              </span>
              <span>
                Emitido em {formatDateTimeShortBR(sheet.generatedAt)} por{" "}
                <strong>{sheet.printedBy?.name || "Usuário Autenticado"}</strong>
              </span>
            </div>
          </footer>
        </div>
      )}
    </div>
  );

  return createPortal(portalContent, document.body);
}
