import React, { useEffect, useRef, useState } from "react";
import {
  Layers,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Palette,
  X,
  UserCheck,
  Sparkles,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { api } from "../services/api.js";
import {
  DEFAULT_COLLARS,
  DEFAULT_FABRICS,
  GENDER_LABELS,
  GENDER_OPTIONS,
  PieceCustomization,
  formatCurrencyBR,
  getAvailableSizesForGender,
  isSizeCompatibleWithGender,
} from "../utils/quotationModels.js";

interface ProductionGroupsModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotationId: string | null;
  onSaved?: () => void | Promise<void>;
  hideFinancials?: boolean;
}

interface GroupGradeRowForm {
  key: number;
  gender: string;
  size: string;
  quantity: string;
  showPersonalizations: boolean;
  pieces: PieceCustomization[];
}

interface ProductionGroupForm {
  uid: number;
  modelRequirementId: string;
  catalogProductId: string;
  productModel: string;
  isCustomModel: boolean;
  customModelName: string;
  colorName: string;
  artworkId: string;
  fabricType: string;
  isCustomFabric: boolean;
  customFabricName: string;
  collarType: string;
  isCustomCollar: boolean;
  customCollarName: string;
  printPosition: string;
  hasTpu3d: boolean;
  extraOptionals: string;
  observations: string;
  unitPrice: number;
  grade: GroupGradeRowForm[];
  collapsed?: boolean;
}

const PRINT_POSITIONS = [
  "Frente e Costas",
  "Frente",
  "Costas",
  "Frente, Costas e Manga",
  "Sublimação Total (Peça Inteira)",
  "Perna Direita / Esquerda",
];

const COLOR_SUGGESTIONS = [
  "Azul-marinho",
  "Preta",
  "Branca",
  "Vermelha",
  "Verde-bandeira",
  "Amarela",
  "Cinza-chumbo",
  "Azul-royal",
  "Bordô",
];

function ensurePiecesArray(existing: PieceCustomization[], count: number): PieceCustomization[] {
  const safe = Math.max(0, Math.min(200, count));
  const out: PieceCustomization[] = [];
  for (let i = 0; i < safe; i++) {
    out.push(existing[i] || { customName: "", customNumber: "" });
  }
  return out;
}

export function ProductionGroupsModal({
  isOpen,
  onClose,
  quotationId,
  onSaved,
  hideFinancials = false,
}: ProductionGroupsModalProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [quotationNumber, setQuotationNumber] = useState("");
  const [modelRequirements, setModelRequirements] = useState<any[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<any[]>([]);
  const [approvedArtworks, setApprovedArtworks] = useState<any[]>([]);
  const [groups, setGroups] = useState<ProductionGroupForm[]>([]);

  const uidRef = useRef(1);
  const rowKeyRef = useRef(1);
  const nextUid = () => ++uidRef.current;
  const nextRowKey = () => ++rowKeyRef.current;

  const getArtworkPreviewUrl = (art: any): string | null => {
    if (!art) return null;
    const versions: any[] = art.versions || [];
    const targetVer =
      (art.approvedVersionId ? versions.find((v) => v.id === art.approvedVersionId) : null) ||
      versions.find((v) => v.status === "APPROVED") ||
      versions[0];
    const files: any[] = targetVer?.files || [];
    const preview = files.find(
      (f) =>
        f.fileRole === "PREVIEW" ||
        ["PNG", "JPG", "JPEG", "WEBP"].includes((f.fileExtension || "").toUpperCase())
    );
    return preview?.fileUrl || null;
  };

  const createEmptyGroup = (
    reqs: any[],
    arts: any[],
    preferredReq?: any
  ): ProductionGroupForm => {
    const req = preferredReq || reqs[0] || null;
    const art = arts[0] || null;
    return {
      uid: nextUid(),
      modelRequirementId: req?.id || "",
      catalogProductId: req?.catalogProductId || "",
      productModel: req ? (req.isCustomModel && req.customModelName ? req.customModelName : req.productModel) : "",
      isCustomModel: Boolean(req?.isCustomModel),
      customModelName: req?.customModelName || "",
      colorName: art?.colorHint || "",
      artworkId: art?.id || "",
      fabricType: DEFAULT_FABRICS[0],
      isCustomFabric: false,
      customFabricName: "",
      collarType: DEFAULT_COLLARS[0],
      isCustomCollar: false,
      customCollarName: "",
      printPosition: "Frente e Costas",
      hasTpu3d: false,
      extraOptionals: "",
      observations: "",
      unitPrice: Number(req?.unitPrice || 0),
      grade: [
        {
          key: nextRowKey(),
          gender: "MASCULINO",
          size: "G",
          quantity: "1",
          showPersonalizations: false,
          pieces: [{ customName: "", customNumber: "" }],
        },
      ],
      collapsed: false,
    };
  };

  useEffect(() => {
    if (!isOpen || !quotationId) return;
    let active = true;
    setLoading(true);
    setError("");

    Promise.all([
      api.getProductionGroups(quotationId),
      api.getCatalogProducts().catch(() => []),
    ])
      .then(([res, activeCatalog]) => {
        if (!active) return;
        const reqs = res.modelRequirements || [];
        const approved = res.approvedArtworks || [];
        const existingGroups = res.productionGroups || [];
        const catList = Array.isArray(activeCatalog) ? activeCatalog : [];

        setQuotationNumber(res.quotationNumber || "");
        setModelRequirements(reqs);
        setCatalogProducts(catList);
        setApprovedArtworks(approved);

        if (existingGroups.length > 0) {
          const restored: ProductionGroupForm[] = existingGroups.map((pg: any) => {
            // Reagrupar pg.items por (gender, size) preservando peças personalizadas e mantendo "07"!
            const rowMap = new Map<
              string,
              { gender: string; size: string; qty: number; pieces: PieceCustomization[]; hasPers: boolean }
            >();
            for (const it of pg.items || []) {
              const g = (it.gender || "UNISSEX").toUpperCase();
              const s = String(it.size || "M").toUpperCase();
              const k = `${g}__${s}`;
              const qty = Number(it.quantity || 1);
              if (!rowMap.has(k)) {
                rowMap.set(k, { gender: g, size: s, qty: 0, pieces: [], hasPers: false });
              }
              const entry = rowMap.get(k)!;
              entry.qty += qty;
              const hasName = Boolean(it.customName && String(it.customName).trim());
              const hasNum =
                it.customNumber !== null &&
                it.customNumber !== undefined &&
                String(it.customNumber).trim() !== "";
              if (hasName || hasNum) {
                entry.hasPers = true;
              }
              for (let i = 0; i < qty; i++) {
                entry.pieces.push({
                  customName: i === 0 && hasName ? String(it.customName) : "",
                  customNumber: i === 0 && hasNum ? String(it.customNumber) : "",
                });
              }
            }

            const gradeRows: GroupGradeRowForm[] = Array.from(rowMap.values()).map((r) => ({
              key: nextRowKey(),
              gender: r.gender,
              size: r.size,
              quantity: String(r.qty),
              showPersonalizations: r.hasPers,
              pieces: r.pieces,
            }));

            const optStr = String(pg.optionals || "");
            const hasTpu = /TPU|ESCUDO/i.test(optStr);
            const extraOpt = optStr
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s && !/TPU|ESCUDO/i.test(s))
              .join(", ");

            return {
              uid: nextUid(),
              modelRequirementId: pg.modelRequirementId || "",
              catalogProductId: pg.catalogProductId || "",
              productModel: pg.isCustomModel && pg.customModelName ? pg.customModelName : pg.productModel,
              isCustomModel: Boolean(pg.isCustomModel),
              customModelName: pg.customModelName || "",
              colorName: pg.colorName || "",
              artworkId: pg.artworkId || "",
              fabricType: pg.isCustomFabric ? DEFAULT_FABRICS[0] : pg.fabricType || DEFAULT_FABRICS[0],
              isCustomFabric: Boolean(pg.isCustomFabric),
              customFabricName: pg.customFabricName || "",
              collarType: pg.isCustomCollar ? DEFAULT_COLLARS[0] : pg.collarType || DEFAULT_COLLARS[0],
              isCustomCollar: Boolean(pg.isCustomCollar),
              customCollarName: pg.customCollarName || "",
              printPosition: pg.printPosition || "Frente e Costas",
              hasTpu3d: hasTpu,
              extraOptionals: extraOpt,
              observations: pg.observations || "",
              unitPrice: Number(pg.unitPrice || 0),
              grade:
                gradeRows.length > 0
                  ? gradeRows
                  : [
                      {
                        key: nextRowKey(),
                        gender: "MASCULINO",
                        size: "G",
                        quantity: "1",
                        showPersonalizations: false,
                        pieces: [{ customName: "", customNumber: "" }],
                      },
                    ],
              collapsed: false,
            };
          });
          setGroups(restored);
        } else {
          setGroups([createEmptyGroup(reqs, approved)]);
        }
      })
      .catch((err: any) => {
        if (active) setError(err.message || "Erro ao carregar grupos de produção.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, quotationId]);

  if (!isOpen || !quotationId) return null;

  // Cálculo em tempo real do saldo ainda por distribuir de cada modelagem
  const computeGroupQty = (g: ProductionGroupForm): number =>
    g.grade.reduce((sum, r) => sum + Math.max(0, Math.floor(Number(r.quantity) || 0)), 0);

  const liveBalances = modelRequirements.map((req) => {
    const reqName = (req.isCustomModel && req.customModelName ? req.customModelName : req.productModel).trim();
    const allocated = groups.reduce((acc, g) => {
      const matches =
        (g.modelRequirementId && g.modelRequirementId === req.id) ||
        (!g.modelRequirementId && g.productModel.trim().toLowerCase() === reqName.toLowerCase());
      return acc + (matches ? computeGroupQty(g) : 0);
    }, 0);
    const negotiated = Number(req.negotiatedQuantity || 0);
    const remaining = negotiated - allocated;
    return {
      id: req.id,
      name: reqName,
      negotiated,
      allocated,
      remaining,
      unitPrice: Number(req.unitPrice || 0),
    };
  });

  const totalNegotiated = liveBalances.reduce((acc, b) => acc + b.negotiated, 0);
  const totalAllocated = groups.reduce((acc, g) => acc + computeGroupQty(g), 0);
  const allBalanced =
    modelRequirements.length === 0
      ? totalAllocated > 0
      : liveBalances.every((b) => b.remaining === 0) && totalAllocated === totalNegotiated;

  const updateGroup = (uid: number, fn: (g: ProductionGroupForm) => ProductionGroupForm) => {
    setGroups((prev) => prev.map((g) => (g.uid === uid ? fn(g) : g)));
  };

  const handleSelectModelReq = (uid: number, reqId: string) => {
    const req = modelRequirements.find((r) => r.id === reqId);
    if (!req) return;
    updateGroup(uid, (g) => ({
      ...g,
      modelRequirementId: req.id,
      catalogProductId: req.catalogProductId || "",
      productModel: req.isCustomModel && req.customModelName ? req.customModelName : req.productModel,
      isCustomModel: Boolean(req.isCustomModel),
      customModelName: req.customModelName || "",
      unitPrice: Number(req.unitPrice || 0),
    }));
  };

  const handleSelectArtwork = (uid: number, artId: string) => {
    const art = approvedArtworks.find((a) => a.id === artId);
    updateGroup(uid, (g) => ({
      ...g,
      artworkId: artId,
      colorName: g.colorName.trim() ? g.colorName : art?.colorHint || "",
    }));
  };

  const addGroupForRequirement = (req?: any) => {
    setGroups((prev) => [...prev, createEmptyGroup(modelRequirements, approvedArtworks, req)]);
  };

  const removeGroup = (uid: number) => {
    setGroups((prev) => (prev.length > 1 ? prev.filter((g) => g.uid !== uid) : prev));
  };

  const updateGradeRow = (
    uid: number,
    rowKey: number,
    field: "gender" | "size" | "quantity" | "showPersonalizations",
    value: any
  ) => {
    updateGroup(uid, (g) => ({
      ...g,
      grade: g.grade.map((r) => {
        if (r.key !== rowKey) return r;
        if (field === "gender") {
          const nextSize = r.size && isSizeCompatibleWithGender(r.size, value) ? r.size : "";
          return { ...r, gender: value, size: nextSize };
        }
        if (field === "quantity") {
          const qtyNum = Math.max(0, Math.min(200, Number(value) || 0));
          return { ...r, quantity: value, pieces: ensurePiecesArray(r.pieces, qtyNum) };
        }
        if (field === "showPersonalizations") {
          const qtyNum = Math.max(1, Math.min(200, Number(r.quantity) || 1));
          return {
            ...r,
            showPersonalizations: Boolean(value),
            pieces: ensurePiecesArray(r.pieces, qtyNum),
          };
        }
        return { ...r, [field]: value };
      }),
    }));
  };

  const updatePiece = (
    uid: number,
    rowKey: number,
    pieceIdx: number,
    field: "customName" | "customNumber",
    value: string
  ) => {
    updateGroup(uid, (g) => ({
      ...g,
      grade: g.grade.map((r) => {
        if (r.key !== rowKey) return r;
        const qtyNum = Math.max(1, Math.min(200, Number(r.quantity) || 1));
        const pieces = ensurePiecesArray(r.pieces, qtyNum);
        pieces[pieceIdx] = { ...pieces[pieceIdx], [field]: value };
        return { ...r, pieces };
      }),
    }));
  };

  const addGradeRow = (uid: number) => {
    updateGroup(uid, (g) => ({
      ...g,
      grade: [
        ...g.grade,
        {
          key: nextRowKey(),
          gender: "MASCULINO",
          size: "M",
          quantity: "1",
          showPersonalizations: false,
          pieces: [{ customName: "", customNumber: "" }],
        },
      ],
    }));
  };

  const removeGradeRow = (uid: number, rowKey: number) => {
    updateGroup(uid, (g) => ({
      ...g,
      grade: g.grade.length > 1 ? g.grade.filter((r) => r.key !== rowKey) : g.grade,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const payloadGroups: any[] = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const lbl = `Grupo ${i + 1}`;
      if (!g.productModel.trim()) {
        setError(`${lbl}: Selecione ou informe a modelagem.`);
        return;
      }
      if (!g.colorName.trim()) {
        setError(`${lbl} (${g.productModel}): Informe a cor do grupo.`);
        return;
      }
      if (approvedArtworks.length > 0 && !g.artworkId) {
        setError(`${lbl} (${g.productModel} · ${g.colorName}): Selecione uma arte aprovada.`);
        return;
      }

      const prodForGroup = catalogProducts.find((p) => p.id === g.catalogProductId);
      const requiresGrid = prodForGroup ? prodForGroup.requiresGenderAndGrid !== false : true;

      const gradePayload: any[] = [];
      for (const row of g.grade) {
        const qty = Number(row.quantity);
        if (requiresGrid) {
          if (!row.gender || !row.size || !isSizeCompatibleWithGender(row.size, row.gender) || !Number.isInteger(qty) || qty < 1) {
            setError(`${lbl}: Verifique gênero, tamanho e quantidade inteira positiva em todas as linhas da grade.`);
            return;
          }
        } else if (!Number.isInteger(qty) || qty < 1) {
          setError(`${lbl}: Informe uma quantidade inteira positiva para este produto.`);
          return;
        }
        const pieces = row.showPersonalizations
          ? ensurePiecesArray(row.pieces, qty)
              .map((p) => ({
                customName: (p.customName || "").trim() || null,
                customNumber: (p.customNumber || "").trim() || null,
              }))
              .filter((p) => p.customName !== null || p.customNumber !== null)
          : [];

        gradePayload.push({
          gender: requiresGrid ? row.gender : row.gender || "UNISSEX",
          size: requiresGrid ? row.size : row.size || "UNICO",
          quantity: qty,
          pieces: pieces.length > 0 ? pieces : undefined,
        });
      }

      const optParts: string[] = [];
      if (g.hasTpu3d) optParts.push("Escudo TPU 3D (+R$ 15)");
      if (g.extraOptionals.trim()) optParts.push(g.extraOptionals.trim());

      payloadGroups.push({
        modelRequirementId: g.modelRequirementId || null,
        catalogProductId: g.catalogProductId || null,
        productModel: g.productModel.trim(),
        isCustomModel: g.isCustomModel,
        customModelName: g.isCustomModel ? g.customModelName || g.productModel.trim() : null,
        colorName: g.colorName.trim(),
        artworkId: g.artworkId || null,
        fabricType: g.isCustomFabric ? g.customFabricName.trim() : g.fabricType,
        isCustomFabric: g.isCustomFabric,
        customFabricName: g.isCustomFabric ? g.customFabricName.trim() : null,
        collarType: g.isCustomCollar ? g.customCollarName.trim() : g.collarType,
        isCustomCollar: g.isCustomCollar,
        customCollarName: g.isCustomCollar ? g.customCollarName.trim() : null,
        printPosition: g.printPosition.trim() || null,
        optionals: optParts.length > 0 ? optParts.join(", ") : null,
        observations: g.observations.trim() || null,
        unitPrice: g.unitPrice,
        grade: gradePayload,
      });
    }

    setSaving(true);
    try {
      await api.saveProductionGroups(quotationId, { groups: payloadGroups });
      if (onSaved) await onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message || "Erro ao salvar grupos de produção.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-2.5 sm:p-5 backdrop-blur-sm"
      data-testid="production-groups-modal"
    >
      <div className="pcp-modal-shell w-full max-w-6xl flex flex-col rounded-2xl bg-slate-900 border border-sky-500/40 shadow-2xl overflow-hidden">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-4 sm:px-5 py-3.5 shrink-0">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 border border-sky-500/40">
              <Layers className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-base font-bold text-white leading-snug break-words">
                Grupos de Produção — Vincular Modelagem, Cor, Arte Aprovada e Personalizações
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                {quotationNumber ? `${quotationNumber} · ` : ""}
                Monte um grupo para cada combinação de modelagem + cor + arte aprovada. Uma mesma arte pode ser reutilizada em vários grupos. Frente e costas na mesma peça contam 1 única vez.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar janela Grupos de Produção"
            title="Fechar"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-slate-700/70 bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="py-16 text-center text-slate-400 text-sm">Carregando modelagens e artes aprovadas...</div>
        ) : (
          <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0">
            <div className="pcp-modal-body flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {/* PAINEL DE SALDO POR DISTRIBUIR DE CADA MODELAGEM */}
              {modelRequirements.length > 0 && (
                <div
                  data-testid="model-balances-panel"
                  className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-sky-400">
                      Saldo por Distribuir das Modelagens Negociadas
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${
                        allBalanced
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                          : "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      }`}
                    >
                      {allBalanced
                        ? `Tudo distribuído (${totalAllocated}/${totalNegotiated} peças) ✓`
                        : `Distribuídas ${totalAllocated} de ${totalNegotiated} peças`}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {liveBalances.map((b) => {
                      const reqObj = modelRequirements.find((r) => r.id === b.id);
                      return (
                        <div
                          key={b.id}
                          data-testid={`balance-card-${b.name}`}
                          className={`rounded-lg border p-2.5 flex items-center justify-between gap-2 text-xs ${
                            b.remaining === 0
                              ? "border-emerald-700/60 bg-emerald-950/20"
                              : b.remaining > 0
                              ? "border-amber-700/60 bg-amber-950/20"
                              : "border-rose-700/60 bg-rose-950/20"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate">{b.name}</p>
                            <p className="text-[11px] text-slate-300 font-mono">
                              Alocadas: <strong>{b.allocated}</strong> / {b.negotiated}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold font-mono ${
                                b.remaining === 0
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : b.remaining > 0
                                  ? "bg-amber-500/20 text-amber-300"
                                  : "bg-rose-500/20 text-rose-300"
                              }`}
                            >
                              {b.remaining === 0
                                ? "Saldo: 0 ✓"
                                : b.remaining > 0
                                ? `Faltam ${b.remaining}`
                                : `Excedeu ${Math.abs(b.remaining)}`}
                            </span>
                            {b.remaining > 0 && (
                              <button
                                type="button"
                                onClick={() => addGroupForRequirement(reqObj)}
                                className="text-[10px] font-semibold text-sky-400 hover:text-sky-300 underline"
                              >
                                + Grupo p/ esta
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {approvedArtworks.length === 0 && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>
                    Nenhuma arte multi-arquivo aprovada encontrada ainda. Aprove ao menos uma arte na ficha antes de vincular os grupos.
                  </span>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 p-3 text-xs text-rose-200 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>{error}</span>
                </div>
              )}

              {/* LISTA DE GRUPOS DE PRODUÇÃO */}
              <div className="space-y-4">
                {groups.map((grp, gIdx) => {
                  const selectedArt = approvedArtworks.find((a) => a.id === grp.artworkId) || null;
                  const artPreview = getArtworkPreviewUrl(selectedArt);
                  const grpQty = computeGroupQty(grp);
                  const unitWithTpu = Number((grp.unitPrice + (grp.hasTpu3d ? 15 : 0)).toFixed(2));

                  return (
                    <div
                      key={grp.uid}
                      data-testid={`production-group-card-${gIdx}`}
                      className="rounded-xl border border-slate-700/80 bg-slate-950/70 overflow-hidden"
                    >
                      {/* Cabeçalho do Grupo */}
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/95 px-4 py-2.5 border-b border-slate-800">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <span className="rounded bg-sky-500/20 border border-sky-500/40 px-2 py-0.5 text-[11px] font-bold text-sky-300">
                            Grupo {gIdx + 1}
                          </span>
                          <strong className="text-xs text-white truncate">
                            {grp.productModel || "Modelagem"} · {grp.colorName || "Cor"} ·{" "}
                            {selectedArt ? `${selectedArt.code} (v${selectedArt.approvedVersionNumber || 1})` : "Sem arte"}
                          </strong>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                            {grpQty} {grpQty === 1 ? "peça" : "peças"}
                            {!hideFinancials && unitWithTpu > 0
                              ? ` · ${formatCurrencyBR(grpQty * unitWithTpu)}`
                              : ""}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateGroup(grp.uid, (curr) => ({ ...curr, collapsed: !curr.collapsed }))
                            }
                            className="rounded bg-slate-800 hover:bg-slate-700 p-1 text-slate-300"
                          >
                            {grp.collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
                          </button>
                          {groups.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeGroup(grp.uid)}
                              className="inline-flex items-center gap-1 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/30 px-2 py-1 text-[11px] font-semibold text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" /> Remover
                            </button>
                          )}
                        </div>
                      </div>

                      {!grp.collapsed && (
                        <div className="p-4 space-y-4">
                          {/* Linha 1: Modelagem + Cor + Arte Aprovada (+ miniatura da arte!) */}
                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
                            <div className="lg:col-span-4">
                              <label className="text-[11px] text-slate-300 font-semibold block mb-1">
                                1. Modelagem *
                              </label>
                              {modelRequirements.length > 0 ? (
                                <select
                                  data-testid={`group-${gIdx}-model-select`}
                                  value={grp.modelRequirementId}
                                  onChange={(e) => handleSelectModelReq(grp.uid, e.target.value)}
                                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                                >
                                  {modelRequirements.map((mr) => {
                                    const nm = mr.isCustomModel && mr.customModelName ? mr.customModelName : mr.productModel;
                                    return (
                                      <option key={mr.id} value={mr.id}>
                                        {nm} (Negociadas: {mr.negotiatedQuantity} pcs)
                                      </option>
                                    );
                                  })}
                                </select>
                              ) : (
                                <select
                                  data-testid={`group-${gIdx}-catalog-select`}
                                  value={grp.catalogProductId || ""}
                                  disabled={catalogProducts.length === 0 && !grp.catalogProductId}
                                  onChange={(e) => {
                                    const prod = catalogProducts.find((p) => p.id === e.target.value);
                                    if (!prod) return;
                                    updateGroup(grp.uid, (c) => ({
                                      ...c,
                                      catalogProductId: prod.id,
                                      productModel: prod.name,
                                      isCustomModel: false,
                                      customModelName: "",
                                      unitPrice: Number(prod.basePrice || 0),
                                    }));
                                  }}
                                  className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none disabled:opacity-60"
                                >
                                  {catalogProducts.length === 0 && !grp.catalogProductId && (
                                    <option value="">
                                      Nenhuma modelagem cadastrada. Solicite o cadastro ao administrador.
                                    </option>
                                  )}
                                  {grp.catalogProductId &&
                                    !catalogProducts.some((p) => p.id === grp.catalogProductId) && (
                                      <option value={grp.catalogProductId}>
                                        {grp.productModel} (Desativada — vínculo preservado)
                                      </option>
                                    )}
                                  {catalogProducts.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name} — {formatCurrencyBR(Number(p.basePrice || 0))}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>

                            <div className="lg:col-span-3">
                              <label className="text-[11px] text-slate-300 font-semibold block mb-1">
                                2. Cor do Grupo *
                              </label>
                              <input
                                type="text"
                                list={`colors-list-${grp.uid}`}
                                required
                                data-testid={`group-${gIdx}-color-input`}
                                value={grp.colorName}
                                onChange={(e) =>
                                  updateGroup(grp.uid, (c) => ({ ...c, colorName: e.target.value }))
                                }
                                placeholder="Ex: Azul-marinho, Preta..."
                                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                              />
                              <datalist id={`colors-list-${grp.uid}`}>
                                {COLOR_SUGGESTIONS.map((col) => (
                                  <option key={col} value={col} />
                                ))}
                              </datalist>
                            </div>

                            <div className="lg:col-span-5 flex items-start gap-2.5">
                              <div className="flex-1 min-w-0">
                                <label className="text-[11px] text-slate-300 font-semibold block mb-1">
                                  3. Arte Aprovada *
                                </label>
                                <select
                                  data-testid={`group-${gIdx}-artwork-select`}
                                  value={grp.artworkId}
                                  onChange={(e) => handleSelectArtwork(grp.uid, e.target.value)}
                                  className="w-full rounded-lg bg-slate-900 border border-purple-700/60 px-3 py-2 text-xs text-white focus:border-purple-400 focus:outline-none"
                                >
                                  <option value="">Selecione a arte aprovada...</option>
                                  {approvedArtworks.map((a) => (
                                    <option key={a.id} value={a.id}>
                                      {a.code} — {a.name} (v{a.approvedVersionNumber || 1})
                                    </option>
                                  ))}
                                </select>
                              </div>
                              {artPreview && (
                                <img
                                  src={api.getAuthenticatedFileUrl(artPreview)}
                                  alt={selectedArt?.name || "Arte"}
                                  className="h-12 w-12 rounded-lg border border-purple-500/50 bg-slate-900 object-contain p-0.5 shrink-0 mt-4"
                                />
                              )}
                            </div>
                          </div>

                          {/* Linha 2: Especificações Técnicas do Grupo */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 bg-slate-900/60 p-3 rounded-lg border border-slate-800">
                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Tecido</label>
                              <select
                                value={grp.isCustomFabric ? "OUTROS" : grp.fabricType}
                                onChange={(e) =>
                                  updateGroup(grp.uid, (c) =>
                                    e.target.value === "OUTROS"
                                      ? { ...c, isCustomFabric: true }
                                      : { ...c, isCustomFabric: false, fabricType: e.target.value }
                                  )
                                }
                                className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                              >
                                {DEFAULT_FABRICS.map((f) => (
                                  <option key={f} value={f}>
                                    {f}
                                  </option>
                                ))}
                                <option value="OUTROS">Outros...</option>
                              </select>
                              {grp.isCustomFabric && (
                                <input
                                  type="text"
                                  value={grp.customFabricName}
                                  onChange={(e) =>
                                    updateGroup(grp.uid, (c) => ({ ...c, customFabricName: e.target.value }))
                                  }
                                  placeholder="Especificar tecido"
                                  className="mt-1 w-full rounded bg-slate-950 border border-amber-500/50 px-2 py-1 text-xs text-white"
                                />
                              )}
                            </div>

                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Gola / Acabamento</label>
                              <select
                                value={grp.isCustomCollar ? "OUTROS" : grp.collarType}
                                onChange={(e) =>
                                  updateGroup(grp.uid, (c) =>
                                    e.target.value === "OUTROS"
                                      ? { ...c, isCustomCollar: true }
                                      : { ...c, isCustomCollar: false, collarType: e.target.value }
                                  )
                                }
                                className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                              >
                                {DEFAULT_COLLARS.map((col) => (
                                  <option key={col} value={col}>
                                    {col}
                                  </option>
                                ))}
                                <option value="Sem Gola (Calção/Short)">Sem Gola (Calção/Short)</option>
                                <option value="OUTROS">Outros...</option>
                              </select>
                              {grp.isCustomCollar && (
                                <input
                                  type="text"
                                  value={grp.customCollarName}
                                  onChange={(e) =>
                                    updateGroup(grp.uid, (c) => ({ ...c, customCollarName: e.target.value }))
                                  }
                                  placeholder="Especificar gola"
                                  className="mt-1 w-full rounded bg-slate-950 border border-amber-500/50 px-2 py-1 text-xs text-white"
                                />
                              )}
                            </div>

                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">
                                Posição da Estampa <span className="text-sky-400">(1 pç = 1x)</span>
                              </label>
                              <input
                                type="text"
                                list={`pos-list-${grp.uid}`}
                                value={grp.printPosition}
                                onChange={(e) =>
                                  updateGroup(grp.uid, (c) => ({ ...c, printPosition: e.target.value }))
                                }
                                placeholder="Ex: Frente e Costas"
                                className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
                              />
                              <datalist id={`pos-list-${grp.uid}`}>
                                {PRINT_POSITIONS.map((p) => (
                                  <option key={p} value={p} />
                                ))}
                              </datalist>
                            </div>

                            <div>
                              <label className="text-[11px] text-slate-400 block mb-1">Opcionais & Obs.</label>
                              <div className="space-y-1">
                                <label className="flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={grp.hasTpu3d}
                                    onChange={(e) =>
                                      updateGroup(grp.uid, (c) => ({ ...c, hasTpu3d: e.target.checked }))
                                    }
                                    className="rounded border-slate-600 text-sky-500"
                                  />
                                  <span>Escudo TPU 3D (+R$ 15/pç)</span>
                                </label>
                                <input
                                  type="text"
                                  value={grp.observations}
                                  onChange={(e) =>
                                    updateGroup(grp.uid, (c) => ({ ...c, observations: e.target.value }))
                                  }
                                  placeholder="Obs. técnicas deste grupo..."
                                  className="w-full rounded bg-slate-950 border border-slate-700 px-2 py-1 text-[11px] text-white"
                                />
                              </div>
                            </div>
                          </div>

                          {/* Linha 3: Grade e Personalizações (Nomes e Números dentro do grupo) */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                                Grade por Gênero/Tamanho & Nomes/Números deste Grupo
                              </span>
                              <button
                                type="button"
                                onClick={() => addGradeRow(grp.uid)}
                                data-testid={`group-${gIdx}-add-grade-row`}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:text-sky-300"
                              >
                                <Plus className="h-3.5 w-3.5" /> Adicionar tamanho
                              </button>
                            </div>

                            {grp.grade.map((row, rIdx) => {
                              const grpProd = catalogProducts.find((p) => p.id === grp.catalogProductId);
                              const requiresGrpGrid = grpProd ? grpProd.requiresGenderAndGrid !== false : true;
                              const sizes = getAvailableSizesForGender(row.gender);
                              const rowQty = Math.max(0, Number(row.quantity) || 0);
                              const pieces = row.showPersonalizations ? ensurePiecesArray(row.pieces, rowQty) : [];

                              return (
                                <div
                                  key={row.key}
                                  className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5 space-y-2"
                                >
                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                                    {requiresGrpGrid ? (
                                      <>
                                    <div className="sm:col-span-3">
                                      <label className="text-[10px] text-slate-400 block">Gênero *</label>
                                      <select
                                        data-testid={`group-${gIdx}-row-${rIdx}-gender`}
                                        value={row.gender}
                                        onChange={(e) => updateGradeRow(grp.uid, row.key, "gender", e.target.value)}
                                        className="mt-0.5 w-full rounded bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs text-white"
                                      >
                                        {GENDER_OPTIONS.map((gOpt) => (
                                          <option key={gOpt.value} value={gOpt.value}>
                                            {gOpt.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>

                                    <div className="sm:col-span-3">
                                      <label className="text-[10px] text-slate-400 block">Tamanho *</label>
                                      <select
                                        data-testid={`group-${gIdx}-row-${rIdx}-size`}
                                        value={row.size}
                                        onChange={(e) => updateGradeRow(grp.uid, row.key, "size", e.target.value)}
                                        className="mt-0.5 w-full rounded bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs text-white"
                                      >
                                        <option value="">Selecione</option>
                                        {sizes.map((s) => (
                                          <option key={s} value={s}>
                                            {s}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                      </>
                                    ) : (
                                      <div className="sm:col-span-6 flex items-center">
                                        <span className="inline-flex items-center rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-medium text-sky-300">
                                          Sem gênero/grade (informe apenas a quantidade)
                                        </span>
                                      </div>
                                    )}

                                    <div className="sm:col-span-2">
                                      <label className="text-[10px] text-slate-400 block">Qtd *</label>
                                      <input
                                        type="number"
                                        min="1"
                                        step="1"
                                        data-testid={`group-${gIdx}-row-${rIdx}-qty`}
                                        value={row.quantity}
                                        onChange={(e) => updateGradeRow(grp.uid, row.key, "quantity", e.target.value)}
                                        className="mt-0.5 w-full rounded bg-slate-950 border border-slate-700 px-2 py-1.5 text-xs text-white font-mono"
                                      />
                                    </div>

                                    <div className="sm:col-span-3">
                                      <button
                                        type="button"
                                        data-testid={`group-${gIdx}-row-${rIdx}-toggle-pers`}
                                        onClick={() =>
                                          updateGradeRow(grp.uid, row.key, "showPersonalizations", !row.showPersonalizations)
                                        }
                                        className={`w-full rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                                          row.showPersonalizations
                                            ? "bg-purple-600/25 border-purple-500 text-purple-200"
                                            : "bg-slate-950 border-slate-700 text-slate-300 hover:border-sky-500"
                                        }`}
                                      >
                                        {row.showPersonalizations ? "Ocultar Nomes/Números" : "+ Nomes / Números"}
                                      </button>
                                    </div>

                                    <div className="sm:col-span-1 flex justify-end">
                                      <button
                                        type="button"
                                        onClick={() => removeGradeRow(grp.uid, row.key)}
                                        disabled={grp.grade.length <= 1}
                                        className="rounded border border-slate-700 bg-slate-950 p-1.5 text-slate-400 hover:text-rose-400 disabled:opacity-30"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>

                                  {row.showPersonalizations && pieces.length > 0 && (
                                    <div className="pt-2 border-t border-slate-800 space-y-1.5">
                                      <p className="text-[10px] text-sky-300">
                                        Preencha só nome, só número, ambos ou deixe em branco (zeros à esquerda como "07" são preservados):
                                      </p>
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pr-1">
                                        {pieces.map((pc, pIdx) => (
                                          <div
                                            key={pIdx}
                                            className="flex items-center gap-1.5 rounded bg-slate-950/90 border border-slate-800 px-2 py-1"
                                          >
                                            <span className="text-[10px] font-mono text-slate-500 w-9 shrink-0">
                                              #{pIdx + 1}
                                            </span>
                                            <input
                                              type="text"
                                              data-testid={`group-${gIdx}-row-${rIdx}-piece-${pIdx}-name`}
                                              value={pc.customName || ""}
                                              onChange={(e) =>
                                                updatePiece(grp.uid, row.key, pIdx, "customName", e.target.value)
                                              }
                                              placeholder="Nome (ex: RAFAEL)"
                                              className="flex-1 min-w-0 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-[11px] text-white uppercase placeholder:normal-case"
                                            />
                                            <input
                                              type="text"
                                              data-testid={`group-${gIdx}-row-${rIdx}-piece-${pIdx}-number`}
                                              value={pc.customNumber || ""}
                                              onChange={(e) =>
                                                updatePiece(grp.uid, row.key, pIdx, "customNumber", e.target.value)
                                              }
                                              placeholder="Nº (07)"
                                              className="w-20 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-[11px] text-white font-mono"
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => addGroupForRequirement()}
                data-testid="btn-add-production-group"
                className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-sky-700/60 hover:border-sky-500 bg-sky-950/15 hover:bg-sky-950/30 py-3 text-xs font-bold text-sky-300 transition"
              >
                <Plus className="h-4 w-4" />
                Adicionar Novo Grupo de Produção (Outra Cor, Arte ou Modelagem)
              </button>
            </div>

            {/* Rodapé */}
            <div className="border-t border-slate-800 bg-slate-950/90 px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-slate-300">
                Total nos grupos: <strong className="text-white font-mono">{totalAllocated} peças</strong>
                {modelRequirements.length > 0 && (
                  <>
                    {" "}
                    de <strong className="text-sky-300 font-mono">{totalNegotiated} negociadas</strong>
                  </>
                )}
                {" · "}
                <span className={allBalanced ? "text-emerald-400 font-semibold" : "text-amber-300 font-semibold"}>
                  {allBalanced ? "Pronto para converter em OP ✓" : "Ajuste o saldo antes de converter em OP"}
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
                  disabled={saving}
                  data-testid="btn-save-production-groups"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-5 py-2 text-xs font-bold text-white shadow-lg shadow-sky-600/30 transition"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saving ? "Salvando Grupos..." : "Salvar Grupos de Produção"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
