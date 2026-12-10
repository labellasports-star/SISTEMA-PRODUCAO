import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  RotateCcw,
  Download,
  Palette,
  AlertCircle,
  Clock,
  FileText,
  X,
  Check,
  ShieldCheck,
} from "lucide-react";
import { api } from "../services/api.js";

interface MultiArtworkApprovalModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotation: any | null;
  onUpdated: (updatedQuotation?: any) => void | Promise<void>;
}

type ArtworkDecisionAction = "KEEP" | "APPROVE" | "REVISION";

export function MultiArtworkApprovalModal({
  isOpen,
  onClose,
  quotation,
  onUpdated,
}: MultiArtworkApprovalModalProps) {
  const [actionsByArtwork, setActionsByArtwork] = useState<Record<string, ArtworkDecisionAction>>({});
  const [selectedVersionByArtwork, setSelectedVersionByArtwork] = useState<Record<string, string>>({});
  const [revisionNoteByArtwork, setRevisionNoteByArtwork] = useState<Record<string, string>>({});
  const [activePreviewIdx, setActivePreviewIdx] = useState<Record<string, number>>({});
  const [approvedByPerson, setApprovedByPerson] = useState("");
  const [feedbackNotes, setFeedbackNotes] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const artworks: any[] = Array.isArray(quotation?.artworks) ? quotation.artworks : [];

  useEffect(() => {
    if (!isOpen || !quotation) return;
    const initActions: Record<string, ArtworkDecisionAction> = {};
    const initVersions: Record<string, string> = {};
    const initNotes: Record<string, string> = {};

    for (const art of artworks) {
      const latestVer = art.versions?.[0];
      initVersions[art.id] = latestVer?.id || "";
      initActions[art.id] = "KEEP";
      initNotes[art.id] = art.revisionNotes || "";
    }

    setActionsByArtwork(initActions);
    setSelectedVersionByArtwork(initVersions);
    setRevisionNoteByArtwork(initNotes);
    setActivePreviewIdx({});
    setApprovedByPerson(quotation.customer?.contactName || "Cliente");
    setFeedbackNotes("Artes conferidas junto ao cliente.");
    setError("");
  }, [isOpen, quotation?.id, artworks.length]);

  if (!isOpen || !quotation) return null;

  const toggleAction = (artworkId: string, action: ArtworkDecisionAction) => {
    setActionsByArtwork((prev) => ({
      ...prev,
      [artworkId]: prev[artworkId] === action ? "KEEP" : action,
    }));
  };

  const selectAllPendingToApprove = () => {
    setActionsByArtwork((prev) => {
      const next = { ...prev };
      for (const art of artworks) {
        if (art.status !== "APPROVED") {
          next[art.id] = "APPROVE";
        }
      }
      return next;
    });
  };

  const approvedToSubmitCount = Object.values(actionsByArtwork).filter((a) => a === "APPROVE").length;
  const revisionToSubmitCount = Object.values(actionsByArtwork).filter((a) => a === "REVISION").length;
  const alreadyApprovedCount = artworks.filter((a) => a.status === "APPROVED").length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const approvedArtworks: Array<{ artworkId: string; versionId?: string }> = [];
    const revisionArtworks: Array<{ artworkId: string; notes: string }> = [];

    for (const art of artworks) {
      const act = actionsByArtwork[art.id] || "KEEP";
      if (act === "APPROVE") {
        approvedArtworks.push({
          artworkId: art.id,
          versionId: selectedVersionByArtwork[art.id] || art.versions?.[0]?.id,
        });
      } else if (act === "REVISION") {
        const note = (revisionNoteByArtwork[art.id] || "").trim();
        if (note.length < 2) {
          setError(`Informe o ajuste desejado para ${art.code} (${art.name}).`);
          return;
        }
        revisionArtworks.push({ artworkId: art.id, notes: note });
      }
    }

    if (approvedArtworks.length === 0 && revisionArtworks.length === 0) {
      setError("Marque pelo menos uma arte como Aprovada ou para Solicitar Ajuste.");
      return;
    }

    if (feedbackNotes.trim().length < 3) {
      setError("Informe o parecer/observação geral do cliente (mínimo 3 caracteres).");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await api.submitClientApproval(quotation.id, {
        approvedByPerson: approvedByPerson.trim() || quotation.customer?.contactName || "Cliente",
        feedbackNotes: feedbackNotes.trim(),
        approvedArtworks: approvedArtworks.length > 0 ? approvedArtworks : undefined,
        revisionArtworks: revisionArtworks.length > 0 ? revisionArtworks : undefined,
      });
      await onUpdated(res?.quotation);
      onClose();
    } catch (err: any) {
      setError(err.message || "Erro ao registrar avaliação das artes.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-2.5 sm:p-5 backdrop-blur-sm"
      data-testid="multi-artwork-approval-modal"
    >
      <div className="pcp-modal-shell w-full max-w-6xl flex flex-col rounded-2xl bg-slate-900 border border-purple-500/40 shadow-2xl overflow-hidden">
        {/* Cabeçalho */}
        <div className="border-b border-slate-800 bg-slate-950/90 px-4 sm:px-5 py-3.5 shrink-0 space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-500/20 text-purple-300 border border-purple-500/40">
                <Palette className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm sm:text-base font-bold text-white leading-snug break-words">
                  Aprovação de Artes Lado a Lado — {quotation.quotationNumber} ({quotation.teamName})
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  Marque uma ou mais artes aprovadas pelo cliente (com versão exata). As demais permanecem no histórico e podem voltar para ajuste sem perder aprovações já registradas.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={selectAllPendingToApprove}
                data-testid="btn-select-all-pending-artworks"
                className="hidden sm:inline-flex rounded-lg bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold transition"
              >
                Marcar Todas Pendentes como Aprovadas
              </button>
              <button
                type="button"
                aria-label="Fechar janela Aprovação de Artes"
                title="Fechar"
                onClick={onClose}
                className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={selectAllPendingToApprove}
            className="sm:hidden w-full rounded-lg bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold transition"
          >
            Marcar Todas Pendentes como Aprovadas
          </button>
        </div>

        {/* Corpo com galeria lado a lado */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="pcp-modal-body flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Resumo superior */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-slate-300">
                  Total de artes na ficha: <strong className="text-white">{artworks.length}</strong>
                </span>
                <span className="text-emerald-300 flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Já aprovadas (preservadas): <strong>{alreadyApprovedCount}</strong>
                </span>
                <span className="text-sky-300">
                  Marcadas para aprovar agora: <strong>{approvedToSubmitCount}</strong>
                </span>
                <span className="text-rose-300">
                  Marcadas para ajuste: <strong>{revisionToSubmitCount}</strong>
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                Aprovações anteriores nunca são perdidas ao solicitar ajuste em outra arte.
              </span>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/40 p-3 text-xs text-rose-200 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            {/* Grade Lado a Lado de Todas as Artes */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="side-by-side-artworks-grid">
              {artworks.map((art) => {
                const action = actionsByArtwork[art.id] || "KEEP";
                const versions: any[] = art.versions || [];
                const selectedVerId = selectedVersionByArtwork[art.id] || versions[0]?.id;
                const activeVer = versions.find((v) => v.id === selectedVerId) || versions[0] || null;
                const files: any[] = activeVer?.files || [];
                const previewFiles = files.filter(
                  (f) =>
                    f.fileRole === "PREVIEW" ||
                    ["PNG", "JPG", "JPEG", "WEBP"].includes((f.fileExtension || "").toUpperCase())
                );
                const prodFiles = files.filter((f) => f.fileRole === "PRODUCTION");
                const currIdx = Math.min(activePreviewIdx[art.id] || 0, Math.max(0, previewFiles.length - 1));
                const mainPreview = previewFiles[currIdx] || null;
                const isAlreadyApproved = art.status === "APPROVED";

                return (
                  <div
                    key={art.id}
                    data-testid={`approval-artwork-card-${art.code}`}
                    className={`rounded-xl border flex flex-col overflow-hidden transition ${
                      action === "APPROVE"
                        ? "border-emerald-500 bg-emerald-950/20 ring-2 ring-emerald-500/40"
                        : action === "REVISION"
                        ? "border-rose-500 bg-rose-950/20 ring-2 ring-rose-500/40"
                        : isAlreadyApproved
                        ? "border-emerald-700/60 bg-slate-950/80"
                        : "border-slate-800 bg-slate-950/70"
                    }`}
                  >
                    {/* Topo do card */}
                    <div className="flex items-start justify-between gap-2 px-3 py-2.5 border-b border-slate-800/80 bg-slate-900/70">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="rounded bg-purple-500/20 border border-purple-500/40 px-1.5 py-0.5 font-mono text-[10px] font-bold text-purple-200">
                            {art.code}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              isAlreadyApproved
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                : art.status === "REVISION_REQUESTED"
                                ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                                : "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                            }`}
                          >
                            {isAlreadyApproved
                              ? `Aprovada v${art.approvedVersionNumber || activeVer?.versionNumber || 1}`
                              : art.status === "REVISION_REQUESTED"
                              ? "Em Ajuste"
                              : `v${art.currentVersionNumber || 1} Submetida`}
                          </span>
                        </div>
                        <h4 className="mt-1 text-xs font-bold text-white truncate" title={art.name}>
                          {art.name}
                        </h4>
                        {art.colorHint && (
                          <span className="text-[10px] text-slate-400">Cor ref.: {art.colorHint}</span>
                        )}
                      </div>

                      {/* Seletor de versão exata */}
                      {versions.length > 0 && (
                        <select
                          aria-label={`Versão da ${art.code}`}
                          value={selectedVerId}
                          onChange={(e) =>
                            setSelectedVersionByArtwork((prev) => ({
                              ...prev,
                              [art.id]: e.target.value,
                            }))
                          }
                          className="rounded bg-slate-950 border border-slate-700 px-2 py-1 font-mono text-[10px] text-sky-300 focus:border-sky-500 focus:outline-none shrink-0"
                        >
                          {versions.map((v: any) => (
                            <option key={v.id} value={v.id}>
                              v{v.versionNumber}
                              {v.id === art.approvedVersionId ? " (Aprov.)" : ""}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    {/* Prévia da imagem (com seletor Frente / Costas / Detalhes) */}
                    <div className="p-2.5 space-y-2 flex-1 flex flex-col">
                      <div className="relative flex items-center justify-center rounded-lg bg-slate-900 border border-slate-800 h-44 overflow-hidden">
                        {mainPreview ? (
                          <img
                            src={api.getAuthenticatedFileUrl(mainPreview.fileUrl)}
                            alt={`${art.name} - ${mainPreview.viewLabel || mainPreview.originalName}`}
                            className="max-h-40 max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-500">Sem imagem de prévia</span>
                        )}
                        {mainPreview?.viewLabel && (
                          <span className="absolute bottom-1.5 left-1.5 rounded bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                            {mainPreview.viewLabel}
                          </span>
                        )}
                      </div>

                      {/* Miniaturas extras (Frente, Costas, Detalhes juntos na mesma arte) */}
                      {previewFiles.length > 1 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                          {previewFiles.map((pf: any, idx: number) => (
                            <button
                              key={pf.id || idx}
                              type="button"
                              onClick={() =>
                                setActivePreviewIdx((prev) => ({ ...prev, [art.id]: idx }))
                              }
                              className={`flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold border transition shrink-0 ${
                                currIdx === idx
                                  ? "bg-sky-600 text-white border-sky-500"
                                  : "bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500"
                              }`}
                            >
                              {pf.viewLabel || `Prévia ${idx + 1}`}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Arquivos individuais para download (PNG, JPG, PDF, CDR, PSD, AI) */}
                      <div className="space-y-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Arquivos da v{activeVer?.versionNumber || 1} ({files.length}):
                        </span>
                        <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto">
                          {files.map((f: any) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => api.downloadFile(f.fileUrl, f.originalName || f.fileName)}
                              className="inline-flex items-center gap-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 px-1.5 py-0.5 text-[10px] text-sky-300 transition"
                              title={`Baixar ${f.originalName || f.fileName}`}
                            >
                              <Download className="h-2.5 w-2.5" />
                              <span className="truncate max-w-[110px]">
                                {f.viewLabel ? `${f.viewLabel} · ` : ""}
                                {f.fileExtension}
                              </span>
                            </button>
                          ))}
                          {prodFiles.length === 0 && files.length === 0 && (
                            <span className="text-[10px] text-slate-500 italic">Sem arquivos.</span>
                          )}
                        </div>
                      </div>

                      {activeVer?.changeNotes && (
                        <p className="text-[10px] text-slate-400 bg-slate-900/70 rounded px-2 py-1 border border-slate-800 line-clamp-2">
                          <strong className="text-slate-300">Notas:</strong> {activeVer.changeNotes}
                        </p>
                      )}

                      {/* Ações individuais da arte */}
                      <div className="mt-auto pt-2 border-t border-slate-800/80 space-y-2">
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            data-testid={`btn-approve-art-${art.code}`}
                            onClick={() => toggleAction(art.id, "APPROVE")}
                            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 px-2 text-[11px] font-bold border transition ${
                              action === "APPROVE"
                                ? "bg-emerald-600 text-white border-emerald-400 shadow-md"
                                : "bg-slate-900 text-emerald-300 border-emerald-700/50 hover:bg-emerald-950/60"
                            }`}
                          >
                            {action === "APPROVE" ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            Aprovar v{activeVer?.versionNumber || 1}
                          </button>

                          <button
                            type="button"
                            data-testid={`btn-revise-art-${art.code}`}
                            onClick={() => toggleAction(art.id, "REVISION")}
                            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 px-2 text-[11px] font-bold border transition ${
                              action === "REVISION"
                                ? "bg-rose-600 text-white border-rose-400 shadow-md"
                                : "bg-slate-900 text-rose-300 border-rose-700/50 hover:bg-rose-950/60"
                            }`}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Pedir Ajuste
                          </button>
                        </div>

                        {action === "REVISION" && (
                          <textarea
                            rows={2}
                            data-testid={`input-revise-note-${art.code}`}
                            value={revisionNoteByArtwork[art.id] || ""}
                            onChange={(e) =>
                              setRevisionNoteByArtwork((prev) => ({
                                ...prev,
                                [art.id]: e.target.value,
                              }))
                            }
                            placeholder={`Descreva o ajuste para ${art.code}...`}
                            className="w-full rounded-lg bg-slate-950 border border-rose-500/60 px-2.5 py-1.5 text-[11px] text-white focus:border-rose-400 focus:outline-none"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Rodapé de confirmação */}
          <div className="border-t border-slate-800 bg-slate-950/90 px-4 sm:px-5 py-4 space-y-3 shrink-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-300 font-medium block mb-1">
                  Nome de Quem Aprovou / Respondeu pelo Cliente *
                </label>
                <input
                  type="text"
                  required
                  data-testid="input-multi-approver-name"
                  value={approvedByPerson}
                  onChange={(e) => setApprovedByPerson(e.target.value)}
                  placeholder="Ex: Marcos Oliveira (Diretor do Time)"
                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 font-medium block mb-1">
                  Parecer Geral do Cliente *
                </label>
                <input
                  type="text"
                  required
                  data-testid="input-multi-approval-notes"
                  value={feedbackNotes}
                  onChange={(e) => setFeedbackNotes(e.target.value)}
                  placeholder="Ex: Cliente aprovou as artes selecionadas via WhatsApp."
                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                <span>
                  {revisionToSubmitCount > 0
                    ? `A ficha voltará ao arte-finalista para ajustar ${revisionToSubmitCount} arte(s), preservando todas as artes aprovadas.`
                    : `As ${approvedToSubmitCount} arte(s) marcada(s) serão liberadas para vinculação nos Grupos de Produção.`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || (approvedToSubmitCount === 0 && revisionToSubmitCount === 0)}
                  data-testid="btn-confirm-multi-artwork-approval"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-600/30 transition"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {isSubmitting
                    ? "Salvando Decisão..."
                    : revisionToSubmitCount > 0 && approvedToSubmitCount > 0
                    ? `Aprovar ${approvedToSubmitCount} e Pedir Ajuste em ${revisionToSubmitCount}`
                    : revisionToSubmitCount > 0
                    ? `Enviar ${revisionToSubmitCount} Arte(s) para Ajuste`
                    : `Confirmar Aprovação de ${approvedToSubmitCount} Arte(s)`}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
