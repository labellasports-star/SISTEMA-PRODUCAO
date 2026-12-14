import React, { useState, useEffect } from "react";
import {
  X,
  FileText,
  User,
  Calendar,
  Layers,
  Palette,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldCheck,
  Download,
  Eye,
  ExternalLink,
  Tag,
  Package,
  Sparkles,
  Info,
  RefreshCw,
  Image as ImageIcon,
  Printer,
  Edit,
  Trash2,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket } from "../services/socket.js";
import { User as CurrentUserType } from "../types.js";
import { OpPrintSheetModal } from "./OpPrintSheetModal.js";
import { QuotationEditModal } from "./QuotationEditModal.js";
import { ProductionGroupsModal } from "./ProductionGroupsModal.js";
import { UserAvatar } from "./UserAvatar.js";
import {
  formatCalendarDateBR,
  serializeCalendarDateInput,
  toCalendarDateInputValue,
} from "../utils/dateUtils.js";
import {
  GENDER_LABELS,
  formatCurrencyBR,
  groupItemsForDisplay,
} from "../utils/quotationModels.js";
import {
  resolveMovementDetails,
  formatMovementHeadline,
} from "../utils/movementDetails.js";

interface UniversalOrderSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  opId?: string;
  batchId?: string;
  quotationId?: string;
  currentUser?: any;
  initialAction?: "view" | "edit" | "delete" | null;
  onOrderUpdated?: () => void;
  onOrderDeleted?: (deletedOpId: string) => void;
}

export function UniversalOrderSheetModal({
  isOpen,
  onClose,
  opId,
  batchId,
  quotationId,
  currentUser,
  initialAction = null,
  onOrderUpdated,
  onOrderDeleted,
}: UniversalOrderSheetModalProps) {
  const [activeTab, setActiveTab] = useState<"OVERVIEW" | "ITEMS" | "ARTWORK" | "BATCHES">("OVERVIEW");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<any | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printBatchId, setPrintBatchId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Ações exclusivas de Administrador: Editar OP em qualquer setor + Exclusão Permanente
  const [isAdminEditModalOpen, setIsAdminEditModalOpen] = useState(false);
  const [isAdminGroupsModalOpen, setIsAdminGroupsModalOpen] = useState(false);
  const [isDirectOpEditModalOpen, setIsDirectOpEditModalOpen] = useState(false);
  const [directOpTitle, setDirectOpTitle] = useState("");
  const [directOpProductType, setDirectOpProductType] = useState("");
  const [directOpPriority, setDirectOpPriority] = useState<"BAIXA" | "NORMAL" | "ALTA" | "URGENTE">("NORMAL");
  const [directOpDeadline, setDirectOpDeadline] = useState("");
  const [directOpNotes, setDirectOpNotes] = useState("");
  const [directOpCustomerName, setDirectOpCustomerName] = useState("");
  const [directOpCustomerContact, setDirectOpCustomerContact] = useState("");
  const [directOpCustomerPhone, setDirectOpCustomerPhone] = useState("");
  const [directOpSubtotal, setDirectOpSubtotal] = useState("0");
  const [directOpDiscount, setDirectOpDiscount] = useState("0");
  const [directOpDeposit, setDirectOpDeposit] = useState("0");
  const [directOpDepositConfirmed, setDirectOpDepositConfirmed] = useState(false);
  const [directOpRemainingPaid, setDirectOpRemainingPaid] = useState(false);
  const [directOpBatchQtyMap, setDirectOpBatchQtyMap] = useState<Record<string, number>>({});
  const [directOpError, setDirectOpError] = useState("");
  const [isSavingDirectOp, setIsSavingDirectOp] = useState(false);

  const [isDeleteOpModalOpen, setIsDeleteOpModalOpen] = useState(false);
  const [deleteOpConfirmInput, setDeleteOpConfirmInput] = useState("");
  const [deleteOpReason, setDeleteOpReason] = useState("");
  const [deleteOpError, setDeleteOpError] = useState("");
  const [isDeletingOp, setIsDeletingOp] = useState(false);
  const [consumedInitialAction, setConsumedInitialAction] = useState(false);

  // Desmembramento de OP (com alocação explícita de modelagens/peças por sublote)
  const [isSubdivideModalOpen, setIsSubdivideModalOpen] = useState(false);
  const [numParts, setNumParts] = useState(2);
  const [partItemAllocations, setPartItemAllocations] = useState<Record<string, number[]>>({});
  const [subdividePin, setSubdividePin] = useState("");
  const [subdivideNotes, setSubdivideNotes] = useState("");
  const [subdivideError, setSubdivideError] = useState("");
  const [isSubdividing, setIsSubdividing] = useState(false);

  // Fracionamento parcial de um lote específico (quando a OP já está dividida em 2+ lotes)
  const [splitTargetBatch, setSplitTargetBatch] = useState<any | null>(null);
  const [splitSelectedQtyByItem, setSplitSelectedQtyByItem] = useState<Record<string, number>>({});
  const [splitLegacyQty, setSplitLegacyQty] = useState<number>(1);
  const [splitPin, setSplitPin] = useState("");
  const [splitNotes, setSplitNotes] = useState("");
  const [splitError, setSplitError] = useState("");
  const [isSplittingBatch, setIsSplittingBatch] = useState(false);

  const openSplitBatchModal = (batch: any) => {
    setSplitTargetBatch(batch);
    setSplitSelectedQtyByItem({});
    setSplitLegacyQty(Math.max(1, Math.floor(Number(batch.quantity || 2) / 2)));
    setSplitPin("");
    setSplitNotes("");
    setSplitError("");
  };

  const handleConfirmSplitSingleBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!splitTargetBatch) return;
    setSplitError("");

    const hasCompleteComp =
      splitTargetBatch.compositionStatus === "COMPLETE" &&
      Array.isArray(splitTargetBatch.compositionAllocations) &&
      splitTargetBatch.compositionAllocations.length > 0;

    const allocations = hasCompleteComp
      ? Object.entries(splitSelectedQtyByItem)
          .filter(([, q]) => Number(q) > 0)
          .map(([quotationItemId, quantity]) => ({ quotationItemId, quantity: Number(quantity) }))
      : undefined;

    const effectiveSplitQty = hasCompleteComp
      ? (allocations || []).reduce((acc, a) => acc + a.quantity, 0)
      : Number(splitLegacyQty);

    if (effectiveSplitQty < 1 || effectiveSplitQty >= Number(splitTargetBatch.quantity || 0)) {
      setSplitError(
        hasCompleteComp
          ? `Selecione entre 1 e ${Number(splitTargetBatch.quantity) - 1} peça(s) deste lote para mover ao novo sublote.`
          : `Informe uma quantidade entre 1 e ${Number(splitTargetBatch.quantity) - 1} peças.`
      );
      return;
    }

    if (splitPin && splitPin.trim().length > 0 && splitPin.trim().length < 4) {
      setSplitError("O PIN deve conter entre 4 e 8 dígitos.");
      return;
    }

    setIsSplittingBatch(true);
    try {
      await api.splitProductionBatch(splitTargetBatch.id, {
        splitQuantity: effectiveSplitQty,
        pin: splitPin.trim() || undefined,
        notes: splitNotes.trim() || undefined,
        allocations,
      });
      const currentOpId = opId || sheet?.orderId || sheet?.productionOrder?.id;
      if (currentOpId) {
        const refreshed = await api.getUniversalSheetByOrder(currentOpId);
        setSheet(refreshed);
      }
      setSplitTargetBatch(null);
    } catch (err: any) {
      setSplitError(err.message || "Erro ao fracionar lote.");
    } finally {
      setIsSplittingBatch(false);
    }
  };

  const buildInitialItemAllocations = (sheetItems: any[], partsCount: number): Record<string, number[]> => {
    const map: Record<string, number[]> = {};
    // Distribuição inicial determinística e editável: todas as peças começam no sublote 1/N
    // exceto quando há 2+ itens, dividindo metade para facilitar edição imediata (usuário ajusta exatamente como quiser)
    const total = sheetItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    const targetPerPart = Math.max(1, Math.floor(total / partsCount));
    const currentSums = Array(partsCount).fill(0);

    for (const it of sheetItems) {
      const qty = Number(it.quantity || 0);
      const arr = Array(partsCount).fill(0);
      if (qty === 1) {
        let bestIdx = 0;
        for (let i = 0; i < partsCount; i++) {
          if (currentSums[i] < targetPerPart) {
            bestIdx = i;
            break;
          }
          if (currentSums[i] < currentSums[bestIdx]) bestIdx = i;
        }
        arr[bestIdx] = 1;
        currentSums[bestIdx] += 1;
      } else {
        let rem = qty;
        for (let i = 0; i < partsCount && rem > 0; i++) {
          const room = Math.max(0, targetPerPart - currentSums[i]);
          const take = i === partsCount - 1 ? rem : Math.min(rem, room > 0 ? room : Math.ceil(rem / (partsCount - i)));
          arr[i] = take;
          currentSums[i] += take;
          rem -= take;
        }
        if (rem > 0) {
          arr[partsCount - 1] += rem;
          currentSums[partsCount - 1] += rem;
        }
      }
      map[String(it.id)] = arr;
    }
    return map;
  };

  const openSubdivideModal = () => {
    const sheetItems = sheet?.items || sheet?.quotation?.items || [];
    const parts = 2;
    setNumParts(parts);
    setPartItemAllocations(buildInitialItemAllocations(sheetItems, parts));
    setSubdividePin("");
    setSubdivideNotes("");
    setSubdivideError("");
    setIsSubdivideModalOpen(true);
  };

  const handleNumPartsChange = (n: number) => {
    const sheetItems = sheet?.items || sheet?.quotation?.items || [];
    setNumParts(n);
    setPartItemAllocations(buildInitialItemAllocations(sheetItems, n));
  };

  const computePartTotals = (sheetItems: any[], allocMap: Record<string, number[]>, partsCount: number) => {
    const totals = Array(partsCount).fill(0);
    for (const it of sheetItems) {
      const row = allocMap[String(it.id)] || Array(partsCount).fill(0);
      for (let i = 0; i < partsCount; i++) {
        totals[i] += Number(row[i] || 0);
      }
    }
    return totals;
  };

  const handleConfirmSubdivision = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubdivideError("");
    const sheetItems = sheet?.items || sheet?.quotation?.items || [];
    const total = sheet?.totalQuantityOrdered || 0;
    const totalsByPart = computePartTotals(sheetItems, partItemAllocations, numParts);
    const currentSum = totalsByPart.reduce((a, b) => a + b, 0);

    for (const it of sheetItems) {
      const row = partItemAllocations[String(it.id)] || [];
      const rowSum = row.reduce((a, b) => a + Number(b || 0), 0);
      if (rowSum !== Number(it.quantity || 0)) {
        const label = [it.productModel, it.size, it.customName, it.customNumber].filter(Boolean).join(" · ");
        setSubdivideError(`O item "${label}" deve ter exatamente ${it.quantity} peça(s) alocada(s) (atual: ${rowSum}).`);
        return;
      }
    }

    if (totalsByPart.some((q) => q < 1)) {
      setSubdivideError("Cada sublote precisa receber pelo menos 1 peça.");
      return;
    }

    if (currentSum !== total) {
      setSubdivideError(`A soma das quantidades (${currentSum} pcs) deve ser igual a ${total} pcs.`);
      return;
    }
    if (!subdividePin || subdividePin.length < 4) {
      setSubdivideError("PIN de assinatura é obrigatório (mínimo 4 dígitos).");
      return;
    }
    const currentOpId = opId || sheet?.orderId || sheet?.productionOrder?.id || sheet?.opId || sheet?.id;
    if (!currentOpId) {
      setSubdivideError("ID da OP não localizado.");
      return;
    }

    const subdivisionsPayload = Array.from({ length: numParts }, (_, partIdx) => {
      const allocations: Array<{ quotationItemId: string; quantity: number }> = [];
      for (const it of sheetItems) {
        const q = Number((partItemAllocations[String(it.id)] || [])[partIdx] || 0);
        if (q > 0) {
          allocations.push({ quotationItemId: String(it.id), quantity: q });
        }
      }
      return {
        quantity: totalsByPart[partIdx],
        notes: `Sublote ${partIdx + 1}/${numParts}`,
        allocations: allocations.length > 0 ? allocations : undefined,
      };
    });

    setIsSubdividing(true);
    try {
      await api.subdivideOrder(currentOpId, {
        subdivisions: subdivisionsPayload,
        pin: subdividePin,
        notes: subdivideNotes || undefined,
      });

      const refreshed = await api.getUniversalSheetByOrder(currentOpId);
      setSheet(refreshed);
      setIsSubdivideModalOpen(false);
    } catch (err: any) {
      setSubdivideError(err.message || "Erro ao desmembrar OP.");
    } finally {
      setIsSubdividing(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    const loadSheet = async (silent = false) => {
      if (!silent) setLoading(true);
      setError("");
      try {
        let data: any = null;
        if (opId) {
          data = await api.getUniversalSheetByOrder(opId);
        } else if (batchId) {
          data = await api.getUniversalSheetByBatch(batchId);
        } else if (quotationId) {
          data = await api.getUniversalSheetByQuotation(quotationId);
        }
        setSheet(data);
      } catch (err: any) {
        if (!silent) {
          setError(err.message || "Não foi possível carregar a Ficha Universal do Pedido.");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    };

    loadSheet(false);

    const socket = getSocket();
    const handleBatchChange = () => {
      loadSheet(true);
    };
    socket.on("batch_split", handleBatchChange);
    socket.on("op_subdivided", handleBatchChange);
    socket.on("op_batches_renumbered", handleBatchChange);
    socket.on("batch_started", handleBatchChange);
    socket.on("batch_moved", handleBatchChange);
    socket.on("op_status_changed", handleBatchChange);
    socket.on("user_profile_updated", handleBatchChange);

    const handleOpDeleted = (payload: any) => {
      if (payload?.opId && (payload.opId === opId || payload.opId === sheet?.orderId)) {
        onClose();
      }
    };
    socket.on("op_deleted", handleOpDeleted);

    return () => {
      socket.off("batch_split", handleBatchChange);
      socket.off("op_subdivided", handleBatchChange);
      socket.off("op_batches_renumbered", handleBatchChange);
      socket.off("batch_started", handleBatchChange);
      socket.off("batch_moved", handleBatchChange);
      socket.off("op_status_changed", handleBatchChange);
      socket.off("user_profile_updated", handleBatchChange);
      socket.off("op_deleted", handleOpDeleted);
    };
  }, [isOpen, opId, batchId, quotationId, reloadTick]);

  // Reinicia estados dos submodais quando fechar ou mudar de OP
  useEffect(() => {
    if (!isOpen) {
      setIsAdminEditModalOpen(false);
      setIsAdminGroupsModalOpen(false);
      setIsDirectOpEditModalOpen(false);
      setIsDeleteOpModalOpen(false);
      setDeleteOpConfirmInput("");
      setDeleteOpReason("");
      setDeleteOpError("");
      setConsumedInitialAction(false);
    }
  }, [isOpen, opId, batchId, quotationId]);

  // Executa ação inicial solicitada por painéis externos (ex.: botão Editar ou Excluir no Rastreamento/Dashboard)
  useEffect(() => {
    if (!isOpen || loading || !sheet || consumedInitialAction || currentUser?.role !== "ADMIN") {
      return;
    }
    const targetOpId = sheet?.orderId || sheet?.productionOrder?.id || opId;
    if (!targetOpId) return;

    if (initialAction === "edit") {
      setConsumedInitialAction(true);
      const qId = sheet?.quotationId || sheet?.quotation?.id || quotationId;
      if (qId) {
        setIsAdminEditModalOpen(true);
      } else {
        setDirectOpTitle(sheet?.title || "");
        setDirectOpProductType(sheet?.productType || "");
        setDirectOpPriority((sheet?.priority as any) || "NORMAL");
        setDirectOpDeadline(
          sheet?.promisedDeliveryDate ? String(sheet.promisedDeliveryDate).substring(0, 10) : ""
        );
        setDirectOpNotes(sheet?.technicalNotes || "");
        setDirectOpError("");
        setIsDirectOpEditModalOpen(true);
      }
    } else if (initialAction === "delete") {
      setConsumedInitialAction(true);
      setDeleteOpConfirmInput("");
      setDeleteOpReason("");
      setDeleteOpError("");
      setIsDeleteOpModalOpen(true);
    }
  }, [isOpen, loading, sheet, initialAction, consumedInitialAction, currentUser?.role, opId, quotationId]);

  if (!isOpen) return null;

  const isOperator = currentUser?.role === "OPERADOR";
  const isAdmin = currentUser?.role === "ADMIN";
  const formatFileSize = (bytes?: number): string => {
    if (!bytes || bytes === 0) return "";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  };
  const items = sheet?.items || sheet?.quotation?.items || [];
  const references = sheet?.references || [];
  const artwork = sheet?.artwork || {};
  const approvedArtwork = artwork.approvedVersion;
  const versions = artwork.allVersions || [];
  const multiArtworks: any[] = sheet?.artworks || [];
  const printModelSections: any[] = sheet?.printSheet?.modelSections || [];
  const hasStructuredGroups = Boolean(sheet?.printSheet?.hasStructuredGroups && printModelSections.length > 0);
  const legacyLinkAudit = sheet?.legacyLinkAudit || sheet?.printSheet?.legacyLinkAudit || null;
  const batches = sheet?.batches || [];
  const resolvedOpId = sheet?.orderId || sheet?.productionOrder?.id || opId || undefined;
  const resolvedQuotationId = sheet?.quotationId || sheet?.quotation?.id || quotationId || undefined;
  const canPrintOp = Boolean(sheet?.canPrint && (resolvedOpId || resolvedQuotationId));
  const printDocStatus: string = sheet?.printDocumentStatus || (sheet?.isSacReviewed ? "PEDIDO APROVADO" : "ORÇAMENTO");

  const handleOpenAdminEditOp = () => {
    if (!isAdmin || !resolvedOpId) return;
    if (resolvedQuotationId) {
      setIsAdminEditModalOpen(true);
    } else {
      setDirectOpTitle(sheet?.title || "");
      setDirectOpProductType(sheet?.productType || "");
      setDirectOpPriority((sheet?.priority as any) || "NORMAL");
      setDirectOpDeadline(toCalendarDateInputValue(sheet?.promisedDeliveryDate));
      setDirectOpNotes(sheet?.technicalNotes || "");
      setDirectOpCustomerName(sheet?.customer?.companyName || "");
      setDirectOpCustomerContact(sheet?.customer?.contactName || "");
      setDirectOpCustomerPhone(sheet?.customer?.phone || "");
      setDirectOpSubtotal(String(sheet?.subtotalAmount ?? sheet?.finalValue ?? 0));
      setDirectOpDiscount(String(sheet?.discountAmount ?? 0));
      setDirectOpDeposit(String(sheet?.depositAmount ?? 0));
      setDirectOpDepositConfirmed(Boolean(sheet?.depositConfirmed));
      setDirectOpRemainingPaid(Boolean(sheet?.remainingPaid));
      const qtyMap: Record<string, number> = {};
      for (const b of batches) qtyMap[b.id] = b.quantity;
      setDirectOpBatchQtyMap(qtyMap);
      setDirectOpError("");
      setIsDirectOpEditModalOpen(true);
    }
  };

  const handleSaveDirectOp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedOpId) return;
    setDirectOpError("");
    setIsSavingDirectOp(true);
    try {
      const batchAdjustments = batches
        .filter((b: any) => directOpBatchQtyMap[b.id] !== undefined && Number(directOpBatchQtyMap[b.id]) !== b.quantity)
        .map((b: any) => ({
          batchId: b.id,
          quantity: Number(directOpBatchQtyMap[b.id]),
        }));
      await api.adminEditProductionOrder(resolvedOpId, {
        title: directOpTitle.trim(),
        productType: directOpProductType.trim() || undefined,
        priority: directOpPriority,
        promisedDeliveryDate: directOpDeadline ? serializeCalendarDateInput(directOpDeadline) : null,
        technicalNotes: directOpNotes,
        customer: {
          companyName: directOpCustomerName.trim() || undefined,
          contactName: directOpCustomerContact.trim() || undefined,
          phone: directOpCustomerPhone.trim() || undefined,
        },
        subtotalAmount: Number(directOpSubtotal || 0),
        discountAmount: Number(directOpDiscount || 0),
        depositAmount: Number(directOpDeposit || 0),
        confirmDeposit: directOpDepositConfirmed,
        confirmRemainingPayment: directOpRemainingPaid,
        batchAdjustments: batchAdjustments.length > 0 ? batchAdjustments : undefined,
      });
      setIsDirectOpEditModalOpen(false);
      setReloadTick((t) => t + 1);
      if (onOrderUpdated) onOrderUpdated();
    } catch (err: any) {
      setDirectOpError(err.message || "Erro ao salvar alterações da OP.");
    } finally {
      setIsSavingDirectOp(false);
    }
  };

  const handleOpenDeleteOpModal = () => {
    if (!isAdmin || !resolvedOpId) return;
    setDeleteOpConfirmInput("");
    setDeleteOpReason("");
    setDeleteOpError("");
    setIsDeleteOpModalOpen(true);
  };

  const expectedOpConfirmText = String(sheet?.opNumber || "").trim();
  const isDeleteOpConfirmed =
    expectedOpConfirmText.length > 0 &&
    deleteOpConfirmInput.trim().toLowerCase() === expectedOpConfirmText.toLowerCase();

  const handleConfirmDeleteOp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !resolvedOpId || !isDeleteOpConfirmed) return;
    setDeleteOpError("");
    setIsDeletingOp(true);
    try {
      await api.deleteProductionOrder(resolvedOpId, deleteOpReason.trim() || undefined);
      setIsDeleteOpModalOpen(false);
      if (onOrderDeleted) onOrderDeleted(resolvedOpId);
      onClose();
    } catch (err: any) {
      setDeleteOpError(err.message || "Erro ao excluir permanentemente a OP.");
    } finally {
      setIsDeletingOp(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm animate-fadeIn">
      <div className="pcp-modal-shell relative flex flex-col w-full max-w-4xl rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl text-slate-100 overflow-hidden">
        {/* CABEÇALHO */}
        <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-slate-800 bg-slate-950/70 px-3.5 sm:px-6 py-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400 border border-sky-500/30">
              <FileText className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-sm sm:text-base font-extrabold text-white">
                  {sheet?.opNumber || sheet?.quotationNumber || "Ficha do Pedido"}
                </span>
                {sheet?.status && (
                  <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300 border border-slate-700">
                    {sheet.status}
                  </span>
                )}
                {sheet?.priority && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                      sheet.priority === "URGENTE"
                        ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                        : "bg-slate-800 text-slate-400 border-slate-700"
                    }`}
                  >
                    {sheet.priority}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 truncate max-w-[280px] sm:max-w-md">
                {sheet?.title || sheet?.teamName || "Ordem de Produção Industrial"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            {isAdmin && resolvedOpId && (
              <>
                <button
                  type="button"
                  onClick={handleOpenAdminEditOp}
                  data-testid="btn-admin-edit-op-sheet"
                  className="flex items-center gap-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600 border border-amber-500/40 px-3 py-2 text-xs font-bold text-amber-300 hover:text-white transition"
                  title="Editar Ficha da OP em qualquer setor (Exclusivo Administrador)"
                >
                  <Edit className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Editar Ficha</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenDeleteOpModal}
                  data-testid="btn-admin-delete-op"
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600 border border-rose-500/40 px-3 py-2 text-xs font-bold text-rose-300 hover:text-white transition"
                  title="Excluir permanentemente esta OP (Exclusivo Administrador)"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Excluir OP</span>
                </button>
              </>
            )}

            {canPrintOp && (
              <button
                type="button"
                onClick={() => {
                  setPrintBatchId(batchId || sheet?.resolvedBatchId || null);
                  setIsPrintModalOpen(true);
                }}
                data-testid="btn-print-op-universal-sheet"
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 transition"
                title={`Imprimir ficha como ${printDocStatus} (A4 / PDF)`}
              >
                <Printer className="h-4 w-4" />
                <span className="hidden sm:inline">
                  {resolvedOpId ? "Imprimir Ficha da OP" : "Imprimir Orçamento"}
                </span>
                <span className="sm:hidden">Imprimir</span>
              </button>
            )}

            <button
              type="button"
              aria-label="Fechar ficha universal"
              onClick={onClose}
              className="shrink-0 flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700/70 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white transition"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* NAVEGAÇÃO DE ABAS RESPONSIVA */}
        <div className="flex items-center border-b border-slate-800 bg-slate-950/40 px-3 sm:px-6 overflow-x-auto scrollbar-none gap-1 sm:gap-2">
          <button
            onClick={() => setActiveTab("OVERVIEW")}
            className={`flex items-center gap-1.5 py-3 px-3 text-xs sm:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
              activeTab === "OVERVIEW"
                ? "border-sky-500 text-sky-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Info className="h-4 w-4" />
            Visão Geral
          </button>

          <button
            onClick={() => setActiveTab("ITEMS")}
            className={`flex items-center gap-1.5 py-3 px-3 text-xs sm:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
              activeTab === "ITEMS"
                ? "border-sky-500 text-sky-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Package className="h-4 w-4" />
            Grade & Produtos ({items.length})
          </button>

          <button
            onClick={() => setActiveTab("ARTWORK")}
            className={`flex items-center gap-1.5 py-3 px-3 text-xs sm:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
              activeTab === "ARTWORK"
                ? "border-sky-500 text-sky-400"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Palette className="h-4 w-4" />
            Referências & Artes ({references.length + (multiArtworks.length > 0 ? multiArtworks.length : versions.length)})
          </button>

          {batches.length > 0 && (
            <button
              onClick={() => setActiveTab("BATCHES")}
              className={`flex items-center gap-1.5 py-3 px-3 text-xs sm:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                activeTab === "BATCHES"
                  ? "border-sky-500 text-sky-400"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              <Layers className="h-4 w-4" />
              Lotes ({batches.length})
            </button>
          )}
        </div>

        {/* CORPO DA FICHA */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {loading && (
            <div className="flex flex-col items-center justify-center py-16 text-slate-400 gap-3">
              <RefreshCw className="h-8 w-8 animate-spin text-sky-400" />
              <p className="text-sm">Carregando dados da Ficha Universal...</p>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 p-4 text-xs text-rose-300">
              {error}
            </div>
          )}

          {!loading && sheet && (
            <>
              {/* ABA 1: VISÃO GERAL */}
              {activeTab === "OVERVIEW" && (
                <div className="space-y-6">
                  {/* Grid de Metadados Principais */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl bg-slate-950/60 p-3.5 border border-slate-800">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                        Cliente / Contato
                      </span>
                      <strong className="text-sm text-white font-semibold block truncate">
                        {sheet.customer?.companyName || "N/A"}
                      </strong>
                      <span className="text-xs text-slate-400 block">{sheet.customer?.contactName}</span>
                      {sheet.customer?.phone && (
                        <span className="text-[11px] text-sky-400 font-mono block mt-0.5">
                          {sheet.customer.phone}
                        </span>
                      )}
                    </div>

                    <div className="rounded-xl bg-slate-950/60 p-3.5 border border-slate-800">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                        Time / Equipe / Qtd
                      </span>
                      <strong className="text-sm text-white font-semibold block truncate">
                        {sheet.quotation?.teamName || sheet.title || "Equipe"}
                      </strong>
                      <strong className="text-lg text-sky-400 font-extrabold block">
                        {sheet.totalQuantityOrdered || sheet.totalQuantity || 0} pcs
                      </strong>
                    </div>

                    <div className="rounded-xl bg-slate-950/60 p-3.5 border border-slate-800">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                        Prazo de Entrega
                      </span>
                      <strong className="text-sm text-amber-300 font-semibold flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" />
                        {sheet.promisedDeliveryDate || sheet.desiredDeadline
                          ? formatCalendarDateBR(sheet.promisedDeliveryDate || sheet.desiredDeadline)
                          : "A definir"}
                      </strong>
                      <span className="text-[11px] text-slate-400">Contratado</span>
                    </div>

                    <div className="rounded-xl bg-slate-950/60 p-3.5 border border-slate-800 space-y-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Equipe Comercial / Design
                      </span>
                      <div className="flex items-center gap-1.5 text-xs text-slate-200">
                        {sheet.seller?.name && (
                          <UserAvatar
                            name={sheet.seller.name}
                            avatarUrl={sheet.seller.avatarUrl}
                            size="xs"
                          />
                        )}
                        <span className="truncate">
                          <strong>Vendedor:</strong> {sheet.seller?.name || "N/A"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-slate-300">
                        {sheet.designer?.name && (
                          <UserAvatar
                            name={sheet.designer.name}
                            avatarUrl={sheet.designer.avatarUrl}
                            size="xs"
                          />
                        )}
                        <span className="truncate">
                          <strong>Designer:</strong> {sheet.designer?.name || "Aguardando"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Responsáveis atuais dos lotes na fábrica */}
                  {batches.some((b: any) => b.assignedOperator) && (
                    <div
                      data-testid="sheet-current-owners"
                      className="rounded-xl bg-sky-500/10 border border-sky-500/25 p-3.5"
                    >
                      <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400 block mb-2">
                        Responsável Atual na Produção
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {batches
                          .filter((b: any) => b.assignedOperator)
                          .map((b: any) => (
                            <div
                              key={b.id}
                              data-testid={`sheet-batch-owner-${b.id}`}
                              className="inline-flex items-center gap-2 rounded-lg bg-slate-950/70 border border-slate-800 px-2.5 py-1.5"
                            >
                              <UserAvatar
                                name={b.assignedOperator.name}
                                avatarUrl={b.assignedOperator.avatarUrl}
                                size="sm"
                              />
                              <div className="leading-tight">
                                <span className="block text-xs font-bold text-white">
                                  {b.assignedOperator.name}
                                </span>
                                <span className="block text-[10px] text-slate-400 font-mono">
                                  {b.batchNumber} · {b.currentSector?.name || "Setor"}
                                </span>
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}

                  {/* Aviso explícito para ficha legada sem vínculo cor / arte / peça */}
                  {legacyLinkAudit?.hasUnlinkedItems && legacyLinkAudit?.warningMessage && (
                    <div
                      data-testid="universal-legacy-missing-links-warning"
                      className="rounded-xl bg-amber-500/15 border border-amber-500/50 p-3.5 flex items-start gap-3 text-amber-200 text-xs"
                    >
                      <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-amber-300 block mb-0.5">
                          Conferência Obrigatória — Ficha Legada sem Vínculo Cor / Arte / Peça
                        </strong>
                        <span>{legacyLinkAudit.warningMessage}</span>
                      </div>
                    </div>
                  )}

                  {/* Grupos de Produção Estruturados (Modelagem → Cor → Arte Aprovada) */}
                  {hasStructuredGroups && (
                    <div
                      data-testid="universal-structured-groups"
                      className="rounded-xl bg-slate-950/70 p-4 border border-sky-800/50 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5" />
                          Grupos de Produção (Modelagem → Cor → Arte Aprovada)
                        </h4>
                        <span className="text-xs font-mono font-bold text-emerald-300">
                          {printModelSections.length} modelagem(ns) · {sheet?.printSheet?.flatGroups?.length || 0} grupo(s)
                        </span>
                      </div>

                      <div className="space-y-3">
                        {printModelSections.map((sec: any) => (
                          <div key={sec.modelName} className="space-y-2">
                            <div className="flex items-center justify-between rounded-lg bg-slate-900 px-3 py-1.5 border border-slate-800 text-xs">
                              <strong className="text-white">
                                {sec.modelIndex}. {sec.modelName}
                              </strong>
                              <span className="font-mono font-bold text-sky-300">{sec.totalQuantity} pcs</span>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {(sec.groups || []).map((grp: any) => (
                                <div
                                  key={grp.id}
                                  className="rounded-lg border border-slate-800 bg-slate-900/75 p-3 space-y-2 text-xs"
                                >
                                  <div className="flex items-start gap-2.5">
                                    {grp.primaryPreviewUrl && (
                                      <img
                                        src={api.getAuthenticatedFileUrl(grp.primaryPreviewUrl)}
                                        alt={grp.artworkLabel}
                                        onClick={() => setSelectedImage(api.getAuthenticatedFileUrl(grp.primaryPreviewUrl))}
                                        className="h-14 w-14 rounded border border-slate-700 bg-slate-950 object-contain shrink-0 cursor-pointer"
                                      />
                                    )}
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center justify-between gap-1.5">
                                        <span className="rounded bg-sky-500/20 border border-sky-500/40 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                                          {grp.colorName}
                                        </span>
                                        <span className="font-mono font-bold text-emerald-400">
                                          {grp.totalQuantity} pcs
                                        </span>
                                      </div>
                                      <p className="mt-1 font-bold text-purple-300 truncate">{grp.artworkLabel}</p>
                                      <p className="text-[11px] text-slate-400">
                                        {[grp.fabricName, grp.collarName, grp.printPosition, grp.optionals]
                                          .filter(Boolean)
                                          .join(" · ")}
                                      </p>
                                    </div>
                                  </div>

                                  {grp.personalizations?.length > 0 && (
                                    <div className="pt-1.5 border-t border-slate-800 flex flex-wrap gap-1">
                                      {grp.personalizations.map((p: any, pIdx: number) => (
                                        <span
                                          key={p.id || pIdx}
                                          className="rounded bg-slate-950 border border-slate-800 px-2 py-0.5 text-[10px] font-mono text-slate-200"
                                        >
                                          {p.formattedLabel}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Especificações Técnicas de Todas as Modelagens e Opcionais (legado ou fallback) */}
                  {!hasStructuredGroups && items.length > 0 && (() => {
                    const sheetGroups = groupItemsForDisplay(items);
                    return (
                      <div className="rounded-xl bg-slate-950/70 p-4 border border-slate-800 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                            <Tag className="h-3.5 w-3.5" />
                            Especificações Técnicas das Modelagens ({sheetGroups.length})
                          </h4>
                          <span className="text-xs font-mono font-bold text-slate-200">
                            Total: {sheet.totalQuantityOrdered ?? sheet.totalQuantity ?? 0} pcs
                          </span>
                        </div>

                        <div className="space-y-3">
                          {sheetGroups.map((group) => (
                            <div
                              key={group.key}
                              data-testid={`universal-model-card-${group.index - 1}`}
                              className="rounded-lg bg-slate-900/90 border border-slate-800 p-3 space-y-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                                <div className="flex items-center gap-2">
                                  <span className="rounded bg-sky-500/20 border border-sky-500/40 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                                    Modelagem {group.index}
                                  </span>
                                  <strong className="text-white text-sm">
                                    {group.isCustomModel ? `Outros: ${group.modelName}` : group.modelName}
                                  </strong>
                                </div>
                                <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-xs font-bold text-emerald-300">
                                  {group.totalQuantity} pcs
                                  {!isOperator && group.subtotalAmount !== undefined
                                    ? ` · ${formatCurrencyBR(group.subtotalAmount)}`
                                    : ""}
                                </span>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                                  <span className="text-slate-400 block text-[11px] mb-0.5">Tecido Recomendado</span>
                                  <strong className="text-white">
                                    {group.isCustomFabric ? `Outros: ${group.fabricName}` : group.fabricName}
                                  </strong>
                                </div>
                                <div className="p-2 rounded bg-slate-950/70 border border-slate-800">
                                  <span className="text-slate-400 block text-[11px] mb-0.5">Tipo de Gola</span>
                                  <strong className="text-white">
                                    {group.isCustomCollar ? `Outros: ${group.collarName}` : group.collarName}
                                  </strong>
                                </div>
                              </div>

                              {group.optionalsList.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-slate-400 text-[11px]">Opcionais:</span>
                                  {group.optionalsList.map((c, idx) => (
                                    <span
                                      key={idx}
                                      className="px-2 py-0.5 rounded bg-sky-950 text-sky-300 border border-sky-800 font-medium text-[11px]"
                                    >
                                      {c}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>

                        {(sheet.productsSummary || sheet.quotation?.productsSummary) && (
                          <div className="text-xs text-slate-300 pt-1">
                            <strong className="text-slate-400">Produtos Solicitados: </strong>
                            <span>{sheet.productsSummary || sheet.quotation?.productsSummary}</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Alerta de Retrabalho se houver */}
                  {sheet.totalQuantityRework > 0 && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 flex items-center gap-3 text-rose-300 text-xs">
                      <AlertTriangle className="h-5 w-5 text-rose-400 shrink-0" />
                      <div>
                        <strong>Atenção Chão de Fábrica:</strong> Esta Ordem possui{" "}
                        <span className="font-bold underline">{sheet.totalQuantityRework} peça(s)</span> em fluxo de
                        retrabalho prioritário.
                      </div>
                    </div>
                  )}

                  {/* Resumo da Grade Rápida */}
                  {sheet.consolidatedSizeGrid && Object.keys(sheet.consolidatedSizeGrid).length > 0 && (
                    <div className="rounded-xl bg-slate-950/70 p-4 border border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2.5 flex items-center gap-1.5">
                        <Tag className="h-3.5 w-3.5 text-sky-400" />
                        Distribuição Consolidada de Tamanhos
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {Object.entries(sheet.consolidatedSizeGrid).map(([size, qty]) => (
                          <div
                            key={size}
                            className="rounded-lg bg-slate-800 px-3 py-1.5 border border-slate-700 text-center min-w-[50px]"
                          >
                            <span className="block text-[10px] font-bold text-slate-400">{size}</span>
                            <span className="block text-sm font-extrabold text-white">{qty as number}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Observações Técnicas e Briefing */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl bg-slate-950/60 p-4 border border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 text-indigo-400" />
                        Observações Técnicas de Produção
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {sheet.technicalNotes || sheet.observations || "Nenhuma observação técnica cadastrada."}
                      </p>
                    </div>

                    <div className="rounded-xl bg-slate-950/60 p-4 border border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-2 flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-pink-400" />
                        Briefing & Cores do Modelo
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {sheet.briefing?.briefingText || "Sem briefing detalhado."}
                      </p>
                      {sheet.briefing?.predominantColors && (
                        <p className="mt-2 text-xs text-slate-400">
                          <strong>Cores Predominantes:</strong> {sheet.briefing.predominantColors}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Observações & Registros por Setor (Pré-Diagramação, Diagramação, Impressão, Infesto, Calandra, etc.) */}
                  {(() => {
                    const sectorGuidelines = (sheet.productionGuidelines || []).filter(
                      (g: any) =>
                        g &&
                        typeof g.text === "string" &&
                        g.text.trim().length > 0 &&
                        g.source !== "Observações Técnicas da OP" &&
                        g.source !== "Observações Comerciais / Pré-Venda"
                    );
                    if (sectorGuidelines.length === 0) return null;
                    return (
                      <div
                        data-testid="overview-sector-observations"
                        className="rounded-xl bg-slate-950/60 p-4 border border-slate-800 space-y-2.5"
                      >
                        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                          <Info className="h-3.5 w-3.5 text-sky-400" />
                          Observações & Registros por Setor ({sectorGuidelines.length})
                        </h4>
                        <div className="space-y-2">
                          {sectorGuidelines.map((guide: any, gIdx: number) => (
                            <div
                              key={`${guide.source}-${gIdx}`}
                              className="rounded-lg bg-slate-900/70 border border-slate-800/80 px-3 py-2 space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                                <span className="font-bold uppercase tracking-wider text-sky-300">
                                  {guide.source}
                                </span>
                                <span className="text-slate-400 font-mono">
                                  {[
                                    guide.operatorName,
                                    guide.createdAt
                                      ? new Date(guide.createdAt).toLocaleString("pt-BR", {
                                          day: "2-digit",
                                          month: "2-digit",
                                          hour: "2-digit",
                                          minute: "2-digit",
                                        })
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                              </div>
                              <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                                {guide.text}
                              </p>
                              {Array.isArray(guide.metrics) && guide.metrics.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                  {guide.metrics.map((metric: any, metricIdx: number) => (
                                    <span
                                      key={`${metric.label}-${metricIdx}`}
                                      className="inline-flex items-center gap-1 rounded bg-slate-800/90 border border-slate-700/80 px-2 py-0.5 text-[10px] text-slate-300"
                                    >
                                      <span className="text-slate-400">{metric.label}:</span>
                                      <strong className="text-sky-300 font-semibold">{metric.value}</strong>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Informações Financeiras (Apenas VENDEDOR / GESTOR / ADMIN) */}
                  {!isOperator && (sheet.finalValue ?? sheet.quotation?.budgetAmount ?? sheet.budgetAmount) !== undefined && (() => {
                    const finalVal = Number(sheet.finalValue ?? sheet.quotation?.budgetAmount ?? sheet.budgetAmount ?? 0);
                    const discVal = Number(sheet.discountAmount ?? sheet.quotation?.discountAmount ?? 0);
                    const subVal = Number(sheet.subtotalAmount ?? (finalVal + discVal));
                    const depVal = Number(sheet.depositAmount ?? sheet.quotation?.depositAmount ?? 0);
                    const balVal = Number(sheet.remainingBalance ?? (sheet.remainingPaid ? 0 : Math.max(0, finalVal - (sheet.depositConfirmed ? depVal : 0))));
                    return (
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">
                          Informação Comercial e Pagamento (Restrita)
                        </span>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="flex items-baseline gap-2">
                            <span className="text-2xl font-black text-emerald-300">
                              {formatCurrencyBR(finalVal)}
                            </span>
                            <span className="text-xs text-slate-400">Valor Final do Pedido</span>
                          </div>
                          {discVal > 0 && (
                            <span className="text-xs text-slate-300">
                              Subtotal: {formatCurrencyBR(subVal)} · Desconto:{" "}
                              <strong className="text-rose-400">-{formatCurrencyBR(discVal)}</strong>
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-500/20 text-xs">
                          <span className="text-slate-200">
                            Entrada ({sheet.depositConfirmed ? "Recebida" : "Combinada"}):{" "}
                            <strong className="text-emerald-300">{formatCurrencyBR(depVal)}</strong>
                          </span>
                          <span className={sheet.remainingPaid ? "text-emerald-300 font-bold" : "text-amber-300 font-bold"}>
                            {sheet.remainingPaid
                              ? "Saldo Quitado na Retirada"
                              : `Saldo a pagar na retirada: ${formatCurrencyBR(balVal)}`}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* ABA 2: ITENS E GRADE DETALHADA AGRUPADA POR MODELAGEM */}
              {activeTab === "ITEMS" && (() => {
                const itemGroups = groupItemsForDisplay(items);
                return (
                  <div className="space-y-4">
                    {itemGroups.map((group) => (
                      <div
                        key={group.key}
                        className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 px-3.5 py-2.5 border-b border-slate-800 text-xs">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="rounded bg-sky-500/20 border border-sky-500/40 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                              Modelagem {group.index}
                            </span>
                            <strong className="text-white">
                              {group.isCustomModel ? `Outros: ${group.modelName}` : group.modelName}
                            </strong>
                            <span className="text-slate-400">
                              Tecido: <strong className="text-slate-200">{group.fabricName}</strong>
                            </span>
                            <span className="text-slate-400">
                              Gola: <strong className="text-slate-200">{group.collarName}</strong>
                            </span>
                            {group.optionals && (
                              <span className="text-amber-300 font-medium">{group.optionals}</span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-emerald-400 shrink-0">
                            Subtotal: {group.totalQuantity} pcs
                            {!isOperator && group.subtotalAmount !== undefined
                              ? ` · ${formatCurrencyBR(group.subtotalAmount)}`
                              : ""}
                          </span>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-950/70 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                              <tr>
                                <th className="py-2.5 px-3">Gênero</th>
                                <th className="py-2.5 px-3 text-center">Tamanho</th>
                                <th className="py-2.5 px-3 text-center">Qtd</th>
                                <th className="py-2.5 px-3">Nome Personalizado</th>
                                <th className="py-2.5 px-3">Número</th>
                                {!isOperator && <th className="py-2.5 px-3 text-right">Subtotal</th>}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/80 bg-slate-900/60">
                              {group.items.map((item: any, idx: number) => (
                                <tr key={item.id || idx} className="hover:bg-slate-800/40">
                                  <td className="py-2 px-3 text-slate-300">
                                    {GENDER_LABELS[(item.gender || "").toUpperCase()] || item.gender}
                                  </td>
                                  <td className="py-2 px-3 text-center font-bold font-mono text-sky-400 bg-slate-950/40">
                                    {item.size}
                                  </td>
                                  <td className="py-2 px-3 text-center font-extrabold text-white">
                                    {item.quantity}
                                  </td>
                                  <td className="py-2 px-3 text-slate-300 font-mono">
                                    {item.customName || "—"}
                                  </td>
                                  <td className="py-2 px-3 text-slate-300 font-mono">
                                    {item.customNumber !== null && item.customNumber !== undefined && String(item.customNumber).trim() !== ""
                                      ? String(item.customNumber)
                                      : "—"}
                                  </td>
                                  {!isOperator && (
                                    <td className="py-2 px-3 text-right font-mono text-emerald-300">
                                      {item.subtotal !== undefined
                                        ? formatCurrencyBR(Number(item.subtotal))
                                        : "—"}
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}

                    {items.length === 0 && (
                      <div className="py-8 text-center text-xs text-slate-500">
                        Nenhum item cadastrado nesta Ordem de Produção.
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* ABA 3: REFERÊNCIAS & ARTES */}
              {activeTab === "ARTWORK" && (
                <div className="space-y-6">
                  {/* Galeria Multi-Arte (quando o pedido utiliza múltiplas artes nomeadas) */}
                  {multiArtworks.length > 0 && (
                    <div className="space-y-3" data-testid="universal-multi-artworks-tab">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-purple-300 flex items-center gap-2">
                        <Palette className="h-4 w-4 text-purple-400" />
                        Artes do Pedido ({multiArtworks.length} cadastrada(s) ·{" "}
                        {multiArtworks.filter((a: any) => a.status === "APPROVED").length} aprovada(s))
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {multiArtworks.map((art: any) => {
                          const versionsList: any[] = art.versions || [];
                          const approvedVer =
                            (art.approvedVersionId
                              ? versionsList.find((v) => v.id === art.approvedVersionId)
                              : null) || versionsList[0];
                          const files: any[] = approvedVer?.files || [];
                          const previewFiles = files.filter(
                            (f) =>
                              f.fileRole === "PREVIEW" ||
                              ["PNG", "JPG", "JPEG", "WEBP"].includes((f.fileExtension || "").toUpperCase())
                          );
                          return (
                            <div
                              key={art.id}
                              className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
                                art.status === "APPROVED"
                                  ? "border-emerald-600/60 bg-emerald-950/15"
                                  : "border-slate-800 bg-slate-950/70"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <span className="font-mono font-bold text-purple-300">{art.code}</span>
                                  <h5 className="text-sm font-bold text-white">{art.name}</h5>
                                </div>
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    art.status === "APPROVED"
                                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                      : art.status === "REVISION_REQUESTED"
                                      ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                                      : "bg-slate-800 text-slate-300"
                                  }`}
                                >
                                  {art.status === "APPROVED"
                                    ? `Aprovada v${art.approvedVersionNumber || 1}`
                                    : art.status === "REVISION_REQUESTED"
                                    ? "Ajuste Solicitado"
                                    : `v${art.currentVersionNumber || 1}`}
                                </span>
                              </div>

                              {previewFiles.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {previewFiles.map((pf: any) => (
                                    <div
                                      key={pf.id}
                                      onClick={() => setSelectedImage(api.getAuthenticatedFileUrl(pf.fileUrl))}
                                      className="rounded-lg bg-slate-900 border border-slate-800 p-1.5 cursor-pointer hover:border-sky-500 transition flex flex-col items-center"
                                    >
                                      <img
                                        src={api.getAuthenticatedFileUrl(pf.fileUrl)}
                                        alt={pf.viewLabel || art.name}
                                        className="h-24 w-24 object-contain"
                                      />
                                      {pf.viewLabel && (
                                        <span className="mt-1 text-[10px] text-slate-400 font-semibold">
                                          {pf.viewLabel}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}

                              <div className="space-y-1">
                                <span className="text-[10px] font-semibold text-slate-400 uppercase block">
                                  Download Individual ({files.length} arquivo(s) na v{approvedVer?.versionNumber || 1}):
                                </span>
                                <div className="flex flex-wrap gap-1.5">
                                  {files.map((f: any) => (
                                    <button
                                      key={f.id}
                                      type="button"
                                      onClick={() => api.downloadFile(f.fileUrl, f.originalName || f.fileName)}
                                      className="inline-flex items-center gap-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 px-2 py-1 text-[11px] font-semibold text-sky-300 transition"
                                    >
                                      <Download className="h-3 w-3" />
                                      {f.viewLabel ? `${f.viewLabel} — ` : ""}
                                      {f.originalName || f.fileName}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {versionsList.length > 1 && (
                                <p className="text-[10px] text-slate-400">
                                  Histórico: {versionsList.length} versões ({versionsList.map((v) => `v${v.versionNumber}`).join(", ")})
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Arte Aprovada Homologada (Destaque Principal Legado) */}
                  {multiArtworks.length === 0 && (approvedArtwork ? (
                    <div className="rounded-2xl border-2 border-emerald-500/60 bg-emerald-950/20 p-4 sm:p-5 shadow-xl">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-500/30 pb-3 mb-4">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                          <h4 className="text-sm font-bold text-white uppercase tracking-wider">
                            Arte Oficial Homologada para Produção (Versão {approvedArtwork.versionNumber})
                          </h4>
                        </div>
                        <span className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-widest">
                          Aprovada pelo Cliente
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                        {approvedArtwork.previewUrl && (
                          <div className="relative group rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center max-h-[220px]">
                            <img
                              src={api.getAuthenticatedFileUrl(approvedArtwork.previewUrl)}
                              alt="Mockup Oficial Aprovado"
                              className="object-contain max-h-[200px] w-full cursor-pointer hover:scale-105 transition"
                              onClick={() => setSelectedImage(api.getAuthenticatedFileUrl(approvedArtwork.previewUrl))}
                            />
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition pointer-events-none">
                              <span className="text-xs text-white bg-black/70 px-2 py-1 rounded">Clique para ampliar</span>
                            </div>
                          </div>
                        )}

                        <div className="space-y-2 text-xs">
                          <p className="text-slate-300">
                            <strong>Designer:</strong> {approvedArtwork.designer?.name || sheet.designer?.name || "N/A"}
                          </p>
                          <p className="text-slate-300">
                            <strong>Aprovado por:</strong> {sheet.artworkApprovedBy || "Cliente"}
                          </p>
                          <p className="text-slate-300">
                            <strong>Notas da Versão:</strong> {approvedArtwork.changeNotes || "Versão aprovada sem ressalvas."}
                          </p>
                          <div className="pt-2 flex flex-wrap gap-2">
                            {approvedArtwork.previewUrl && (
                              <a
                                href={api.getAuthenticatedFileUrl(approvedArtwork.previewUrl)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-sky-400 font-semibold border border-slate-700 transition"
                              >
                                <Eye className="h-3.5 w-3.5" /> Ver Imagem
                              </a>
                            )}
                            {approvedArtwork.vectorUrl && (
                              <button
                                type="button"
                                onClick={() => api.downloadFile(approvedArtwork.vectorUrl)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 px-3 py-1.5 text-xs text-white font-semibold shadow transition"
                              >
                                <Download className="h-3.5 w-3.5" /> Baixar Vetor
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-300 flex items-center gap-2">
                      <Clock className="h-4 w-4" />
                      Ainda não há arte oficial aprovada para este pedido. A produção deve aguardar a homologação.
                    </div>
                  ))}

                  {/* Galeria de Arquivos e Referências do Pedido */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-3 flex items-center gap-2">
                      <ImageIcon className="h-4 w-4 text-sky-400" />
                      Arquivos e Referências Anexadas ({references.length})
                    </h4>
                    {references.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {references.map((ref: any, idx: number) => {
                          const ext = (ref.fileName || "").split(".").pop()?.toLowerCase() || "";
                          const isImage = ["png", "jpg", "jpeg", "webp", "gif"].includes(ext);
                          return (
                            <div
                              key={ref.id || idx}
                              className="rounded-xl overflow-hidden bg-slate-950 border border-slate-800 hover:border-slate-700 transition flex flex-col justify-between p-3"
                            >
                              <div className="flex items-center gap-2 mb-2">
                                {isImage ? (
                                  <div
                                    className="h-12 w-12 rounded-lg bg-slate-900 border border-slate-800 overflow-hidden shrink-0 cursor-pointer flex items-center justify-center"
                                    onClick={() => setSelectedImage(api.getAuthenticatedFileUrl(ref.fileUrl))}
                                  >
                                    <img
                                      src={api.getAuthenticatedFileUrl(ref.fileUrl)}
                                      alt={ref.fileName}
                                      className="h-full w-full object-cover"
                                    />
                                  </div>
                                ) : (
                                  <div className="h-12 w-12 rounded-lg bg-sky-950/60 border border-sky-800 flex flex-col items-center justify-center shrink-0">
                                    <FileText className="h-5 w-5 text-sky-400" />
                                    <span className="text-[9px] font-bold text-sky-300 uppercase mt-0.5">
                                      {ext || "ARQ"}
                                    </span>
                                  </div>
                                )}
                                <div className="truncate flex-1">
                                  <span
                                    className="text-xs font-medium text-slate-200 block truncate"
                                    title={ref.originalName || ref.fileName}
                                  >
                                    {ref.originalName || ref.fileName}
                                  </span>
                                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500 font-mono">
                                    <span className="uppercase">{ref.fileExtension || ext}</span>
                                    {ref.fileSize && (
                                      <span>· {formatFileSize(ref.fileSize)}</span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between pt-2 border-t border-slate-900">
                                {isImage && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedImage(api.getAuthenticatedFileUrl(ref.fileUrl))}
                                    className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1"
                                  >
                                    <Eye className="h-3 w-3 text-sky-400" /> Visualizar
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => api.downloadFile(ref.fileUrl, ref.originalName || ref.fileName)}
                                  className="ml-auto inline-flex items-center gap-1 rounded bg-sky-950 hover:bg-sky-900 border border-sky-800 px-2.5 py-1 text-[11px] font-semibold text-sky-300 transition"
                                  title="Baixar arquivo original"
                                >
                                  <Download className="h-3 w-3" /> Baixar
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 italic">Nenhum arquivo de referência anexado.</p>
                    )}
                  </div>

                  {/* Histórico Completo de Versões Desenvolvidas */}
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-3 flex items-center gap-2">
                      <Layers className="h-4 w-4 text-purple-400" />
                      Histórico de Versões da Arte ({versions.length})
                    </h4>
                    <div className="space-y-2">
                      {versions.map((ver: any) => (
                        <div
                          key={ver.id}
                          className="flex items-center justify-between rounded-xl bg-slate-950/60 p-3 border border-slate-800 text-xs"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono font-bold text-white bg-slate-800 px-2 py-0.5 rounded">
                              v{ver.versionNumber}
                            </span>
                            <div>
                              <p className="text-slate-200 font-semibold">{ver.changeNotes || "Sem notas de alteração"}</p>
                              <span className="text-[11px] text-slate-400">
                                Designer: {ver.designer?.name || "Designer"} · {new Date(ver.createdAt).toLocaleString("pt-BR")}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                ver.status === "APPROVED"
                                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                                  : ver.status === "REVISION_REQUESTED"
                                  ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                                  : "bg-purple-500/20 text-purple-300 border border-purple-500/40"
                              }`}
                            >
                              {ver.status === "APPROVED"
                                ? "Aprovada"
                                : ver.status === "REVISION_REQUESTED"
                                ? "Alteração"
                                : "Submetida"}
                            </span>

                            {ver.previewUrl && (
                              <button
                                onClick={() => setSelectedImage(ver.previewUrl)}
                                className="text-sky-400 hover:text-sky-300 p-1"
                                title="Visualizar"
                              >
                                <Eye className="h-4 w-4" />
                              </button>
                            )}
                            {ver.previewUrl && (
                              <button
                                type="button"
                                onClick={() => api.downloadFile(ver.previewUrl, `arte-v${ver.versionNumber}-${sheet?.opNumber || sheet?.quotation?.quotationNumber || "arte"}.png`)}
                                className="text-emerald-400 hover:text-emerald-300 p-1"
                                title="Baixar arte original"
                              >
                                <Download className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ABA 4: LOTES E RASTREABILIDADE */}
              {activeTab === "BATCHES" && (
                <div className="space-y-4">
                  {(currentUser?.role === "ADMIN" || currentUser?.role === "GESTOR") && resolvedOpId && (
                    batches.length === 1 && batches[0]?.quantity === (sheet?.totalQuantityOrdered || 0) ? (
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-950 border border-slate-800">
                        <div>
                          <h4 className="text-xs font-bold text-white">Desmembramento de Ordem de Produção</h4>
                          <p className="text-[11px] text-slate-400">
                            Subdividir o lote único integral ({sheet?.totalQuantityOrdered || 0} pcs) em múltiplos sublotes (ex: 1/3, 2/3, 3/3) com seleção exata de peças.
                          </p>
                        </div>
                        <button
                          type="button"
                          data-testid="btn-subdivide-whole-op"
                          onClick={openSubdivideModal}
                          className="rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white transition shadow-sm shrink-0"
                        >
                          Desmembrar OP
                        </button>
                      </div>
                    ) : batches.length > 1 ? (
                      <div
                        data-testid="op-already-subdivided-notice"
                        className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200"
                      >
                        <Info className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                        <div className="text-xs leading-relaxed">
                          <strong className="text-amber-100 block">
                            OP já desmembrada em {batches.length} lotes
                          </strong>
                          Para realizar uma nova divisão sem duplicar peças, selecione abaixo o lote específico que deseja fracionar.
                        </div>
                      </div>
                    ) : null
                  )}

                  {batches.map((batch: any) => (
                    <div
                      key={batch.id}
                      className="rounded-xl bg-slate-950/60 p-4 border border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Tag className="h-4 w-4 text-sky-400" />
                          <span className="font-mono text-sm font-bold text-white">{batch.batchNumber}</span>
                          <span className="text-xs text-slate-400 font-semibold">({batch.quantity} pcs)</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase border ${
                              batch.isUnderRework
                                ? "bg-rose-500/20 text-rose-400 border-rose-500/40"
                                : "bg-sky-500/20 text-sky-300 border-sky-500/40"
                            }`}
                          >
                            {batch.currentSector?.name || "Setor"} · {batch.batchStatus}
                          </span>
                          {(currentUser?.role === "ADMIN" || currentUser?.role === "GESTOR") &&
                            batches.length > 1 &&
                            Number(batch.quantity || 0) > 1 &&
                            batch.batchStatus !== "DELIVERED" && (
                              <button
                                type="button"
                                data-testid={`btn-split-batch-${batch.id}`}
                                onClick={() => openSplitBatchModal(batch)}
                                className="inline-flex items-center gap-1 rounded-lg bg-purple-600/20 hover:bg-purple-600 border border-purple-500/40 px-2 py-1 text-[10px] font-semibold text-purple-300 hover:text-white transition"
                                title={`Fracionar lote ${batch.subdivisionCode || batch.batchNumber}`}
                              >
                                <Layers className="h-3 w-3" />
                                Fracionar {batch.subdivisionCode || "Lote"}
                              </button>
                            )}
                          {canPrintOp && (
                            <button
                              type="button"
                              data-testid={`btn-print-batch-${batch.id}`}
                              onClick={() => {
                                setPrintBatchId(batch.id);
                                setIsPrintModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/40 px-2 py-1 text-[10px] font-semibold text-emerald-300 hover:text-white transition"
                              title={`Imprimir Ficha do lote ${batch.subdivisionCode || batch.batchNumber}`}
                            >
                              <Printer className="h-3 w-3" />
                              Imprimir {batch.subdivisionCode || "Lote"}
                            </button>
                          )}
                        </div>
                      </div>

                      {batch.assignedOperator && (
                        <div className="flex items-center gap-2 rounded-lg bg-sky-500/10 border border-sky-500/20 px-2.5 py-1.5">
                          <UserAvatar
                            name={batch.assignedOperator.name}
                            avatarUrl={batch.assignedOperator.avatarUrl}
                            size="sm"
                          />
                          <div className="leading-tight">
                            <span className="block text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                              Responsável atual
                            </span>
                            <span className="block text-xs font-bold text-sky-300">
                              {batch.assignedOperator.name}
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Histórico de Movimentações */}
                      {batch.movements && batch.movements.length > 0 && (
                        <div
                          data-testid={`batch-movements-timeline-${batch.id}`}
                          className="mt-2 border-t border-slate-800/80 pt-2 space-y-2"
                        >
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Linha do Tempo de Movimentações
                          </span>
                          {batch.movements.map((mov: any, mIdx: number) => {
                            const details = resolveMovementDetails(mov);
                            const headline = formatMovementHeadline(mov, details);
                            const isRework = mov.movementType === "REWORK_RETURN";

                            return (
                              <div
                                key={mov.id || mIdx}
                                data-testid={`movement-item-${mov.id || mIdx}`}
                                className={`text-[11px] text-slate-400 flex flex-col gap-1.5 rounded-lg bg-slate-900/60 px-3 py-2 border ${
                                  isRework ? "border-rose-500/40" : "border-slate-800/70"
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <UserAvatar
                                      name={mov.operator?.name || "Sistema"}
                                      avatarUrl={mov.operator?.avatarUrl}
                                      size="xs"
                                    />
                                    <span className="truncate">
                                      <strong className="text-white">{mov.operator?.name || "Sistema"}</strong>
                                      {mov.operator?.deletedAt && (
                                        <span className="ml-1 rounded bg-slate-800 px-1 py-0.2 text-[9px] text-slate-400 border border-slate-700">
                                          Conta excluída
                                        </span>
                                      )}
                                      {" · "}
                                      <span className={isRework ? "text-rose-300 font-semibold" : "text-slate-300"}>
                                        {headline}
                                      </span>
                                    </span>
                                  </div>
                                  <span className="font-mono text-[10px] text-slate-500 flex items-center gap-1 shrink-0">
                                    <ShieldCheck className="h-3 w-3 text-emerald-400" />
                                    {new Date(mov.createdAt).toLocaleString("pt-BR", {
                                      day: "2-digit",
                                      month: "2-digit",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                </div>

                                {details.userNotes && !details.isGenericSystemNote && (
                                  <div
                                    data-testid={`movement-notes-${mov.id || mIdx}`}
                                    className="ml-7 rounded-md bg-slate-950/80 border border-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200 leading-relaxed whitespace-pre-wrap break-words"
                                  >
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400 mr-1.5">
                                      Obs.:
                                    </span>
                                    {details.userNotes}
                                  </div>
                                )}

                                {details.userNotes && details.isGenericSystemNote && (
                                  <p className="ml-7 text-[10px] italic text-slate-500">
                                    {details.userNotes}
                                  </p>
                                )}

                                {details.metrics.length > 0 && (
                                  <div
                                    data-testid={`movement-metrics-${mov.id || mIdx}`}
                                    className="ml-7 flex flex-wrap gap-1.5"
                                  >
                                    {details.metrics.map((metric, metricIdx) => (
                                      <span
                                        key={`${metric.label}-${metricIdx}`}
                                        className="inline-flex items-center gap-1 rounded bg-slate-800/90 border border-slate-700/80 px-2 py-0.5 text-[10px] text-slate-300"
                                      >
                                        <span className="text-slate-400">{metric.label}:</span>
                                        <strong className="text-sky-300 font-semibold">{metric.value}</strong>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* MODAL DE DESMEMBRAMENTO DE OP (COM VÍNCULO EXATO DE MODELAGENS E PERSONALIZAÇÕES POR LOTE) */}
        {isSubdivideModalOpen && (
          <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-white">
                    Desmembrar {sheet?.opNumber || "OP"} em Sublotes
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Defina exatamente quais modelagens e peças personalizadas pertencem a cada lote.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSubdivideModalOpen(false)}
                  className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {subdivideError && (
                <div className="mt-3 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {subdivideError}
                </div>
              )}

              <form onSubmit={handleConfirmSubdivision} className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 font-medium block">
                      Número de Sublotes (Partes):
                    </label>
                    <select
                      value={numParts}
                      onChange={(e) => handleNumPartsChange(parseInt(e.target.value, 10))}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    >
                      {[2, 3, 4, 5, 6].map((n) => (
                        <option key={n} value={n}>
                          {n} Partes ({sheet?.opNumber || "OP"} — 1/{n} até {n}/{n})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5 flex flex-wrap items-center gap-2">
                    {computePartTotals(items, partItemAllocations, numParts).map((qty, idx) => (
                      <span
                        key={idx}
                        className={`rounded px-2 py-1 text-[11px] font-mono font-bold border ${
                          qty > 0
                            ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                            : "bg-rose-500/15 text-rose-300 border-rose-500/30"
                        }`}
                      >
                        {idx + 1}/{numParts}: {qty} pcs
                      </span>
                    ))}
                  </div>
                </div>

                {/* Distribuição real por item / peça personalizada */}
                <div className="space-y-1.5">
                  <label className="text-xs text-slate-300 font-medium block">
                    Alocação das Peças por Sublote ({items.length} item(ns)):
                  </label>
                  <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800 bg-slate-950/70">
                    {items.map((it: any) => {
                      const row = partItemAllocations[String(it.id)] || Array(numParts).fill(0);
                      const rowSum = row.reduce((a, b) => a + Number(b || 0), 0);
                      const isUnit = Number(it.quantity) === 1;
                      return (
                        <div key={it.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold text-white">{it.productModel}</span>
                            <span className="ml-1.5 text-slate-400">
                              {it.gender} · <strong className="font-mono text-slate-200">{it.size}</strong>
                            </span>
                            {(it.customName || it.customNumber) && (
                              <span className="ml-2 rounded bg-sky-500/15 border border-sky-500/30 px-1.5 py-0.5 text-[10px] font-mono font-bold text-sky-300">
                                {it.customName || "—"} {it.customNumber ? `#${it.customNumber}` : ""}
                              </span>
                            )}
                            <span
                              className={`ml-2 text-[10px] font-mono ${
                                rowSum === Number(it.quantity) ? "text-emerald-400" : "text-rose-400"
                              }`}
                            >
                              ({rowSum}/{it.quantity})
                            </span>
                          </div>
                          {isUnit ? (
                            <div className="flex items-center gap-1">
                              {Array.from({ length: numParts }, (_, pIdx) => (
                                <button
                                  key={pIdx}
                                  type="button"
                                  onClick={() => {
                                    const nextRow = Array(numParts).fill(0);
                                    nextRow[pIdx] = 1;
                                    setPartItemAllocations((prev) => ({ ...prev, [String(it.id)]: nextRow }));
                                  }}
                                  className={`rounded px-2 py-0.5 text-[10px] font-mono font-bold border transition ${
                                    row[pIdx] === 1
                                      ? "bg-sky-600 text-white border-sky-400"
                                      : "bg-slate-900 text-slate-400 border-slate-700 hover:text-white"
                                  }`}
                                >
                                  {pIdx + 1}/{numParts}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              {Array.from({ length: numParts }, (_, pIdx) => (
                                <label key={pIdx} className="flex items-center gap-1 text-[10px] text-slate-400">
                                  <span className="font-mono">{pIdx + 1}/{numParts}:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={Number(it.quantity)}
                                    value={row[pIdx] || 0}
                                    onChange={(e) => {
                                      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                                      const nextRow = [...row];
                                      nextRow[pIdx] = val;
                                      setPartItemAllocations((prev) => ({ ...prev, [String(it.id)]: nextRow }));
                                    }}
                                    className="w-12 rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-right font-mono text-white"
                                  />
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-medium">PIN de Assinatura Digital</label>
                  <input
                    type="password"
                    maxLength={8}
                    required
                    value={subdividePin}
                    onChange={(e) => setSubdividePin(e.target.value)}
                    placeholder="Seu PIN de 4 a 8 dígitos"
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none font-mono tracking-widest text-center"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-medium">Observações (opcional)</label>
                  <input
                    type="text"
                    value={subdivideNotes}
                    onChange={(e) => setSubdivideNotes(e.target.value)}
                    placeholder="Ex: Fracionamento para estampas claras e escuras"
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsSubdivideModalOpen(false)}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubdividing}
                    className="rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white transition shadow-lg shadow-sky-600/30"
                  >
                    {isSubdividing ? "Desmembrando..." : "Confirmar e Assinar"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DE FRACIONAMENTO PARCIAL DE LOTE ESPECÍFICO (PARA OP JÁ DIVIDIDA) */}
        {splitTargetBatch && (
          <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-purple-500/40 p-6 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-white">
                    Fracionar Lote {splitTargetBatch.subdivisionCode || splitTargetBatch.batchNumber}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Saldo atual do lote: <strong className="text-white">{splitTargetBatch.quantity} peças</strong>. A soma da OP permanece preservada.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSplitTargetBatch(null)}
                  className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {splitError && (
                <div className="mt-3 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {splitError}
                </div>
              )}

              <form onSubmit={handleConfirmSplitSingleBatch} className="mt-4 space-y-4">
                {splitTargetBatch.compositionStatus === "COMPLETE" &&
                Array.isArray(splitTargetBatch.compositionAllocations) &&
                splitTargetBatch.compositionAllocations.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-300">
                        Selecione as peças que irão para o novo sublote *
                      </label>
                      <span className="text-xs font-mono font-bold text-purple-300">
                        {Object.values(splitSelectedQtyByItem).reduce((a, b) => a + Number(b || 0), 0)} / {Number(splitTargetBatch.quantity) - 1} máx.
                      </span>
                    </div>
                    <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800 bg-slate-950/70">
                      {splitTargetBatch.compositionAllocations.map((alloc: any) => {
                        const it = items.find((x: any) => String(x.id) === String(alloc.quotationItemId));
                        if (!it) return null;
                        const avail = Number(alloc.quantity || 0);
                        const chosen = Number(splitSelectedQtyByItem[String(alloc.quotationItemId)] || 0);
                        const isUnit = avail === 1;
                        return (
                          <div key={alloc.quotationItemId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold text-white">
                                {it.isCustomModel && it.customModelName ? it.customModelName : it.productModel}
                              </span>
                              <span className="ml-1.5 text-slate-400">
                                {it.gender} · <strong className="font-mono text-slate-200">{it.size}</strong>
                              </span>
                              {(it.customName || it.customNumber) && (
                                <span className="ml-2 rounded bg-sky-500/15 border border-sky-500/30 px-1.5 py-0.5 text-[10px] font-mono font-bold text-sky-300">
                                  {it.customName || "—"} {it.customNumber ? `#${it.customNumber}` : ""}
                                </span>
                              )}
                              {!isUnit && <span className="ml-2 text-[10px] text-slate-400">(disp.: {avail})</span>}
                            </div>
                            {isUnit ? (
                              <input
                                type="checkbox"
                                checked={chosen === 1}
                                onChange={(e) =>
                                  setSplitSelectedQtyByItem((prev) => ({
                                    ...prev,
                                    [String(alloc.quotationItemId)]: e.target.checked ? 1 : 0,
                                  }))
                                }
                                className="h-4 w-4 accent-purple-500"
                              />
                            ) : (
                              <input
                                type="number"
                                min={0}
                                max={avail}
                                value={chosen}
                                onChange={(e) => {
                                  const val = Math.max(0, Math.min(avail, parseInt(e.target.value, 10) || 0));
                                  setSplitSelectedQtyByItem((prev) => ({
                                    ...prev,
                                    [String(alloc.quotationItemId)]: val,
                                  }));
                                }}
                                className="w-16 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-right font-mono text-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                      Este lote antigo possui apenas quantidade total registrada, sem identificação individual de peças.
                    </p>
                    <label className="text-xs font-medium text-slate-300 block">
                      Quantidade para o novo sublote *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={Number(splitTargetBatch.quantity) - 1}
                      value={splitLegacyQty}
                      onChange={(e) => setSplitLegacyQty(parseInt(e.target.value, 10) || 1)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                    />
                  </div>
                )}

                <div>
                  <label className="text-xs text-slate-300 font-medium">PIN de Assinatura (opcional)</label>
                  <input
                    type="password"
                    maxLength={8}
                    value={splitPin}
                    onChange={(e) => setSplitPin(e.target.value)}
                    placeholder="Seu PIN de 4 a 8 dígitos"
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white font-mono tracking-widest text-center"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-medium">Observações (opcional)</label>
                  <input
                    type="text"
                    value={splitNotes}
                    onChange={(e) => setSplitNotes(e.target.value)}
                    placeholder="Motivo do fracionamento..."
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                  />
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setSplitTargetBatch(null)}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSplittingBatch}
                    className="rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white transition"
                  >
                    {isSplittingBatch ? "Fracionando..." : "Confirmar Fracionamento"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DE ZOOM DE IMAGEM */}
        {selectedImage && (
          <div
            className="fixed inset-0 z-60 flex items-center justify-center bg-black/90 p-4"
            onClick={() => setSelectedImage(null)}
          >
            <div className="relative max-w-4xl max-h-[90vh]">
              <button
                onClick={() => setSelectedImage(null)}
                className="absolute top-2 right-2 rounded-full bg-black/70 p-2 text-white hover:bg-black"
              >
                <X className="h-6 w-6" />
              </button>
              <img src={selectedImage} alt="Visualização ampliada" className="max-h-[85vh] w-auto rounded-xl object-contain shadow-2xl" />
            </div>
          </div>
        )}

        {/* MODAL DE EDIÇÃO DIRETA DE OP SEM ORÇAMENTO (EXCLUSIVO ADMIN) */}
        {isDirectOpEditModalOpen && isAdmin && resolvedOpId && (
          <div
            data-testid="modal-direct-op-edit"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-amber-500/40 p-6 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Edit className="h-4 w-4 text-amber-400" />
                  Editar OP {sheet?.opNumber} (Administrador)
                </h3>
                <button
                  type="button"
                  onClick={() => setIsDirectOpEditModalOpen(false)}
                  className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {directOpError && (
                <div className="mb-3 rounded-lg bg-rose-500/15 border border-rose-500/30 p-2.5 text-xs text-rose-300">
                  {directOpError}
                </div>
              )}
              <form onSubmit={handleSaveDirectOp} className="space-y-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Título / Projeto *</label>
                  <input
                    type="text"
                    required
                    value={directOpTitle}
                    onChange={(e) => setDirectOpTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Tipo de Produto</label>
                    <input
                      type="text"
                      value={directOpProductType}
                      onChange={(e) => setDirectOpProductType(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Prioridade</label>
                    <select
                      value={directOpPriority}
                      onChange={(e) => setDirectOpPriority(e.target.value as any)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                    >
                      <option value="BAIXA">BAIXA</option>
                      <option value="NORMAL">NORMAL</option>
                      <option value="ALTA">ALTA</option>
                      <option value="URGENTE">URGENTE</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Prazo de Entrega Prometido</label>
                  <input
                    type="date"
                    value={directOpDeadline}
                    onChange={(e) => setDirectOpDeadline(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Observações Técnicas da OP</label>
                  <textarea
                    rows={3}
                    value={directOpNotes}
                    onChange={(e) => setDirectOpNotes(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 p-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Cliente</label>
                    <input
                      type="text"
                      value={directOpCustomerName}
                      onChange={(e) => setDirectOpCustomerName(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Contato</label>
                    <input
                      type="text"
                      value={directOpCustomerContact}
                      onChange={(e) => setDirectOpCustomerContact(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Telefone</label>
                    <input
                      type="text"
                      value={directOpCustomerPhone}
                      onChange={(e) => setDirectOpCustomerPhone(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Subtotal (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={directOpSubtotal}
                      onChange={(e) => setDirectOpSubtotal(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Desconto (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={directOpDiscount}
                      onChange={(e) => setDirectOpDiscount(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-300 font-medium">Entrada (R$)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={directOpDeposit}
                      onChange={(e) => setDirectOpDeposit(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-3">
                  <label className="flex items-center gap-2 text-xs text-emerald-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={directOpDepositConfirmed}
                      onChange={(e) => setDirectOpDepositConfirmed(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Entrada recebida</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-emerald-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={directOpRemainingPaid}
                      onChange={(e) => setDirectOpRemainingPaid(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>Saldo quitado na retirada</span>
                  </label>
                </div>
                {batches.length > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1.5">
                    <div className="text-[11px] font-bold text-amber-300 uppercase">
                      Ajuste Explícito de Quantidade dos Lotes (Auditoria)
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {batches.map((b: any) => (
                        <div key={b.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-slate-300">{b.subdivisionCode || b.batchNumber}</span>
                          <input
                            type="number"
                            min="1"
                            value={directOpBatchQtyMap[b.id] ?? b.quantity}
                            onChange={(e) =>
                              setDirectOpBatchQtyMap((prev) => ({
                                ...prev,
                                [b.id]: Math.max(1, parseInt(e.target.value, 10) || 1),
                              }))
                            }
                            className="w-16 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-right text-white font-mono"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsDirectOpEditModalOpen(false)}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingDirectOp}
                    className="rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white"
                  >
                    {isSavingDirectOp ? "Salvando..." : "Salvar Alterações"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL DE CONFIRMAÇÃO DE EXCLUSÃO PERMANENTE DE OP (EXCLUSIVO ADMIN) */}
        {isDeleteOpModalOpen && isAdmin && resolvedOpId && (
          <div
            data-testid="modal-confirm-delete-op"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
          >
            <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-rose-500/50 p-6 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-400 shrink-0">
                  <Trash2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Exclusão Permanente de OP</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Ação exclusiva do Administrador — válida em qualquer setor.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 p-3.5 space-y-1.5 text-xs text-rose-200">
                <p className="font-bold text-rose-100 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                  Atenção: Esta ação é irreversível!
                </p>
                <p className="leading-relaxed">
                  Serão removidos permanentemente a OP <strong className="text-white">{sheet?.opNumber}</strong>,
                  todos os seus <strong>{batches.length} lote(s)</strong> ({sheet?.totalQuantityOrdered || 0} pcs),
                  movimentações, romaneios, recebimentos, inspeções, volumes e o orçamento vinculado.
                </p>
                {batches.length > 0 && (
                  <p className="text-[11px] text-rose-300">
                    Setor(es) atual(is):{" "}
                    <strong>
                      {Array.from(new Set(batches.map((b: any) => b.currentSector?.name).filter(Boolean))).join(", ")}
                    </strong>
                  </p>
                )}
              </div>

              <form onSubmit={handleConfirmDeleteOp} className="space-y-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">
                    Motivo da exclusão (opcional, registrado na auditoria)
                  </label>
                  <input
                    type="text"
                    data-testid="input-delete-op-reason"
                    value={deleteOpReason}
                    onChange={(e) => setDeleteOpReason(e.target.value)}
                    placeholder="Ex: Pedido duplicado / OP de teste"
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-rose-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-medium">
                    Digite <strong className="font-mono text-rose-300">{expectedOpConfirmText}</strong> para confirmar *
                  </label>
                  <input
                    type="text"
                    required
                    data-testid="input-delete-op-confirm"
                    value={deleteOpConfirmInput}
                    onChange={(e) => setDeleteOpConfirmInput(e.target.value)}
                    placeholder={expectedOpConfirmText}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-rose-500/40 px-3 py-2 text-xs font-mono text-white focus:border-rose-500 focus:outline-none"
                  />
                </div>

                {deleteOpError && (
                  <div className="rounded-lg bg-rose-500/15 border border-rose-500/30 p-2.5 text-xs text-rose-300">
                    {deleteOpError}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    disabled={isDeletingOp}
                    onClick={() => setIsDeleteOpModalOpen(false)}
                    className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={!isDeleteOpConfirmed || isDeletingOp}
                    data-testid="btn-confirm-delete-op"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 text-xs font-bold text-white transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {isDeletingOp ? "Excluindo..." : "Excluir Permanentemente"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* RODAPÉ DO MODAL */}
        <div className="border-t border-slate-800 bg-slate-950/70 px-4 py-3 sm:px-6 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            {isAdmin
              ? "Modo Administrador · Edição e exclusão habilitadas em qualquer setor"
              : "Consulta somente leitura · Ficha Universal do Pedido"}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && resolvedOpId && (
              <>
                <button
                  type="button"
                  onClick={handleOpenAdminEditOp}
                  className="flex items-center gap-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600 border border-amber-500/40 px-3 py-2 font-semibold text-amber-300 hover:text-white transition"
                >
                  <Edit className="h-3.5 w-3.5" />
                  Editar Ficha
                </button>
                <button
                  type="button"
                  onClick={handleOpenDeleteOpModal}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600 border border-rose-500/40 px-3 py-2 font-semibold text-rose-300 hover:text-white transition"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Excluir OP
                </button>
              </>
            )}
            {canPrintOp && (
              <button
                type="button"
                onClick={() => {
                  setPrintBatchId(batchId || sheet?.resolvedBatchId || null);
                  setIsPrintModalOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 font-semibold text-white transition"
              >
                <Printer className="h-3.5 w-3.5" />
                {resolvedOpId ? "Imprimir Ficha da OP" : "Imprimir Orçamento"}
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 font-semibold text-white transition"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>

      {/* MODAL DE EDIÇÃO COMPLETA DA FICHA (EXCLUSIVO ADMIN EM QUALQUER SETOR) */}
      {isAdmin && resolvedQuotationId && (
        <QuotationEditModal
          isOpen={isAdminEditModalOpen}
          onClose={() => setIsAdminEditModalOpen(false)}
          quotationId={resolvedQuotationId}
          currentUser={currentUser}
          contextLabel={
            sheet?.opNumber
              ? `Editar Ficha da OP — Administrador (${sheet.opNumber})`
              : "Editar Ficha da OP — Administrador"
          }
          onOpenProductionGroups={() => {
            setIsAdminEditModalOpen(false);
            setIsAdminGroupsModalOpen(true);
          }}
          onSaved={() => {
            setReloadTick((t) => t + 1);
            if (onOrderUpdated) onOrderUpdated();
          }}
        />
      )}

      {/* MODAL DE GRUPOS DE PRODUÇÃO (MODELAGEM -> COR -> ARTE -> GRADE) PARA ADMIN */}
      {isAdmin && resolvedQuotationId && (
        <ProductionGroupsModal
          isOpen={isAdminGroupsModalOpen}
          onClose={() => setIsAdminGroupsModalOpen(false)}
          quotationId={resolvedQuotationId}
          onSaved={() => {
            setReloadTick((t) => t + 1);
            if (onOrderUpdated) onOrderUpdated();
          }}
        />
      )}

      {/* MODAL DE IMPRESSÃO A4 DA FICHA (ORÇAMENTO OU PEDIDO APROVADO) */}
      <OpPrintSheetModal
        isOpen={isPrintModalOpen}
        onClose={() => {
          setIsPrintModalOpen(false);
          setPrintBatchId(null);
        }}
        opId={resolvedOpId}
        quotationId={resolvedOpId ? undefined : resolvedQuotationId}
        batchId={printBatchId}
        currentUser={currentUser}
      />
    </div>
  );
}
