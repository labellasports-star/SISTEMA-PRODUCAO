import React from "react";
import { Plus, Trash2, Layers, ChevronDown, ChevronUp } from "lucide-react";
import {
  DEFAULT_COLLARS,
  DEFAULT_FABRICS,
  GENDER_LABELS,
  ModelagemForm,
  PieceCustomization,
  calculateAllModelsTotals,
  calculateModelTotals,
  createEmptyGradeRow,
  formatCurrencyBR,
  getAvailableGendersForProduct,
  getAvailableSizesForGender,
  getModelCollarName,
  getModelDisplayName,
  getModelFabricName,
  getPiecesForRow,
  isSizeCompatibleWithGender,
  parseOptionsList,
} from "../utils/quotationModels.js";

interface QuotationModelagensEditorProps {
  models: ModelagemForm[];
  setModels: React.Dispatch<React.SetStateAction<ModelagemForm[]>>;
  catalogProducts: any[];
  onAddModelagem: () => void;
  nextGradeKey: () => number;
  accentColor?: "sky" | "amber";
  hideFinancials?: boolean;
}

export function QuotationModelagensEditor({
  models,
  setModels,
  catalogProducts,
  onAddModelagem,
  nextGradeKey,
  accentColor = "sky",
  hideFinancials = false,
}: QuotationModelagensEditorProps) {
  const [collapsedUids, setCollapsedUids] = React.useState<Record<number, boolean>>({});
  const consolidated = calculateAllModelsTotals(models);

  const toggleCollapse = (uid: number) => {
    setCollapsedUids((prev) => ({ ...prev, [uid]: !prev[uid] }));
  };

  const updateModel = (uid: number, updater: (m: ModelagemForm) => ModelagemForm) => {
    setModels((prev) => prev.map((m) => (m.uid === uid ? updater(m) : m)));
  };

  const removeModel = (uid: number) => {
    setModels((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((m) => m.uid !== uid);
    });
  };

  const handleSelectProduct = (uid: number, prodId: string) => {
    updateModel(uid, (m) => {
      const prod = catalogProducts.find((p) => p.id === prodId) || null;
      if (!prod) return m;

      const fabrics = parseOptionsList(prod.availableFabrics);
      const collars = parseOptionsList(prod.availableCollars);
      const allowedGenders = getAvailableGendersForProduct(prod, false).map((g) => g.value);

      const sanitizedGrade =
        prod.requiresGenderAndGrid === false
          ? m.grade.map((row) => ({ ...row, gender: "UNISSEX", size: "UNICO" }))
          : m.grade.map((row) => {
              if (row.gender && !allowedGenders.includes(row.gender.toUpperCase())) {
                return { ...row, gender: "", size: "" };
              }
              return row;
            });

      return {
        ...m,
        isCustomProduct: false,
        customProductName: "",
        selectedProduct: prod,
        isCustomFabric: false,
        customFabricName: "",
        selectedFabric: fabrics[0] || DEFAULT_FABRICS[0],
        isCustomCollar: false,
        customCollarName: "",
        selectedCollar: collars[0] || DEFAULT_COLLARS[0],
        grade: sanitizedGrade,
      };
    });
  };

  const handleSelectFabric = (uid: number, val: string) => {
    updateModel(uid, (m) => {
      if (val === "OUTROS") {
        return { ...m, isCustomFabric: true };
      }
      return {
        ...m,
        isCustomFabric: false,
        customFabricName: "",
        selectedFabric: val,
      };
    });
  };

  const handleSelectCollar = (uid: number, val: string) => {
    updateModel(uid, (m) => {
      if (val === "OUTROS") {
        return { ...m, isCustomCollar: true };
      }
      return {
        ...m,
        isCustomCollar: false,
        customCollarName: "",
        selectedCollar: val,
      };
    });
  };

  const updateGradeRow = (
    uid: number,
    rowKey: number,
    field: "gender" | "size" | "quantity",
    value: string
  ) => {
    updateModel(uid, (m) => ({
      ...m,
      grade: m.grade.map((row) => {
        if (row.key !== rowKey) return row;
        if (field === "gender") {
          const nextSize =
            row.size && isSizeCompatibleWithGender(row.size, value) ? row.size : "";
          return { ...row, gender: value, size: nextSize };
        }
        if (field === "quantity") {
          const newCount = Math.max(0, Math.min(200, Number(value) || 0));
          const updatedPieces =
            newCount > 0 ? getPiecesForRow(row, newCount) : row.pieces || [];
          return { ...row, quantity: value, pieces: updatedPieces };
        }
        return { ...row, [field]: value };
      }),
    }));
  };

  const updateGradePiece = (
    uid: number,
    rowKey: number,
    pieceIdx: number,
    field: keyof PieceCustomization,
    value: string
  ) => {
    updateModel(uid, (m) => ({
      ...m,
      grade: m.grade.map((row) => {
        if (row.key !== rowKey) return row;
        const count = Math.max(1, Number(row.quantity) || 1);
        const pieces = getPiecesForRow(row, count);
        pieces[pieceIdx] = { ...pieces[pieceIdx], [field]: value };
        return { ...row, pieces };
      }),
    }));
  };

  const addGradeRow = (uid: number) => {
    updateModel(uid, (m) => ({
      ...m,
      grade: [...m.grade, createEmptyGradeRow(nextGradeKey())],
    }));
  };

  const removeGradeRow = (uid: number, rowKey: number) => {
    updateModel(uid, (m) => ({
      ...m,
      grade: m.grade.length > 1 ? m.grade.filter((r) => r.key !== rowKey) : m.grade,
    }));
  };

  const borderMain =
    accentColor === "amber" ? "border-amber-900/40 bg-amber-950/15" : "border-sky-900/40 bg-sky-950/20";
  const titleColor = accentColor === "amber" ? "text-amber-400" : "text-sky-400";
  const badgeColor =
    accentColor === "amber"
      ? "bg-amber-900/60 text-amber-200 border border-amber-700/50"
      : "bg-sky-900/60 text-sky-200 border border-sky-700/50";

  return (
    <div className={`rounded-xl border ${borderMain} p-3.5 space-y-3`}>
      {/* Cabeçalho da seção de Modelagens */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className={`h-4 w-4 ${titleColor}`} />
          <span className={`text-xs font-bold uppercase tracking-wider ${titleColor}`}>
            Catálogo Oficial Labella Sports · Modelagens do Pedido ({models.length})
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${badgeColor}`}>
            Pedido Mínimo: 10 peças (total da ficha)
          </span>
          <button
            type="button"
            onClick={onAddModelagem}
            disabled={catalogProducts.length === 0}
            data-testid="btn-add-modelagem-top"
            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:cursor-not-allowed px-2.5 py-1 text-[11px] font-bold text-white shadow-sm transition"
          >
            <Plus className="h-3.5 w-3.5" />
            Adicionar modelagem
          </button>
        </div>
      </div>

      {catalogProducts.length === 0 && (
        <div
          data-testid="empty-catalog-warning"
          className="rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-200 font-medium"
        >
          Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.
        </div>
      )}

      {/* Lista de cards individuais de cada Modelagem */}
      <div className="space-y-3">
        {models.map((model, mIdx) => {
          const calc = calculateModelTotals(model);
          const isCollapsed = Boolean(collapsedUids[model.uid]);
          const allowedGenders = getAvailableGendersForProduct(
            model.selectedProduct,
            model.isCustomProduct
          );
          const productFabrics =
            !model.isCustomProduct && model.selectedProduct
              ? parseOptionsList(model.selectedProduct.availableFabrics)
              : [];
          const fabricOptions = productFabrics.length > 0 ? productFabrics : DEFAULT_FABRICS;

          const productCollars =
            !model.isCustomProduct && model.selectedProduct
              ? parseOptionsList(model.selectedProduct.availableCollars)
              : [];
          const collarOptions = productCollars.length > 0 ? productCollars : DEFAULT_COLLARS;

          const showPieceInputs =
            model.selectedCustomizations["Nome Individual"] ||
            model.selectedCustomizations["Número Individual"];

          return (
            <div
              key={model.uid}
              data-testid={`modelagem-card-${mIdx}`}
              className="rounded-xl border border-slate-700/80 bg-slate-900/85 overflow-hidden"
            >
              {/* Cabeçalho do Card da Modelagem */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/80 px-3 py-2 border-b border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="rounded bg-sky-500/20 border border-sky-500/40 px-2 py-0.5 text-[11px] font-bold text-sky-300 shrink-0">
                    Modelagem {mIdx + 1}
                  </span>
                  <span className="text-xs font-semibold text-white truncate">
                    {model.isCustomProduct
                      ? `Outros: ${getModelDisplayName(model)}`
                      : getModelDisplayName(model)}
                  </span>
                  {isCollapsed && (
                    <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                      · {getModelFabricName(model)} · {getModelCollarName(model)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    data-testid={`modelagem-subtotal-${mIdx}`}
                    className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-mono font-bold text-emerald-300"
                  >
                    {calc.quantity} {calc.quantity === 1 ? "pç" : "pçs"}
                    {!hideFinancials && ` · ${formatCurrencyBR(calc.subtotal)}`}
                  </span>

                  <button
                    type="button"
                    onClick={() => toggleCollapse(model.uid)}
                    className="rounded bg-slate-800 hover:bg-slate-700 p-1 text-slate-300 transition"
                    title={isCollapsed ? "Expandir modelagem" : "Recolher modelagem"}
                    aria-label={isCollapsed ? `Expandir Modelagem ${mIdx + 1}` : `Recolher Modelagem ${mIdx + 1}`}
                  >
                    {isCollapsed ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronUp className="h-3.5 w-3.5" />
                    )}
                  </button>

                  {models.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeModel(model.uid)}
                      data-testid={`btn-remove-modelagem-${mIdx}`}
                      className="inline-flex items-center gap-1 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/30 px-2 py-1 text-[11px] font-semibold text-rose-300 transition"
                      title={`Remover Modelagem ${mIdx + 1}`}
                    >
                      <Trash2 className="h-3 w-3" />
                      Remover
                    </button>
                  )}
                </div>
              </div>

              {!isCollapsed && (
                <div className="p-3 space-y-3">
                  {/* Dropdown Modelo do Catálogo */}
                  <div>
                    <label
                      htmlFor={`model-select-${model.uid}`}
                      className="text-xs text-slate-300 font-medium"
                    >
                      Modelo do Catálogo *
                    </label>
                    <select
                      id={`model-select-${model.uid}`}
                      data-testid={`modelagem-select-product-${mIdx}`}
                      value={model.isCustomProduct ? "__LEGACY_CUSTOM__" : model.selectedProduct?.id || ""}
                      onChange={(e) => handleSelectProduct(model.uid, e.target.value)}
                      disabled={catalogProducts.length === 0 && !model.selectedProduct && !model.isCustomProduct}
                      className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none disabled:opacity-60"
                    >
                      {catalogProducts.length === 0 && !model.selectedProduct && !model.isCustomProduct && (
                        <option value="">
                          Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.
                        </option>
                      )}
                      {model.isCustomProduct && (
                        <option value="__LEGACY_CUSTOM__">
                          {model.customProductName || "Modelo Legado"} (Legado — Preservado)
                        </option>
                      )}
                      {!model.isCustomProduct &&
                        model.selectedProduct &&
                        !catalogProducts.some((p) => p.id === model.selectedProduct.id) && (
                          <option value={model.selectedProduct.id}>
                            {model.selectedProduct.name} (Desativada — vínculo preservado)
                          </option>
                        )}
                      {catalogProducts.map((p) => (
                        <option key={p.id} value={p.id} className="bg-slate-900 text-white">
                          {p.name} — R$ {Number(p.basePrice).toFixed(2)} (Ref: {p.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Campos para Modelo = Outros */}
                  {model.isCustomProduct && (
                    <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            htmlFor={`custom-model-name-${model.uid}`}
                            className="text-xs text-amber-300 font-semibold block mb-1"
                          >
                            Nome do modelo *
                          </label>
                          <input
                            id={`custom-model-name-${model.uid}`}
                            data-testid={`modelagem-custom-name-${mIdx}`}
                            type="text"
                            required
                            value={model.customProductName}
                            onChange={(e) =>
                              updateModel(model.uid, (curr) => ({
                                ...curr,
                                customProductName: e.target.value,
                              }))
                            }
                            placeholder="Ex: Regata Basquete Especial, Camisa Retrô..."
                            className="w-full rounded-lg bg-slate-950 border border-amber-500/50 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none placeholder-slate-500"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`custom-unit-price-${model.uid}`}
                            className="text-xs text-amber-300 font-semibold block mb-1"
                          >
                            Valor unitário (R$) *
                          </label>
                          <input
                            id={`custom-unit-price-${model.uid}`}
                            data-testid={`modelagem-custom-price-${mIdx}`}
                            type="text"
                            required
                            value={model.customUnitPrice}
                            onChange={(e) =>
                              updateModel(model.uid, (curr) => ({
                                ...curr,
                                customUnitPrice: e.target.value,
                              }))
                            }
                            placeholder="Ex: 38,90"
                            className="w-full rounded-lg bg-slate-950 border border-amber-500/50 px-3 py-2 text-sm text-white focus:border-amber-400 focus:outline-none placeholder-slate-500"
                          />
                          <span className="text-[10px] text-amber-400/80">
                            Aceita valores em reais com vírgula (ex: 45,90)
                          </span>
                        </div>
                      </div>

                      {!hideFinancials && (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 p-2 rounded bg-amber-950/40 border border-amber-500/20 text-xs">
                          <span className="text-amber-200">
                            Cálculo automático: {calc.quantity} peças × {formatCurrencyBR(calc.baseUnit)}
                            {model.selectedCustomizations["Escudo TPU 3D"] &&
                              " (+ R$ 15,00 TPU 3D/peça)"}
                          </span>
                          <span className="font-bold text-amber-300">
                            Subtotal: {formatCurrencyBR(calc.subtotal)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Tecido e Gola */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`fabric-select-${model.uid}`}
                        className="text-xs text-slate-300 font-medium"
                      >
                        Tecido Recomendado *
                      </label>
                      <select
                        id={`fabric-select-${model.uid}`}
                        data-testid={`modelagem-select-fabric-${mIdx}`}
                        value={model.isCustomFabric ? "OUTROS" : model.selectedFabric}
                        onChange={(e) => handleSelectFabric(model.uid, e.target.value)}
                        className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                      >
                        {!model.isCustomFabric &&
                          model.selectedFabric &&
                          !fabricOptions.includes(model.selectedFabric) && (
                            <option value={model.selectedFabric}>{model.selectedFabric}</option>
                          )}
                        {fabricOptions.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                        <option value="OUTROS" className="text-amber-300 font-semibold">
                          Outros (Especificar Tecido)
                        </option>
                      </select>
                      {model.isCustomFabric && (
                        <input
                          type="text"
                          required
                          data-testid={`modelagem-custom-fabric-${mIdx}`}
                          value={model.customFabricName}
                          onChange={(e) =>
                            updateModel(model.uid, (curr) => ({
                              ...curr,
                              customFabricName: e.target.value,
                            }))
                          }
                          placeholder="Descreva o tecido desejado..."
                          className="mt-1.5 w-full rounded-lg bg-slate-950 border border-amber-500/50 px-2.5 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none placeholder-slate-500"
                        />
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`collar-select-${model.uid}`}
                        className="text-xs text-slate-300 font-medium"
                      >
                        Tipo de Gola *
                      </label>
                      <select
                        id={`collar-select-${model.uid}`}
                        data-testid={`modelagem-select-collar-${mIdx}`}
                        value={model.isCustomCollar ? "OUTROS" : model.selectedCollar}
                        onChange={(e) => handleSelectCollar(model.uid, e.target.value)}
                        className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                      >
                        {!model.isCustomCollar &&
                          model.selectedCollar &&
                          !collarOptions.includes(model.selectedCollar) && (
                            <option value={model.selectedCollar}>{model.selectedCollar}</option>
                          )}
                        {collarOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                        <option value="OUTROS" className="text-amber-300 font-semibold">
                          Outros (Especificar Gola)
                        </option>
                      </select>
                      {model.isCustomCollar && (
                        <input
                          type="text"
                          required
                          data-testid={`modelagem-custom-collar-${mIdx}`}
                          value={model.customCollarName}
                          onChange={(e) =>
                            updateModel(model.uid, (curr) => ({
                              ...curr,
                              customCollarName: e.target.value,
                            }))
                          }
                          placeholder="Descreva o tipo de gola desejado..."
                          className="mt-1.5 w-full rounded-lg bg-slate-950 border border-amber-500/50 px-2.5 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none placeholder-slate-500"
                        />
                      )}
                    </div>
                  </div>

                  {/* Opcionais e Personalizações (independente por modelagem) */}
                  <div>
                    <span className="text-xs text-slate-300 font-medium block mb-1.5">
                      Opcionais e Personalizações desta modelagem:
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-300 cursor-pointer hover:border-slate-700">
                        <input
                          type="checkbox"
                          data-testid={`modelagem-opt-tpu-${mIdx}`}
                          checked={model.selectedCustomizations["Escudo TPU 3D"]}
                          onChange={(e) =>
                            updateModel(model.uid, (curr) => ({
                              ...curr,
                              selectedCustomizations: {
                                ...curr.selectedCustomizations,
                                "Escudo TPU 3D": e.target.checked,
                              },
                            }))
                          }
                          className="rounded border-slate-700 text-sky-500 focus:ring-sky-500"
                        />
                        <span>Escudo TPU 3D (+R$ 15)</span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-300 cursor-pointer hover:border-slate-700">
                        <input
                          type="checkbox"
                          data-testid={`modelagem-opt-nome-${mIdx}`}
                          checked={model.selectedCustomizations["Nome Individual"]}
                          onChange={(e) =>
                            updateModel(model.uid, (curr) => ({
                              ...curr,
                              selectedCustomizations: {
                                ...curr.selectedCustomizations,
                                "Nome Individual": e.target.checked,
                              },
                            }))
                          }
                          className="rounded border-slate-700 text-sky-500 focus:ring-sky-500"
                        />
                        <span>Nome (sem acréscimo)</span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-300 cursor-pointer hover:border-slate-700">
                        <input
                          type="checkbox"
                          data-testid={`modelagem-opt-numero-${mIdx}`}
                          checked={model.selectedCustomizations["Número Individual"]}
                          onChange={(e) =>
                            updateModel(model.uid, (curr) => ({
                              ...curr,
                              selectedCustomizations: {
                                ...curr.selectedCustomizations,
                                "Número Individual": e.target.checked,
                              },
                            }))
                          }
                          className="rounded border-slate-700 text-sky-500 focus:ring-sky-500"
                        />
                        <span>Número (sem acréscimo)</span>
                      </label>
                    </div>
                  </div>

                  {/* Grade de Tamanhos e Quantidades desta modelagem */}
                  <fieldset
                    data-testid={`modelagem-grade-${mIdx}`}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5"
                  >
                    <legend className="px-1 text-xs font-medium text-slate-300">
                      Grade de tamanhos e quantidades — Modelagem {mIdx + 1} *
                    </legend>

                    {model.grade.map((row, rowIdx) => {
                      const requiresGrid = model.selectedProduct?.requiresGenderAndGrid !== false;
                      const availableSizes = getAvailableSizesForGender(row.gender);
                      const rowQtyNum = Number(row.quantity) || 0;
                      const pieces =
                        showPieceInputs && rowQtyNum > 0
                          ? getPiecesForRow(row, Math.min(rowQtyNum, 200))
                          : [];

                      return (
                        <div
                          key={row.key}
                          className="space-y-2 rounded-lg bg-slate-900/60 p-2 border border-slate-800/80"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                            {requiresGrid ? (
                              <>
                            <div className="sm:col-span-4">
                              <label
                                htmlFor={`grade-gender-${model.uid}-${row.key}`}
                                className="text-[11px] text-slate-400"
                              >
                                Gênero *
                              </label>
                              <select
                                id={`grade-gender-${model.uid}-${row.key}`}
                                data-testid={`modelagem-${mIdx}-grade-${rowIdx}-gender`}
                                required
                                value={row.gender}
                                onChange={(e) =>
                                  updateGradeRow(model.uid, row.key, "gender", e.target.value)
                                }
                                className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                              >
                                <option value="">Selecione</option>
                                {allowedGenders.map((g) => (
                                  <option key={g.value} value={g.value}>
                                    {g.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="sm:col-span-4">
                              <label
                                htmlFor={`grade-size-${model.uid}-${row.key}`}
                                className="text-[11px] text-slate-400"
                              >
                                Tamanho *
                              </label>
                              <select
                                id={`grade-size-${model.uid}-${row.key}`}
                                data-testid={`modelagem-${mIdx}-grade-${rowIdx}-size`}
                                required
                                disabled={!row.gender}
                                value={row.size}
                                onChange={(e) =>
                                  updateGradeRow(model.uid, row.key, "size", e.target.value)
                                }
                                className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                <option value="">
                                  {row.gender ? "Selecione o tamanho" : "Selecione o gênero"}
                                </option>
                                {row.size &&
                                  !availableSizes.includes(row.size.toUpperCase()) && (
                                    <option value={row.size}>{row.size}</option>
                                  )}
                                {availableSizes.map((sz) => (
                                  <option key={sz} value={sz}>
                                    {sz}
                                  </option>
                                ))}
                              </select>
                            </div>
                              </>
                            ) : (
                              <div className="sm:col-span-8 flex items-center">
                                <span className="inline-flex items-center rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-300">
                                  Produto sem gênero/grade (apenas quantidade)
                                </span>
                              </div>
                            )}

                            <div className="sm:col-span-3">
                              <label
                                htmlFor={`grade-qty-${model.uid}-${row.key}`}
                                className="text-[11px] text-slate-400"
                              >
                                Quantidade *
                              </label>
                              <input
                                id={`grade-qty-${model.uid}-${row.key}`}
                                data-testid={`modelagem-${mIdx}-grade-${rowIdx}-qty`}
                                type="number"
                                min="1"
                                step="1"
                                required
                                value={row.quantity}
                                onChange={(e) =>
                                  updateGradeRow(model.uid, row.key, "quantity", e.target.value)
                                }
                                placeholder="Ex: 5"
                                className="mt-1 w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                              />
                            </div>

                            <div className="sm:col-span-1 flex justify-end">
                              <button
                                type="button"
                                onClick={() => removeGradeRow(model.uid, row.key)}
                                disabled={model.grade.length <= 1}
                                aria-label={`Remover linha ${rowIdx + 1} da Modelagem ${mIdx + 1}`}
                                className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-400 hover:text-rose-400 disabled:opacity-30 transition"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Personalização individual por peça vinculada a esta modelagem e tamanho */}
                          {showPieceInputs && rowQtyNum > 0 && (
                            <div className="mt-2 pt-2 border-t border-slate-800/80 space-y-1.5">
                              <span className="text-[11px] font-semibold text-sky-400 block">
                                Personalização — {getModelDisplayName(model)} ({GENDER_LABELS[row.gender] || row.gender || "Gênero"} /{" "}
                                {row.size || "Tam."}) — {pieces.length}{" "}
                                {pieces.length === 1 ? "peça" : "peças"}:
                              </span>
                              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                                {pieces.map((piece, pIdx) => (
                                  <div
                                    key={pIdx}
                                    className="flex flex-col sm:flex-row sm:items-center gap-2 bg-slate-950/80 p-1.5 rounded border border-slate-800/70"
                                  >
                                    <span className="text-[11px] font-mono text-slate-400 w-16 shrink-0">
                                      Peça {pIdx + 1}:
                                    </span>

                                    {model.selectedCustomizations["Nome Individual"] && (
                                      <div className="flex-1 flex items-center gap-1.5">
                                        <label
                                          htmlFor={`piece-name-${model.uid}-${row.key}-${pIdx}`}
                                          className="text-[11px] text-slate-400 shrink-0"
                                        >
                                          Nome:
                                        </label>
                                        <input
                                          id={`piece-name-${model.uid}-${row.key}-${pIdx}`}
                                          data-testid={`modelagem-${mIdx}-grade-${rowIdx}-piece-${pIdx}-name`}
                                          aria-label={`Nome a estampar da Peça ${pIdx + 1} da Modelagem ${mIdx + 1}`}
                                          type="text"
                                          value={piece.customName || ""}
                                          onChange={(e) =>
                                            updateGradePiece(
                                              model.uid,
                                              row.key,
                                              pIdx,
                                              "customName",
                                              e.target.value
                                            )
                                          }
                                          placeholder="Ex: SILVA"
                                          className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white focus:border-sky-500 focus:outline-none"
                                        />
                                      </div>
                                    )}

                                    {model.selectedCustomizations["Número Individual"] && (
                                      <div className="flex-1 sm:max-w-[160px] flex items-center gap-1.5">
                                        <label
                                          htmlFor={`piece-number-${model.uid}-${row.key}-${pIdx}`}
                                          className="text-[11px] text-slate-400 shrink-0"
                                        >
                                          Número:
                                        </label>
                                        <input
                                          id={`piece-number-${model.uid}-${row.key}-${pIdx}`}
                                          data-testid={`modelagem-${mIdx}-grade-${rowIdx}-piece-${pIdx}-number`}
                                          aria-label={`Número a estampar da Peça ${pIdx + 1} da Modelagem ${mIdx + 1}`}
                                          type="text"
                                          value={piece.customNumber || ""}
                                          onChange={(e) =>
                                            updateGradePiece(
                                              model.uid,
                                              row.key,
                                              pIdx,
                                              "customNumber",
                                              e.target.value
                                            )
                                          }
                                          placeholder="Ex: 07"
                                          className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-xs text-white focus:border-sky-500 focus:outline-none font-mono"
                                        />
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => addGradeRow(model.uid)}
                        data-testid={`btn-add-size-${mIdx}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-sky-300 hover:text-sky-200 transition"
                      >
                        <Plus className="h-3.5 w-3.5" /> Adicionar tamanho
                      </button>

                      {!hideFinancials && (
                        <div className="text-[11px] text-slate-300">
                          Subtotal Modelagem {mIdx + 1}:{" "}
                          <strong className="font-mono text-emerald-300">
                            {calc.quantity} {calc.quantity === 1 ? "pç" : "pçs"} ×{" "}
                            {formatCurrencyBR(calc.effectiveUnit)} ={" "}
                            {formatCurrencyBR(calc.subtotal)}
                          </strong>
                        </div>
                      )}
                    </div>
                  </fieldset>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Botão principal "Adicionar modelagem" + Resumo consolidado */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={onAddModelagem}
          data-testid="btn-add-modelagem"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-sky-500/60 bg-sky-500/10 hover:bg-sky-500/20 px-3.5 py-2 text-xs font-bold text-sky-300 transition"
        >
          <Plus className="h-4 w-4" />
          Adicionar modelagem
        </button>

        <div
          data-testid="modelagens-consolidated-summary"
          className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3 py-1.5 text-xs flex flex-wrap items-center gap-x-3 gap-y-1"
        >
          <span className="text-slate-300">
            <strong className="text-white">{models.length}</strong>{" "}
            {models.length === 1 ? "modelagem" : "modelagens"}
          </span>
          <span className="text-slate-300">
            Total de peças:{" "}
            <strong className="font-mono text-white">{consolidated.totalQuantity}</strong>
          </span>
          {!hideFinancials && (
            <span className="text-emerald-300 font-bold font-mono">
              Total Final: {formatCurrencyBR(consolidated.totalAmount)}
            </span>
          )}
        </div>
      </div>

      {/* Tabela resumo por modelagem quando houver 2 ou mais modelagens */}
      {models.length > 1 && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block">
            Resumo consolidado por modelagem
          </span>
          <div className="divide-y divide-slate-800/70 text-xs">
            {models.map((m, idx) => {
              const c = consolidated.perModel[idx];
              return (
                <div
                  key={m.uid}
                  className="py-1 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="text-slate-200">
                    <strong className="text-sky-300">M{idx + 1}:</strong>{" "}
                    {m.isCustomProduct ? `Outros: ${getModelDisplayName(m)}` : getModelDisplayName(m)}{" "}
                    <span className="text-slate-400">
                      ({getModelFabricName(m)} · {getModelCollarName(m)}
                      {m.selectedCustomizations["Escudo TPU 3D"] ? " · TPU 3D" : ""})
                    </span>
                  </span>
                  <span className="font-mono font-semibold text-emerald-300 shrink-0">
                    {c.quantity} {c.quantity === 1 ? "pç" : "pçs"}
                    {!hideFinancials && ` · ${formatCurrencyBR(c.subtotal)}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
