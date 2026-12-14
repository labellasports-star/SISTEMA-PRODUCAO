import React, { useEffect, useMemo, useState } from "react";
import {
  Shirt,
  Plus,
  Edit3,
  Power,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Tag,
  Layers,
  ShieldCheck,
  X,
  FolderPlus,
} from "lucide-react";
import { api } from "../services/api.js";
import { getSocket } from "../services/socket.js";
import {
  DEFAULT_COLLARS,
  DEFAULT_FABRICS,
  GENDER_OPTIONS,
  formatCurrencyBR,
} from "../utils/quotationModels.js";

interface CatalogProductAdminItem {
  id: string;
  categoryId: string;
  category?: { id: string; code: string; name: string };
  code: string;
  name: string;
  description?: string | null;
  minQuantity: number;
  basePrice: number;
  priceEffectiveDate?: string;
  imageUrl?: string | null;
  availableFabrics: string[];
  availableCollars: string[];
  availableGenders: string[];
  availableCustomizations: Array<{ code?: string; name: string; price: number }>;
  requiresGenderAndGrid?: boolean;
  requiresInfesto?: boolean;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  usage?: {
    quotationItemsCount: number;
    modelRequirementsCount: number;
    productionGroupsCount: number;
    totalLinks: number;
  };
}

interface CatalogCategoryItem {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isActive: boolean;
}

const STANDARD_CUSTOMIZATION_PRESETS = [
  { code: "NOME", name: "Nome Individual", price: 0 },
  { code: "NUMERO", name: "Número Individual", price: 0 },
  { code: "TPU_3D", name: "Escudo TPU 3D", price: 15 },
  { code: "MANGA_LONGA", name: "Manga Longa", price: 12 },
];

function slugifyCode(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 50);
}

export function AdminCatalogPanel({ currentUser }: { currentUser?: any }) {
  const [products, setProducts] = useState<CatalogProductAdminItem[]>([]);
  const [categories, setCategories] = useState<CatalogCategoryItem[]>([]);
  const [summary, setSummary] = useState({ total: 0, active: 0, inactive: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Filtros
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [categoryFilter, setCategoryFilter] = useState("");

  // Modal de Cadastro / Edição de Modelagem
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<CatalogProductAdminItem | null>(null);
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [categoryIdInput, setCategoryIdInput] = useState("");
  const [basePriceInput, setBasePriceInput] = useState("");
  const [minQuantityInput, setMinQuantityInput] = useState("10");
  const [descriptionInput, setDescriptionInput] = useState("");
  const [fabricsText, setFabricsText] = useState(DEFAULT_FABRICS.slice(0, 2).join(", "));
  const [collarsText, setCollarsText] = useState(DEFAULT_COLLARS.slice(0, 2).join(", "));
  const [selectedGenders, setSelectedGenders] = useState<string[]>([
    "MASCULINO",
    "FEMININO",
    "INFANTIL",
    "UNISSEX",
  ]);
  const [selectedCustoms, setSelectedCustoms] = useState<Record<string, boolean>>({
    NOME: true,
    NUMERO: true,
    TPU_3D: true,
    MANGA_LONGA: false,
  });
  const [isActiveInput, setIsActiveInput] = useState(true);
  const [requiresGenderAndGridInput, setRequiresGenderAndGridInput] = useState(true);
  const [requiresInfestoInput, setRequiresInfestoInput] = useState(true);
  const [formError, setFormError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Modal rápido de nova categoria
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatCode, setNewCatCode] = useState("");
  const [newCatDesc, setNewCatDesc] = useState("");
  const [isSavingCat, setIsSavingCat] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const [prodRes, catsRes] = await Promise.all([
        api.getAdminCatalogProducts(),
        api.getCatalogCategories(),
      ]);
      const list = Array.isArray(prodRes?.products) ? prodRes.products : [];
      setProducts(list);
      setSummary(
        prodRes?.summary || {
          total: list.length,
          active: list.filter((p) => p.isActive).length,
          inactive: list.filter((p) => !p.isActive).length,
        }
      );
      setCategories(Array.isArray(catsRes) ? catsRes : []);
    } catch (err: any) {
      setError(err.message || "Erro ao carregar catálogo de modelagens.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    const socket = getSocket();
    const onCatalogUpdated = () => {
      loadData();
    };
    socket.on("catalog_updated", onCatalogUpdated);
    return () => {
      socket.off("catalog_updated", onCatalogUpdated);
    };
  }, []);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (statusFilter === "active" && !p.isActive) return false;
      if (statusFilter === "inactive" && p.isActive) return false;
      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q) ||
        (p.category?.name || "").toLowerCase().includes(q)
      );
    });
  }, [products, search, statusFilter, categoryFilter]);

  const openCreateModal = () => {
    setEditingProduct(null);
    setCodeManuallyEdited(false);
    setNameInput("");
    setCodeInput("");
    setCategoryIdInput(categories[0]?.id || "");
    setBasePriceInput("");
    setMinQuantityInput("10");
    setDescriptionInput("");
    setFabricsText("Dry Fit Tradicional, Dry Fit Colmeia");
    setCollarsText("Gola Careca, Gola V");
    setSelectedGenders(["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"]);
    setSelectedCustoms({
      NOME: true,
      NUMERO: true,
      TPU_3D: true,
      MANGA_LONGA: false,
    });
    setIsActiveInput(true);
    setRequiresGenderAndGridInput(true);
    setRequiresInfestoInput(true);
    setFormError("");
    setIsModalOpen(true);
  };

  const openEditModal = (prod: CatalogProductAdminItem) => {
    setEditingProduct(prod);
    setCodeManuallyEdited(true);
    setNameInput(prod.name);
    setCodeInput(prod.code);
    setCategoryIdInput(prod.categoryId);
    setBasePriceInput(Number(prod.basePrice || 0).toFixed(2).replace(".", ","));
    setMinQuantityInput(String(prod.minQuantity || 10));
    setDescriptionInput(prod.description || "");
    setFabricsText((prod.availableFabrics || []).join(", "));
    setCollarsText((prod.availableCollars || []).join(", "));
    setSelectedGenders(
      Array.isArray(prod.availableGenders) && prod.availableGenders.length > 0
        ? prod.availableGenders
        : ["MASCULINO", "FEMININO", "INFANTIL", "UNISSEX"]
    );
    const customMap: Record<string, boolean> = {
      NOME: false,
      NUMERO: false,
      TPU_3D: false,
      MANGA_LONGA: false,
    };
    for (const c of prod.availableCustomizations || []) {
      const key = String(c.code || "").toUpperCase();
      if (key in customMap) customMap[key] = true;
      else if (/NOME/i.test(c.name)) customMap.NOME = true;
      else if (/N[UÚ]MERO/i.test(c.name)) customMap.NUMERO = true;
      else if (/TPU/i.test(c.name)) customMap.TPU_3D = true;
      else if (/MANGA/i.test(c.name)) customMap.MANGA_LONGA = true;
    }
    setSelectedCustoms(customMap);
    setIsActiveInput(prod.isActive);
    setRequiresGenderAndGridInput(prod.requiresGenderAndGrid !== false);
    setRequiresInfestoInput(prod.requiresInfesto !== false);
    setFormError("");
    setIsModalOpen(true);
  };

  const toggleGender = (g: string) => {
    setSelectedGenders((prev) =>
      prev.includes(g) ? (prev.length > 1 ? prev.filter((x) => x !== g) : prev) : [...prev, g]
    );
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");

    const fabrics = fabricsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const collars = collarsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const customs = STANDARD_CUSTOMIZATION_PRESETS.filter((p) => selectedCustoms[p.code]);

    if (!categoryIdInput) {
      setFormError("Selecione uma categoria para a modelagem.");
      return;
    }
    if (nameInput.trim().length < 2) {
      setFormError("Informe o nome da modelagem (mínimo 2 caracteres).");
      return;
    }
    if (codeInput.trim().length < 2) {
      setFormError("Informe o código da modelagem (mínimo 2 caracteres).");
      return;
    }

    const payload = {
      categoryId: categoryIdInput,
      code: codeInput.trim(),
      name: nameInput.trim(),
      description: descriptionInput.trim() || null,
      minQuantity: Math.max(1, parseInt(minQuantityInput, 10) || 10),
      basePrice: basePriceInput.trim(),
      availableFabrics: fabrics.length > 0 ? fabrics : ["Dry Fit Tradicional"],
      availableCollars: collars,
      availableGenders: selectedGenders,
      availableCustomizations: customs,
      requiresGenderAndGrid: requiresGenderAndGridInput,
      requiresInfesto: requiresInfestoInput,
      isActive: isActiveInput,
    };

    setIsSaving(true);
    try {
      if (editingProduct) {
        const res = await api.updateCatalogProduct(editingProduct.id, payload);
        setFeedback({ type: "success", text: res.message || "Modelagem atualizada com sucesso." });
      } else {
        const res = await api.createCatalogProduct(payload);
        setFeedback({ type: "success", text: res.message || "Modelagem cadastrada com sucesso." });
      }
      setIsModalOpen(false);
      await loadData();
    } catch (err: any) {
      setFormError(err.message || "Erro ao salvar modelagem.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleStatus = async (prod: CatalogProductAdminItem) => {
    setTogglingId(prod.id);
    setFeedback(null);
    try {
      const res = await api.toggleCatalogProductStatus(prod.id, !prod.isActive);
      setFeedback({ type: "success", text: res.message });
      await loadData();
    } catch (err: any) {
      setFeedback({ type: "error", text: err.message || "Erro ao alterar status da modelagem." });
    } finally {
      setTogglingId(null);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setIsSavingCat(true);
    try {
      const code = newCatCode.trim() || slugifyCode(newCatName);
      const res = await api.createCatalogCategory({
        code,
        name: newCatName.trim(),
        description: newCatDesc.trim() || null,
      });
      setShowCategoryModal(false);
      setNewCatName("");
      setNewCatCode("");
      setNewCatDesc("");
      await loadData();
      if (res?.category?.id && isModalOpen) {
        setCategoryIdInput(res.category.id);
      }
      setFeedback({ type: "success", text: `Categoria '${res.category?.name}' cadastrada.` });
    } catch (err: any) {
      alert(err.message || "Erro ao cadastrar categoria.");
    } finally {
      setIsSavingCat(false);
    }
  };

  if (currentUser?.role !== "ADMIN") {
    return (
      <div className="rounded-2xl border border-rose-500/40 bg-rose-950/20 p-6 text-center text-sm text-rose-200">
        Acesso negado: o cadastro e gerenciamento de modelagens é exclusivo do perfil Administrador.
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="admin-catalog-panel">
      {/* Cabeçalho */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Shirt className="h-6 w-6 text-sky-400" />
            Catálogo Oficial de Modelagens (Exclusivo Administrador)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Cadastre, edite, desative ou reative modelagens. Somente modelagens ativas ficam disponíveis para seleção na Pré-Venda e em Vendas; desativar preserva todos os vínculos com orçamentos e OPs existentes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => setShowCategoryModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-semibold text-sky-300 transition"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nova Categoria
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            data-testid="btn-new-catalog-model"
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-sky-600/25 transition"
          >
            <Plus className="h-4 w-4" />
            Nova Modelagem
          </button>
        </div>
      </div>

      {/* Cards Resumo */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Total Cadastrado
            </span>
            <p className="text-2xl font-bold text-white mt-0.5">{summary.total}</p>
          </div>
          <Layers className="h-7 w-7 text-sky-400/70" />
        </div>
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-emerald-300 font-semibold">
              Ativas na Pré-Venda / Vendas
            </span>
            <p className="text-2xl font-bold text-emerald-400 mt-0.5" data-testid="catalog-active-count">
              {summary.active}
            </p>
          </div>
          <CheckCircle2 className="h-7 w-7 text-emerald-400/70" />
        </div>
        <div className="rounded-xl border border-slate-700 bg-slate-900/70 p-4 flex items-center justify-between">
          <div>
            <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
              Desativadas (Histórico Preservado)
            </span>
            <p className="text-2xl font-bold text-slate-300 mt-0.5">{summary.inactive}</p>
          </div>
          <ShieldCheck className="h-7 w-7 text-slate-400/70" />
        </div>
      </div>

      {summary.active === 0 && !loading && (
        <div
          data-testid="admin-empty-active-catalog-banner"
          className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 flex items-start gap-3 text-xs text-amber-200"
        >
          <AlertCircle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong className="text-amber-300 block">Nenhuma modelagem ativa no catálogo comercial.</strong>
            Enquanto não houver modelagens ativas, Pré-Venda e Vendas verão o aviso{" "}
            <em>&ldquo;Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.&rdquo;</em>{" "}
            Cadastre uma nova modelagem ou reative uma existente abaixo para liberá-la imediatamente.
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
            feedback.type === "success"
              ? "border-emerald-500/40 bg-emerald-950/30 text-emerald-200"
              : "border-rose-500/40 bg-rose-950/30 text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            )}
            {feedback.text}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-slate-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Barra de Filtros */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, código ou categoria..."
            className="w-full rounded-lg bg-slate-900 border border-slate-700 pl-9 pr-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
        >
          <option value="">Todas as Categorias</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-3 sm:inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
          {(
            [
              { id: "all", label: `Todas (${summary.total})` },
              { id: "active", label: `Ativas (${summary.active})` },
              { id: "inactive", label: `Desativadas (${summary.inactive})` },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setStatusFilter(opt.id)}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                statusFilter === opt.id
                  ? "bg-sky-600 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tabela de Modelagens */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/90 text-slate-400 uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Modelagem / Código</th>
                <th className="px-4 py-3">Categoria</th>
                <th className="px-4 py-3 text-right">Valor Unit.</th>
                <th className="px-4 py-3">Tecidos & Golas</th>
                <th className="px-4 py-3 text-center">Vínculos</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredProducts.map((prod) => (
                <tr
                  key={prod.id}
                  data-testid={`catalog-row-${prod.code}`}
                  className={`transition ${prod.isActive ? "hover:bg-slate-800/40" : "bg-slate-950/40 opacity-80"}`}
                >
                  <td className="px-4 py-3">
                    <div className="font-bold text-white text-sm">{prod.name}</div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="inline-flex items-center gap-1 rounded bg-slate-800 border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                        <Tag className="h-2.5 w-2.5" />
                        {prod.code}
                      </span>
                      <span className="text-[10px] text-slate-500">Mín.: {prod.minQuantity} pçs</span>
                    </div>
                    {prod.description && (
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-1">{prod.description}</p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{prod.category?.name || "—"}</td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">
                    {formatCurrencyBR(prod.basePrice)}
                  </td>
                  <td className="px-4 py-3 text-[11px] text-slate-300 max-w-xs">
                    <div className="truncate">
                      <span className="text-slate-500">Tecidos:</span>{" "}
                      {(prod.availableFabrics || []).join(", ") || "Padrão"}
                    </div>
                    <div className="truncate">
                      <span className="text-slate-500">Golas:</span>{" "}
                      {(prod.availableCollars || []).length > 0
                        ? prod.availableCollars.join(", ")
                        : "Sem gola / Livre"}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-center font-mono">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                        (prod.usage?.totalLinks || 0) > 0
                          ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                          : "bg-slate-800 text-slate-400"
                      }`}
                      title="Itens em orçamentos/OPs vinculados a esta modelagem"
                    >
                      {prod.usage?.totalLinks || 0}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center">
                    {prod.isActive ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300 uppercase">
                        <CheckCircle2 className="h-3 w-3" /> Ativa
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 border border-slate-700 px-2.5 py-0.5 text-[10px] font-bold text-slate-400 uppercase">
                        <XCircle className="h-3 w-3" /> Desativada
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(prod)}
                        data-testid={`btn-edit-model-${prod.code}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300 transition"
                      >
                        <Edit3 className="h-3 w-3" />
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={togglingId === prod.id}
                        onClick={() => handleToggleStatus(prod)}
                        data-testid={`btn-toggle-model-${prod.code}`}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                          prod.isActive
                            ? "bg-amber-500/15 hover:bg-amber-500/30 border-amber-500/40 text-amber-300"
                            : "bg-emerald-600/20 hover:bg-emerald-600 border-emerald-500/40 text-emerald-300 hover:text-white"
                        }`}
                      >
                        <Power className="h-3 w-3" />
                        {prod.isActive ? "Desativar" : "Reativar"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}

              {!loading && filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                    Nenhuma modelagem encontrada para os filtros selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL CADASTRO / EDIÇÃO DE MODELAGEM */}
      {isModalOpen && (
        <div
          data-testid="admin-catalog-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2.5 sm:p-4 backdrop-blur-sm"
        >
          <div className="pcp-modal-shell w-full max-w-2xl flex flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 sm:px-6 py-4 shrink-0">
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400 border border-sky-500/30">
                  <Shirt className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm sm:text-base font-bold text-white leading-snug break-words">
                    {editingProduct ? `Editar Modelagem — ${editingProduct.code}` : "Cadastrar Nova Modelagem"}
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 leading-relaxed">
                    Campos utilizados automaticamente no cálculo do orçamento, na Pré-Venda e na ficha de produção.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fechar janela Modelagem"
                title="Fechar"
                onClick={() => setIsModalOpen(false)}
                className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="pcp-modal-body flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
              {formError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Nome da Modelagem *
                  </label>
                  <input
                    type="text"
                    required
                    data-testid="input-catalog-name"
                    value={nameInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNameInput(val);
                      if (!editingProduct && !codeManuallyEdited) {
                        setCodeInput(slugifyCode(val));
                      }
                    }}
                    placeholder="Ex: Camisa Prime Dry Fit Labella"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Código Único *
                  </label>
                  <input
                    type="text"
                    required
                    data-testid="input-catalog-code"
                    value={codeInput}
                    onChange={(e) => {
                      setCodeManuallyEdited(true);
                      setCodeInput(e.target.value.toUpperCase());
                    }}
                    placeholder="Ex: CAMISA_PRIME_PRO"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono text-sky-300 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">Categoria *</label>
                  <select
                    required
                    data-testid="select-catalog-category"
                    value={categoryIdInput}
                    onChange={(e) => setCategoryIdInput(e.target.value)}
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Valor Unitário (R$) *
                  </label>
                  <input
                    type="text"
                    required
                    data-testid="input-catalog-price"
                    value={basePriceInput}
                    onChange={(e) => setBasePriceInput(e.target.value)}
                    placeholder="Ex: 59,90"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono text-emerald-300 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Qtd. Mínima Padrão
                  </label>
                  <input
                    type="number"
                    min={1}
                    data-testid="input-catalog-minqty"
                    value={minQuantityInput}
                    onChange={(e) => setMinQuantityInput(e.target.value)}
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1">
                  Descrição Técnica (opcional)
                </label>
                <textarea
                  rows={2}
                  data-testid="input-catalog-description"
                  value={descriptionInput}
                  onChange={(e) => setDescriptionInput(e.target.value)}
                  placeholder="Detalhes de corte, acabamento e indicação de uso..."
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Tecidos Disponíveis (separados por vírgula)
                  </label>
                  <input
                    type="text"
                    data-testid="input-catalog-fabrics"
                    value={fabricsText}
                    onChange={(e) => setFabricsText(e.target.value)}
                    placeholder="Dry Fit Tradicional, Dry Fit Colmeia"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                  <span className="text-[10px] text-slate-500">
                    A opção &ldquo;Outros&rdquo; para tecido continua disponível na ficha.
                  </span>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">
                    Golas Disponíveis (separadas por vírgula)
                  </label>
                  <input
                    type="text"
                    data-testid="input-catalog-collars"
                    value={collarsText}
                    onChange={(e) => setCollarsText(e.target.value)}
                    placeholder="Gola Careca, Gola V (deixe vazio para calção)"
                    className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                  <span className="text-[10px] text-slate-500">
                    A opção &ldquo;Outros&rdquo; para gola continua disponível na ficha.
                  </span>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  Gêneros Disponíveis na Grade *
                </label>
                <div className="flex flex-wrap gap-2">
                  {GENDER_OPTIONS.map((g) => (
                    <label
                      key={g.value}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs cursor-pointer transition ${
                        selectedGenders.includes(g.value)
                          ? "border-sky-500 bg-sky-500/20 text-sky-200 font-semibold"
                          : "border-slate-700 bg-slate-950 text-slate-400"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedGenders.includes(g.value)}
                        onChange={() => toggleGender(g.value)}
                        className="accent-sky-500"
                      />
                      {g.label}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1.5">
                  Opcionais / Personalizações da Modelagem
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {STANDARD_CUSTOMIZATION_PRESETS.map((opt) => (
                    <label
                      key={opt.code}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs cursor-pointer transition ${
                        selectedCustoms[opt.code]
                          ? "border-emerald-500/50 bg-emerald-950/25 text-emerald-200"
                          : "border-slate-800 bg-slate-950 text-slate-400"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedCustoms[opt.code])}
                          onChange={() =>
                            setSelectedCustoms((prev) => ({ ...prev, [opt.code]: !prev[opt.code] }))
                          }
                          className="accent-emerald-500"
                        />
                        {opt.name}
                      </span>
                      <span className="font-mono text-[11px]">
                        {opt.price > 0 ? `+${formatCurrencyBR(opt.price)}` : "Incluso"}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresGenderAndGridInput}
                    onChange={(e) => setRequiresGenderAndGridInput(e.target.checked)}
                    data-testid="checkbox-catalog-requires-grid"
                    className="mt-0.5 accent-sky-500"
                  />
                  <span>
                    <strong>Exige Gênero e Grade de Tamanhos</strong>
                    <span className="block text-[11px] text-slate-400">Desmarque para itens como WindBanner (apenas quantidade).</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requiresInfestoInput}
                    onChange={(e) => setRequiresInfestoInput(e.target.checked)}
                    data-testid="checkbox-catalog-requires-infesto"
                    className="mt-0.5 accent-amber-500"
                  />
                  <span>
                    <strong>Passa pelo Setor 08 (Infesto)</strong>
                    <span className="block text-[11px] text-slate-400">Desmarque para produtos que vão da Impressão direto para Calandra.</span>
                  </span>
                </label>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActiveInput}
                  onChange={(e) => setIsActiveInput(e.target.checked)}
                  data-testid="checkbox-catalog-active"
                  className="accent-emerald-500"
                />
                <span>
                  <strong>Ativa para seleção na Pré-Venda e em Vendas</strong> (desmarque para manter cadastrada como rascunho/desativada)
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-semibold text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  data-testid="btn-save-catalog-model"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-sky-600/25"
                >
                  {isSaving ? "Salvando..." : editingProduct ? "Salvar Alterações" : "Cadastrar Modelagem"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL NOVA CATEGORIA */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-sm">
          <div className="w-full max-w-md max-h-[94dvh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-white">Nova Categoria do Catálogo</h3>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setShowCategoryModal(false)}
                className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCategory} className="space-y-3">
              <div>
                <label className="text-xs text-slate-300 block mb-1">Nome da Categoria *</label>
                <input
                  type="text"
                  required
                  value={newCatName}
                  onChange={(e) => {
                    setNewCatName(e.target.value);
                    setNewCatCode(slugifyCode(e.target.value));
                  }}
                  placeholder="Ex: Beach Tennis"
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 block mb-1">Código *</label>
                <input
                  type="text"
                  required
                  value={newCatCode}
                  onChange={(e) => setNewCatCode(e.target.value.toUpperCase())}
                  placeholder="EX: BEACH_TENNIS"
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono text-sky-300"
                />
              </div>
              <div>
                <label className="text-xs text-slate-300 block mb-1">Descrição</label>
                <input
                  type="text"
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCategoryModal(false)}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingCat}
                  className="rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-1.5 text-xs font-bold text-white"
                >
                  {isSavingCat ? "Salvando..." : "Cadastrar Categoria"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
