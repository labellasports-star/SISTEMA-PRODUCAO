import React, { useState } from "react";
import { RefreshCw, ShieldAlert, ArrowRight, CheckCircle2 } from "lucide-react";
import { MandatoryUpdateState, applyMandatoryWebUpdate } from "../services/api.js";

interface MandatoryUpdateOverlayProps {
  updateInfo: MandatoryUpdateState;
  isAuthenticated?: boolean;
  onRecheck?: () => Promise<void>;
}

export function MandatoryUpdateOverlay({
  updateInfo,
  isAuthenticated = false,
  onRecheck,
}: MandatoryUpdateOverlayProps) {
  const [isApplying, setIsApplying] = useState(false);
  const [isRechecking, setIsRechecking] = useState(false);

  const handleApplyNow = async () => {
    setIsApplying(true);
    await applyMandatoryWebUpdate(updateInfo.requiredVersion);
  };

  const handleRecheck = async () => {
    if (!onRecheck) return;
    setIsRechecking(true);
    try {
      await onRecheck();
    } finally {
      setIsRechecking(false);
    }
  };

  return (
    <div
      data-testid="mandatory-update-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mandatory-update-title"
      className="fixed inset-0 z-[100] flex items-center pcp-modal-backdrop justify-center bg-slate-950/95 backdrop-blur-md p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg max-h-[94dvh] overflow-y-auto rounded-2xl border border-sky-500/40 bg-slate-900 p-5 sm:p-7 shadow-2xl space-y-5">
        <div className="flex items-start gap-4">
          <div className="pcp-keep-dark flex h-14 w-14 shrink-0 items-center justify-center rounded-xl overflow-hidden border border-slate-700 shadow-inner">
            <img
              src="/logo-pcp-v2.png"
              alt="Labella Sports PCP Industrial"
              className="h-full w-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/40 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-1.5">
              <ShieldAlert className="h-3.5 w-3.5" />
              Atualização Obrigatória
            </div>
            <h2
              id="mandatory-update-title"
              className="text-lg sm:text-xl font-extrabold text-white leading-tight"
            >
              Nova versão do PCP Industrial disponível
            </h2>
            <p className="mt-1.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
              {updateInfo.reason ||
                "Uma alteração foi publicada no servidor central. Atualize o sistema agora para conseguir entrar."}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-400">Versão em uso nesta estação:</span>
            <span className="font-mono font-semibold text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded">
              v{updateInfo.currentVersion}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-400">Nova versão publicada no servidor:</span>
            <span className="font-mono font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/40 px-2 py-0.5 rounded flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />v{updateInfo.requiredVersion}
            </span>
          </div>
          {updateInfo.publishedAt && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80 text-[11px] text-slate-500">
              <span>Alteração publicada em:</span>
              <span>{new Date(updateInfo.publishedAt).toLocaleString("pt-BR")}</span>
            </div>
          )}
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          {isAuthenticated
            ? "Ao clicar em Atualizar agora, a interface será recarregada com as alterações mais recentes do servidor."
            : "O acesso só é liberado após aplicar a atualização. Suas configurações de servidor da estação serão preservadas."}
        </p>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={isApplying}
            onClick={handleApplyNow}
            data-testid="btn-mandatory-update-now"
            className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-60 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-sky-600/30 transition cursor-pointer"
          >
            {isApplying ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Atualizando sistema...
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" />
                Atualizar agora e continuar
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>

          {onRecheck && (
            <button
              type="button"
              disabled={isApplying || isRechecking}
              onClick={handleRecheck}
              className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3.5 py-3 text-xs font-semibold text-slate-300 transition"
            >
              {isRechecking ? "Verificando..." : "Verificar novamente"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
