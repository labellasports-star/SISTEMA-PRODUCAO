import React, { useState, useEffect, useRef } from "react";
import {
  Plus,
  Search,
  Calendar,
  DollarSign,
  Users,
  Clock,
  ArrowRight,
  FileText,
  Image as ImageIcon,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Eye,
  Edit,
  Trash2,
  Download,
  UploadCloud,
  FileCheck,
  XCircle,
  Shield,
  ShieldCheck,
  KeyRound,
  Layers,
  Paperclip,
  Palette,
  CheckCircle2,
  RotateCcw,
  Send,
  Printer,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket } from "../services/socket.js";
import {
  serializeCalendarDateInput,
  toCalendarDateInputValue,
  formatCalendarDateBR,
} from "../utils/dateUtils.js";
import { UniversalOrderSheetModal } from "./UniversalOrderSheetModal.js";
import { OpPrintSheetModal } from "./OpPrintSheetModal.js";
import { QuotationModelagensEditor } from "./QuotationModelagensEditor.js";
import { MultiArtworkApprovalModal } from "./MultiArtworkApprovalModal.js";
import { ProductionGroupsModal } from "./ProductionGroupsModal.js";
import { QuotationEditModal } from "./QuotationEditModal.js";
import {
  GENDER_OPTIONS,
  ModelagemForm,
  PieceCustomization,
  calculateAllModelsTotals,
  createDefaultModelagem,
  formatCurrencyBR,
  groupItemsForDisplay,
  groupSavedItemsIntoModels,
  parseMonetaryInput,
  validateAndBuildItemsPayload,
} from "../utils/quotationModels.js";

interface SimplifiedModelRequirementForm {
  uid: number;
  catalogProductId: string;
  isCustomModel: boolean;
  customModelName: string;
  unitPriceInput: string;
  negotiatedQuantity: string;
  notes: string;
}

export type { PieceCustomization };

const KANBAN_COLUMNS = [
  { id: "NOVA_SOLICITACAO", title: "Nova Solicitação", color: "bg-blue-500/10 border-blue-500/30 text-blue-400" },
  { id: "ORCAMENTO_PREPARACAO", title: "Em Preparação", color: "bg-indigo-500/10 border-indigo-500/30 text-indigo-400" },
  { id: "ORCAMENTO_ENVIADO", title: "Orçamento Enviado", color: "bg-amber-500/10 border-amber-500/30 text-amber-400" },
  { id: "AGUARDANDO_RESPOSTA", title: "Aguard. Resposta", color: "bg-orange-500/10 border-orange-500/30 text-orange-400" },
  { id: "ORCAMENTO_APROVADO", title: "Orçamento Aprovado", color: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" },
  { id: "SOLICITACAO_ARTE", title: "Solicitação de Arte", color: "bg-purple-500/10 border-purple-500/30 text-purple-400" },
  { id: "DESENVOLVIMENTO_ARTE", title: "Em Desenvolvimento", color: "bg-pink-500/10 border-pink-500/30 text-pink-400" },
  { id: "AGUARDANDO_APROVACAO_ARTE", title: "Aguard. Aprov. Arte", color: "bg-cyan-500/10 border-cyan-500/30 text-cyan-400" },
  { id: "ARTE_EM_ALTERACAO", title: "Arte em Alteração", color: "bg-rose-500/10 border-rose-500/30 text-rose-400" },
  { id: "CONVERTIDA_VENDA", title: "Convertida em OP", color: "bg-emerald-500/20 border-emerald-500/40 text-emerald-300" },
  { id: "PERDIDA", title: "Perdida", color: "bg-slate-700/20 border-slate-700/40 text-slate-400" },
];

interface UploadQueueItem {
  id: string;
  file: File;
  name: string;
  size: number;
  progress: number;
  status: "idle" | "uploading" | "success" | "error";
  error?: string;
  fileUrl?: string;
  uploadedFileName?: string;
}

export function PreVendaKanban({ currentUser }: { currentUser?: any }) {
  const [quotations, setQuotations] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingQuotationId, setEditingQuotationId] = useState<string | null>(null);
  const [selectedQuotation, setSelectedQuotation] = useState<any | null>(null);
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
    if (currentUser.role === "DESIGNER") {
      return true;
    }
    if (currentUser.role === "OPERADOR") {
      const code = (currentUser.sectorCode || currentUser.sector?.code || "").toUpperCase();
      return code === "PRE_VENDA" || code === "VENDAS";
    }
    return false;
  };

  const openOpPrintModal = (q: any) => {
    setPrintTarget({
      opId: q?.productionOrder?.id || undefined,
      quotationId: q?.productionOrder?.id ? undefined : q?.id,
    });
    setIsPrintModalOpen(true);
  };

  // Form states
  const [customerName, setCustomerName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [teamName, setTeamName] = useState("");
  const [productsSummary, setProductsSummary] = useState("");
  const nextModelUid = useRef(0);
  const nextGradeKey = useRef(0);
  const allocModelUid = () => ++nextModelUid.current;
  const allocGradeKey = () => ++nextGradeKey.current;

  const [models, setModels] = useState<ModelagemForm[]>([]);
  const [useSimplifiedMode, setUseSimplifiedMode] = useState(true);
  const [simplifiedReqs, setSimplifiedReqs] = useState<SimplifiedModelRequirementForm[]>([]);

  // Catálogo Oficial Labella Sports
  const [catalogProducts, setCatalogProducts] = useState<any[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Modais do novo fluxo Multi-Arte e Grupos de Produção
  const [isMultiArtApprovalOpen, setIsMultiArtApprovalOpen] = useState(false);
  const [isProductionGroupsOpen, setIsProductionGroupsOpen] = useState(false);

  // Aceite Comercial + Solicitar Arte na mesma ficha
  const [acceptDeadline, setAcceptDeadline] = useState("");
  const [acceptByPerson, setAcceptByPerson] = useState("");
  const [acceptNotes, setAcceptNotes] = useState("");
  const [acceptPin, setAcceptPin] = useState("");
  const [acceptError, setAcceptError] = useState("");
  const [isSubmittingAccept, setIsSubmittingAccept] = useState(false);

  // Totais dinâmicos (modo simplificado vs grade completa)
  const simplifiedCalc = (() => {
    let totalQty = 0;
    let totalAmt = 0;
    const summaryParts: string[] = [];
    for (const r of simplifiedReqs) {
      const qty = Math.max(0, Math.floor(Number(r.negotiatedQuantity) || 0));
      const cat = !r.isCustomModel ? catalogProducts.find((p) => p.id === r.catalogProductId) : null;
      const unit = r.isCustomModel ? parseMonetaryInput(r.unitPriceInput) : Number(cat?.basePrice || 0);
      const name = r.isCustomModel ? (r.customModelName.trim() || "Modelo Personalizado") : (cat?.name || "Modelo");
      totalQty += qty;
      totalAmt += qty * unit;
      if (qty > 0) summaryParts.push(`${qty}x ${name}`);
    }
    return {
      totalQuantity: totalQty,
      totalAmount: Number(totalAmt.toFixed(2)),
      productsSummary: summaryParts.join(" + "),
    };
  })();

  const consolidatedTotals = useSimplifiedMode ? simplifiedCalc : calculateAllModelsTotals(models);
  const totalQuantity = String(consolidatedTotals.totalQuantity);

  const [budgetAmount, setBudgetAmount] = useState("0.00");
  const [discountAmount, setDiscountAmount] = useState("0.00");
  const [depositAmount, setDepositAmount] = useState("0.00");
  const [confirmDeposit, setConfirmDeposit] = useState(false);
  const [desiredDeadline, setDesiredDeadline] = useState("");
  const [briefingText, setBriefingText] = useState("");
  const [observations, setObservations] = useState("");
  const [formError, setFormError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Autorização Gerencial por PIN (< 10 peças)
  const [eligibleManagers, setEligibleManagers] = useState<any[]>([]);
  const [selectedManagerId, setSelectedManagerId] = useState<string>("");
  const [managerPin, setManagerPin] = useState<string>("");
  const [currentApproval, setCurrentApproval] = useState<any | null>(null);

  // Modais de Alteração e Aprovação da Arte
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [revisionNotes, setRevisionNotes] = useState("");
  const [revisionError, setRevisionError] = useState("");
  const [isSubmittingRevision, setIsSubmittingRevision] = useState(false);

  const [isReviewApproveModalOpen, setIsReviewApproveModalOpen] = useState(false);
  const [approvedByPerson, setApprovedByPerson] = useState("");
  const [approvalNotes, setApprovalNotes] = useState("");
  const [forwardToProduction, setForwardToProduction] = useState(true);
  const [promisedDeliveryDate, setPromisedDeliveryDate] = useState("");
  const [technicalNotes, setTechnicalNotes] = useState("");
  const [approvalError, setApprovalError] = useState("");
  const [isSubmittingApproval, setIsSubmittingApproval] = useState(false);
  const [sacReturnedEditId, setSacReturnedEditId] = useState<string | null>(null);
  const [resubmitModalOpen, setResubmitModalOpen] = useState(false);
  const [resubmitNotes, setResubmitNotes] = useState("");
  const [resubmitError, setResubmitError] = useState("");
  const [isResubmitting, setIsResubmitting] = useState(false);
  const selectedQuotationRef = useRef<string | null>(null);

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

  useEffect(() => {
    selectedQuotationRef.current = selectedQuotation?.id || null;
  }, [selectedQuotation]);

  const loadEligibleManagers = async () => {
    try {
      const managers = await api.getEligibleManagers();
      setEligibleManagers(Array.isArray(managers) ? managers : []);
    } catch (err) {
      console.warn("Não foi possível carregar gestores elegíveis:", err);
    }
  };

  // Fila de múltiplos uploads com progresso, falhas e retry
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<any[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadQuotations = async () => {
    setIsLoading(true);
    try {
      const data = await api.getQuotations("", searchTerm);
      setQuotations(data);
    } catch (err) {
      console.error("Erro ao carregar orçamentos:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const loadCatalog = async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const prods: any = await api.getCatalogProducts();
      const list = Array.isArray(prods) ? prods : prods?.products || [];
      setCatalogProducts(list);
      if (list.length > 0 && !isEditMode) {
        setModels((prev) => {
          if (
            prev.length === 1 &&
            !prev[0].selectedProduct &&
            !prev[0].customProductName &&
            prev[0].grade.length === 1 &&
            !prev[0].grade[0].quantity
          ) {
            return [createDefaultModelagem(prev[0].uid, prev[0].grade[0].key, list)];
          }
          return prev;
        });
        setSimplifiedReqs((prev) => {
          if (
            prev.length === 1 &&
            !prev[0].catalogProductId &&
            !prev[0].customModelName
          ) {
            return [createDefaultSimplifiedReq(list)];
          }
          return prev;
        });
      }
    } catch (err: any) {
      console.error("Erro ao carregar catálogo:", err);
      setCatalogError(err.message || "Erro de conexão ao carregar catálogo.");
    } finally {
      setCatalogLoading(false);
    }
  };

  useEffect(() => {
    loadQuotations();
  }, [searchTerm]);

  useEffect(() => {
    loadCatalog();
  }, []);

  useEffect(() => {
    if (isModalOpen) {
      loadCatalog();
    }
  }, [isModalOpen]);

  // Recálculo dinâmico do orçamento pela soma de todas as modelagens (modo simplificado ou completo)
  useEffect(() => {
    if (useSimplifiedMode) {
      if (simplifiedReqs.length === 0) return;
      setBudgetAmount(simplifiedCalc.totalAmount.toFixed(2));
      setProductsSummary(simplifiedCalc.productsSummary);
      return;
    }
    if (models.length === 0) return;
    const calc = calculateAllModelsTotals(models);
    setBudgetAmount(calc.totalAmount.toFixed(2));
    setProductsSummary(calc.productsSummary);
  }, [models, simplifiedReqs, useSimplifiedMode, catalogProducts]);

  const createDefaultSimplifiedReq = (productsList: any[]): SimplifiedModelRequirementForm => {
    const first = productsList[0] || null;
    return {
      uid: allocModelUid(),
      catalogProductId: first?.id || "",
      isCustomModel: false,
      customModelName: "",
      unitPriceInput: first ? Number(first.basePrice || 0).toFixed(2).replace(".", ",") : "0,00",
      negotiatedQuantity: "10",
      notes: "",
    };
  };

  const handleAddSimplifiedReq = () => {
    setSimplifiedReqs((prev) => [...prev, createDefaultSimplifiedReq(catalogProducts)]);
  };

  const handleAddModelagem = () => {
    setModels((prev) => [
      ...prev,
      createDefaultModelagem(allocModelUid(), allocGradeKey(), catalogProducts),
    ]);
  };

  useEffect(() => {
    const socket = getSocket();
    const handleUpdate = () => {
      loadQuotations();
      if (selectedQuotationRef.current) {
        api
          .getQuotationDetails(selectedQuotationRef.current)
          .then((fresh) => {
            setSelectedQuotation(fresh);
          })
          .catch(() => {});
      }
    };

    const handleCatalogUpdate = () => {
      loadCatalog();
    };

    socket.on("quotation_status_changed", handleUpdate);
    socket.on("artwork_version_submitted", handleUpdate);
    socket.on("client_approval_updated", handleUpdate);
    socket.on("op_returned_from_sac", handleUpdate);
    socket.on("op_status_changed", handleUpdate);
    socket.on("catalog_updated", handleCatalogUpdate);

    return () => {
      socket.off("quotation_status_changed", handleUpdate);
      socket.off("artwork_version_submitted", handleUpdate);
      socket.off("client_approval_updated", handleUpdate);
      socket.off("op_returned_from_sac", handleUpdate);
      socket.off("op_status_changed", handleUpdate);
      socket.off("catalog_updated", handleCatalogUpdate);
    };
  }, []);

  // Upload assíncrono de múltiplos arquivos com controle de progresso e falhas (limite até 3GB)
  const MAX_FILE_SIZE_BYTES = 3 * 1024 * 1024 * 1024; // 3GB

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newItems: UploadQueueItem[] = Array.from(files).map((f) => {
      const isExceeded = f.size > MAX_FILE_SIZE_BYTES;
      return {
        id: `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        file: f,
        name: f.name,
        size: f.size,
        progress: 0,
        status: isExceeded ? "error" : "idle",
        error: isExceeded ? "Tamanho do arquivo excede o limite máximo permitido de 3GB." : undefined,
      };
    });

    setUploadQueue((prev) => [...prev, ...newItems]);
    if (fileInputRef.current) fileInputRef.current.value = "";

    // Iniciar upload imediatamente para os arquivos válidos
    newItems.filter((i) => i.status === "idle").forEach((item) => executeUpload(item));
  };

  const executeUpload = async (item: UploadQueueItem) => {
    setUploadQueue((prev) =>
      prev.map((i) => (i.id === item.id ? { ...i, status: "uploading", progress: 0, error: undefined } : i))
    );

    try {
      const res = await api.uploadReferenceFileWithProgress(item.file, (pct) => {
        setUploadQueue((prev) =>
          prev.map((i) => (i.id === item.id ? { ...i, progress: pct } : i))
        );
      });

      setUploadQueue((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? {
                ...i,
                status: "success",
                progress: 100,
                fileUrl: res.fileUrl,
                uploadedFileName: res.fileName,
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
                error: err.message || "Falha no envio do arquivo.",
              }
            : i
        )
      );
    }
  };

  const handleRetryUpload = (itemId: string) => {
    const item = uploadQueue.find((i) => i.id === itemId);
    if (item) executeUpload(item);
  };

  const handleRemoveQueueItem = (itemId: string) => {
    setUploadQueue((prev) => prev.filter((i) => i.id !== itemId));
  };

  const handleDeleteExistingAttachment = async (attachmentId: string) => {
    if (!editingQuotationId) return;
    if (!confirm("Deseja realmente remover este anexo da ficha?")) return;
    try {
      await api.deleteQuotationAttachment(editingQuotationId, attachmentId);
      setExistingAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
      if (selectedQuotation && selectedQuotation.id === editingQuotationId) {
        const updated = await api.getQuotationDetails(editingQuotationId);
        setSelectedQuotation(updated);
      }
    } catch (err: any) {
      alert(err.message || "Erro ao excluir anexo.");
    }
  };

  const openCreateModal = () => {
    setIsEditMode(false);
    setEditingQuotationId(null);
    setCustomerName("");
    setContactName("");
    setPhone("");
    setCustomerEmail("");
    setTeamName("");
    setProductsSummary("");
    setUseSimplifiedMode(true);
    setSimplifiedReqs([createDefaultSimplifiedReq(catalogProducts)]);
    setModels([createDefaultModelagem(allocModelUid(), allocGradeKey(), catalogProducts)]);
    setBudgetAmount("0.00");
    setDiscountAmount("0.00");
    setDepositAmount("0.00");
    setConfirmDeposit(false);
    setDesiredDeadline("");
    setBriefingText("");
    setObservations("");
    setManagerPin("");
    setSelectedManagerId("");
    setCurrentApproval(null);
    loadEligibleManagers();
    setUploadQueue([]);
    setExistingAttachments([]);
    setFormError("");
    setIsModalOpen(true);
  };

  const openEditModal = (quotation: any) => {
    const returnedBySac = isReturnedFromSac(quotation);
    if ((quotation.status === "CONVERTIDA_VENDA" || quotation.productionOrder) && !returnedBySac) {
      alert("A edição desta ficha pelo vendedor está bloqueada porque o pedido já foi convertido em Ordem de Produção (OP) e encaminhado ao SAC Interno.");
      return;
    }
    if (returnedBySac) {
      setSacReturnedEditId(quotation.id);
      return;
    }
    setSelectedQuotation(null);
    setIsEditMode(true);
    setEditingQuotationId(quotation.id);
    setCustomerName(quotation.customer?.companyName || "");
    setContactName(quotation.customer?.contactName || "");
    setPhone(quotation.customer?.phone || "");
    setCustomerEmail(quotation.customer?.email || "");
    setTeamName(quotation.teamName || "");
    setProductsSummary(quotation.productsSummary || "");
    setBudgetAmount(
      (Number(quotation.budgetAmount || 0) + Number(quotation.discountAmount || 0)).toFixed(2)
    );
    setDiscountAmount(Number(quotation.discountAmount || 0).toFixed(2));
    setDepositAmount(Number(quotation.depositAmount || 0).toFixed(2));
    setConfirmDeposit(Boolean(quotation.depositConfirmed));
    setDesiredDeadline(toCalendarDateInputValue(quotation.desiredDeadline));
    setBriefingText(quotation.designBrief?.briefingText || "");
    setObservations(quotation.observations || "");

    setManagerPin("");
    setSelectedManagerId(quotation.minQtyAuthorizedById || "");
    if (quotation.minQtyApprovedQuantity) {
      setCurrentApproval({
        qty: quotation.minQtyApprovedQuantity,
        by: quotation.minQtyAuthorizedBy?.name,
        at: quotation.minQtyAuthorizedAt,
        byId: quotation.minQtyAuthorizedById,
      });
    } else {
      setCurrentApproval(null);
    }
    loadEligibleManagers();

    const hasReqsOnly =
      Array.isArray(quotation.modelRequirements) &&
      quotation.modelRequirements.length > 0 &&
      (!quotation.items || quotation.items.length === 0);

    if (hasReqsOnly) {
      setUseSimplifiedMode(true);
      setSimplifiedReqs(
        quotation.modelRequirements.map((mr: any) => ({
          uid: allocModelUid(),
          catalogProductId: mr.catalogProductId || "",
          isCustomModel: Boolean(mr.isCustomModel || !mr.catalogProductId),
          customModelName: mr.customModelName || mr.productModel || "",
          unitPriceInput: Number(mr.unitPrice || 0).toFixed(2).replace(".", ","),
          negotiatedQuantity: String(mr.negotiatedQuantity || 1),
          notes: mr.notes || "",
        }))
      );
      setModels([createDefaultModelagem(allocModelUid(), allocGradeKey(), catalogProducts)]);
    } else {
      setUseSimplifiedMode(false);
      setSimplifiedReqs([createDefaultSimplifiedReq(catalogProducts)]);
      const restoredModels = groupSavedItemsIntoModels(
        quotation.items || [],
        catalogProducts,
        allocModelUid,
        allocGradeKey
      );
      setModels(restoredModels);
    }

    setUploadQueue([]);
    setExistingAttachments(quotation.attachments || []);
    setFormError("");
    setIsModalOpen(true);
  };

  const handleSaveQuotation = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    // Verificar se há uploads em andamento
    const hasUploading = uploadQueue.some((i) => i.status === "uploading");
    if (hasUploading) {
      setFormError("Aguarde a conclusão do envio de todos os arquivos antes de salvar.");
      return;
    }

    // Anexos concluídos com sucesso para vincular à ficha
    const newAttachmentsPayload = uploadQueue
      .filter((i) => i.status === "success" && i.fileUrl)
      .map((i) => ({
        fileName: i.uploadedFileName || i.name,
        originalName: i.name,
        fileType: "REFERENCE" as const,
        fileUrl: i.fileUrl!,
        fileSize: i.size,
      }));

    if (useSimplifiedMode) {
      if (simplifiedReqs.length === 0) {
        setFormError("Adicione pelo menos uma modelagem desejada.");
        return;
      }
      const reqsPayload: any[] = [];
      let totalQty = 0;
      let totalAmt = 0;

      for (let i = 0; i < simplifiedReqs.length; i++) {
        const r = simplifiedReqs[i];
        const qty = Number(r.negotiatedQuantity);
        if (!Number.isInteger(qty) || qty < 1) {
          setFormError(`Modelagem ${i + 1}: Informe uma quantidade inteira de pelo menos 1 peça.`);
          return;
        }
        if (r.isCustomModel) {
          if (!isEditMode) {
            setFormError(
              `Modelagem ${i + 1}: Cadastro de modelagem avulsa ('Outros') não é permitido. Selecione uma modelagem ativa cadastrada pelo administrador.`
            );
            return;
          }
          if (!r.customModelName.trim()) {
            setFormError(`Modelagem ${i + 1}: Informe o nome do modelo legado.`);
            return;
          }
          const unit = parseMonetaryInput(r.unitPriceInput);
          if (unit <= 0) {
            setFormError(`Modelagem ${i + 1}: Informe o valor unitário maior que zero.`);
            return;
          }
          reqsPayload.push({
            catalogProductId: null,
            productModel: r.customModelName.trim(),
            isCustomModel: true,
            customModelName: r.customModelName.trim(),
            negotiatedQuantity: qty,
            unitPrice: unit,
            notes: r.notes.trim() || undefined,
          });
          totalQty += qty;
          totalAmt += qty * unit;
        } else {
          const cat = catalogProducts.find((p) => p.id === r.catalogProductId);
          if (!cat) {
            if (isEditMode && r.catalogProductId && r.customModelName) {
              const unit = parseMonetaryInput(r.unitPriceInput);
              reqsPayload.push({
                catalogProductId: r.catalogProductId,
                productModel: r.customModelName,
                isCustomModel: false,
                customModelName: null,
                negotiatedQuantity: qty,
                unitPrice: unit,
                notes: r.notes.trim() || undefined,
              });
              totalQty += qty;
              totalAmt += qty * unit;
              continue;
            }
            setFormError(
              catalogProducts.length === 0
                ? "Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador."
                : `Modelagem ${i + 1}: Selecione uma modelagem ativa do catálogo oficial.`
            );
            return;
          }
          const unit = Number(cat.basePrice || 0);
          reqsPayload.push({
            catalogProductId: cat.id,
            productModel: cat.name,
            isCustomModel: false,
            customModelName: null,
            negotiatedQuantity: qty,
            unitPrice: unit,
            notes: r.notes.trim() || undefined,
          });
          totalQty += qty;
          totalAmt += qty * unit;
        }
      }

      if (totalQty < 10) {
        const isAlreadyApproved = isEditMode && currentApproval && currentApproval.qty === totalQty;
        if (!isAlreadyApproved && !managerPin.trim()) {
          setFormError("Para pedidos abaixo de 10 peças no total da ficha, informe o PIN de um Gestor ou Administrador para autorizar.");
          return;
        }
      }

      const parsedDiscount = Math.max(0, Number(discountAmount || 0));
      const subtotalNum = Number(totalAmt.toFixed(2));
      if (parsedDiscount > subtotalNum) {
        setFormError("O desconto não pode ser maior que o subtotal do orçamento.");
        return;
      }
      const finalAmt = Math.max(0, Number((subtotalNum - parsedDiscount).toFixed(2)));
      const parsedDeposit = Math.max(0, Number(depositAmount || 0));
      if (parsedDeposit > finalAmt) {
        setFormError("O valor da entrada não pode ser maior que o valor final.");
        return;
      }

      setIsSubmitting(true);
      try {
        const payload = {
          customer: {
            companyName: customerName,
            contactName,
            phone,
            email: customerEmail.trim() || undefined,
          },
          teamName,
          productsSummary: productsSummary.trim() || simplifiedCalc.productsSummary,
          totalQuantity: totalQty,
          budgetAmount: finalAmt,
          discountAmount: parsedDiscount,
          depositAmount: parsedDeposit,
          confirmDeposit,
          desiredDeadline: serializeCalendarDateInput(desiredDeadline),
          briefingText,
          observations: observations.trim() || undefined,
          managerPin: managerPin.trim() || undefined,
          managerId: selectedManagerId || undefined,
          modelRequirements: reqsPayload,
          attachments: newAttachmentsPayload.length > 0 ? newAttachmentsPayload : undefined,
        };

        if (isEditMode && editingQuotationId) {
          await api.updateQuotation(editingQuotationId, payload);
          setIsModalOpen(false);
          await loadQuotations();
          if (selectedQuotation && selectedQuotation.id === editingQuotationId) {
            const freshDetails = await api.getQuotationDetails(editingQuotationId);
            setSelectedQuotation(freshDetails);
          }
        } else {
          const created = await api.createQuotation(payload);
          setIsModalOpen(false);
          await loadQuotations();
          if (created?.id) {
            const freshDetails = await api.getQuotationDetails(created.id);
            setSelectedQuotation(freshDetails);
          }
        }
      } catch (err: any) {
        setFormError(err.message || "Erro ao salvar pré-venda simplificada.");
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    const built = validateAndBuildItemsPayload(models, { allowLegacyCustom: isEditMode });
    if (built.error) {
      setFormError(built.error);
      return;
    }

    const qty = built.totalQuantity;

    // Regra de autorização por PIN para vendas abaixo de 10 peças (sobre o total consolidado da ficha)
    if (qty < 10) {
      const isAlreadyApproved = isEditMode && currentApproval && currentApproval.qty === qty;
      if (!isAlreadyApproved && !managerPin.trim()) {
        setFormError("Para pedidos abaixo de 10 peças no total da ficha, informe o PIN de um Gestor ou Administrador para autorizar.");
        return;
      }
    }

    const parsedDiscount = Math.max(0, Number(discountAmount || 0));
    const subtotalBudget = Number(built.totalAmount.toFixed(2));
    if (parsedDiscount > subtotalBudget) {
      setFormError("O desconto não pode ser maior que o subtotal do orçamento.");
      return;
    }
    const finalBudgetAfterDiscount = Math.max(0, Number((subtotalBudget - parsedDiscount).toFixed(2)));
    const parsedDeposit = Math.max(0, Number(depositAmount || 0));
    if (parsedDeposit > finalBudgetAfterDiscount) {
      setFormError("O valor da entrada não pode ser maior que o valor final.");
      return;
    }

    setIsSubmitting(true);
    try {
      const calculatedBudget = finalBudgetAfterDiscount;
      const resolvedSummary = productsSummary.trim() || built.productsSummary;
      const itemsPayload = built.itemsPayload;

      if (isEditMode && editingQuotationId) {
        await api.updateQuotation(editingQuotationId, {
          customer: {
            companyName: customerName,
            contactName,
            phone,
            email: customerEmail.trim() || null,
          },
          teamName,
          productsSummary: resolvedSummary,
          totalQuantity: qty,
          budgetAmount: calculatedBudget,
          discountAmount: parsedDiscount,
          depositAmount: parsedDeposit,
          confirmDeposit,
          desiredDeadline: serializeCalendarDateInput(desiredDeadline),
          briefingText,
          observations,
          managerPin: managerPin.trim() || undefined,
          managerId: selectedManagerId || undefined,
          items: itemsPayload,
          attachments: newAttachmentsPayload.length > 0 ? newAttachmentsPayload : undefined,
        });

        setIsModalOpen(false);
        await loadQuotations();
        if (selectedQuotation && selectedQuotation.id === editingQuotationId) {
          const freshDetails = await api.getQuotationDetails(editingQuotationId);
          setSelectedQuotation(freshDetails);
        }
      } else {
        await api.createQuotation({
          customer: {
            companyName: customerName,
            contactName,
            phone,
            email: customerEmail.trim() || undefined,
          },
          teamName,
          productsSummary: resolvedSummary,
          totalQuantity: qty,
          budgetAmount: calculatedBudget,
          discountAmount: parsedDiscount,
          depositAmount: parsedDeposit,
          confirmDeposit,
          desiredDeadline: serializeCalendarDateInput(desiredDeadline),
          briefingText,
          observations: observations.trim() || undefined,
          managerPin: managerPin.trim() || undefined,
          managerId: selectedManagerId || undefined,
          items: itemsPayload,
          attachments: newAttachmentsPayload,
        });

        setIsModalOpen(false);
        await loadQuotations();
      }
    } catch (err: any) {
      setFormError(err.message || "Erro ao salvar oportunidade comercial.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMoveStatus = async (quotationId: string, nextStatus: string) => {
    try {
      await api.updateQuotationStatus(quotationId, { status: nextStatus });
      await loadQuotations();
      if (selectedQuotation && selectedQuotation.id === quotationId) {
        const updated = await api.getQuotationDetails(quotationId);
        setSelectedQuotation(updated);
      }
    } catch (err: any) {
      alert(err.message || "Erro ao movimentar oportunidade.");
    }
  };

  const openDetails = async (id: string) => {
    try {
      const details = await api.getQuotationDetails(id);
      setSelectedQuotation(details);
      setAcceptDeadline(
        toCalendarDateInputValue(details.desiredDeadline) ||
          new Date(Date.now() + 20 * 86400000).toISOString().substring(0, 10)
      );
      setAcceptByPerson(details.commercialTermsAcceptedBy || details.customer?.contactName || "");
      setAcceptNotes(details.commercialTermsNotes || "");
      setAcceptPin("");
      setAcceptError("");
    } catch (err: any) {
      alert(err.message || "Erro ao abrir detalhes da ficha.");
    }
  };

  const handleAcceptAndRequestArt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQuotation) return;
    setAcceptError("");
    if (!acceptDeadline) {
      setAcceptError("Informe a data de entrega acordada com o cliente.");
      return;
    }
    setIsSubmittingAccept(true);
    try {
      await api.acceptAndRequestArt(selectedQuotation.id, {
        desiredDeadline: serializeCalendarDateInput(acceptDeadline) || acceptDeadline,
        acceptedBy: acceptByPerson.trim() || selectedQuotation.customer?.contactName || "Cliente",
        notes: acceptNotes.trim() || undefined,
        requestArt: true,
        managerPin: acceptPin.trim() || undefined,
      });
      await loadQuotations();
      const fresh = await api.getQuotationDetails(selectedQuotation.id);
      setSelectedQuotation(fresh);
      setAcceptPin("");
    } catch (err: any) {
      setAcceptError(err.message || "Erro ao registrar aceite e solicitar arte.");
    } finally {
      setIsSubmittingAccept(false);
    }
  };

  const handleOpenRevisionModal = (quotation: any) => {
    setSelectedQuotation(quotation);
    setRevisionNotes("");
    setRevisionError("");
    setIsRevisionModalOpen(true);
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQuotation) return;
    setRevisionError("");
    setIsSubmittingRevision(true);
    try {
      await api.submitClientApproval(selectedQuotation.id, {
        decision: "REVISION_REQUESTED",
        feedbackNotes: revisionNotes,
      });

      setIsRevisionModalOpen(false);
      setRevisionNotes("");
      await loadQuotations();
      const fresh = await api.getQuotationDetails(selectedQuotation.id);
      setSelectedQuotation(fresh);
      alert("Solicitação de alteração registrada com sucesso! A ficha foi devolvida à fila do Designer.");
    } catch (err: any) {
      setRevisionError(err.message || "Erro ao registrar solicitação de alteração.");
    } finally {
      setIsSubmittingRevision(false);
    }
  };

  const handleOpenReviewApproveModal = (quotation: any, forwardImmediately = true) => {
    setSelectedQuotation(quotation);
    setApprovedByPerson(quotation.customer?.contactName || "Cliente");
    setApprovalNotes("Arte conferida e aprovada sem ressalvas pelo cliente.");
    setForwardToProduction(forwardImmediately);
    setPromisedDeliveryDate(
      toCalendarDateInputValue(quotation.desiredDeadline) ||
        new Date(Date.now() + 15 * 86400000).toISOString().substring(0, 10)
    );
    setTechnicalNotes("");
    setApprovalError("");
    setIsReviewApproveModalOpen(true);
  };

  const handleSubmitReviewApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQuotation) return;
    setApprovalError("");
    setIsSubmittingApproval(true);
    try {
      // 1. Se ainda não estava aprovada formalmente, registrar aprovação pelo cliente
      if (!selectedQuotation.isArtworkApproved && selectedQuotation.status === "AGUARDANDO_APROVACAO_ARTE") {
        await api.submitClientApproval(selectedQuotation.id, {
          decision: "APPROVED",
          approvedByPerson,
          feedbackNotes: approvalNotes || "Arte aprovada pelo cliente.",
        });
      }

      // 2. Se marcado para encaminhar para produção OU se a arte já estava aprovada (conversão explícita)
      if (forwardToProduction || selectedQuotation.isArtworkApproved || selectedQuotation.status === "ORCAMENTO_APROVADO") {
        await api.convertToOp(selectedQuotation.id, {
          promisedDeliveryDate: serializeCalendarDateInput(promisedDeliveryDate) || promisedDeliveryDate,
          finalNegotiatedAmount: selectedQuotation.budgetAmount,
          discountAmount: selectedQuotation.discountAmount ?? 0,
          depositAmount: selectedQuotation.depositAmount ?? 0,
          confirmDeposit: selectedQuotation.depositConfirmed ?? false,
          technicalNotes,
        });
      }

      setIsReviewApproveModalOpen(false);
      await loadQuotations();
      try {
        const fresh = await api.getQuotationDetails(selectedQuotation.id);
        setSelectedQuotation(fresh);
      } catch {
        setSelectedQuotation(null);
      }
      alert(
        forwardToProduction || selectedQuotation.isArtworkApproved || selectedQuotation.status === "ORCAMENTO_APROVADO"
          ? "Pedido revisado e convertido com sucesso! Ordem de Produção (OP) gerada e encaminhada ao SAC Interno."
          : "Arte aprovada com sucesso! Ficha atualizada para 'Orçamento Aprovado'."
      );
    } catch (err: any) {
      setApprovalError(err.message || "Erro ao processar conversão do pedido.");
    } finally {
      setIsSubmittingApproval(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (!bytes || bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  };

  return (
    <div className="space-y-6">
      {/* HEADER DE AÇÕES */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            Kanban Comercial — Pré-Venda
          </h2>
          <p className="text-xs text-slate-400">
            Acompanhamento contínuo de oportunidades, orçamentos e briefs de arte em 11 estágios.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <input
              type="text"
              placeholder="Buscar equipe, cliente ou ORC..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-lg bg-slate-900 border border-slate-800 pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <button
            onClick={openCreateModal}
            className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Nova Pré-Venda
          </button>
        </div>
      </div>

      {/* KANBAN BOARD */}
      <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-thin">
        {KANBAN_COLUMNS.map((col) => {
          const colQuotations = quotations.filter((q) => q.status === col.id);
          return (
            <div key={col.id} className="w-80 shrink-0 flex flex-col rounded-2xl bg-slate-900/60 border border-slate-800/80 p-3">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5 mb-3">
                <span className={`text-xs font-bold px-2 py-0.5 rounded border ${col.color}`}>
                  {col.title}
                </span>
                <span className="text-xs font-mono font-bold text-slate-400">
                  {colQuotations.length}
                </span>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto max-h-[70vh] pr-1">
                {colQuotations.map((q) => (
                  <div
                    key={q.id}
                    onClick={() => openDetails(q.id)}
                    className="group cursor-pointer rounded-xl bg-slate-950 border border-slate-800 p-3.5 hover:border-sky-500/50 hover:shadow-lg transition space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-sky-400">
                        {q.quotationNumber}
                      </span>
                      {q.desiredDeadline && (
                        <span className="flex items-center gap-1 text-[10px] text-amber-300">
                          <Calendar className="h-3 w-3" />
                          {formatCalendarDateBR(q.desiredDeadline)}
                        </span>
                      )}
                    </div>

                    <h4 className="text-sm font-semibold text-white group-hover:text-sky-300 transition line-clamp-1">
                      {q.teamName}
                    </h4>

                    <p className="text-xs text-slate-400 line-clamp-1">
                      {q.customer?.companyName || "Cliente"} · {q.customer?.contactName}
                    </p>

                    {isReturnedFromSac(q) && (
                      <div className="rounded-lg bg-rose-500/20 border border-rose-500/50 px-2 py-1 text-[10px] font-bold text-rose-200 flex items-center gap-1">
                        <RotateCcw className="h-3 w-3 text-rose-300 shrink-0" />
                        <span className="truncate">
                          Devolvida SAC: {q.productionOrder?.sacRejectionReason || "Edição liberada"}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-900">
                      <span className="flex items-center gap-1.5 font-mono font-semibold text-slate-200">
                        {q.totalQuantity} pcs
                        {(() => {
                          const mCount = groupItemsForDisplay(q.items || []).length;
                          return mCount > 1 ? (
                            <span className="rounded bg-sky-950 border border-sky-800 px-1.5 py-0.2 text-[10px] font-sans font-semibold text-sky-300">
                              {mCount} modelagens
                            </span>
                          ) : null;
                        })()}
                      </span>
                      <span className="font-mono font-bold text-emerald-400">
                        R$ {Number(q.budgetAmount || 0).toFixed(2)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1 text-[11px] text-slate-500">
                      <span>Vendedor: {q.seller?.name || "Eu"}</span>
                      {q.attachments && q.attachments.length > 0 && (
                        <span className="flex items-center gap-1 text-sky-400 font-medium">
                          <Paperclip className="h-3 w-3" />
                          {q.attachments.length}
                        </span>
                      )}
                    </div>
                  </div>
                ))}

                {colQuotations.length === 0 && (
                  <div className="py-8 text-center text-xs text-slate-600">
                    Nenhuma ficha nesta etapa.
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* MODAL CRIAÇÃO / EDIÇÃO DE PRÉ-VENDA */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2.5 sm:p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-6 shadow-2xl max-h-[94dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-start justify-between gap-3 mb-4 border-b border-slate-800 pb-3">
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2 min-w-0 flex-1">
                {isEditMode ? <Edit className="h-5 w-5 text-sky-400 shrink-0" /> : <Plus className="h-5 w-5 text-sky-400 shrink-0" />}
                <span className="break-words">{isEditMode ? `Editar Pré-Venda — ${teamName || "Ficha Comercial"}` : "Nova Oportunidade Comercial (Pré-Venda)"}</span>
              </h3>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setIsModalOpen(false)}
                className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 hover:text-white transition"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSaveQuotation} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Cliente / Empresa *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Ex: Atlética Medicina ou Loja X"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Contato Responsável *</label>
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Nome do cliente"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Telefone / WhatsApp *</label>
                  <input
                    type="text"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="(11) 98888-7777"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">E-mail do Cliente</label>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="cliente@empresa.com.br"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Nome do Time / Equipe *</label>
                  <input
                    type="text"
                    required
                    value={teamName}
                    onChange={(e) => setTeamName(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Ex: Flamengo do Bairro ou Turma 2026"
                  />
                </div>
              </div>

              {/* ESCOLHA DO MODO DE PREENCHIMENTO: PRÉ-VENDA SIMPLIFICADA (PADRÃO) OU GRADE COMPLETA */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-800/50 bg-sky-950/20 px-3.5 py-2.5">
                <div>
                  <span className="text-xs font-bold text-sky-300 block">
                    {useSimplifiedMode
                      ? "Pré-Venda Simplificada — Modelagens, Quantidades e Briefing"
                      : "Modo Avançado — Grade Completa de Tamanhos e Personalizações"}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {useSimplifiedMode
                      ? "Salve sem preencher grade, nomes, números ou tecido/gola. Você vinculará cores, artes e grade após a aprovação das artes."
                      : "Use este modo apenas se já tiver toda a grade e especificações finais definidas agora."}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="btn-toggle-simplified-mode"
                  onClick={() => setUseSimplifiedMode((v) => !v)}
                  className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-sky-300 transition shrink-0"
                >
                  {useSimplifiedMode ? "Preencher grade completa agora" : "Voltar para Pré-Venda Simplificada"}
                </button>
              </div>

              {useSimplifiedMode ? (
                <div
                  data-testid="simplified-model-requirements-editor"
                  className="rounded-xl border border-sky-900/40 bg-sky-950/20 p-3.5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-sky-400" />
                      <span className="text-xs font-bold uppercase tracking-wider text-sky-400">
                        Modelagens e Quantidades Desejadas ({simplifiedReqs.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddSimplifiedReq}
                      disabled={catalogProducts.length === 0}
                      data-testid="btn-add-simplified-model"
                      className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed px-2.5 py-1 text-[11px] font-bold text-white shadow-sm transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Adicionar modelagem
                    </button>
                  </div>

                  {catalogProducts.length === 0 && !catalogLoading && (
                    <div
                      data-testid="empty-catalog-warning"
                      className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200 font-medium"
                    >
                      Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {simplifiedReqs.map((req, idx) => {
                      const cat = !req.isCustomModel
                        ? catalogProducts.find((p) => p.id === req.catalogProductId)
                        : null;
                      const unit = req.isCustomModel
                        ? parseMonetaryInput(req.unitPriceInput)
                        : cat
                        ? Number(cat.basePrice || 0)
                        : parseMonetaryInput(req.unitPriceInput);
                      const qty = Math.max(0, Math.floor(Number(req.negotiatedQuantity) || 0));
                      const sub = qty * unit;

                      return (
                        <div
                          key={req.uid}
                          data-testid={`simplified-model-row-${idx}`}
                          className="rounded-xl border border-slate-800 bg-slate-900/85 p-3 space-y-2.5"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                            <div className="sm:col-span-6">
                              <label className="text-[11px] text-slate-300 font-medium block mb-1">
                                Modelagem {idx + 1} *
                              </label>
                              <select
                                data-testid={`simplified-model-select-${idx}`}
                                value={req.isCustomModel ? "__LEGACY_CUSTOM__" : req.catalogProductId}
                                disabled={catalogProducts.length === 0 && !req.catalogProductId && !req.isCustomModel}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setSimplifiedReqs((prev) =>
                                    prev.map((item) => {
                                      if (item.uid !== req.uid) return item;
                                      const prod = catalogProducts.find((p) => p.id === val);
                                      if (!prod) return item;
                                      return {
                                        ...item,
                                        isCustomModel: false,
                                        catalogProductId: val,
                                        customModelName: "",
                                        unitPriceInput: Number(prod.basePrice || 0)
                                          .toFixed(2)
                                          .replace(".", ","),
                                      };
                                    })
                                  );
                                }}
                                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none disabled:opacity-60"
                              >
                                {catalogProducts.length === 0 && !req.catalogProductId && !req.isCustomModel && (
                                  <option value="">
                                    Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.
                                  </option>
                                )}
                                {req.isCustomModel && (
                                  <option value="__LEGACY_CUSTOM__">
                                    {req.customModelName || "Modelagem Legada"} (Legado — Preservado)
                                  </option>
                                )}
                                {!req.isCustomModel &&
                                  req.catalogProductId &&
                                  !catalogProducts.some((p) => p.id === req.catalogProductId) && (
                                    <option value={req.catalogProductId}>
                                      {req.customModelName || "Modelagem desativada"} (Desativada — vínculo preservado)
                                    </option>
                                  )}
                                {catalogProducts.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} — {formatCurrencyBR(Number(p.basePrice || 0))}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="sm:col-span-3">
                              <label className="text-[11px] text-slate-300 font-medium block mb-1">
                                Quantidade Desejada *
                              </label>
                              <input
                                type="number"
                                min="1"
                                step="1"
                                required
                                data-testid={`simplified-model-qty-${idx}`}
                                value={req.negotiatedQuantity}
                                onChange={(e) =>
                                  setSimplifiedReqs((prev) =>
                                    prev.map((item) =>
                                      item.uid === req.uid
                                        ? { ...item, negotiatedQuantity: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white font-mono focus:border-sky-500 focus:outline-none"
                              />
                            </div>

                            <div className="sm:col-span-2 text-right">
                              <span className="block text-[10px] text-slate-400">Subtotal</span>
                              <span className="font-mono text-xs font-bold text-emerald-400">
                                {formatCurrencyBR(sub)}
                              </span>
                            </div>

                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                disabled={simplifiedReqs.length <= 1}
                                onClick={() =>
                                  setSimplifiedReqs((prev) =>
                                    prev.length > 1 ? prev.filter((item) => item.uid !== req.uid) : prev
                                  )
                                }
                                className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-400 hover:text-rose-400 disabled:opacity-30"
                                title="Remover modelagem"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {req.isCustomModel && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                              <div>
                                <label className="text-[11px] text-amber-300 font-medium block mb-1">
                                  Nome do Modelo Personalizado *
                                </label>
                                <input
                                  type="text"
                                  required
                                  data-testid={`simplified-model-custom-name-${idx}`}
                                  value={req.customModelName}
                                  onChange={(e) =>
                                    setSimplifiedReqs((prev) =>
                                      prev.map((item) =>
                                        item.uid === req.uid
                                          ? { ...item, customModelName: e.target.value }
                                          : item
                                      )
                                    )
                                  }
                                  placeholder="Ex: Camisa Prime Dry Fit"
                                  className="w-full rounded-lg bg-slate-950 border border-amber-500/50 px-3 py-1.5 text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="text-[11px] text-amber-300 font-medium block mb-1">
                                  Valor Unitário (R$) *
                                </label>
                                <input
                                  type="text"
                                  required
                                  data-testid={`simplified-model-custom-price-${idx}`}
                                  value={req.unitPriceInput}
                                  onChange={(e) =>
                                    setSimplifiedReqs((prev) =>
                                      prev.map((item) =>
                                        item.uid === req.uid
                                          ? { ...item, unitPriceInput: e.target.value }
                                          : item
                                      )
                                    )
                                  }
                                  placeholder="Ex: 59,90"
                                  className="w-full rounded-lg bg-slate-950 border border-amber-500/50 px-3 py-1.5 text-xs text-white font-mono"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <QuotationModelagensEditor
                  models={models}
                  setModels={setModels}
                  catalogProducts={catalogProducts}
                  onAddModelagem={handleAddModelagem}
                  nextGradeKey={allocGradeKey}
                  accentColor="sky"
                />
              )}

              {/* Quantidade, Valor Orçado e Prazo Desejado */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Qtd. Total de Peças *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={totalQuantity}
                    readOnly
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium flex items-center justify-between">
                    <span>Subtotal do Orçamento (R$) *</span>
                    <span className="text-[10px] text-sky-400 font-normal">Cálculo automático</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={budgetAmount}
                    onChange={(e) => setBudgetAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Prazo Desejado</label>
                  <input
                    type="date"
                    value={desiredDeadline}
                    onChange={(e) => setDesiredDeadline(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Desconto, Entrada e Saldo a Pagar na Retirada */}
              {(() => {
                const subNum = Math.max(0, Number(budgetAmount || 0));
                const discNum = Math.max(0, Number(discountAmount || 0));
                const finalNum = Math.max(0, Number((subNum - discNum).toFixed(2)));
                const depNum = Math.max(0, Number(depositAmount || 0));
                const paidDep = confirmDeposit ? depNum : 0;
                const balNum = Math.max(0, Number((finalNum - paidDep).toFixed(2)));
                return (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
                    <div className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                      Desconto, Entrada e Saldo na Retirada
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-xs text-slate-300 font-medium">Desconto (R$)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max={subNum}
                          data-testid="input-quotation-discount"
                          value={discountAmount}
                          onChange={(e) => setDiscountAmount(e.target.value)}
                          className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-300 font-medium">Valor da Entrada (R$)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          max={finalNum}
                          data-testid="input-quotation-deposit"
                          value={depositAmount}
                          onChange={(e) => setDepositAmount(e.target.value)}
                          className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-col justify-end">
                        <label className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-xs text-emerald-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmDeposit}
                            onChange={(e) => setConfirmDeposit(e.target.checked)}
                            data-testid="checkbox-quotation-deposit-confirmed"
                            className="accent-emerald-500"
                          />
                          <span>Entrada já recebida</span>
                        </label>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-xs">
                      <span className="text-slate-400">
                        Subtotal: <strong className="text-slate-200">{formatCurrencyBR(subNum)}</strong> · Desconto:{" "}
                        <strong className="text-rose-400">-{formatCurrencyBR(discNum)}</strong>
                      </span>
                      <span className="text-emerald-300 font-bold">
                        Valor Final: {formatCurrencyBR(finalNum)}
                      </span>
                      <span className="text-amber-300 font-bold">
                        Saldo na retirada: {formatCurrencyBR(balNum)}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Autorização por PIN para pedidos abaixo de 10 peças */}
              {Number(totalQuantity) >= 1 && Number(totalQuantity) < 10 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-amber-300 font-semibold text-xs">
                      <KeyRound className="h-4 w-4 text-amber-400 shrink-0" />
                      <span>Autorização Gerencial Obrigatória ({totalQuantity} peças &lt; 10)</span>
                    </div>
                    {isEditMode && currentApproval && currentApproval.qty === Number(totalQuantity) ? (
                      <span className="flex items-center gap-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 text-[11px] font-bold">
                        <ShieldCheck className="h-3.5 w-3.5" /> Aprovado
                      </span>
                    ) : (
                      <span className="rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 px-2 py-0.5 text-[11px] font-bold">
                        Requer PIN
                      </span>
                    )}
                  </div>

                  {isEditMode && currentApproval && currentApproval.qty === Number(totalQuantity) ? (
                    <div className="text-[11px] text-emerald-200/90 bg-emerald-950/40 p-2.5 rounded-lg border border-emerald-800/50">
                      Esta quantidade já possui aprovação registrada por <strong>{currentApproval.by || "Gestor/Administrador"}</strong>
                      {currentApproval.at && ` em ${new Date(currentApproval.at).toLocaleString("pt-BR")}`}. Se a quantidade não for alterada, não é necessário redigitar o PIN.
                    </div>
                  ) : (
                    <>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        Pedidos com menos de 10 peças exigem a validação de um Gestor ou Administrador através do seu PIN de segurança.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">Gestor / Administrador:</label>
                          <select
                            value={selectedManagerId}
                            onChange={(e) => setSelectedManagerId(e.target.value)}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            <option value="">Qualquer Gestor ou Administrador</option>
                            {eligibleManagers.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name} ({m.role})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">PIN de Autorização *:</label>
                          <input
                            type="password"
                            maxLength={8}
                            placeholder="Digite o PIN (4 a 6 dígitos)"
                            value={managerPin}
                            onChange={(e) => setManagerPin(e.target.value)}
                            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none font-mono tracking-widest placeholder:font-sans placeholder:tracking-normal"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              <div>
                <label className="text-xs text-slate-300 font-medium">Produtos Solicitados</label>
                <input
                  type="text"
                  value={productsSummary}
                  onChange={(e) => setProductsSummary(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  placeholder="Ex: 50x Regata Confort Esportiva (Dry Fit Tradicional)"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Briefing Inicial para o Designer</label>
                  <textarea
                    rows={3}
                    value={briefingText}
                    onChange={(e) => setBriefingText(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Descreva cores desejadas, escudo, referências visuais e ideias do cliente..."
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Observações da Ficha / Produção</label>
                  <textarea
                    rows={3}
                    value={observations}
                    onChange={(e) => setObservations(e.target.value)}
                    data-testid="input-quotation-observations"
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                    placeholder="Observações comerciais, entregas parciais ou notas técnicas gerais..."
                  />
                </div>
              </div>

              {/* SEÇÃO DE ARQUIVOS ANEXOS MULTIPLOS COM PROGRESSO E RETRY */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div>
                    <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                      <Paperclip className="h-4 w-4 text-sky-400" />
                      Anexar Arquivos e Referências Visuais
                    </h4>
                    <span className="text-[11px] text-slate-400">
                      Formatos: PNG, JPG, JPEG, PDF, CDR, PSD, AI e outros | Limite: até 3GB por arquivo
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-950 hover:bg-sky-900 border border-sky-800 text-xs font-semibold text-sky-300 cursor-pointer transition w-fit">
                    <UploadCloud className="h-3.5 w-3.5" />
                    Selecionar Arquivos
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      onChange={handleFilesSelected}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* Anexos já existentes da ficha (modo edição) */}
                {existingAttachments.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[11px] font-semibold text-slate-400 block">
                      Anexos Já Vinculados ({existingAttachments.length}):
                    </span>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {existingAttachments.map((att) => (
                        <div
                          key={att.id}
                          className="flex items-center justify-between p-2 rounded-lg bg-slate-900 border border-slate-800 text-xs"
                        >
                          <div className="flex items-center gap-2 truncate">
                            <FileCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                            <span className="text-slate-200 truncate font-mono text-[11px]" title={att.fileName}>
                              {att.originalName || att.fileName}
                            </span>
                            {att.fileSize && (
                              <span className="text-[10px] text-slate-500">
                                ({formatFileSize(att.fileSize)})
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => api.downloadFile(att.fileUrl, att.originalName || att.fileName)}
                              className="text-sky-400 hover:text-sky-300 p-1"
                              title="Baixar arquivo original"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteExistingAttachment(att.id)}
                              className="text-rose-400 hover:text-rose-300 p-1"
                              title="Remover anexo"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Fila de arquivos selecionados para envio com barra de progresso */}
                {uploadQueue.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <span className="text-[11px] font-semibold text-slate-400 block">
                      Novos Arquivos Selecionados ({uploadQueue.length}):
                    </span>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {uploadQueue.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 truncate">
                              <Paperclip className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span className="text-slate-200 truncate font-mono text-[11px]" title={item.name}>
                                {item.name}
                              </span>
                              <span className="text-[10px] text-slate-500">
                                ({formatFileSize(item.size)})
                              </span>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {item.status === "uploading" && (
                                <span className="text-[10px] text-sky-400 font-mono animate-pulse">
                                  Enviando {item.progress}%
                                </span>
                              )}
                              {item.status === "success" && (
                                <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                                  <CheckCircle className="h-3 w-3" /> Concluído
                                </span>
                              )}
                              {item.status === "error" && (
                                <div className="flex items-center gap-1">
                                  <span className="text-[10px] font-semibold text-rose-400">Falha</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRetryUpload(item.id)}
                                    className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-medium transition"
                                  >
                                    Reenviar
                                  </button>
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveQueueItem(item.id)}
                                className="text-slate-500 hover:text-rose-400 p-0.5"
                                title="Remover da lista"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Barra de progresso */}
                          {item.status === "uploading" && (
                            <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="bg-sky-500 h-full transition-all duration-200"
                                style={{ width: `${item.progress}%` }}
                              />
                            </div>
                          )}

                          {item.status === "error" && item.error && (
                            <p className="text-[10px] text-rose-300">{item.error}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSubmitting && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                  {isEditMode ? "Salvar Alterações" : "Criar Solicitação"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DETALHES COMPLETOS DA OPORTUNIDADE (EXIBE TODOS OS DADOS DA IMAGEM) */}
      {selectedQuotation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2.5 sm:p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-6 shadow-2xl max-h-[94dvh] overflow-y-auto overscroll-contain space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-sky-400 bg-sky-950 px-2 py-0.5 rounded border border-sky-800">
                    {selectedQuotation.quotationNumber}
                  </span>
                  <span className="text-xs font-semibold text-slate-400">
                    Status: <strong className="text-sky-300">{selectedQuotation.status}</strong>
                  </span>
                </div>
                <h3 className="text-lg sm:text-xl font-bold text-white mt-1.5 break-words">{selectedQuotation.teamName}</h3>
                <p className="text-xs text-slate-400">
                  Vendedor Responsável: <strong className="text-slate-200">{selectedQuotation.seller?.name || "Eu"}</strong>
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2">
                {(selectedQuotation.status !== "CONVERTIDA_VENDA" && !selectedQuotation.productionOrder) ||
                isReturnedFromSac(selectedQuotation) ? (
                  <button
                    type="button"
                    data-testid="btn-edit-prevenda-sheet"
                    onClick={() => openEditModal(selectedQuotation)}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      isReturnedFromSac(selectedQuotation)
                        ? "bg-amber-600 hover:bg-amber-500 border-amber-500 text-white shadow-md"
                        : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200"
                    }`}
                  >
                    <Edit className={`h-3.5 w-3.5 ${isReturnedFromSac(selectedQuotation) ? "text-white" : "text-sky-400"}`} />
                    {isReturnedFromSac(selectedQuotation) ? "Editar Ficha (Retorno SAC)" : "Editar Ficha"}
                  </button>
                ) : (
                  <span className="rounded bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                    Modo Consulta ({selectedQuotation.productionOrder?.opNumber || "OP Gerada"})
                  </span>
                )}

                {canPrintConvertedQuotation(selectedQuotation) && (
                  <button
                    type="button"
                    onClick={() => openOpPrintModal(selectedQuotation)}
                    data-testid="btn-print-op-prevenda"
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white shadow-lg shadow-emerald-600/25 transition"
                    title="Imprimir Ficha (A4 / PDF)"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {selectedQuotation.productionOrder?.id ? "Imprimir Ficha da OP" : "Imprimir Orçamento"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSheetQuotationId(selectedQuotation.id);
                    setIsSheetModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-950 hover:bg-sky-900 border border-sky-800 px-3 py-1.5 text-xs font-semibold text-sky-300 transition"
                  title="Abrir Ficha Universal do Pedido"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Ver Ficha Completa
                </button>

                <button
                  type="button"
                  aria-label="Fechar"
                  onClick={() => setSelectedQuotation(null)}
                  className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 px-2.5 py-1.5 text-slate-300 hover:bg-slate-700 hover:text-white transition"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* AÇÕES DE AVANÇO RÁPIDO DO KANBAN */}
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-400 mr-2">Mover Status:</span>
              {selectedQuotation.status === "NOVA_SOLICITACAO" && (
                <button
                  onClick={() => handleMoveStatus(selectedQuotation.id, "ORCAMENTO_PREPARACAO")}
                  className="rounded bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 px-3 py-1 text-xs font-medium hover:bg-indigo-600 hover:text-white transition"
                >
                  Em Preparação →
                </button>
              )}
              {selectedQuotation.status === "ORCAMENTO_PREPARACAO" && (
                <button
                  onClick={() => handleMoveStatus(selectedQuotation.id, "ORCAMENTO_ENVIADO")}
                  className="rounded bg-amber-600/20 text-amber-300 border border-amber-500/30 px-3 py-1 text-xs font-medium hover:bg-amber-600 hover:text-white transition"
                >
                  Orçamento Enviado →
                </button>
              )}
              {selectedQuotation.status === "ORCAMENTO_ENVIADO" && (
                <button
                  onClick={() => handleMoveStatus(selectedQuotation.id, "SOLICITACAO_ARTE")}
                  className="rounded bg-purple-600/20 text-purple-300 border border-purple-500/30 px-3 py-1 text-xs font-medium hover:bg-purple-600 hover:text-white transition"
                >
                  Enviar ao Designer (Solicitação de Arte) →
                </button>
              )}

              {/* AGUARDANDO APROVAÇÃO DA ARTE: Decisão do cliente (Multi-Arte lado a lado ou legado) */}
              {selectedQuotation.status === "AGUARDANDO_APROVACAO_ARTE" && (
                (!currentUser || currentUser.role === "ADMIN" || currentUser.role === "GESTOR" || selectedQuotation.sellerId === currentUser.id) ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {Array.isArray(selectedQuotation.artworks) && selectedQuotation.artworks.length > 0 ? (
                      <button
                        type="button"
                        data-testid="btn-open-multi-art-approval"
                        onClick={() => setIsMultiArtApprovalOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white px-3.5 py-1.5 text-xs font-bold shadow-md shadow-purple-600/30 transition"
                      >
                        <Palette className="h-3.5 w-3.5" />
                        Avaliar / Aprovar Artes Lado a Lado ({selectedQuotation.artworks.length})
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenRevisionModal(selectedQuotation)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600/20 text-rose-300 border border-rose-500/40 hover:bg-rose-600 hover:text-white px-3 py-1.5 text-xs font-semibold shadow-sm transition"
                          title="Solicitar alterações ao designer responsável com base no parecer do cliente"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Alteração de arte
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenReviewApproveModal(selectedQuotation)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600 hover:text-white px-3 py-1.5 text-xs font-semibold shadow-sm transition"
                          title="Revisar ficha e registrar aprovação formal da arte pelo cliente"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Arte aprovada
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-slate-500 italic">
                    Apenas o vendedor responsável ({selectedQuotation.seller?.name || "titular"}) ou Gestão podem registrar a decisão sobre a arte.
                  </span>
                )
              )}

              {/* ARTE EM ALTERAÇÃO */}
              {selectedQuotation.status === "ARTE_EM_ALTERACAO" && (
                <span className="text-xs text-rose-400 font-medium flex items-center gap-1.5 bg-rose-950/40 border border-rose-800/60 px-3 py-1 rounded-lg">
                  <RotateCcw className="h-3.5 w-3.5 animate-spin" />
                  Arte em Alteração: Devolvida para a fila do Designer ({selectedQuotation.designer?.name || "Designer"})
                </span>
              )}

              {/* ORCAMENTO APROVADO */}
              {selectedQuotation.status === "ORCAMENTO_APROVADO" && (
                <>
                  {selectedQuotation.isArtworkApproved ? (
                    (!currentUser || currentUser.role === "ADMIN" || currentUser.role === "GESTOR" || selectedQuotation.sellerId === currentUser.id) && (
                      <div className="flex flex-wrap items-center gap-2">
                        {Array.isArray(selectedQuotation.artworks) && selectedQuotation.artworks.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setIsMultiArtApprovalOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600/25 hover:bg-purple-600 text-purple-200 hover:text-white border border-purple-500/40 px-3 py-1.5 text-xs font-semibold transition"
                          >
                            <Palette className="h-3.5 w-3.5" />
                            Artes ({selectedQuotation.artworks.filter((a: any) => a.status === "APPROVED").length}/{selectedQuotation.artworks.length})
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="btn-open-production-groups"
                          onClick={() => setIsProductionGroupsOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white px-3 py-1.5 text-xs font-bold shadow-md shadow-sky-600/25 transition"
                        >
                          <Layers className="h-3.5 w-3.5" />
                          Montar Grupos de Produção ({selectedQuotation.productionGroups?.length || 0})
                        </button>
                        <button
                          type="button"
                          data-testid="btn-open-convert-op"
                          onClick={() => handleOpenReviewApproveModal(selectedQuotation, true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs font-semibold shadow-md shadow-emerald-600/30 transition"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                          Revisar e converter em OP
                        </button>
                      </div>
                    )
                  ) : (
                    <button
                      onClick={() => handleMoveStatus(selectedQuotation.id, "SOLICITACAO_ARTE")}
                      className="rounded bg-purple-600/20 text-purple-300 border border-purple-500/30 px-3 py-1 text-xs font-medium hover:bg-purple-600 hover:text-white transition"
                    >
                      Solicitar Arte →
                    </button>
                  )}
                </>
              )}

              {selectedQuotation.status === "CONVERTIDA_VENDA" && !isReturnedFromSac(selectedQuotation) && (
                <span className="text-xs text-emerald-400 font-medium flex items-center gap-1 bg-emerald-950/40 border border-emerald-800/60 px-3 py-1 rounded-lg">
                  <CheckCircle className="h-3.5 w-3.5" />
                  Convertida em OP e encaminhada ao SAC Interno
                </span>
              )}

              {isReturnedFromSac(selectedQuotation) && (
                <div className="w-full rounded-xl border border-rose-500/50 bg-rose-950/30 p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-rose-100 space-y-0.5">
                    <div className="font-bold text-rose-300 uppercase tracking-wider text-[10px]">
                      OP {selectedQuotation.productionOrder?.opNumber} devolvida pelo SAC Interno — Edição Liberada
                    </div>
                    <p>
                      <strong>Motivo:</strong>{" "}
                      {selectedQuotation.productionOrder?.sacRejectionReason || "Ajuste solicitado pelo SAC Interno."}
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="btn-resubmit-sac-prevenda"
                    onClick={() => {
                      setResubmitNotes("");
                      setResubmitError("");
                      setResubmitModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-bold text-white transition shadow-md"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reenviar ao SAC Interno
                  </button>
                </div>
              )}
            </div>

            {/* ACEITE COMERCIAL + SOLICITAÇÃO DE ARTE NA MESMA FICHA */}
            {selectedQuotation.status !== "CONVERTIDA_VENDA" &&
              !selectedQuotation.productionOrder &&
              ["NOVA_SOLICITACAO", "ORCAMENTO_PREPARACAO", "ORCAMENTO_ENVIADO", "AGUARDANDO_RESPOSTA"].includes(
                selectedQuotation.status
              ) &&
              (!currentUser ||
                currentUser.role === "ADMIN" ||
                currentUser.role === "GESTOR" ||
                selectedQuotation.sellerId === currentUser.id) && (
                <form
                  onSubmit={handleAcceptAndRequestArt}
                  data-testid="accept-and-request-art-card"
                  className="rounded-xl border border-emerald-500/40 bg-emerald-950/15 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/40 pb-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                        Aceite do Cliente & Solicitar Arte ao Arte-Finalista
                      </h4>
                    </div>
                    {selectedQuotation.commercialTermsAccepted && (
                      <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        Termos aceitos ✓
                      </span>
                    )}
                  </div>

                  {acceptError && (
                    <div className="rounded-lg bg-rose-500/15 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                      {acceptError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] text-slate-300 font-medium block mb-1">
                        Data de Entrega Acordada *
                      </label>
                      <input
                        type="date"
                        required
                        data-testid="input-accept-deadline"
                        value={acceptDeadline}
                        onChange={(e) => setAcceptDeadline(e.target.value)}
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-300 font-medium block mb-1">
                        Confirmado por (Cliente) *
                      </label>
                      <input
                        type="text"
                        required
                        data-testid="input-accept-by"
                        value={acceptByPerson}
                        onChange={(e) => setAcceptByPerson(e.target.value)}
                        placeholder="Nome do responsável"
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-300 font-medium block mb-1">
                        Observações do Aceite
                      </label>
                      <input
                        type="text"
                        data-testid="input-accept-notes"
                        value={acceptNotes}
                        onChange={(e) => setAcceptNotes(e.target.value)}
                        placeholder="Ex: Sinal confirmado, termos aceitos"
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                  </div>

                  {selectedQuotation.totalQuantity < 10 &&
                    selectedQuotation.minQtyApprovedQuantity !== selectedQuotation.totalQuantity && (
                      <div className="rounded-lg bg-amber-950/40 border border-amber-600/40 p-2.5 flex flex-wrap items-center gap-3 text-xs">
                        <span className="text-amber-300 font-semibold">
                          Pedido &lt; 10 peças ({selectedQuotation.totalQuantity} pcs) — Informe PIN do Gestor/Admin:
                        </span>
                        <input
                          type="password"
                          maxLength={8}
                          value={acceptPin}
                          onChange={(e) => setAcceptPin(e.target.value)}
                          placeholder="PIN (4-6 dígitos)"
                          className="rounded bg-slate-950 border border-amber-500/50 px-2.5 py-1 text-xs text-white font-mono"
                        />
                      </div>
                    )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={isSubmittingAccept}
                      data-testid="btn-confirm-accept-and-request-art"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white shadow-md shadow-emerald-600/30 transition"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {isSubmittingAccept
                        ? "Registrando..."
                        : "Confirmar Aceite e Solicitar Arte ao Arte-Finalista"}
                    </button>
                  </div>
                </form>
              )}

            {/* RESUMO DE ACEITE COMERCIAL QUANDO JÁ REGISTRADO */}
            {selectedQuotation.commercialTermsAccepted && (
              <div className="rounded-xl border border-emerald-700/40 bg-emerald-950/20 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-emerald-300 flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  Aceite comercial registrado por <strong>{selectedQuotation.commercialTermsAcceptedBy || "Cliente"}</strong>
                  {selectedQuotation.commercialTermsAcceptedAt
                    ? ` em ${new Date(selectedQuotation.commercialTermsAcceptedAt).toLocaleDateString("pt-BR")}`
                    : ""}
                </span>
                {selectedQuotation.desiredDeadline && (
                  <span className="text-amber-300 font-mono font-bold">
                    Entrega acordada: {formatCalendarDateBR(selectedQuotation.desiredDeadline)}
                  </span>
                )}
              </div>
            )}

            {/* GALERIA MULTI-ARTE DA FICHA */}
            {Array.isArray(selectedQuotation.artworks) && selectedQuotation.artworks.length > 0 && (
              <div
                data-testid="details-multi-artworks-section"
                className="rounded-xl border border-purple-500/30 bg-purple-950/15 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-purple-900/40 pb-2">
                  <div className="flex items-center gap-2">
                    <Palette className="h-4 w-4 text-purple-400" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-purple-300">
                      Artes da Ficha ({selectedQuotation.artworks.length} total ·{" "}
                      {selectedQuotation.artworks.filter((a: any) => a.status === "APPROVED").length} aprovada(s))
                    </h4>
                  </div>
                  {((selectedQuotation.status !== "CONVERTIDA_VENDA" &&
                    ["AGUARDANDO_APROVACAO_ARTE", "ORCAMENTO_APROVADO"].includes(selectedQuotation.status)) ||
                    isReturnedFromSac(selectedQuotation)) && (
                      <button
                        type="button"
                        onClick={() => setIsMultiArtApprovalOpen(true)}
                        className="rounded-lg bg-purple-600 hover:bg-purple-500 px-3 py-1 text-[11px] font-bold text-white transition"
                      >
                        Avaliar / Aprovar Lado a Lado
                      </button>
                    )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {selectedQuotation.artworks.map((art: any) => {
                    const ver =
                      (art.approvedVersionId
                        ? (art.versions || []).find((v: any) => v.id === art.approvedVersionId)
                        : null) || (art.versions || [])[0];
                    const files: any[] = ver?.files || [];
                    const preview = files.find(
                      (f) => f.fileRole === "PREVIEW" || ["PNG", "JPG", "JPEG", "WEBP"].includes((f.fileExtension || "").toUpperCase())
                    );
                    return (
                      <div
                        key={art.id}
                        className={`rounded-lg border p-2.5 space-y-2 text-xs ${
                          art.status === "APPROVED"
                            ? "border-emerald-600/50 bg-emerald-950/15"
                            : art.status === "REVISION_REQUESTED"
                            ? "border-rose-600/50 bg-rose-950/15"
                            : "border-slate-800 bg-slate-950/70"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-bold text-purple-300">{art.code}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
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
                              ? "Ajuste"
                              : `v${art.currentVersionNumber}`}
                          </span>
                        </div>
                        <p className="font-semibold text-white truncate" title={art.name}>
                          {art.name}
                        </p>
                        {preview && (
                          <div className="flex justify-center rounded bg-slate-900 p-1.5 border border-slate-800">
                            <img
                              src={api.getAuthenticatedFileUrl(preview.fileUrl)}
                              alt={art.name}
                              className="h-24 object-contain"
                            />
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1">
                          {files.map((f: any) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => api.downloadFile(f.fileUrl, f.originalName || f.fileName)}
                              className="inline-flex items-center gap-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 px-1.5 py-0.5 text-[10px] text-sky-300"
                            >
                              <Download className="h-2.5 w-2.5" />
                              {f.viewLabel || f.fileExtension}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* MODELAGENS NEGOCIADAS + SALDO + GRUPOS DE PRODUÇÃO */}
            {(selectedQuotation.modelRequirements?.length > 0 || selectedQuotation.productionGroups?.length > 0) && (
              <div
                data-testid="details-production-groups-section"
                className="rounded-xl border border-sky-500/30 bg-sky-950/15 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-900/40 pb-2">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-sky-400" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-sky-300">
                      Modelagens Negociadas & Grupos de Produção ({selectedQuotation.productionGroups?.length || 0} grupo(s))
                    </h4>
                  </div>
                  {(selectedQuotation.status !== "CONVERTIDA_VENDA" || isReturnedFromSac(selectedQuotation)) &&
                    selectedQuotation.isArtworkApproved && (
                    <button
                      type="button"
                      onClick={() => setIsProductionGroupsOpen(true)}
                      className="rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1 text-[11px] font-bold text-white transition"
                    >
                      Montar / Editar Grupos de Produção
                    </button>
                  )}
                </div>

                {selectedQuotation.modelBalances?.entries?.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    {selectedQuotation.modelBalances.entries.map((b: any) => (
                      <div
                        key={b.modelRequirementId}
                        className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 ${
                          b.isBalanced
                            ? "border-emerald-700/50 bg-emerald-950/20"
                            : "border-amber-700/50 bg-amber-950/20"
                        }`}
                      >
                        <div className="min-w-0">
                          <strong className="text-white block truncate">{b.productModel}</strong>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {b.allocatedQuantity} / {b.negotiatedQuantity} pcs
                          </span>
                        </div>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold font-mono shrink-0 ${
                            b.isBalanced ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {b.isBalanced ? "OK ✓" : b.remainingQuantity > 0 ? `Saldo: ${b.remainingQuantity}` : `Excesso: ${Math.abs(b.remainingQuantity)}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedQuotation.productionGroups?.length > 0 && (
                  <div className="space-y-2">
                    {selectedQuotation.productionGroups.map((pg: any, idx: number) => (
                      <div
                        key={pg.id || idx}
                        className="rounded-lg border border-slate-800 bg-slate-950/80 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-white">
                            {pg.productModel} · <span className="text-sky-300">{pg.colorName}</span> ·{" "}
                            <span className="text-purple-300">
                              {pg.artworkCodeSnapshot || pg.artworkNameSnapshot || "Sem arte"}
                              {pg.artworkVersionSnapshot ? ` (v${pg.artworkVersionSnapshot})` : ""}
                            </span>
                          </strong>
                          <span className="font-mono font-bold text-emerald-400">
                            {pg.totalQuantity} pcs
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                          {pg.fabricType && <span>Tecido: <strong className="text-slate-200">{pg.fabricType}</strong></span>}
                          {pg.collarType && <span>Gola: <strong className="text-slate-200">{pg.collarType}</strong></span>}
                          {pg.printPosition && <span>Estampa: <strong className="text-slate-200">{pg.printPosition}</strong></span>}
                          {pg.optionals && <span>Opcionais: <strong className="text-amber-300">{pg.optionals}</strong></span>}
                        </div>
                        {pg.items?.some((it: any) => it.customName || it.customNumber) && (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {pg.items
                              .filter((it: any) => it.customName || it.customNumber)
                              .slice(0, 12)
                              .map((it: any, pIdx: number) => (
                                <span
                                  key={it.id || pIdx}
                                  className="rounded bg-slate-900 border border-slate-700 px-2 py-0.5 text-[10px] text-slate-200 font-mono"
                                >
                                  {it.gender?.slice(0, 4)}. {it.size} · {it.customName || "—"} · {it.customNumber ?? "—"}
                                </span>
                              ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* SEÇÃO DA ARTE DESENVOLVIDA / VERSÕES ENVIADAS PARA APROVAÇÃO */}
            {selectedQuotation.designBrief?.versions && selectedQuotation.designBrief.versions.length > 0 && (() => {
              const versions = selectedQuotation.designBrief.versions;
              const latestVersion = versions[0];
              const previousVersions = versions.slice(1);

              return (
                <div className="rounded-xl border border-purple-500/30 bg-purple-950/15 p-4 space-y-4">
                  <div className="flex items-center justify-between border-b border-purple-900/40 pb-2">
                    <div className="flex items-center gap-2">
                      <Palette className="h-4 w-4 text-purple-400" />
                      <h4 className="text-xs font-bold uppercase tracking-wider text-purple-300">
                        Versão da Arte Enviada para Aprovação
                      </h4>
                    </div>
                    <span className="rounded bg-purple-900/60 border border-purple-700/50 px-2 py-0.5 text-[11px] font-bold text-purple-200">
                      v{latestVersion.versionNumber} ({versions.length} {versions.length === 1 ? "versão" : "versões"})
                    </span>
                  </div>

                  {/* Card da Versão Atual */}
                  <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-3.5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-white bg-slate-800 border border-slate-700 px-2 py-0.5 rounded">
                          Versão {latestVersion.versionNumber}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                            latestVersion.status === "APPROVED"
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                              : latestVersion.status === "REVISION_REQUESTED"
                              ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                              : "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40"
                          }`}
                        >
                          {latestVersion.status === "APPROVED"
                            ? "Arte Aprovada"
                            : latestVersion.status === "REVISION_REQUESTED"
                            ? "Alteração Solicitada"
                            : "Aguardando Aprovação do Cliente"}
                        </span>
                      </div>

                      {latestVersion.previewUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            api.downloadFile(
                              latestVersion.previewUrl,
                              `arte-v${latestVersion.versionNumber}-${selectedQuotation.teamName || selectedQuotation.quotationNumber}.png`
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white px-3 py-1.5 text-xs font-semibold shadow-md shadow-sky-600/30 transition self-start sm:self-auto"
                          title="Baixar arte original em alta resolução para apresentar ao cliente"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Baixar arte (v{latestVersion.versionNumber})
                        </button>
                      )}
                    </div>

                    <div className="text-xs text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        Arte-finalista / Designer:{" "}
                        <strong className="text-slate-200">
                          {latestVersion.designer?.name || selectedQuotation.designer?.name || "Designer"}
                        </strong>
                      </span>
                      <span>
                        Data de envio:{" "}
                        <strong className="text-slate-200">
                          {new Date(latestVersion.createdAt).toLocaleString("pt-BR")}
                        </strong>
                      </span>
                    </div>

                    {latestVersion.changeNotes && (
                      <div className="text-xs bg-slate-900/90 p-2.5 rounded-lg border border-slate-800 text-slate-300">
                        <span className="text-slate-400 font-semibold block text-[11px] mb-0.5">Notas do Designer:</span>
                        {latestVersion.changeNotes}
                      </div>
                    )}

                    {/* Preview Thumbnail */}
                    {latestVersion.previewUrl && (
                      <div className="flex justify-center p-2 rounded-lg bg-slate-900/60 border border-slate-800">
                        <img
                          src={api.getAuthenticatedFileUrl(latestVersion.previewUrl)}
                          alt={`Mockup da Arte v${latestVersion.versionNumber}`}
                          className="max-h-60 rounded object-contain border border-slate-700 bg-slate-950"
                        />
                      </div>
                    )}
                  </div>

                  {/* Histórico das Versões Anteriores */}
                  {previousVersions.length > 0 && (
                    <div className="pt-2 border-t border-purple-900/40 space-y-2">
                      <span className="text-[11px] font-semibold text-slate-400 block">
                        Histórico de Versões Anteriores ({previousVersions.length}):
                      </span>
                      <div className="space-y-2">
                        {previousVersions.map((prevVer: any) => (
                          <div
                            key={prevVer.id}
                            className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/80 border border-slate-800 text-xs"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-300 bg-slate-800 px-2 py-0.5 rounded">
                                v{prevVer.versionNumber}
                              </span>
                              <div>
                                <p className="text-slate-200 font-medium">{prevVer.changeNotes || "Versão enviada"}</p>
                                <span className="text-[11px] text-slate-500">
                                  {prevVer.designer?.name || "Designer"} · {new Date(prevVer.createdAt).toLocaleDateString("pt-BR")}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                                  prevVer.status === "APPROVED"
                                    ? "bg-emerald-500/20 text-emerald-300"
                                    : prevVer.status === "REVISION_REQUESTED"
                                    ? "bg-rose-500/20 text-rose-300"
                                    : "bg-slate-700 text-slate-300"
                                }`}
                              >
                                {prevVer.status === "APPROVED"
                                  ? "Aprovada"
                                  : prevVer.status === "REVISION_REQUESTED"
                                  ? "Ajustada"
                                  : "Submetida"}
                              </span>
                              {prevVer.previewUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    api.downloadFile(
                                      prevVer.previewUrl,
                                      `arte-v${prevVer.versionNumber}-${selectedQuotation.teamName || selectedQuotation.quotationNumber}.png`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2 py-1 text-[11px] text-sky-400 font-semibold transition"
                                  title="Baixar esta versão anterior"
                                >
                                  <Download className="h-3 w-3" />
                                  Baixar
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* DADOS COMPLETOS DA FICHA DE PRÉ-VENDA (CONFORME IMAGEM DE REFERÊNCIA) */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400 border-b border-slate-800 pb-2">
                Dados da Pré-Venda
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block font-medium">Cliente / Empresa</span>
                  <strong className="text-white text-sm">{selectedQuotation.customer?.companyName || "N/A"}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Contato Responsável</span>
                  <strong className="text-white text-sm">{selectedQuotation.customer?.contactName || "N/A"}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Telefone / WhatsApp</span>
                  <strong className="text-white text-sm">{selectedQuotation.customer?.phone || "N/A"}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block font-medium">Nome do Time / Equipe</span>
                  <strong className="text-white text-sm">{selectedQuotation.teamName}</strong>
                </div>
              </div>

              {/* Especificações de Todas as Modelagens e Opcionais */}
              {selectedQuotation.items && selectedQuotation.items.length > 0 && (() => {
                const displayGroups = groupItemsForDisplay(selectedQuotation.items);
                return (
                  <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 text-xs font-medium">
                        Modelagens da Ficha ({displayGroups.length}):
                      </span>
                      <span className="text-xs font-mono font-bold text-emerald-400">
                        Total: {selectedQuotation.totalQuantity} pcs · {formatCurrencyBR(Number(selectedQuotation.budgetAmount || 0))}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {displayGroups.map((group) => (
                        <div
                          key={group.key}
                          className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-sky-500/20 border border-sky-500/40 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                                Modelagem {group.index}
                              </span>
                              <strong className="text-white">
                                {group.isCustomModel ? `Outros: ${group.modelName}` : group.modelName}
                              </strong>
                            </div>
                            <span className="font-mono font-bold text-emerald-400">
                              {group.totalQuantity} pcs
                              {group.subtotalAmount !== undefined ? ` · ${formatCurrencyBR(group.subtotalAmount)}` : ""}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                            <div>
                              <span className="text-slate-500">Tecido:</span>{" "}
                              <strong>{group.isCustomFabric ? `Outros: ${group.fabricName}` : group.fabricName}</strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Gola:</span>{" "}
                              <strong>{group.isCustomCollar ? `Outros: ${group.collarName}` : group.collarName}</strong>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {group.optionalsList.length > 0 ? (
                              group.optionalsList.map((c, idx) => (
                                <span
                                  key={idx}
                                  className="px-2 py-0.5 rounded bg-sky-950 text-sky-300 border border-sky-800 text-[11px] font-medium"
                                >
                                  {c}
                                </span>
                              ))
                            ) : (
                              <span className="text-slate-500 italic text-[11px]">Nenhum opcional selecionado</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Grade e Modelos Solicitados */}
              {selectedQuotation.items && selectedQuotation.items.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80 text-xs">
                  <span className="text-slate-400 block font-medium mb-1.5">
                    Grade e Modelos Solicitados ({selectedQuotation.items.length}):
                  </span>
                  <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                        <tr>
                          <th className="p-2">Modelo</th>
                          <th className="p-2">Tecido / Gola</th>
                          <th className="p-2 text-center">Gênero / Tam.</th>
                          <th className="p-2">Personalização</th>
                          <th className="p-2 text-center">Qtd</th>
                          <th className="p-2 text-right">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {selectedQuotation.items.map((it: any, idx: number) => (
                          <tr key={it.id || idx}>
                            <td className="p-2 text-slate-200 font-medium">
                              {it.isCustomModel ? `Outros: ${it.customModelName || it.productModel}` : it.productModel}
                            </td>
                            <td className="p-2 text-slate-400">
                              {it.isCustomFabric ? `Outros: ${it.customFabricName || it.fabricType}` : it.fabricType || "Dry Fit"} ·{" "}
                              {it.isCustomCollar ? `Outros: ${it.customCollarName || it.collarType}` : it.collarType || "Gola Careca"}
                            </td>
                            <td className="p-2 text-center text-slate-300">
                              {GENDER_OPTIONS.find((g) => g.value === it.gender)?.label || it.gender || "Unissex"} / <span className="font-bold text-sky-400">{it.size || "M"}</span>
                            </td>
                            <td className="p-2 text-slate-300 font-mono text-xs">
                              {it.customName || it.customNumber ? (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-950/60 border border-sky-800/60 text-sky-300 text-[11px]">
                                  {it.customName ? <span>Nome: <strong>{it.customName}</strong></span> : null}
                                  {it.customName && it.customNumber ? <span>•</span> : null}
                                  {it.customNumber ? <span>Nº: <strong>{it.customNumber}</strong></span> : null}
                                </span>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                            <td className="p-2 text-center font-bold text-white">{it.quantity}</td>
                            <td className="p-2 text-right font-mono text-emerald-400">
                              R$ {Number(it.subtotal || (it.unitPrice ? it.unitPrice * it.quantity : 0)).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Quantidade, Valor e Prazo */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800/80 text-xs">
                <div>
                  <span className="text-slate-400 block">Qtd. Total de Peças</span>
                  <strong className="text-white text-base">{selectedQuotation.totalQuantity} pcs</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Valor Orçado</span>
                  <strong className="text-emerald-400 text-base">
                    R$ {Number(selectedQuotation.budgetAmount || 0).toFixed(2)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Prazo Desejado</span>
                  <strong className="text-amber-300 text-sm">
                    {selectedQuotation.desiredDeadline
                      ? formatCalendarDateBR(selectedQuotation.desiredDeadline)
                      : "A definir"}
                  </strong>
                </div>
              </div>

              {/* Produtos Solicitados */}
              {selectedQuotation.productsSummary && (
                <div className="pt-2 border-t border-slate-800/80 text-xs">
                  <span className="text-slate-400 block mb-1 font-medium">Produtos Solicitados:</span>
                  <p className="text-slate-200 bg-slate-900 p-2 rounded-lg border border-slate-800">
                    {selectedQuotation.productsSummary}
                  </p>
                </div>
              )}

              {/* Briefing Inicial para o Designer */}
              <div className="pt-2 border-t border-slate-800/80 text-xs">
                <span className="text-slate-400 block mb-1 font-medium">Briefing Inicial para o Designer:</span>
                <p className="text-slate-300 bg-slate-900 p-2.5 rounded-lg border border-slate-800 whitespace-pre-wrap leading-relaxed">
                  {selectedQuotation.designBrief?.briefingText || selectedQuotation.observations || "Sem briefing detalhado."}
                </p>
              </div>

              {/* Anexos da Ficha com Download Seguro */}
              <div className="pt-2 border-t border-slate-800/80 text-xs space-y-2">
                <span className="text-slate-400 block font-medium">
                  Arquivos Anexados ({selectedQuotation.attachments?.length || 0}):
                </span>
                {selectedQuotation.attachments && selectedQuotation.attachments.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {selectedQuotation.attachments.map((att: any) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 transition"
                      >
                        <div className="flex items-center gap-2 truncate">
                          <FileCheck className="h-4 w-4 text-sky-400 shrink-0" />
                          <span className="text-slate-200 truncate font-mono text-[11px]" title={att.fileName}>
                            {att.originalName || att.fileName}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => api.downloadFile(att.fileUrl, att.originalName || att.fileName)}
                          className="flex items-center gap-1 rounded bg-sky-950 hover:bg-sky-900 border border-sky-800 px-2 py-1 text-[11px] font-semibold text-sky-300 transition shrink-0 ml-2"
                          title="Baixar arquivo original"
                        >
                          <Download className="h-3 w-3" />
                          Baixar
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 italic text-xs">Nenhum arquivo anexado a esta pré-venda.</p>
                )}
              </div>

              {/* Autorização Gerencial para menos de 10 peças */}
              {selectedQuotation.minQtyApprovedQuantity ? (
                <div className="pt-2 border-t border-slate-800/80 text-xs">
                  <span className="text-slate-400 block mb-1 font-medium">Autorização Gerencial (Pedido &lt; 10 peças):</span>
                  <div className="rounded-lg bg-emerald-950/40 border border-emerald-800/60 p-2.5 text-emerald-300 space-y-1">
                    <div className="flex items-center gap-2 font-semibold">
                      <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      <span>Autorizado para {selectedQuotation.minQtyApprovedQuantity} peças</span>
                    </div>
                    <p className="text-[11px] text-slate-300">
                      Autorizado por <strong>{selectedQuotation.minQtyAuthorizedBy?.name || "Gestor/Administrador"}</strong>
                      {selectedQuotation.minQtyAuthorizedAt && ` em ${new Date(selectedQuotation.minQtyAuthorizedAt).toLocaleString("pt-BR")}`}
                      {selectedQuotation.minQtyRequestedBy?.name && ` · Solicitado por ${selectedQuotation.minQtyRequestedBy.name}`}
                    </p>
                  </div>
                </div>
              ) : selectedQuotation.totalQuantity < 10 ? (
                <div className="pt-2 border-t border-slate-800/80 text-xs">
                  <span className="text-slate-400 block mb-1 font-medium">Autorização Gerencial (Pedido &lt; 10 peças):</span>
                  <div className="rounded-lg bg-amber-950/40 border border-amber-800/60 p-2.5 text-amber-300 flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>Pendente de autorização por PIN de Gestor/Admin para {selectedQuotation.totalQuantity} peças.</span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* TIMELINE DE HISTÓRICO COM USUÁRIO, DATA E HORA */}
            <div className="border-t border-slate-800 pt-4">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-3 flex items-center gap-2">
                <Clock className="h-4 w-4 text-sky-400" />
                Histórico & Auditoria de Encaminhamentos
              </h4>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {selectedQuotation.timeline?.map((t: any) => (
                  <div key={t.id} className="text-xs border-l-2 border-sky-500 pl-3 py-1 bg-slate-950/40 rounded-r-lg">
                    <div className="flex items-center gap-2 text-slate-400">
                      <span className="font-semibold text-white">{t.user?.name || "Sistema"}</span>
                      <span>•</span>
                      <span>{new Date(t.createdAt).toLocaleString("pt-BR")}</span>
                    </div>
                    <p className="text-slate-300 mt-0.5">{t.notes}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL SOLICITAÇÃO DE ALTERAÇÃO DE ARTE PELO CLIENTE */}
      {isRevisionModalOpen && selectedQuotation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-rose-900/60 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="rounded-lg bg-rose-500/10 p-2 border border-rose-500/30">
                  <RotateCcw className="h-5 w-5 text-rose-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Solicitar Alteração na Arte</h3>
                  <p className="text-xs text-slate-400 font-mono">
                    {selectedQuotation.quotationNumber} — {selectedQuotation.teamName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsRevisionModalOpen(false)}
                className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white transition"
              >
                ✕
              </button>
            </div>

            {revisionError && (
              <div className="rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{revisionError}</span>
              </div>
            )}

            <div className="rounded-lg bg-slate-950/70 border border-slate-800 p-3 text-xs space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Versão avaliada:</span>
                <strong className="text-white font-mono">
                  v{selectedQuotation.designBrief?.versions?.[0]?.versionNumber || 1}
                </strong>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Arte-finalista registrado:</span>
                <strong className="text-purple-300">
                  {selectedQuotation.designer?.name ||
                    selectedQuotation.designBrief?.versions?.[0]?.designer?.name ||
                    "Designer responsável"}
                </strong>
              </div>
            </div>

            <form onSubmit={handleSubmitRevision} className="space-y-4">
              <div>
                <label className="text-xs text-slate-300 font-medium block mb-1">
                  Descreva detalhadamente o ajuste solicitado pelo cliente: *
                </label>
                <textarea
                  required
                  rows={4}
                  value={revisionNotes}
                  onChange={(e) => setRevisionNotes(e.target.value)}
                  placeholder="Ex: O cliente solicitou alterar o tom do azul para royal, mover o logotipo do peito 3cm para cima e ajustar a tipografia do número..."
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-rose-500 focus:outline-none placeholder-slate-500"
                />
                <span className="text-[11px] text-slate-500 block mt-1">
                  A ficha retornará para a fila do mesmo arte-finalista em "Arte em Alteração".
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsRevisionModalOpen(false)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                  disabled={isSubmittingRevision}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingRevision || revisionNotes.trim().length < 3}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-600/30 transition"
                >
                  {isSubmittingRevision ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5 animate-spin" />
                      Enviando...
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      Devolver ao Designer para Alteração
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL REVISÃO DA FICHA & APROVAÇÃO DA ARTE */}
      {isReviewApproveModalOpen && selectedQuotation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-3xl rounded-2xl bg-slate-900 border border-emerald-900/60 p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <div className="rounded-lg bg-emerald-500/10 p-2 border border-emerald-500/30">
                  <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {selectedQuotation.isArtworkApproved
                      ? "Revisão da Ficha & Conversão em Pedido Real"
                      : "Revisão da Ficha & Aprovação da Arte"}
                  </h3>
                  <p className="text-xs text-slate-400 font-mono">
                    {selectedQuotation.quotationNumber} — {selectedQuotation.teamName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsReviewApproveModalOpen(false)}
                className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white transition"
              >
                ✕
              </button>
            </div>

            {approvalError && (
              <div className="rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{approvalError}</span>
              </div>
            )}

            {/* SEÇÃO 1: ARTE APROVADA */}
            {selectedQuotation.designBrief?.versions && selectedQuotation.designBrief.versions.length > 0 && (() => {
              const currentVer = selectedQuotation.designBrief.versions[0];
              return (
                <div className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-white bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
                        Arte Versão {currentVer.versionNumber} (v{currentVer.versionNumber})
                      </span>
                      <span className="text-xs text-slate-400">
                        Designer:{" "}
                        <strong className="text-slate-200">
                          {currentVer.designer?.name || selectedQuotation.designer?.name || "Designer"}
                        </strong>
                      </span>
                    </div>
                    {currentVer.previewUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          api.downloadFile(
                            currentVer.previewUrl,
                            `arte-v${currentVer.versionNumber}-${selectedQuotation.teamName || selectedQuotation.quotationNumber}.png`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded bg-sky-950 hover:bg-sky-900 border border-sky-800 px-2.5 py-1 text-xs font-semibold text-sky-300 transition"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Baixar arte
                      </button>
                    )}
                  </div>

                  {currentVer.previewUrl && (
                    <div className="flex justify-center p-2 rounded-lg bg-slate-950 border border-slate-800">
                      <img
                        src={api.getAuthenticatedFileUrl(currentVer.previewUrl)}
                        alt={`Arte v${currentVer.versionNumber}`}
                        className="max-h-52 rounded object-contain border border-slate-700"
                      />
                    </div>
                  )}

                  {currentVer.changeNotes && (
                    <p className="text-xs text-slate-300 bg-slate-900/80 p-2 rounded border border-slate-800">
                      <strong className="text-slate-400">Notas da versão: </strong>
                      {currentVer.changeNotes}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* SEÇÃO 2: DADOS DO PEDIDO PARA CONFERÊNCIA */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400 border-b border-slate-800 pb-1.5">
                Conferência dos Dados da Pré-Venda
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-slate-400 block">Cliente / Empresa:</span>
                  <strong className="text-white">{selectedQuotation.customer?.companyName || "N/A"}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Contato:</span>
                  <strong className="text-white">{selectedQuotation.customer?.contactName || "N/A"}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Telefone:</span>
                  <strong className="text-white">{selectedQuotation.customer?.phone || "N/A"}</strong>
                </div>
                <div>
                  <span className="text-slate-400 block">Time / Equipe:</span>
                  <strong className="text-white">{selectedQuotation.teamName}</strong>
                </div>
              </div>

              {selectedQuotation.items && selectedQuotation.items.length > 0 && (() => {
                const reviewGroups = groupItemsForDisplay(selectedQuotation.items);
                return (
                  <div className="pt-2 border-t border-slate-800/80 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 font-medium">
                        Modelagens do Pedido ({reviewGroups.length}):
                      </span>
                      <strong className="text-emerald-400 font-mono">
                        Total Geral: {selectedQuotation.totalQuantity} peças · {formatCurrencyBR(Number(selectedQuotation.budgetAmount || 0))}
                      </strong>
                    </div>
                    <div className="space-y-2">
                      {reviewGroups.map((group) => (
                        <div key={group.key} className="bg-slate-900 p-2.5 rounded-lg border border-slate-800 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong className="text-slate-100">
                              M{group.index}: {group.isCustomModel ? `Outros: ${group.modelName}` : group.modelName}
                            </strong>
                            <span className="font-mono font-bold text-emerald-400">
                              {group.totalQuantity} pcs
                              {group.subtotalAmount !== undefined ? ` · ${formatCurrencyBR(group.subtotalAmount)}` : ""}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>
                              Tecido: <strong className="text-slate-200">{group.isCustomFabric ? `Outros: ${group.fabricName}` : group.fabricName}</strong>
                            </span>
                            <span>
                              Gola: <strong className="text-slate-200">{group.isCustomCollar ? `Outros: ${group.collarName}` : group.collarName}</strong>
                            </span>
                            <span>
                              Opcionais: <strong className="text-sky-300">{group.optionals || "Nenhum"}</strong>
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Grade e Modelos Solicitados */}
              {selectedQuotation.items && selectedQuotation.items.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80 text-xs">
                  <span className="text-slate-400 block font-medium mb-1.5">
                    Grade e Modelos Solicitados ({selectedQuotation.items.length}):
                  </span>
                  <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-950 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                        <tr>
                          <th className="p-2">Modelo</th>
                          <th className="p-2">Tecido / Gola</th>
                          <th className="p-2 text-center">Gênero / Tam.</th>
                          <th className="p-2">Personalização</th>
                          <th className="p-2 text-center">Qtd</th>
                          <th className="p-2 text-right">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {selectedQuotation.items.map((it: any, idx: number) => (
                          <tr key={it.id || idx}>
                            <td className="p-2 text-slate-200 font-medium">
                              {it.isCustomModel ? `Outros: ${it.customModelName || it.productModel}` : it.productModel}
                            </td>
                            <td className="p-2 text-slate-400">
                              {it.isCustomFabric ? `Outros: ${it.customFabricName || it.fabricType}` : it.fabricType || "Dry Fit"} ·{" "}
                              {it.isCustomCollar ? `Outros: ${it.customCollarName || it.collarType}` : it.collarType || "Gola Careca"}
                            </td>
                            <td className="p-2 text-center text-slate-300">
                              {GENDER_OPTIONS.find((g) => g.value === it.gender)?.label || it.gender || "Unissex"} / <span className="font-bold text-sky-400">{it.size || "M"}</span>
                            </td>
                            <td className="p-2 text-slate-300 font-mono text-xs">
                              {it.customName || it.customNumber ? (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-950/60 border border-sky-800/60 text-sky-300 text-[11px]">
                                  {it.customName ? <span>Nome: <strong>{it.customName}</strong></span> : null}
                                  {it.customName && it.customNumber ? <span>•</span> : null}
                                  {it.customNumber ? <span>Nº: <strong>{it.customNumber}</strong></span> : null}
                                </span>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                            <td className="p-2 text-center font-bold text-white">{it.quantity}</td>
                            <td className="p-2 text-right font-mono text-emerald-400">
                              R$ {Number(it.subtotal || (it.unitPrice ? it.unitPrice * it.quantity : 0)).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-800/80 text-xs">
                <span className="text-slate-400 block mb-1">Briefing Inicial do Designer:</span>
                <p className="text-slate-300 bg-slate-900 p-2 rounded border border-slate-800 whitespace-pre-wrap">
                  {selectedQuotation.designBrief?.briefingText || selectedQuotation.observations || "Sem briefing detalhado."}
                </p>
              </div>

              {selectedQuotation.attachments && selectedQuotation.attachments.length > 0 && (
                <div className="pt-2 border-t border-slate-800/80 text-xs space-y-1.5">
                  <span className="text-slate-400 block font-medium">
                    Anexos e Referências ({selectedQuotation.attachments.length}):
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {selectedQuotation.attachments.map((att: any) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between p-1.5 rounded bg-slate-900 border border-slate-800 text-[11px]"
                      >
                        <span className="text-slate-300 truncate max-w-[200px]" title={att.originalName || att.fileName}>
                          {att.originalName || att.fileName}
                        </span>
                        <button
                          type="button"
                          onClick={() => api.downloadFile(att.fileUrl, att.originalName || att.fileName)}
                          className="flex items-center gap-1 text-sky-400 hover:text-sky-300 font-semibold px-2 py-0.5 rounded bg-sky-950 border border-sky-800"
                        >
                          <Download className="h-3 w-3" /> Baixar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* SEÇÃO 3: FORMULÁRIO DE APROVAÇÃO E ENCAMINHAMENTO */}
            <form onSubmit={handleSubmitReviewApprove} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium block">
                    Nome da Pessoa que Aprovou *
                  </label>
                  <input
                    type="text"
                    required
                    value={approvedByPerson}
                    onChange={(e) => setApprovedByPerson(e.target.value)}
                    placeholder="Ex: João da Silva (Presidente)"
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium block">
                    Observações da Aprovação
                  </label>
                  <input
                    type="text"
                    value={approvalNotes}
                    onChange={(e) => setApprovalNotes(e.target.value)}
                    placeholder="Ex: Arte conferida e aprovada sem ressalvas pelo cliente."
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* OPÇÃO DE ENCAMINHAMENTO IMEDIATO AO PRÓXIMO SETOR */}
              <div className="rounded-xl border border-emerald-800/60 bg-emerald-950/20 p-3.5 space-y-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={forwardToProduction}
                    onChange={(e) => setForwardToProduction(e.target.checked)}
                    className="h-4 w-4 rounded border-emerald-500/50 bg-slate-900 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span className="text-xs font-semibold text-emerald-300">
                    Encaminhar imediatamente ao próximo setor (SAC Interno / Gerar Ordem de Produção)
                  </span>
                </label>

                {forwardToProduction && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-emerald-900/40">
                    <div>
                      <label className="text-xs text-slate-300 font-medium block">
                        Prazo Prometido de Entrega *
                      </label>
                      <input
                        type="date"
                        required={forwardToProduction}
                        value={promisedDeliveryDate}
                        onChange={(e) => setPromisedDeliveryDate(e.target.value)}
                        className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 font-medium block">
                        Notas Técnicas para a Produção
                      </label>
                      <input
                        type="text"
                        value={technicalNotes}
                        onChange={(e) => setTechnicalNotes(e.target.value)}
                        placeholder="Ex: Uniforme para campeonato. Cuidar alinhamento do escudo."
                        className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsReviewApproveModalOpen(false)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
                  disabled={isSubmittingApproval}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingApproval || !approvedByPerson.trim()}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-emerald-600/30 transition"
                >
                  {isSubmittingApproval ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5 animate-spin" />
                      Convertendo em OP...
                    </>
                  ) : selectedQuotation.isArtworkApproved || forwardToProduction ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Confirmar e Converter em Pedido Real (Gerar OP)
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Confirmar Aprovação da Arte
                    </>
                  )}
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
        currentUser={currentUser || { id: "", name: "Vendedor", role: "VENDEDOR", hasPin: true }}
      />

      {/* MODAL APROVAÇÃO MULTI-ARTE LADO A LADO */}
      <MultiArtworkApprovalModal
        isOpen={isMultiArtApprovalOpen}
        onClose={() => setIsMultiArtApprovalOpen(false)}
        quotation={selectedQuotation}
        onUpdated={async () => {
          await loadQuotations();
          if (selectedQuotation?.id) {
            const fresh = await api.getQuotationDetails(selectedQuotation.id);
            setSelectedQuotation(fresh);
          }
        }}
      />

      {/* MODAL GRUPOS DE PRODUÇÃO (MODELAGEM + COR + ARTE APROVADA + GRADE + NOMES/NÚMEROS) */}
      <ProductionGroupsModal
        isOpen={isProductionGroupsOpen}
        onClose={() => setIsProductionGroupsOpen(false)}
        quotationId={selectedQuotation?.id || null}
        onSaved={async () => {
          await loadQuotations();
          if (selectedQuotation?.id) {
            const fresh = await api.getQuotationDetails(selectedQuotation.id);
            setSelectedQuotation(fresh);
          }
        }}
      />

      {/* MODAL DE EDIÇÃO DA FICHA DEVOLVIDA PELO SAC (PRESERVA GRUPOS E VÍNCULOS) */}
      <QuotationEditModal
        isOpen={Boolean(sacReturnedEditId)}
        onClose={() => setSacReturnedEditId(null)}
        quotationId={sacReturnedEditId}
        currentUser={currentUser}
        onOpenProductionGroups={() => {
          setSacReturnedEditId(null);
          setIsProductionGroupsOpen(true);
        }}
        onSaved={async () => {
          await loadQuotations();
          if (selectedQuotation?.id) {
            const fresh = await api.getQuotationDetails(selectedQuotation.id);
            setSelectedQuotation(fresh);
          }
        }}
      />

      {/* MODAL REENVIO AO SAC INTERNO APÓS CORREÇÃO */}
      {resubmitModalOpen && selectedQuotation?.productionOrder?.id && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white flex items-center gap-2 mb-1.5">
              <RotateCcw className="h-5 w-5 text-sky-400" />
              Reenviar {selectedQuotation.productionOrder.opNumber} ao SAC Interno
            </h3>
            <p className="text-xs text-slate-400 mb-3">
              Motivo do retorno:{" "}
              <strong className="text-rose-300">
                {selectedQuotation.productionOrder.sacRejectionReason || "Ajuste solicitado pelo SAC"}
              </strong>
            </p>
            {resubmitError && (
              <div className="mb-3 rounded-lg bg-rose-500/15 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                {resubmitError}
              </div>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setResubmitError("");
                if (resubmitNotes.trim().length < 3) {
                  setResubmitError("Descreva as correções realizadas (mínimo 3 caracteres).");
                  return;
                }
                setIsResubmitting(true);
                try {
                  await api.resubmitToSac(selectedQuotation.productionOrder.id, {
                    correctionNotes: resubmitNotes.trim(),
                  });
                  setResubmitModalOpen(false);
                  setResubmitNotes("");
                  await loadQuotations();
                  const fresh = await api.getQuotationDetails(selectedQuotation.id);
                  setSelectedQuotation(fresh);
                  alert(`OP ${selectedQuotation.productionOrder.opNumber} reenviada ao SAC Interno!`);
                } catch (err: any) {
                  setResubmitError(err.message || "Erro ao reenviar OP ao SAC Interno.");
                } finally {
                  setIsResubmitting(false);
                }
              }}
              className="space-y-4"
            >
              <div>
                <label className="text-xs text-slate-300 font-medium">
                  Descreva as correções realizadas *
                </label>
                <textarea
                  rows={3}
                  required
                  value={resubmitNotes}
                  onChange={(e) => setResubmitNotes(e.target.value)}
                  placeholder="Ex: Dados do pedido e grupos corrigidos conforme apontamento do SAC."
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setResubmitModalOpen(false)}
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
