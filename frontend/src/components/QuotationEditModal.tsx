import React, { useState, useEffect, useRef } from "react";
import {
  Edit,
  AlertCircle,
  FileText,
  CheckCircle,
  KeyRound,
  Layers,
  AlertTriangle,
} from "lucide-react";
import { api } from "../services/api.js";
import { QuotationModelagensEditor } from "./QuotationModelagensEditor.js";
import { serializeCalendarDateInput, toCalendarDateInputValue } from "../utils/dateUtils.js";
import {
  ModelagemForm,
  calculateAllModelsTotals,
  createDefaultModelagem,
  formatCurrencyBR,
  groupSavedItemsIntoModels,
  validateAndBuildItemsPayload,
} from "../utils/quotationModels.js";

interface QuotationEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotationId: string | null;
  onSaved?: (updatedQuotation: any) => void;
  onOpenProductionGroups?: (quotationId: string) => void;
  currentUser?: any;
  contextLabel?: string;
}

export function QuotationEditModal({
  isOpen,
  onClose,
  quotationId,
  onSaved,
  onOpenProductionGroups,
  currentUser,
  contextLabel,
}: QuotationEditModalProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [customerName, setCustomerName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [teamName, setTeamName] = useState("");
  const [productsSummary, setProductsSummary] = useState("");
  const [budgetAmount, setBudgetAmount] = useState("0.00");
  const [discountAmount, setDiscountAmount] = useState("0.00");
  const [depositAmount, setDepositAmount] = useState("0.00");
  const [confirmDeposit, setConfirmDeposit] = useState(false);
  const [desiredDeadline, setDesiredDeadline] = useState("");
  const [briefingText, setBriefingText] = useState("");
  const [observations, setObservations] = useState("");

  const [hasStructuredGroups, setHasStructuredGroups] = useState(false);
  const [structuredGroupsCount, setStructuredGroupsCount] = useState(0);
  const [structuredTotalPieces, setStructuredTotalPieces] = useState(0);
  const [sacRejectionReason, setSacRejectionReason] = useState<string | null>(null);
  const [opNumberLabel, setOpNumberLabel] = useState<string | null>(null);
  const [opPriority, setOpPriority] = useState<"BAIXA" | "NORMAL" | "ALTA" | "URGENTE">("NORMAL");
  const [technicalNotes, setTechnicalNotes] = useState("");

  const [catalogProducts, setCatalogProducts] = useState<any[]>([]);
  const [models, setModels] = useState<ModelagemForm[]>([]);

  // PIN
  const [managerPin, setManagerPin] = useState("");
  const [selectedManagerId, setSelectedManagerId] = useState("");
  const [eligibleManagers, setEligibleManagers] = useState<any[]>([]);
  const [currentApproval, setCurrentApproval] = useState<any | null>(null);

  // Anexos
  const [existingAttachments, setExistingAttachments] = useState<any[]>([]);
  const [uploadQueue, setUploadQueue] = useState<File[]>([]);

  const nextModelUid = useRef(0);
  const nextGradeKey = useRef(0);
  const allocModelUid = () => ++nextModelUid.current;
  const allocGradeKey = () => ++nextGradeKey.current;

  const isOperator = currentUser?.role === "OPERADOR";
  const isAdmin = currentUser?.role === "ADMIN";

  // Carregar dados da cotação e catálogos ao abrir
  useEffect(() => {
    if (!isOpen || !quotationId) return;

    let isMounted = true;
    setIsLoading(true);
    setFormError("");

    Promise.all([
      api.getQuotationDetails(quotationId),
      api.getCatalogProducts().catch(() => []),
      api.getEligibleManagers().catch(() => []),
    ])
      .then(([quotation, productsRaw, managers]) => {
        if (!isMounted) return;
        const products = Array.isArray(productsRaw)
          ? productsRaw
          : (productsRaw as any)?.products || [];
        setCatalogProducts(products);
        setEligibleManagers(Array.isArray(managers) ? managers : []);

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

        const groupsList = Array.isArray(quotation.productionGroups) ? quotation.productionGroups : [];
        setHasStructuredGroups(groupsList.length > 0);
        setStructuredGroupsCount(groupsList.length);
        setStructuredTotalPieces(Number(quotation.totalQuantity || 0));
        setSacRejectionReason(
          quotation.productionOrder?.sacApprovalStatus === "REJECTED"
            ? quotation.productionOrder?.sacRejectionReason || null
            : null
        );
        setOpNumberLabel(quotation.productionOrder?.opNumber || null);
        setOpPriority((quotation.productionOrder?.priority as any) || "NORMAL");
        setTechnicalNotes(quotation.productionOrder?.technicalNotes || "");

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

        const restored = groupSavedItemsIntoModels(
          quotation.items || [],
          products,
          allocModelUid,
          allocGradeKey
        );
        setModels(restored);

        setExistingAttachments(quotation.attachments || []);
        setUploadQueue([]);
      })
      .catch((err) => {
        if (!isMounted) return;
        setFormError(err.message || "Erro ao carregar detalhes da ficha.");
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen, quotationId]);

  // Recálculo automático consolidado de todas as modelagens (somente quando NÃO usa grupos estruturados)
  const consolidated = calculateAllModelsTotals(models);
  const totalPiecesCount = hasStructuredGroups ? structuredTotalPieces : consolidated.totalQuantity;

  useEffect(() => {
    if (hasStructuredGroups || models.length === 0) return;
    const calc = calculateAllModelsTotals(models);
    setBudgetAmount(calc.totalAmount.toFixed(2));
    setProductsSummary(calc.productsSummary);
  }, [models, hasStructuredGroups]);

  const handleAddModelagem = () => {
    setModels((prev) => [
      ...prev,
      createDefaultModelagem(allocModelUid(), allocGradeKey(), catalogProducts),
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quotationId) return;

    setFormError("");

    let built: ReturnType<typeof validateAndBuildItemsPayload> | null = null;
    if (!hasStructuredGroups) {
      built = validateAndBuildItemsPayload(models, { allowLegacyCustom: true });
      if (built.error) {
        setFormError(built.error);
        return;
      }

      if (built.totalQuantity < 1) {
        setFormError("Informe pelo menos 1 peça na grade.");
        return;
      }

      // Validação de PIN abaixo de 10 peças sobre o total consolidado da ficha
      if (built.totalQuantity < 10) {
        const hasValidApproval =
          currentApproval && currentApproval.qty === built.totalQuantity;
        if (!hasValidApproval && !managerPin.trim()) {
          setFormError(
            `Quantidade total de ${built.totalQuantity} peças exige autorização por PIN de um gestor/administrador.`
          );
          return;
        }
      }
    }

    setIsSaving(true);
    try {
      // Upload de novos anexos se houver
      const newAttachmentsData: any[] = [];
      for (const file of uploadQueue) {
        try {
          const uploaded = await api.uploadReferenceFile(file);
          newAttachmentsData.push({
            fileName: uploaded.fileName || file.name,
            originalName: file.name,
            fileType: "REFERENCE",
            fileSize: file.size,
            fileUrl: uploaded.fileUrl || uploaded.url,
          });
        } catch (err: any) {
          console.error("Erro ao subir arquivo:", err);
        }
      }

      const parsedDiscount = Math.max(0, Number(discountAmount || 0));
      const baseSubtotal = !hasStructuredGroups && built ? built.totalAmount : Number(budgetAmount || 0);
      if (parsedDiscount > baseSubtotal) {
        setFormError("O desconto não pode ser maior que o subtotal.");
        setIsSaving(false);
        return;
      }
      const finalAfterDiscount = Math.max(0, Number((baseSubtotal - parsedDiscount).toFixed(2)));
      const parsedDeposit = Math.max(0, Number(depositAmount || 0));
      if (parsedDeposit > finalAfterDiscount) {
        setFormError("O valor da entrada não pode ser maior que o valor final.");
        setIsSaving(false);
        return;
      }

      const payload: any = {
        customer: {
          companyName: customerName,
          contactName,
          phone,
          email: customerEmail.trim(),
        },
        teamName,
        desiredDeadline: serializeCalendarDateInput(desiredDeadline),
        discountAmount: parsedDiscount,
        depositAmount: parsedDeposit,
        confirmDeposit,
        observations,
        technicalNotes: isAdmin && opNumberLabel ? technicalNotes : undefined,
        priority: isAdmin && opNumberLabel ? opPriority : undefined,
        briefingText,
        attachments: newAttachmentsData.length > 0 ? newAttachmentsData : undefined,
        managerPin: managerPin.trim() || undefined,
        managerId: selectedManagerId || undefined,
        notes: sacRejectionReason
          ? `Ficha corrigida após retorno do SAC Interno por ${currentUser?.name || "Comercial"}.`
          : isAdmin && opNumberLabel
          ? `Ficha da OP ${opNumberLabel} editada pelo Administrador ${currentUser?.name || "Admin"}.`
          : `Ficha conferida e editada por ${currentUser?.name || "Operador SAC"}.`,
      };

      // Somente substitui items planos se a ficha NÃO usa grupos de produção (preservando vínculos cor/arte/grupo!)
      if (!hasStructuredGroups && built) {
        payload.productsSummary = productsSummary.trim() || built.productsSummary;
        payload.totalQuantity = built.totalQuantity;
        payload.budgetAmount = finalAfterDiscount;
        payload.items = built.itemsPayload;
      }

      const updated = await api.updateQuotation(quotationId, payload);
      alert("Ficha técnica atualizada com sucesso!");
      if (onSaved) onSaved(updated);
      onClose();
    } catch (err: any) {
      setFormError(err.message || "Erro ao salvar alterações da ficha.");
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      data-testid="quotation-edit-modal"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-2.5 sm:p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-3xl rounded-2xl bg-slate-900 border border-slate-800 p-4 sm:p-6 shadow-2xl max-h-[94dvh] overflow-y-auto overscroll-contain">
        <div className="flex items-start justify-between gap-3 mb-4 border-b border-slate-800 pb-3">
          <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2 min-w-0 flex-1">
            <Edit className="h-5 w-5 text-sky-400 shrink-0" />
            <span className="break-words">
            {contextLabel ||
              (sacRejectionReason
                ? `Editar Ficha Devolvida pelo SAC${opNumberLabel ? ` (${opNumberLabel})` : ""}`
                : isAdmin && opNumberLabel
                ? `Editar Ficha da OP — Administrador (${opNumberLabel})`
                : "Editar Ficha da OP — SAC Interno")}
            </span>
          </h3>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 hover:text-white transition"
          >
            ✕
          </button>
        </div>

        {sacRejectionReason && (
          <div
            data-testid="edit-modal-sac-return-banner"
            className="mb-4 rounded-xl bg-rose-500/15 border border-rose-500/40 p-3 text-xs text-rose-200 flex items-start gap-2"
          >
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-rose-100 uppercase tracking-wider">Devolvida pelo SAC Interno para ajuste:</strong>{" "}
              <span>{sacRejectionReason}</span>
            </div>
          </div>
        )}

        {formError && (
          <div className="mb-4 rounded-lg bg-rose-500/15 p-3 text-xs text-rose-300 border border-rose-500/30 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {isLoading ? (
          <div className="py-16 text-center text-slate-400">
            <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-sky-500 border-t-transparent mb-2"></div>
            <p className="text-xs">Carregando dados da ficha...</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* DADOS DO CLIENTE */}
            <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Dados do Cliente & Contato
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-medium">Cliente / Razão Social *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Contato Responsável *</label>
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">Telefone / WhatsApp *</label>
                  <input
                    type="text"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-300 font-medium">E-mail do Cliente</label>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="opcional@cliente.com"
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* IDENTIFICAÇÃO DO PROJETO */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-300 font-medium">Nome do Time / Projeto *</label>
                <input
                  type="text"
                  required
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                  placeholder="Ex: InterAtlética 2026"
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 font-medium">Prazo Final Desejado</label>
                <input
                  type="date"
                  value={desiredDeadline}
                  onChange={(e) => setDesiredDeadline(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>

            {isAdmin && opNumberLabel && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-amber-500/10 border border-amber-500/30 p-3.5">
                <div>
                  <label className="text-xs text-amber-200 font-semibold">Prioridade da OP (Administrador)</label>
                  <select
                    data-testid="select-admin-op-priority"
                    value={opPriority}
                    onChange={(e) => setOpPriority(e.target.value as any)}
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  >
                    <option value="BAIXA">BAIXA</option>
                    <option value="NORMAL">NORMAL</option>
                    <option value="ALTA">ALTA</option>
                    <option value="URGENTE">URGENTE</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-amber-200 font-semibold">Observações Técnicas da OP</label>
                  <input
                    type="text"
                    data-testid="input-admin-op-technical-notes"
                    value={technicalNotes}
                    onChange={(e) => setTechnicalNotes(e.target.value)}
                    placeholder="Instruções técnicas diretas na ficha da OP..."
                    className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* EDITOR DE MODELAGENS OU AVISO DE GRUPOS ESTRUTURADOS (PRESERVANDO VÍNCULOS COR/ARTE) */}
            {hasStructuredGroups ? (
              <div className="rounded-xl border border-sky-500/40 bg-sky-950/20 p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sky-300 font-bold">
                    <Layers className="h-4 w-4 text-sky-400" />
                    <span>
                      Grupos de Produção Vinculados ({structuredGroupsCount} grupo(s) · {structuredTotalPieces} peças)
                    </span>
                  </div>
                  {onOpenProductionGroups && quotationId && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenProductionGroups(quotationId);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-bold text-white transition"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Editar Grupos, Cores, Artes & Grade
                    </button>
                  )}
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Os vínculos de <strong>Modelagem → Cor → Arte Aprovada → Nomes/Números</strong> são preservados ao salvar os dados gerais acima. Para alterar grade, cores, artes ou personalizações, utilize o editor de Grupos de Produção.
                </p>
              </div>
            ) : (
              <>
                <QuotationModelagensEditor
                  models={models}
                  setModels={setModels}
                  catalogProducts={catalogProducts}
                  onAddModelagem={handleAddModelagem}
                  nextGradeKey={allocGradeKey}
                  accentColor="sky"
                  hideFinancials={isOperator}
                />

                {/* TOTAIS DA FICHA */}
                <div className="space-y-3 p-3.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Total Geral de Peças ({models.length}{" "}
                      {models.length === 1 ? "modelagem" : "modelagens"}):{" "}
                      <strong className="text-white text-sm">{totalPiecesCount} pcs</strong>
                    </span>
                    {!isOperator && (
                      <span>
                        Subtotal:{" "}
                        <strong className="text-slate-200 text-sm font-mono">
                          {formatCurrencyBR(Number(budgetAmount || 0))}
                        </strong>
                      </span>
                    )}
                  </div>
                  {!isOperator && (() => {
                    const subNum = Math.max(0, Number(budgetAmount || 0));
                    const discNum = Math.max(0, Number(discountAmount || 0));
                    const finNum = Math.max(0, Number((subNum - discNum).toFixed(2)));
                    const depNum = Math.max(0, Number(depositAmount || 0));
                    const paidDep = confirmDeposit ? depNum : 0;
                    const balNum = Math.max(0, Number((finNum - paidDep).toFixed(2)));
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-800/80 items-end">
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">Desconto (R$)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max={subNum}
                            value={discountAmount}
                            onChange={(e) => setDiscountAmount(e.target.value)}
                            className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-slate-400 block mb-1">Entrada (R$)</label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max={finNum}
                            value={depositAmount}
                            onChange={(e) => setDepositAmount(e.target.value)}
                            className="w-full rounded bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                        <label className="flex items-center gap-1.5 rounded bg-emerald-950/30 border border-emerald-500/30 px-2.5 py-1.5 text-[11px] text-emerald-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmDeposit}
                            onChange={(e) => setConfirmDeposit(e.target.checked)}
                            className="accent-emerald-500"
                          />
                          <span>Entrada recebida</span>
                        </label>
                        <div className="text-right">
                          <div className="text-emerald-400 font-bold font-mono">Final: {formatCurrencyBR(finNum)}</div>
                          <div className="text-amber-300 font-semibold font-mono">Saldo: {formatCurrencyBR(balNum)}</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </>
            )}

            {/* AUTORIZAÇÃO POR PIN SE < 10 PEÇAS */}
            {totalPiecesCount >= 1 && totalPiecesCount < 10 && (
              <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-xl space-y-2">
                <div className="flex items-center gap-2 text-amber-300 font-semibold text-xs">
                  <KeyRound className="h-4 w-4" />
                  Autorização de Gestor / Admin (Pedido abaixo de 10 peças no total da ficha)
                </div>
                {currentApproval && currentApproval.qty === totalPiecesCount ? (
                  <p className="text-xs text-emerald-400 flex items-center gap-1">
                    <CheckCircle className="h-3.5 w-3.5" />
                    Autorizado anteriormente para {currentApproval.qty} peças por {currentApproval.by}.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-xs text-slate-400">Gestor / Administrador *</label>
                      <select
                        value={selectedManagerId}
                        onChange={(e) => setSelectedManagerId(e.target.value)}
                        className="mt-1 w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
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
                      <label className="text-xs text-slate-400">PIN de Autorização *</label>
                      <input
                        type="password"
                        maxLength={8}
                        value={managerPin}
                        onChange={(e) => setManagerPin(e.target.value)}
                        placeholder="PIN do gestor"
                        className="mt-1 w-full rounded bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* OBSERVAÇÕES & BRIEFING */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-300 font-medium">Briefing Técnico de Arte</label>
                <textarea
                  rows={3}
                  value={briefingText}
                  onChange={(e) => setBriefingText(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 p-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  placeholder="Informações técnicas de cores, fontes, estampas..."
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 font-medium">Observações Gerais da Ficha</label>
                <textarea
                  rows={3}
                  value={observations}
                  onChange={(e) => setObservations(e.target.value)}
                  className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 p-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  placeholder="Observações adicionais para produção e acabamento..."
                />
              </div>
            </div>

            {/* ANEXOS */}
            <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Anexos & Referências
              </h4>
              <div className="flex flex-wrap gap-2 text-xs">
                {existingAttachments.map((att: any) => (
                  <span
                    key={att.id}
                    className="flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-slate-300 border border-slate-800"
                  >
                    <FileText className="h-3.5 w-3.5 text-sky-400" />
                    {att.originalName || att.fileName}
                  </span>
                ))}
                {existingAttachments.length === 0 && (
                  <span className="text-xs text-slate-500">Nenhum anexo prévio na ficha.</span>
                )}
              </div>

              <div className="pt-2">
                <input
                  type="file"
                  multiple
                  onChange={(e) => {
                    if (e.target.files) {
                      setUploadQueue(Array.from(e.target.files));
                    }
                  }}
                  className="text-xs text-slate-400 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-sky-300 hover:file:bg-slate-700"
                />
              </div>
            </div>

            {/* BOTÕES DE AÇÃO */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 transition"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-5 py-2 text-xs font-bold text-white hover:bg-sky-500 transition shadow-lg shadow-sky-600/30 disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    Salvando Ficha...
                  </>
                ) : (
                  <>
                    <CheckCircle className="h-4 w-4" />
                    Salvar Alterações da Ficha
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
