import React, { useState, useEffect, useRef } from "react";
import {
  Edit,
  Plus,
  Trash2,
  AlertCircle,
  Upload,
  FileText,
  CheckCircle,
  KeyRound,
  ShieldCheck,
  ChevronDown,
  Layers,
} from "lucide-react";
import { api } from "../services/api.js";

const GENDERS = ["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"] as const;

const ADULT_SIZES = [
  "PP", "P", "M", "G", "GG", "XG", "X1", "X2", "X3", "X4", "X5", "X6",
] as const;

const CHILD_SIZES = [
  "2ANOS", "4ANOS", "6ANOS", "8ANOS", "10ANOS", "12ANOS", "14ANOS", "16ANOS",
] as const;

interface PieceCustomization {
  customName: string;
  customNumber: string;
}

interface GradeRow {
  key: number;
  gender: string;
  size: string;
  quantity: string;
  pieces: PieceCustomization[];
}

interface QuotationEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotationId: string | null;
  onSaved?: (updatedQuotation: any) => void;
  currentUser?: any;
}

export function QuotationEditModal({
  isOpen,
  onClose,
  quotationId,
  onSaved,
  currentUser,
}: QuotationEditModalProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [customerName, setCustomerName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [teamName, setTeamName] = useState("");
  const [productsSummary, setProductsSummary] = useState("");
  const [budgetAmount, setBudgetAmount] = useState("");
  const [desiredDeadline, setDesiredDeadline] = useState("");
  const [briefingText, setBriefingText] = useState("");
  const [observations, setObservations] = useState("");

  const [catalogProducts, setCatalogProducts] = useState<any[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<any | null>(null);
  const [isCustomProduct, setIsCustomProduct] = useState(false);
  const [customProductName, setCustomProductName] = useState("");
  const [customUnitPrice, setCustomUnitPrice] = useState("38,90");

  const [selectedFabric, setSelectedFabric] = useState("Dry Fit Standard");
  const [isCustomFabric, setIsCustomFabric] = useState(false);
  const [customFabricName, setCustomFabricName] = useState("");

  const [selectedCollar, setSelectedCollar] = useState("Careca (Redonda)");
  const [isCustomCollar, setIsCustomCollar] = useState(false);
  const [customCollarName, setCustomCollarName] = useState("");

  const [selectedCustomizations, setSelectedCustomizations] = useState<Record<string, boolean>>({
    "Escudo TPU 3D": false,
    "Nome Individual": false,
    "Número Individual": false,
  });

  const [grade, setGrade] = useState<GradeRow[]>([]);
  const [additionalItems, setAdditionalItems] = useState<any[]>([]);

  // PIN
  const [managerPin, setManagerPin] = useState("");
  const [selectedManagerId, setSelectedManagerId] = useState("");
  const [eligibleManagers, setEligibleManagers] = useState<any[]>([]);
  const [currentApproval, setCurrentApproval] = useState<any | null>(null);

  // Anexos
  const [existingAttachments, setExistingAttachments] = useState<any[]>([]);
  const [uploadQueue, setUploadQueue] = useState<File[]>([]);

  const nextGradeKey = useRef(0);

  const getSizesForGender = (gender: string) => {
    return gender === "INFANTIL" ? CHILD_SIZES : ADULT_SIZES;
  };

  const newGradeRow = (quantity = "1", gender = "UNISSEX", size = "G"): GradeRow => {
    const qtyNum = Math.max(1, parseInt(quantity, 10) || 1);
    const initialPieces: PieceCustomization[] = [];
    for (let i = 0; i < qtyNum; i++) {
      initialPieces.push({ customName: "", customNumber: "" });
    }
    return {
      key: ++nextGradeKey.current,
      gender,
      size,
      quantity,
      pieces: initialPieces,
    };
  };

  const isSameGradeProduct = (item: any, reference: any) => {
    return (
      item.productModel === reference.productModel &&
      item.fabricType === reference.fabricType &&
      item.collarType === reference.collarType &&
      item.catalogProductId === reference.catalogProductId &&
      item.isCustomModel === reference.isCustomModel &&
      item.isCustomFabric === reference.isCustomFabric &&
      item.isCustomCollar === reference.isCustomCollar
    );
  };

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
      .then(([quotation, products, managers]) => {
        if (!isMounted) return;
        setCatalogProducts(products || []);
        setEligibleManagers(managers || []);

        setCustomerName(quotation.customer?.companyName || "");
        setContactName(quotation.customer?.contactName || "");
        setPhone(quotation.customer?.phone || "");
        setTeamName(quotation.teamName || "");
        setProductsSummary(quotation.productsSummary || "");
        setBudgetAmount(Number(quotation.budgetAmount || 0).toFixed(2));
        setDesiredDeadline(
          quotation.desiredDeadline ? quotation.desiredDeadline.substring(0, 10) : ""
        );
        setBriefingText(quotation.designBrief?.briefingText || quotation.observations || "");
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

        const savedItems = quotation.items || [];
        const firstItem = savedItems[0];
        if (firstItem) {
          const editableItems = savedItems.filter((item: any) => isSameGradeProduct(item, firstItem));
          const groupedMap = new Map<
            string,
            { gender: string; size: string; quantity: number; pieces: PieceCustomization[] }
          >();

          for (const item of editableItems) {
            const key = `${(item.gender || "").trim().toUpperCase()}_${(item.size || "").trim().toUpperCase()}`;
            const existing = groupedMap.get(key);
            const itemQty = item.quantity || 1;
            const itemPieces: PieceCustomization[] = [];
            for (let i = 0; i < itemQty; i++) {
              itemPieces.push({
                customName: i === 0 ? (item.customName || "") : "",
                customNumber: i === 0 ? (item.customNumber ? String(item.customNumber) : "") : "",
              });
            }

            if (existing) {
              existing.quantity += itemQty;
              existing.pieces.push(...itemPieces);
            } else {
              groupedMap.set(key, {
                gender: item.gender || "",
                size: item.size || "",
                quantity: itemQty,
                pieces: itemPieces,
              });
            }
          }

          if (groupedMap.size > 0) {
            const reconstructedGrade: GradeRow[] = [];
            for (const g of groupedMap.values()) {
              reconstructedGrade.push({
                key: ++nextGradeKey.current,
                gender: g.gender,
                size: g.size,
                quantity: String(g.quantity),
                pieces: g.pieces,
              });
            }
            setGrade(reconstructedGrade);
          } else {
            setGrade([newGradeRow("10", "UNISSEX", "G")]);
          }

          setAdditionalItems(savedItems.filter((item: any) => !isSameGradeProduct(item, firstItem)));
          const notes = firstItem.customizationNotes || "";
          const hasTpu = notes.includes("TPU 3D") || notes.includes("Escudo");

          if (firstItem.isCustomModel || !firstItem.catalogProductId) {
            setIsCustomProduct(true);
            setCustomProductName(firstItem.customModelName || firstItem.productModel || "");
            setSelectedProduct(null);

            const savedUnit =
              typeof firstItem.unitPrice === "number" && firstItem.unitPrice > 0
                ? firstItem.unitPrice
                : firstItem.subtotal && firstItem.quantity
                ? firstItem.subtotal / firstItem.quantity
                : 38.9;
            const baseUnit = hasTpu ? Math.max(0.01, savedUnit - 15) : savedUnit;
            setCustomUnitPrice(baseUnit.toFixed(2).replace(".", ","));
          } else {
            setIsCustomProduct(false);
            setCustomProductName("");
            setCustomUnitPrice("38,90");
            const prod = (products || []).find((p: any) => p.id === firstItem.catalogProductId);
            setSelectedProduct(
              prod || {
                id: firstItem.catalogProductId,
                name: firstItem.productModel,
                basePrice: hasTpu ? firstItem.unitPrice - 15 : firstItem.unitPrice,
              }
            );
          }

          if (firstItem.isCustomFabric) {
            setIsCustomFabric(true);
            setCustomFabricName(firstItem.customFabricName || firstItem.fabricType || "");
          } else {
            setIsCustomFabric(false);
            setCustomFabricName("");
            setSelectedFabric(firstItem.fabricType || "Dry Fit Standard");
          }

          if (firstItem.isCustomCollar) {
            setIsCustomCollar(true);
            setCustomCollarName(firstItem.customCollarName || firstItem.collarType || "");
          } else {
            setIsCustomCollar(false);
            setCustomCollarName("");
            setSelectedCollar(firstItem.collarType || "Careca (Redonda)");
          }

          setSelectedCustomizations({
            "Escudo TPU 3D": hasTpu,
            "Nome Individual": notes.includes("Nome") || !!firstItem.customName,
            "Número Individual":
              notes.includes("Número") || notes.includes("Numero") || !!firstItem.customNumber,
          });
        } else {
          setGrade([newGradeRow("10", "UNISSEX", "G")]);
        }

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

  // Recálculo automático de quantidade e orçamento
  const totalPiecesCount = grade.reduce(
    (sum, row) => sum + (parseInt(row.quantity, 10) || 0),
    0
  );

  useEffect(() => {
    if (grade.length === 0) return;

    let unit = 0;
    if (isCustomProduct) {
      unit = parseFloat(customUnitPrice.replace(",", ".")) || 0;
    } else if (selectedProduct) {
      unit = Number(selectedProduct.basePrice || 0);
    }

    if (selectedCustomizations["Escudo TPU 3D"]) {
      unit += 15.0;
    }

    const additionalTotal = additionalItems.reduce(
      (sum, item) => sum + (Number(item.subtotal) || 0),
      0
    );

    const calculatedTotal = totalPiecesCount * unit + additionalTotal;
    setBudgetAmount(calculatedTotal.toFixed(2));
  }, [
    grade,
    isCustomProduct,
    customUnitPrice,
    selectedProduct,
    selectedCustomizations,
    additionalItems,
    totalPiecesCount,
  ]);

  const handleGradeGenderChange = (index: number, newGender: string) => {
    setGrade((prev) => {
      const copy = [...prev];
      const row = copy[index];
      const validSizes = getSizesForGender(newGender);
      const isCurrentSizeValid = (validSizes as readonly string[]).includes(row.size);

      copy[index] = {
        ...row,
        gender: newGender,
        size: isCurrentSizeValid ? row.size : validSizes[0] || "",
      };
      return copy;
    });
  };

  const handleGradeSizeChange = (index: number, newSize: string) => {
    setGrade((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], size: newSize };
      return copy;
    });
  };

  const handleGradeQuantityChange = (index: number, newQuantity: string) => {
    const qtyNum = Math.max(0, parseInt(newQuantity, 10) || 0);
    setGrade((prev) => {
      const copy = [...prev];
      const row = copy[index];
      const currentPieces = row.pieces || [];
      const updatedPieces: PieceCustomization[] = [];

      for (let i = 0; i < qtyNum; i++) {
        if (i < currentPieces.length) {
          updatedPieces.push(currentPieces[i]);
        } else {
          updatedPieces.push({ customName: "", customNumber: "" });
        }
      }

      copy[index] = {
        ...row,
        quantity: newQuantity,
        pieces: updatedPieces,
      };
      return copy;
    });
  };

  const handlePieceCustomizationChange = (
    rowIndex: number,
    pieceIndex: number,
    field: "customName" | "customNumber",
    value: string
  ) => {
    setGrade((prev) => {
      const copy = [...prev];
      const row = copy[rowIndex];
      const piecesCopy = [...row.pieces];
      piecesCopy[pieceIndex] = {
        ...piecesCopy[pieceIndex],
        [field]: value,
      };
      copy[rowIndex] = { ...row, pieces: piecesCopy };
      return copy;
    });
  };

  const handleAddGradeRow = () => {
    setGrade((prev) => [...prev, newGradeRow("1", "UNISSEX", "G")]);
  };

  const handleRemoveGradeRow = (index: number) => {
    if (grade.length <= 1) {
      alert("A grade precisa ter pelo menos uma linha.");
      return;
    }
    setGrade((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quotationId) return;

    setFormError("");

    if (totalPiecesCount < 1) {
      setFormError("Informe pelo menos 1 peça na grade.");
      return;
    }

    // Validação de PIN abaixo de 10 peças
    if (totalPiecesCount < 10) {
      const hasValidApproval =
        currentApproval && currentApproval.qty === totalPiecesCount;
      if (!hasValidApproval && !managerPin) {
        setFormError(
          `Quantidade total de ${totalPiecesCount} peças exige autorização por PIN de um gestor/administrador.`
        );
        return;
      }
    }

    setIsSaving(true);
    try {
      const activeCustomizations = Object.entries(selectedCustomizations)
        .filter(([_, active]) => active)
        .map(([name]) => name);

      const resolvedProductName = isCustomProduct
        ? customProductName.trim() || "Modelo Personalizado"
        : selectedProduct?.name || "Camisa Esportiva";

      const resolvedFabricName = isCustomFabric
        ? customFabricName.trim() || "Tecido Personalizado"
        : selectedFabric;

      const resolvedCollarName = isCustomCollar
        ? customCollarName.trim() || "Gola Personalizada"
        : selectedCollar;

      const finalUnitPrice = isCustomProduct
        ? parseFloat(customUnitPrice.replace(",", ".")) || 38.9
        : selectedProduct?.basePrice || 38.9;

      const itemsPayload: any[] = [];
      const showNameField = !!selectedCustomizations["Nome Individual"];
      const showNumberField = !!selectedCustomizations["Número Individual"];

      for (const row of grade) {
        const rowQty = parseInt(row.quantity, 10) || 0;
        if (rowQty <= 0) continue;

        const effectivePieces = row.pieces.slice(0, rowQty);
        const hasPerPieceData =
          (showNameField || showNumberField) &&
          effectivePieces.some(
            (p) =>
              (showNameField && p.customName.trim() !== "") ||
              (showNumberField && p.customNumber.trim() !== "")
          );

        if (hasPerPieceData) {
          for (let pIdx = 0; pIdx < effectivePieces.length; pIdx++) {
            const piece = effectivePieces[pIdx];
            itemsPayload.push({
              productModel: resolvedProductName,
              catalogProductId: isCustomProduct ? undefined : selectedProduct?.id,
              isCustomModel: isCustomProduct,
              customModelName: isCustomProduct ? customProductName.trim() : undefined,
              fabricType: resolvedFabricName,
              isCustomFabric,
              customFabricName: isCustomFabric ? customFabricName.trim() : undefined,
              collarType: resolvedCollarName,
              isCustomCollar,
              customCollarName: isCustomCollar ? customCollarName.trim() : undefined,
              gender: row.gender,
              size: row.size,
              quantity: 1,
              customName: showNameField && piece.customName.trim() ? piece.customName.trim() : null,
              customNumber: showNumberField && piece.customNumber.trim() ? piece.customNumber.trim() : null,
              unitPrice: finalUnitPrice,
              subtotal: finalUnitPrice,
              customizationNotes: activeCustomizations.join(", "),
            });
          }
        } else {
          itemsPayload.push({
            productModel: resolvedProductName,
            catalogProductId: isCustomProduct ? undefined : selectedProduct?.id,
            isCustomModel: isCustomProduct,
            customModelName: isCustomProduct ? customProductName.trim() : undefined,
            fabricType: resolvedFabricName,
            isCustomFabric,
            customFabricName: isCustomFabric ? customFabricName.trim() : undefined,
            collarType: resolvedCollarName,
            isCustomCollar,
            customCollarName: isCustomCollar ? customCollarName.trim() : undefined,
            gender: row.gender,
            size: row.size,
            quantity: rowQty,
            customName: showNameField && row.pieces[0]?.customName.trim() ? row.pieces[0].customName.trim() : null,
            customNumber: showNumberField && row.pieces[0]?.customNumber.trim() ? row.pieces[0].customNumber.trim() : null,
            unitPrice: finalUnitPrice,
            subtotal: finalUnitPrice * rowQty,
            customizationNotes: activeCustomizations.join(", "),
          });
        }
      }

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

      const payload = {
        customer: {
          companyName: customerName,
          contactName,
          phone,
        },
        teamName,
        productsSummary: productsSummary || `${resolvedProductName} (${resolvedFabricName}, ${resolvedCollarName})`,
        totalQuantity: totalPiecesCount,
        budgetAmount: parseFloat(budgetAmount) || 0,
        desiredDeadline: desiredDeadline || undefined,
        observations,
        briefingText,
        items: itemsPayload,
        attachments: newAttachmentsData.length > 0 ? newAttachmentsData : undefined,
        managerPin: managerPin || undefined,
        managerId: selectedManagerId || undefined,
        notes: `Ficha conferida e editada no SAC Interno por ${currentUser?.name || "Operador SAC"}.`,
      };

      const updated = await api.updateQuotation(quotationId, payload);
      alert("Ficha técnica atualizada com sucesso pelo SAC Interno!");
      if (onSaved) onSaved(updated);
      onClose();
    } catch (err: any) {
      setFormError(err.message || "Erro ao salvar alterações da ficha no SAC.");
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-3xl rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4 border-b border-slate-800 pb-3">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Edit className="h-5 w-5 text-sky-400" />
            Editar Ficha da OP — SAC Interno
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white transition"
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

            {/* MODELO DO PRODUTO */}
            <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                  Modelo do Produto
                </h4>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomProduct(false);
                      setCustomProductName("");
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-semibold ${
                      !isCustomProduct ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-400 hover:text-white"
                    }`}
                  >
                    Catálogo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomProduct(true);
                      setSelectedProduct(null);
                    }}
                    className={`px-2.5 py-1 rounded text-xs font-semibold ${
                      isCustomProduct ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-400 hover:text-white"
                    }`}
                  >
                    Modelo Outros
                  </button>
                </div>
              </div>

              {!isCustomProduct ? (
                <div>
                  <label className="text-xs text-slate-400">Selecione o produto do catálogo</label>
                  <select
                    value={selectedProduct?.id || ""}
                    onChange={(e) => {
                      const prod = catalogProducts.find((p) => p.id === e.target.value);
                      setSelectedProduct(prod || null);
                    }}
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  >
                    <option value="">Selecione um produto...</option>
                    {catalogProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — R$ {Number(p.basePrice).toFixed(2)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-400">Nome do Modelo Especial *</label>
                    <input
                      type="text"
                      required
                      value={customProductName}
                      onChange={(e) => setCustomProductName(e.target.value)}
                      placeholder="Ex: Colete Dupla Face ou Jaqueta Corta Vento"
                      className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-400">Valor Unitário Base (R$) *</label>
                    <input
                      type="text"
                      required
                      value={customUnitPrice}
                      onChange={(e) => setCustomUnitPrice(e.target.value)}
                      className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* TECIDO E GOLA */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div>
                  <label className="text-xs text-slate-400">Tecido</label>
                  <input
                    type="text"
                    value={isCustomFabric ? customFabricName : selectedFabric}
                    onChange={(e) => {
                      setIsCustomFabric(true);
                      setCustomFabricName(e.target.value);
                    }}
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Gola</label>
                  <input
                    type="text"
                    value={isCustomCollar ? customCollarName : selectedCollar}
                    onChange={(e) => {
                      setIsCustomCollar(true);
                      setCustomCollarName(e.target.value);
                    }}
                    className="mt-1 w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* OPCIONAIS / PERSONALIZAÇÃO */}
            <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                Opcionais & Personalizações
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!selectedCustomizations["Nome Individual"]}
                    onChange={(e) =>
                      setSelectedCustomizations((prev) => ({
                        ...prev,
                        "Nome Individual": e.target.checked,
                      }))
                    }
                    className="rounded border-slate-700 text-sky-600 focus:ring-0"
                  />
                  <span className="text-xs text-slate-300 font-medium">Nome Individual (+R$ 0)</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!selectedCustomizations["Número Individual"]}
                    onChange={(e) =>
                      setSelectedCustomizations((prev) => ({
                        ...prev,
                        "Número Individual": e.target.checked,
                      }))
                    }
                    className="rounded border-slate-700 text-sky-600 focus:ring-0"
                  />
                  <span className="text-xs text-slate-300 font-medium">Número Individual (+R$ 0)</span>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!selectedCustomizations["Escudo TPU 3D"]}
                    onChange={(e) =>
                      setSelectedCustomizations((prev) => ({
                        ...prev,
                        "Escudo TPU 3D": e.target.checked,
                      }))
                    }
                    className="rounded border-slate-700 text-sky-600 focus:ring-0"
                  />
                  <span className="text-xs text-slate-300 font-medium">Escudo TPU 3D (+R$ 15/pç)</span>
                </label>
              </div>
            </div>

            {/* GRADE DE TAMANHOS & PERSONALIZAÇÃO POR PEÇA */}
            <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-sky-400">
                    Grade de Tamanhos & Quantidades
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Combine tamanhos, gêneros e personalizações por peça
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAddGradeRow}
                  className="flex items-center gap-1 rounded bg-sky-600/20 text-sky-300 border border-sky-500/30 px-2.5 py-1 text-xs font-semibold hover:bg-sky-600 hover:text-white transition"
                >
                  <Plus className="h-3 w-3" />
                  Adicionar Linha
                </button>
              </div>

              <div className="space-y-3">
                {grade.map((row, idx) => {
                  const sizes = getSizesForGender(row.gender);
                  const showName = !!selectedCustomizations["Nome Individual"];
                  const showNumber = !!selectedCustomizations["Número Individual"];
                  const rowQtyNum = parseInt(row.quantity, 10) || 0;

                  return (
                    <div
                      key={row.key}
                      className="p-3 rounded-lg bg-slate-900/90 border border-slate-800 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        {/* GÊNERO */}
                        <div className="w-32">
                          <label className="text-[10px] text-slate-400 block mb-0.5">Gênero</label>
                          <select
                            value={row.gender}
                            onChange={(e) => handleGradeGenderChange(idx, e.target.value)}
                            className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            {GENDERS.map((g) => (
                              <option key={g} value={g}>
                                {g}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* TAMANHO */}
                        <div className="w-32">
                          <label className="text-[10px] text-slate-400 block mb-0.5">Tamanho</label>
                          <select
                            value={row.size}
                            onChange={(e) => handleGradeSizeChange(idx, e.target.value)}
                            className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white focus:border-sky-500 focus:outline-none"
                          >
                            {sizes.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* QUANTIDADE */}
                        <div className="w-24">
                          <label className="text-[10px] text-slate-400 block mb-0.5">Qtd (Peças)</label>
                          <input
                            type="number"
                            min="1"
                            value={row.quantity}
                            onChange={(e) => handleGradeQuantityChange(idx, e.target.value)}
                            className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white text-center focus:border-sky-500 focus:outline-none"
                          />
                        </div>

                        {/* REMOVER */}
                        <div className="pt-4 ml-auto">
                          <button
                            type="button"
                            onClick={() => handleRemoveGradeRow(idx)}
                            className="text-rose-400 hover:text-rose-300 p-1"
                            title="Remover linha"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* CAMPOS DE PERSONALIZAÇÃO POR PEÇA (NOME / NÚMERO) */}
                      {(showName || showNumber) && rowQtyNum > 0 && (
                        <div className="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5 bg-slate-950/60 p-2.5 rounded-lg">
                          <span className="text-[11px] font-semibold text-sky-300 block">
                            Personalização das Peças desta Linha ({row.gender} - {row.size}):
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {row.pieces.slice(0, rowQtyNum).map((piece, pIdx) => (
                              <div
                                key={pIdx}
                                className="flex items-center gap-2 bg-slate-900 p-2 rounded border border-slate-800 text-xs"
                              >
                                <span className="font-semibold text-slate-400 text-[11px] shrink-0">
                                  Peça {pIdx + 1}:
                                </span>
                                {showName && (
                                  <input
                                    type="text"
                                    value={piece.customName}
                                    onChange={(e) =>
                                      handlePieceCustomizationChange(
                                        idx,
                                        pIdx,
                                        "customName",
                                        e.target.value
                                      )
                                    }
                                    placeholder="Nome a estampar"
                                    className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white focus:border-sky-500 focus:outline-none"
                                  />
                                )}
                                {showNumber && (
                                  <input
                                    type="text"
                                    value={piece.customNumber}
                                    onChange={(e) =>
                                      handlePieceCustomizationChange(
                                        idx,
                                        pIdx,
                                        "customNumber",
                                        e.target.value
                                      )
                                    }
                                    placeholder="Nº"
                                    className="w-16 rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white text-center focus:border-sky-500 focus:outline-none"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* TOTAIS DA GRADE */}
              <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900 border border-slate-800 text-xs">
                <span>
                  Total de Peças na Grade:{" "}
                  <strong className="text-white text-sm">{totalPiecesCount} pcs</strong>
                </span>
                <span>
                  Valor Calculado do Orçamento:{" "}
                  <strong className="text-emerald-400 text-sm">
                    R$ {Number(budgetAmount || 0).toFixed(2)}
                  </strong>
                </span>
              </div>
            </div>

            {/* AUTORIZAÇÃO POR PIN SE < 10 PEÇAS */}
            {totalPiecesCount < 10 && (
              <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-xl space-y-2">
                <div className="flex items-center gap-2 text-amber-300 font-semibold text-xs">
                  <KeyRound className="h-4 w-4" />
                  Autorização de Gestor / Admin (Pedido abaixo de 10 peças)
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
                        <option value="">Selecione o gestor autorizador...</option>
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
