import React, { useState, useEffect, useRef } from "react";
import {
  Palette,
  Upload,
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  UserCheck,
  Eye,
  Download,
  Plus,
  Trash2,
  Send,
  XCircle,
  CheckCircle,
  FileText,
  Layers,
  RotateCcw,
  X,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket } from "../services/socket.js";
import { UniversalOrderSheetModal } from "./UniversalOrderSheetModal.js";
import { UserAvatar } from "./UserAvatar.js";
import { GENDER_LABELS, groupItemsForDisplay } from "../utils/quotationModels.js";

interface ArtUploadQueueItem {
  id: string;
  file: File;
  originalName: string;
  size: number;
  ext: string;
  fileRole: "PREVIEW" | "PRODUCTION" | "DETAIL";
  viewLabel: string;
  progress: number;
  status: "idle" | "uploading" | "success" | "error";
  error?: string;
  fileUrl?: string;
  storedFileName?: string;
}

const IMAGE_EXTS = new Set(["PNG", "JPG", "JPEG", "WEBP"]);
const MAX_ART_FILE_SIZE_BYTES = 3 * 1024 * 1024 * 1024; // 3GB

function inferFileRoleFromName(fileName: string): "PREVIEW" | "PRODUCTION" {
  const ext = fileName.split(".").pop()?.toUpperCase() || "";
  return IMAGE_EXTS.has(ext) ? "PREVIEW" : "PRODUCTION";
}

function inferViewLabelFromName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.includes("costa") || lower.includes("back")) return "Costas";
  if (lower.includes("frente") || lower.includes("front")) return "Frente";
  if (lower.includes("manga") || lower.includes("detalhe") || lower.includes("escudo")) return "Detalhe";
  const ext = fileName.split(".").pop()?.toUpperCase() || "";
  if (["CDR", "AI", "PSD", "PDF", "EPS"].includes(ext)) return `Arquivo ${ext}`;
  return "Frente";
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function DesignerPanel({ currentUser }: { currentUser?: any }) {
  const [queue, setQueue] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedQuotation, setSelectedQuotation] = useState<any | null>(null);

  // Ficha Universal do Pedido
  const [isSheetModalOpen, setIsSheetModalOpen] = useState(false);
  const [sheetQuotationId, setSheetQuotationId] = useState<string | null>(null);

  // Modal multi-arte
  const [isArtworkModalOpen, setIsArtworkModalOpen] = useState(false);
  const [editingArtworkForNewVersion, setEditingArtworkForNewVersion] = useState<any | null>(null);
  const [artCode, setArtCode] = useState("");
  const [artName, setArtName] = useState("");
  const [artColorHint, setArtColorHint] = useState("");
  const [changeNotes, setChangeNotes] = useState("");
  const [uploadQueue, setUploadQueue] = useState<ArtUploadQueueItem[]>([]);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendingAll, setIsSendingAll] = useState(false);
  const filePickerRef = useRef<HTMLInputElement | null>(null);

  const loadQueue = async (refreshSelectedId?: string) => {
    setIsLoading(true);
    try {
      const data = await api.getDesignQueue();
      setQueue(data);
      const targetId = refreshSelectedId || selectedQuotation?.id;
      if (targetId) {
        const refreshed = data.find((q: any) => q.id === targetId);
        if (refreshed) {
          setSelectedQuotation(refreshed);
        }
      }
    } catch (err) {
      console.error("Erro ao carregar fila de arte:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
  }, []);

  useEffect(() => {
    const socket = getSocket();
    const handleUpdate = () => {
      loadQueue();
    };

    socket.on("quotation_status_changed", handleUpdate);
    socket.on("artwork_version_submitted", handleUpdate);
    socket.on("client_approval_updated", handleUpdate);
    socket.on("user_profile_updated", handleUpdate);

    return () => {
      socket.off("quotation_status_changed", handleUpdate);
      socket.off("artwork_version_submitted", handleUpdate);
      socket.off("client_approval_updated", handleUpdate);
      socket.off("user_profile_updated", handleUpdate);
    };
  }, []);

  const handleClaim = async (quotationId: string) => {
    try {
      await api.claimDesign(quotationId);
      await loadQueue(quotationId);
    } catch (err: any) {
      alert(err.message || "Erro ao assumir desenvolvimento de arte.");
    }
  };

  const resetNewArtForm = (quotation: any) => {
    const existingArts = quotation?.artworks || [];
    const nextNum = existingArts.length + 1;
    setEditingArtworkForNewVersion(null);
    setArtCode(`Arte ${String(nextNum).padStart(2, "0")}`);
    setArtName("");
    setArtColorHint("");
    setChangeNotes("");
    setUploadQueue([]);
    setFormError("");
    setFormSuccess("");
  };

  const openMultiArtworkModal = (quotation: any, artworkToRevise?: any) => {
    setSelectedQuotation(quotation);
    if (artworkToRevise) {
      setEditingArtworkForNewVersion(artworkToRevise);
      setArtCode(artworkToRevise.code || "");
      setArtName(artworkToRevise.name || "");
      setArtColorHint(artworkToRevise.colorHint || "");
      setChangeNotes("");
      setUploadQueue([]);
      setFormError("");
      setFormSuccess("");
    } else {
      resetNewArtForm(quotation);
    }
    setIsArtworkModalOpen(true);
  };

  const executeFileUpload = async (item: ArtUploadQueueItem) => {
    setUploadQueue((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, status: "uploading", progress: 0, error: undefined } : i))
    );
    try {
      const res = await api.uploadArtworkFileWithProgress(item.file, (pct) => {
        setUploadQueue((prev) => prev.map((i) => (i.id === item.id ? { ...i, progress: pct } : i)));
      });
      setUploadQueue((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? {
                ...i,
                status: "success",
                progress: 100,
                fileUrl: res.fileUrl,
                storedFileName: res.fileName,
              }
            : i
        )
      );
    } catch (err: any) {
      setUploadQueue((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? {
                ...i,
                status: "error",
                progress: 0,
                error: err.message || "Falha no envio deste arquivo.",
              }
            : i
        )
      );
    }
  };

  const handleSelectFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newItems: ArtUploadQueueItem[] = Array.from(files).map((f) => {
      const ext = f.name.split(".").pop()?.toUpperCase() || "BIN";
      const exceeded = f.size > MAX_ART_FILE_SIZE_BYTES;
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        file: f,
        originalName: f.name,
        size: f.size,
        ext,
        fileRole: inferFileRoleFromName(f.name),
        viewLabel: inferViewLabelFromName(f.name),
        progress: 0,
        status: exceeded ? "error" : "idle",
        error: exceeded ? "Arquivo excede o limite de 3GB." : undefined,
      };
    });

    setUploadQueue((prev) => [...prev, ...newItems]);
    if (filePickerRef.current) filePickerRef.current.value = "";

    newItems.filter((it) => it.status === "idle").forEach((it) => executeFileUpload(it));
  };

  const handleRetryOnlyFailed = () => {
    uploadQueue.filter((i) => i.status === "error").forEach((i) => executeFileUpload(i));
  };

  const handleRetrySingleFile = (itemId: string) => {
    const found = uploadQueue.find((i) => i.id === itemId);
    if (found) executeFileUpload(found);
  };

  const handleSaveArtwork = async (sendForApprovalAfter: boolean) => {
    if (!selectedQuotation) return;
    setFormError("");
    setFormSuccess("");

    if (uploadQueue.some((i) => i.status === "uploading")) {
      setFormError("Aguarde a conclusão dos uploads em andamento antes de salvar.");
      return;
    }

    const failedCount = uploadQueue.filter((i) => i.status === "error").length;
    if (failedCount > 0) {
      setFormError(
        `Existem ${failedCount} arquivo(s) com falha no envio. Use "Repetir envio" apenas nos arquivos com falha ou remova-os antes de salvar.`
      );
      return;
    }

    const completedFiles = uploadQueue.filter((i) => i.status === "success" && i.fileUrl);
    if (completedFiles.length === 0) {
      setFormError("Selecione e envie ao menos um arquivo (prévia PNG/JPG ou produção PDF/CDR/PSD/AI) para esta arte.");
      return;
    }

    if (!editingArtworkForNewVersion && artName.trim().length < 2) {
      setFormError("Informe o nome ou identificação da arte (ex.: Arte 01 — Azul).");
      return;
    }

    const filesPayload = completedFiles.map((f) => ({
      fileRole: f.fileRole,
      viewLabel: f.viewLabel.trim() || undefined,
      fileName: f.storedFileName || f.originalName,
      originalName: f.originalName,
      fileExtension: f.ext,
      fileSize: f.size,
      fileUrl: f.fileUrl!,
    }));

    setIsSubmitting(true);
    try {
      if (editingArtworkForNewVersion) {
        await api.addQuotationArtworkVersion(selectedQuotation.id, editingArtworkForNewVersion.id, {
          changeNotes: changeNotes.trim() || undefined,
          files: filesPayload,
          sendForApproval: sendForApprovalAfter,
        });
        setFormSuccess(
          `Nova versão da ${editingArtworkForNewVersion.code} salva com ${filesPayload.length} arquivo(s)!`
        );
      } else {
        await api.createQuotationArtwork(selectedQuotation.id, {
          code: artCode.trim() || undefined,
          name: artName.trim(),
          colorHint: artColorHint.trim() || undefined,
          changeNotes: changeNotes.trim() || undefined,
          files: filesPayload,
          sendForApproval: sendForApprovalAfter,
        });
        setFormSuccess(`${artCode || "Arte"} — "${artName.trim()}" salva com ${filesPayload.length} arquivo(s)!`);
      }

      if (sendForApprovalAfter) {
        setIsArtworkModalOpen(false);
        setSelectedQuotation(null);
        await loadQueue();
      } else {
        const freshQueue = await api.getDesignQueue();
        setQueue(freshQueue);
        const freshSelected = freshQueue.find((q: any) => q.id === selectedQuotation.id);
        if (freshSelected) {
          setSelectedQuotation(freshSelected);
          resetNewArtForm(freshSelected);
        }
      }
    } catch (err: any) {
      setFormError(err.message || "Erro ao registrar arte na ficha.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteArtwork = async (quotationId: string, artwork: any) => {
    if (!confirm(`Remover "${artwork.code} — ${artwork.name}" desta ficha?`)) return;
    try {
      await api.deleteQuotationArtwork(quotationId, artwork.id);
      await loadQueue(quotationId);
    } catch (err: any) {
      alert(err.message || "Erro ao excluir arte.");
    }
  };

  const handleSubmitAllForApproval = async (quotation: any) => {
    setIsSendingAll(true);
    setFormError("");
    try {
      await api.submitArtworksForApproval(quotation.id);
      setIsArtworkModalOpen(false);
      setSelectedQuotation(null);
      await loadQueue();
    } catch (err: any) {
      setFormError(err.message || "Erro ao enviar artes para aprovação.");
      alert(err.message || "Erro ao enviar artes para aprovação.");
    } finally {
      setIsSendingAll(false);
    }
  };

  const failedUploadsCount = uploadQueue.filter((i) => i.status === "error").length;

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Palette className="h-6 w-6 text-pink-400" />
            Painel Operacional — Designer / Arte-Final
          </h2>
          <p className="text-xs text-slate-400">
            Cadastre várias artes nomeadas na mesma ficha com múltiplas prévias e arquivos de produção (PNG, JPG, PDF, CDR, PSD, AI), histórico de versões e envio para aprovação.
          </p>
        </div>

        <button
          onClick={() => loadQueue()}
          className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700 transition border border-slate-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
          Atualizar Fila ({queue.length})
        </button>
      </div>

      {/* FILA DE SOLICITAÇÕES */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {queue.map((item) => {
          const isUnderAlteration = item.status === "ARTE_EM_ALTERACAO";
          const isClaimedByMe = item.status === "DESENVOLVIMENTO_ARTE";
          const arts: any[] = item.artworks || [];
          const approvedArtsCount = arts.filter((a) => a.status === "APPROVED").length;
          const revisionArts = arts.filter((a) => a.status === "REVISION_REQUESTED");
          const modelReqs: any[] = item.modelRequirements || [];

          return (
            <div
              key={item.id}
              data-testid={`designer-card-${item.quotationNumber}`}
              className={`rounded-2xl border p-5 shadow-xl transition relative overflow-hidden flex flex-col ${
                isUnderAlteration
                  ? "bg-slate-900/90 border-rose-500/50 hover:border-rose-400"
                  : "bg-slate-900 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex items-start justify-between">
                <span className="font-mono text-xs font-bold text-sky-400">
                  {item.quotationNumber}
                </span>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    isUnderAlteration
                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                      : isClaimedByMe
                      ? "bg-pink-500/20 text-pink-300 border border-pink-500/30"
                      : "bg-purple-500/20 text-purple-300 border border-purple-500/30"
                  }`}
                >
                  {isUnderAlteration
                    ? "Alteração Solicitada"
                    : isClaimedByMe
                    ? "Em Andamento"
                    : "Aguardando Designer"}
                </span>
              </div>

              <h3 className="mt-2 text-base font-bold text-white">{item.teamName}</h3>
              <p className="text-xs text-slate-400">
                Cliente: <strong className="text-slate-300">{item.customer?.companyName}</strong> ({item.customer?.contactName} - {item.customer?.phone})
              </p>

              {item.designer && (
                <div className="mt-2 flex items-center gap-2 rounded-lg bg-pink-500/10 border border-pink-500/20 px-2.5 py-1.5">
                  <UserAvatar name={item.designer.name} avatarUrl={item.designer.avatarUrl} size="xs" />
                  <div className="min-w-0 leading-tight">
                    <span className="block text-[9px] uppercase tracking-wider text-slate-400 font-semibold">
                      Designer responsável
                    </span>
                    <span className="block text-xs font-bold text-pink-300 truncate">
                      {item.designer.name}
                    </span>
                  </div>
                </div>
              )}

              {/* Modelagens Negociadas (Pré-Venda Simplificada) OU Itens legados */}
              {modelReqs.length > 0 ? (
                <div className="mt-2.5 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] space-y-1.5">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-1">
                    <strong className="text-slate-400 uppercase tracking-wider text-[10px]">
                      Modelagens Negociadas ({modelReqs.length})
                    </strong>
                    <span className="font-mono font-bold text-emerald-300">
                      Total: {item.totalQuantity} pcs
                    </span>
                  </div>
                  {modelReqs.map((mr: any, idx: number) => (
                    <div key={mr.id || idx} className="flex items-center justify-between gap-2 text-slate-200">
                      <span className="truncate">
                        M{idx + 1}:{" "}
                        <strong className="text-sky-300">
                          {mr.isCustomModel && mr.customModelName ? mr.customModelName : mr.productModel}
                        </strong>
                      </span>
                      <span className="font-mono font-bold text-white shrink-0">
                        {mr.negotiatedQuantity} pcs
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                item.items &&
                item.items.length > 0 &&
                (() => {
                  const designModels = groupItemsForDisplay(item.items);
                  return (
                    <div className="mt-2.5 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px] space-y-2">
                      <div className="flex items-center justify-between border-b border-slate-800/80 pb-1">
                        <strong className="text-slate-400 uppercase tracking-wider text-[10px]">
                          Modelagens do Pedido ({designModels.length})
                        </strong>
                        <span className="font-mono font-bold text-slate-200">
                          Total: {item.totalQuantity} pcs
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {designModels.map((group) => (
                          <div
                            key={group.key}
                            className="rounded-md bg-slate-900/90 border border-slate-800/80 p-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sky-300 font-semibold">
                                M{group.index}:{" "}
                                {group.isCustomModel ? `Outros: ${group.modelName}` : group.modelName}
                              </span>
                              <span className="font-mono font-bold text-emerald-300 shrink-0">
                                {group.totalQuantity} pcs
                              </span>
                            </div>
                            <div className="text-slate-300 flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>
                                <strong className="text-slate-400">Tecido: </strong>
                                {group.fabricName}
                              </span>
                              <span>
                                <strong className="text-slate-400">Gola: </strong>
                                {group.collarName}
                              </span>
                            </div>
                            {group.sizeSummary.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {group.sizeSummary.map((sz, idx) => (
                                  <span
                                    key={`${sz.gender}-${sz.size}-${idx}`}
                                    className="rounded bg-slate-950 border border-slate-800 px-1.5 text-[10px] text-slate-300 font-mono"
                                  >
                                    {(GENDER_LABELS[sz.gender] || sz.gender).slice(0, 4)} {sz.size}:{" "}
                                    <strong className="text-white">{sz.quantity}</strong>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()
              )}

              {/* Briefing */}
              <div className="mt-2.5 p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 text-xs">
                <p className="text-slate-300 line-clamp-3">
                  <strong className="text-slate-400">Briefing: </strong>
                  {item.designBrief?.briefingText || item.observations || "Sem briefing detalhado."}
                </p>
              </div>

              {/* Artes já cadastradas na ficha */}
              {arts.length > 0 && (
                <div className="mt-2.5 p-2.5 rounded-xl bg-purple-950/20 border border-purple-700/40 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-purple-300 uppercase tracking-wider text-[10px]">
                      Artes na Ficha ({arts.length})
                    </span>
                    {approvedArtsCount > 0 && (
                      <span className="rounded bg-emerald-500/20 border border-emerald-500/40 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        {approvedArtsCount} aprovada(s) ✓
                      </span>
                    )}
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                    {arts.map((art: any) => (
                      <div
                        key={art.id}
                        className="flex items-center justify-between gap-2 rounded bg-slate-950/80 border border-slate-800 px-2 py-1"
                      >
                        <span className="truncate text-slate-200">
                          <strong className="text-purple-300 font-mono">{art.code}</strong> · {art.name} (v{art.currentVersionNumber})
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase shrink-0 ${
                            art.status === "APPROVED"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : art.status === "REVISION_REQUESTED"
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-cyan-500/20 text-cyan-300"
                          }`}
                        >
                          {art.status === "APPROVED"
                            ? "Aprovada"
                            : art.status === "REVISION_REQUESTED"
                            ? "Ajuste"
                            : "Enviada"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Referências com download direto */}
              {item.attachments && item.attachments.length > 0 && (
                <div className="mt-2.5 space-y-1">
                  <span className="text-[11px] font-semibold text-slate-400 block">
                    Referências da Pré-Venda ({item.attachments.length}):
                  </span>
                  <div className="space-y-1 max-h-24 overflow-y-auto">
                    {item.attachments.map((att: any) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between p-1.5 rounded bg-slate-950 border border-slate-800 text-[11px]"
                      >
                        <span className="text-slate-300 truncate max-w-[175px]" title={att.originalName || att.fileName}>
                          {att.originalName || att.fileName}
                        </span>
                        <button
                          type="button"
                          onClick={() => api.downloadFile(att.fileUrl, att.originalName || att.fileName)}
                          className="flex items-center gap-1 text-sky-400 hover:text-sky-300 font-semibold px-2 py-0.5 rounded bg-sky-950/80 border border-sky-800"
                        >
                          <Download className="h-3 w-3" /> Baixar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Alterações Solicitadas pelo Cliente */}
              {isUnderAlteration && (
                <div className="mt-2.5 p-2.5 rounded-xl bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-rose-400">
                    <AlertCircle className="h-3.5 w-3.5" />
                    <span>
                      {revisionArts.length > 0
                        ? `Ajuste solicitado em ${revisionArts.length} arte(s)`
                        : "Alteração solicitada pelo cliente"}
                    </span>
                  </div>
                  {revisionArts.length > 0 ? (
                    <ul className="space-y-0.5 text-[11px] text-slate-200">
                      {revisionArts.map((ra: any) => (
                        <li key={ra.id}>
                          <strong>{ra.code}:</strong> {ra.revisionNotes || item.artworkApprovalNotes}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-slate-200 text-[11px] whitespace-pre-wrap">
                      {item.artworkApprovalNotes || "Cliente solicitou ajustes nesta versão."}
                    </p>
                  )}
                </div>
              )}

              {/* Ações */}
              <div className="mt-auto pt-4 border-t border-slate-800/80 flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSheetQuotationId(item.id);
                      setIsSheetModalOpen(true);
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 py-2 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition border border-slate-700"
                  >
                    <Eye className="h-3.5 w-3.5 text-sky-400" />
                    Ver Ficha
                  </button>

                  {item.status === "SOLICITACAO_ARTE" ? (
                    <button
                      onClick={() => handleClaim(item.id)}
                      data-testid={`btn-claim-design-${item.quotationNumber}`}
                      className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-purple-600 py-2 px-3 text-xs font-semibold text-white hover:bg-purple-500 transition shadow-lg shadow-purple-600/30"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      Assumir Criação
                    </button>
                  ) : (
                    <button
                      onClick={() => openMultiArtworkModal(item)}
                      data-testid={`btn-manage-artworks-${item.quotationNumber}`}
                      className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-2 px-3 text-xs font-semibold text-white transition shadow-lg ${
                        isUnderAlteration
                          ? "bg-rose-600 hover:bg-rose-500 shadow-rose-600/30"
                          : "bg-pink-600 hover:bg-pink-500 shadow-pink-600/30"
                      }`}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {arts.length > 0 ? `Artes (${arts.length}) / Enviar` : "Cadastrar Artes"}
                    </button>
                  )}
                </div>

                {arts.length > 0 && item.status !== "SOLICITACAO_ARTE" && (
                  <button
                    type="button"
                    onClick={() => handleSubmitAllForApproval(item)}
                    disabled={isSendingAll}
                    data-testid={`btn-send-arts-approval-${item.quotationNumber}`}
                    className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2 px-3 text-xs font-bold text-white transition shadow-md shadow-emerald-600/25 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Enviar {arts.length} Arte(s) para Aprovação do Cliente
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {queue.length === 0 && (
          <div className="col-span-full py-16 text-center rounded-2xl bg-slate-900 border border-slate-800">
            <Palette className="h-10 w-10 text-slate-600 mx-auto mb-2" />
            <h4 className="text-sm font-semibold text-slate-300">Fila de design limpa!</h4>
            <p className="text-xs text-slate-500 mt-1">Nenhuma solicitação de arte pendente no momento.</p>
          </div>
        )}
      </div>

      {/* MODAL MULTI-ARTE: CADASTRAR VÁRIAS ARTES, MÚLTIPLOS ARQUIVOS COM PROGRESSO POR ARQUIVO E RETRY */}
      {isArtworkModalOpen && selectedQuotation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-5 backdrop-blur-sm"
          data-testid="designer-multi-artwork-modal"
        >
          <div className="pcp-modal-shell w-full max-w-5xl flex flex-col rounded-2xl bg-slate-900 border border-pink-500/40 shadow-2xl overflow-hidden">
            {/* Topo */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 sm:px-5 py-3.5 shrink-0">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-pink-500/20 text-pink-300 border border-pink-500/40">
                  <Palette className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm sm:text-base font-bold text-white leading-snug break-words">
                    Artes da Ficha — {selectedQuotation.quotationNumber} ({selectedQuotation.teamName})
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Envie várias prévias (PNG, JPG) e arquivos de produção (PDF, CDR, PSD, AI) juntos por arte (Frente, Costas, Detalhes). Histórico de versões e download individual preservados.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fechar janela Artes da Ficha"
                title="Fechar"
                onClick={() => setIsArtworkModalOpen(false)}
                className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="pcp-modal-body flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              {/* LISTA DE ARTES JÁ CADASTRADAS NA FICHA */}
              {(selectedQuotation.artworks || []).length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-purple-300">
                      Artes Cadastradas nesta Ficha ({selectedQuotation.artworks.length})
                    </h4>
                    <button
                      type="button"
                      onClick={() => handleSubmitAllForApproval(selectedQuotation)}
                      disabled={isSendingAll}
                      data-testid="btn-modal-submit-all-for-approval"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-md transition disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {isSendingAll ? "Enviando..." : `Enviar Todas (${selectedQuotation.artworks.length}) para Aprovação`}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {selectedQuotation.artworks.map((art: any) => {
                      const latestVer = art.versions?.[0];
                      const files = latestVer?.files || [];
                      const firstPreview = files.find(
                        (f: any) => f.fileRole === "PREVIEW" || IMAGE_EXTS.has((f.fileExtension || "").toUpperCase())
                      );
                      return (
                        <div
                          key={art.id}
                          className={`rounded-xl border p-3 space-y-2 ${
                            art.status === "APPROVED"
                              ? "border-emerald-700/60 bg-emerald-950/15"
                              : art.status === "REVISION_REQUESTED"
                              ? "border-rose-600/60 bg-rose-950/20"
                              : "border-slate-800 bg-slate-950/70"
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            {firstPreview ? (
                              <img
                                src={api.getAuthenticatedFileUrl(firstPreview.fileUrl)}
                                alt={art.name}
                                className="h-16 w-16 rounded-lg object-contain bg-slate-900 border border-slate-700 shrink-0"
                              />
                            ) : (
                              <div className="h-16 w-16 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                                <FileText className="h-6 w-6 text-slate-600" />
                              </div>
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-xs font-bold text-purple-300">
                                  {art.code} · v{art.currentVersionNumber}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                    art.status === "APPROVED"
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : art.status === "REVISION_REQUESTED"
                                      ? "bg-rose-500/20 text-rose-300"
                                      : "bg-cyan-500/20 text-cyan-300"
                                  }`}
                                >
                                  {art.status === "APPROVED"
                                    ? `Aprovada v${art.approvedVersionNumber || 1}`
                                    : art.status === "REVISION_REQUESTED"
                                    ? "Ajuste Solicitado"
                                    : "Submetida"}
                                </span>
                              </div>
                              <p className="text-xs font-bold text-white truncate">{art.name}</p>
                              {art.revisionNotes && (
                                <p className="text-[11px] text-rose-300 mt-0.5">
                                  <strong>Ajuste:</strong> {art.revisionNotes}
                                </p>
                              )}
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {files.map((f: any) => (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => api.downloadFile(f.fileUrl, f.originalName || f.fileName)}
                                    className="inline-flex items-center gap-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 px-1.5 py-0.5 text-[10px] text-sky-300"
                                    title={`Baixar ${f.originalName || f.fileName}`}
                                  >
                                    <Download className="h-2.5 w-2.5" />
                                    {f.viewLabel || f.fileExtension}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-2 border-t border-slate-800/70 text-[11px]">
                            <span className="text-slate-400">
                              {art.versions?.length || 1} versão(ões) · {files.length} arquivo(s) na v{art.currentVersionNumber}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingArtworkForNewVersion(art);
                                  setArtCode(art.code);
                                  setArtName(art.name);
                                  setArtColorHint(art.colorHint || "");
                                  setChangeNotes("");
                                  setUploadQueue([]);
                                  setFormError("");
                                  setFormSuccess("");
                                }}
                                className="inline-flex items-center gap-1 rounded bg-pink-600/20 hover:bg-pink-600 text-pink-300 hover:text-white border border-pink-500/40 px-2 py-0.5 font-semibold transition"
                              >
                                <Plus className="h-3 w-3" /> Nova Versão (v{(art.currentVersionNumber || 1) + 1})
                              </button>
                              {art.status !== "APPROVED" && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteArtwork(selectedQuotation.id, art)}
                                  className="rounded bg-slate-800 hover:bg-rose-600/30 p-1 text-slate-400 hover:text-rose-300"
                                  title="Remover arte"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* FORMULÁRIO PARA CADASTRAR NOVA ARTE OU NOVA VERSÃO */}
              <div className="rounded-xl border border-slate-700/80 bg-slate-950/80 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Plus className="h-4 w-4 text-pink-400" />
                    <h4 className="text-sm font-bold text-white">
                      {editingArtworkForNewVersion
                        ? `Enviar Nova Versão (v${(editingArtworkForNewVersion.currentVersionNumber || 1) + 1}) — ${editingArtworkForNewVersion.code} (${editingArtworkForNewVersion.name})`
                        : "Cadastrar Nova Arte na Ficha"}
                    </h4>
                  </div>
                  {editingArtworkForNewVersion && (
                    <button
                      type="button"
                      onClick={() => resetNewArtForm(selectedQuotation)}
                      className="text-xs font-semibold text-sky-400 hover:text-sky-300"
                    >
                      + Voltar para Nova Arte
                    </button>
                  )}
                </div>

                {formError && (
                  <div className="rounded-lg bg-rose-500/15 border border-rose-500/40 p-3 text-xs text-rose-200 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    <span>{formError}</span>
                  </div>
                )}

                {formSuccess && (
                  <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 p-3 text-xs text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>{formSuccess}</span>
                  </div>
                )}

                {!editingArtworkForNewVersion && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-3">
                      <label className="text-xs text-slate-300 font-medium block mb-1">Código da Arte *</label>
                      <input
                        type="text"
                        data-testid="input-art-code"
                        value={artCode}
                        onChange={(e) => setArtCode(e.target.value)}
                        placeholder="Ex: Arte 01"
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white font-mono focus:border-pink-500 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label className="text-xs text-slate-300 font-medium block mb-1">
                        Nome / Identificação da Arte *
                      </label>
                      <input
                        type="text"
                        data-testid="input-art-name"
                        value={artName}
                        onChange={(e) => setArtName(e.target.value)}
                        placeholder="Ex: Arte 01 — Azul-marinho Frente e Costas"
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-pink-500 focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="text-xs text-slate-300 font-medium block mb-1">Cor Referência</label>
                      <input
                        type="text"
                        data-testid="input-art-color"
                        value={artColorHint}
                        onChange={(e) => setArtColorHint(e.target.value)}
                        placeholder="Ex: Azul-marinho"
                        className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-pink-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {/* UPLOAD MÚLTIPLO COM PROGRESSO INDIVIDUAL POR ARQUIVO E RETRY SELETIVO */}
                <div className="rounded-xl border border-dashed border-pink-500/40 bg-slate-900/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-pink-300 block">
                        Prévias e Arquivos de Produção desta Arte (Frente, Costas, Detalhes juntos)
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Selecione vários arquivos ao mesmo tempo: PNG, JPG, PDF, CDR, PSD, AI (até 3GB/arquivo).
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {failedUploadsCount > 0 && (
                        <button
                          type="button"
                          onClick={handleRetryOnlyFailed}
                          data-testid="btn-retry-failed-art-uploads"
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-bold text-white transition"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Repetir {failedUploadsCount} falha(s)
                        </button>
                      )}
                      <label className="inline-flex items-center gap-1.5 rounded-lg bg-pink-600 hover:bg-pink-500 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer transition shadow-md">
                        <UploadCloud className="h-4 w-4" />
                        Selecionar Múltiplos Arquivos
                        <input
                          ref={filePickerRef}
                          type="file"
                          multiple
                          accept=".png,.jpg,.jpeg,.webp,.pdf,.cdr,.psd,.ai,.eps"
                          onChange={handleSelectFiles}
                          data-testid="input-art-multiple-files"
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Fila individual de arquivos com progresso */}
                  {uploadQueue.length > 0 && (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {uploadQueue.map((item) => (
                        <div
                          key={item.id}
                          data-testid={`art-upload-item-${item.originalName}`}
                          className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 space-y-1.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                                {item.ext}
                              </span>
                              <span className="text-slate-200 font-mono text-[11px] truncate max-w-[200px]" title={item.originalName}>
                                {item.originalName}
                              </span>
                              <span className="text-[10px] text-slate-500">({formatFileSize(item.size)})</span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={item.fileRole}
                                onChange={(e) =>
                                  setUploadQueue((prev) =>
                                    prev.map((x) =>
                                      x.id === item.id ? { ...x, fileRole: e.target.value as any } : x
                                    )
                                  )
                                }
                                className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] text-slate-200"
                              >
                                <option value="PREVIEW">Prévia Visual</option>
                                <option value="PRODUCTION">Arquivo Produção</option>
                                <option value="DETAIL">Detalhe / Complemento</option>
                              </select>

                              <input
                                type="text"
                                value={item.viewLabel}
                                onChange={(e) =>
                                  setUploadQueue((prev) =>
                                    prev.map((x) => (x.id === item.id ? { ...x, viewLabel: e.target.value } : x))
                                  )
                                }
                                placeholder="Frente / Costas / Vetor"
                                className="w-28 rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] text-white"
                              />

                              {item.status === "uploading" && (
                                <span className="text-[10px] font-mono font-bold text-sky-400">
                                  {item.progress}%
                                </span>
                              )}
                              {item.status === "success" && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                                  <CheckCircle className="h-3 w-3" /> 100%
                                </span>
                              )}
                              {item.status === "error" && (
                                <button
                                  type="button"
                                  onClick={() => handleRetrySingleFile(item.id)}
                                  className="rounded bg-rose-600 hover:bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white"
                                >
                                  Repetir
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setUploadQueue((prev) => prev.filter((x) => x.id !== item.id))}
                                className="text-slate-500 hover:text-rose-400"
                                title="Remover"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Barra de progresso por arquivo */}
                          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-200 ${
                                item.status === "error"
                                  ? "bg-rose-500"
                                  : item.status === "success"
                                  ? "bg-emerald-500"
                                  : "bg-pink-500"
                              }`}
                              style={{ width: `${item.status === "error" ? 100 : item.progress}%` }}
                            />
                          </div>

                          {item.status === "error" && item.error && (
                            <p className="text-[10px] text-rose-300">{item.error}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-medium block mb-1">
                    Notas desta Arte / Versão
                  </label>
                  <textarea
                    rows={2}
                    value={changeNotes}
                    onChange={(e) => setChangeNotes(e.target.value)}
                    placeholder="Ex: Frente com escudo bordado/sublimado e costas com faixa sublimada..."
                    className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-pink-500 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsArtworkModalOpen(false)}
                    className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 transition"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleSaveArtwork(false)}
                    data-testid="btn-save-art-keep-adding"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-pink-600 hover:bg-pink-500 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white shadow-md transition"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {isSubmitting
                      ? "Salvando..."
                      : editingArtworkForNewVersion
                      ? "Salvar Nova Versão"
                      : "Salvar Arte e Continuar Adicionando"}
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => handleSaveArtwork(true)}
                    data-testid="btn-save-art-and-submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white shadow-md transition"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Salvar e Enviar para Aprovação
                  </button>
                </div>
              </div>
            </div>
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
        currentUser={currentUser || { id: "", name: "Designer", role: "DESIGNER", hasPin: true }}
      />
    </div>
  );
}
