import React, { useRef, useState } from "react";
import {
  Camera,
  Trash2,
  Lock,
  KeyRound,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  User as UserIcon,
} from "lucide-react";
import { api } from "../services/api.js";
import { User } from "../types.js";
import { UserAvatar } from "./UserAvatar.js";

interface MyProfilePanelProps {
  currentUser: User;
  onUserUpdated: (updatedUser: User) => void;
}

export function MyProfilePanel({ currentUser, onUserUpdated }: MyProfilePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Estado da foto de perfil
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [avatarFeedback, setAvatarFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Estado da alteração de senha
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Estado do PIN de assinatura
  const [pinCurrentPassword, setPinCurrentPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [pinFeedback, setPinFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Teste rápido de PIN atual
  const [testPinInput, setTestPinInput] = useState("");
  const [testPinResult, setTestPinResult] = useState<{ success: boolean; message: string } | null>(null);

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarFeedback(null);

    if (file.size > 5 * 1024 * 1024) {
      setAvatarFeedback({ type: "error", text: "A imagem deve ter no máximo 5 MB." });
      e.target.value = "";
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const res = await api.uploadProfileAvatar(file);
      onUserUpdated({
        ...currentUser,
        ...(res.user || {}),
        avatarUrl: res.avatarUrl,
      });
      setAvatarFeedback({ type: "success", text: res.message || "Foto de perfil atualizada com sucesso!" });
    } catch (err: any) {
      setAvatarFeedback({ type: "error", text: err?.message || "Erro ao enviar foto de perfil." });
    } finally {
      setIsUploadingAvatar(false);
      e.target.value = "";
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarFeedback(null);
    setIsUploadingAvatar(true);
    try {
      const res = await api.removeProfileAvatar();
      onUserUpdated({
        ...currentUser,
        ...(res.user || {}),
        avatarUrl: null,
      });
      setAvatarFeedback({ type: "success", text: res.message || "Foto removida com sucesso." });
    } catch (err: any) {
      setAvatarFeedback({ type: "error", text: err?.message || "Erro ao remover foto de perfil." });
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (newPassword.length < 6) {
      setPasswordFeedback({ type: "error", text: "A nova senha deve conter no mínimo 6 caracteres." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ type: "error", text: "A confirmação da nova senha não confere." });
      return;
    }

    setIsSavingPassword(true);
    try {
      const res = await api.changeOwnPassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setPasswordFeedback({ type: "success", text: res.message || "Senha alterada com sucesso!" });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: any) {
      setPasswordFeedback({ type: "error", text: err?.message || "Não foi possível alterar a senha." });
    } finally {
      setIsSavingPassword(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinFeedback(null);

    if (!pinCurrentPassword) {
      setPinFeedback({ type: "error", text: "Informe sua senha atual de login para confirmar sua identidade." });
      return;
    }
    if (!/^\d{4,6}$/.test(newPin)) {
      setPinFeedback({ type: "error", text: "O PIN deve conter de 4 a 6 dígitos numéricos." });
      return;
    }
    if (newPin !== confirmPin) {
      setPinFeedback({ type: "error", text: "A confirmação do novo PIN não confere." });
      return;
    }

    setIsSavingPin(true);
    try {
      const res = await api.updateOwnPin({
        currentPassword: pinCurrentPassword,
        pin: newPin,
        confirmPin,
      });
      onUserUpdated({
        ...currentUser,
        hasPin: true,
      });
      setPinFeedback({ type: "success", text: res.message || "PIN atualizado com sucesso!" });
      setPinCurrentPassword("");
      setNewPin("");
      setConfirmPin("");
    } catch (err: any) {
      setPinFeedback({ type: "error", text: err?.message || "Não foi possível atualizar o PIN." });
    } finally {
      setIsSavingPin(false);
    }
  };

  const handleTestPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestPinResult(null);
    if (!/^\d{4,6}$/.test(testPinInput)) {
      setTestPinResult({ success: false, message: "Digite um PIN numérico de 4 a 6 dígitos." });
      return;
    }
    try {
      const res = await api.verifyPin(testPinInput);
      setTestPinResult({ success: true, message: res.message || "PIN válido para assinatura operacional." });
      setTestPinInput("");
    } catch (err: any) {
      setTestPinResult({ success: false, message: err?.message || "PIN incorreto." });
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6" data-testid="my-profile-panel">
      {/* CABEÇALHO DO PERFIL + FOTO */}
      <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <UserAvatar
              name={currentUser.name}
              avatarUrl={currentUser.avatarUrl}
              size="xl"
              testId="profile-avatar-preview"
            />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <UserIcon className="h-5 w-5 text-sky-400" />
                  Meu Perfil
                </h2>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-300 border border-slate-700">
                  {currentUser.role}
                </span>
              </div>
              <p className="text-sm font-semibold text-slate-200 mt-1">{currentUser.name}</p>
              <p className="text-xs text-slate-400 font-mono">{currentUser.email}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {currentUser.role === "GESTOR" && currentUser.sectors && currentUser.sectors.length > 0 ? (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 border border-amber-500/30">
                    Setores: {currentUser.sectors.map((s) => s.name).join(", ")}
                  </span>
                ) : (
                  (currentUser.sectorName || currentUser.sector?.name) && (
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 border border-sky-500/30">
                      Setor: {currentUser.sectorName || currentUser.sector?.name}
                    </span>
                  )
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              data-testid="avatar-file-input"
              onChange={handleAvatarSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={isUploadingAvatar}
              data-testid="btn-upload-avatar"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow-md shadow-sky-600/25 transition disabled:opacity-50"
            >
              {isUploadingAvatar ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Camera className="h-4 w-4" />
              )}
              {currentUser.avatarUrl ? "Trocar Foto" : "Enviar Foto"}
            </button>

            {currentUser.avatarUrl && (
              <button
                type="button"
                disabled={isUploadingAvatar}
                data-testid="btn-remove-avatar"
                onClick={handleRemoveAvatar}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600/15 hover:bg-rose-600 px-3 py-2 text-xs font-semibold text-rose-400 hover:text-white border border-rose-500/30 transition disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                Remover Foto
              </button>
            )}
          </div>
        </div>

        <p className="mt-3 text-[11px] text-slate-400">
          Sua foto é salva na sua conta e aparece automaticamente nas filas, fichas e no Rastreio em qualquer estação (formatos PNG, JPG ou WEBP até 5 MB). Sem foto, o sistema exibe suas iniciais.
        </p>

        {avatarFeedback && (
          <div
            data-testid="avatar-feedback"
            className={`mt-3 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              avatarFeedback.type === "success"
                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                : "bg-rose-500/15 border-rose-500/30 text-rose-300"
            }`}
          >
            {avatarFeedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            <span>{avatarFeedback.text}</span>
          </div>
        )}
      </div>

      {/* GRID: ALTERAR SENHA + PIN DE ASSINATURA */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* CARTÃO 1: ALTERAR SENHA DE LOGIN */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/30">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Senha de Login</h3>
              <p className="text-xs text-slate-400">
                Informe sua senha atual e confirme a nova senha
              </p>
            </div>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Senha atual *
              </label>
              <input
                type="password"
                required
                data-testid="profile-current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Digite sua senha atual"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Nova senha (mínimo 6 caracteres) *
              </label>
              <input
                type="password"
                required
                minLength={6}
                data-testid="profile-new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Digite a nova senha"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Confirmar nova senha *
              </label>
              <input
                type="password"
                required
                minLength={6}
                data-testid="profile-confirm-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repita a nova senha"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isSavingPassword}
              data-testid="btn-save-password"
              className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-xs font-bold text-white shadow-md shadow-indigo-600/25 transition disabled:opacity-50"
            >
              {isSavingPassword ? "Salvando..." : "Atualizar Senha de Login"}
            </button>
          </form>

          {passwordFeedback && (
            <div
              data-testid="password-feedback"
              className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                passwordFeedback.type === "success"
                  ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                  : "bg-rose-500/15 border-rose-500/30 text-rose-300"
              }`}
            >
              {passwordFeedback.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{passwordFeedback.text}</span>
            </div>
          )}
        </div>

        {/* CARTÃO 2: PIN DE ASSINATURA DIGITAL */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-xl">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
                <KeyRound className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">PIN de Assinatura</h3>
                <p className="text-xs text-slate-400">
                  Usado para assinar movimentações e aprovações no chão de fábrica
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase border shrink-0 ${
                currentUser.hasPin
                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                  : "bg-amber-500/15 text-amber-300 border-amber-500/30"
              }`}
            >
              {currentUser.hasPin ? "PIN Ativo" : "Sem PIN"}
            </span>
          </div>

          <form onSubmit={handleSavePin} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Senha atual de login (validação de identidade) *
              </label>
              <input
                type="password"
                required
                data-testid="profile-pin-current-password"
                value={pinCurrentPassword}
                onChange={(e) => setPinCurrentPassword(e.target.value)}
                placeholder="Digite sua senha de login para confirmar"
                className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Novo PIN (4 a 6 dígitos) *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  data-testid="profile-new-pin"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="••••"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono tracking-widest text-center text-white focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Confirmar novo PIN *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  data-testid="profile-confirm-pin"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ""))}
                  placeholder="••••"
                  className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono tracking-widest text-center text-white focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSavingPin}
              data-testid="btn-save-pin"
              className="w-full rounded-xl bg-amber-600 hover:bg-amber-500 py-2.5 text-xs font-bold text-white shadow-md shadow-amber-600/25 transition disabled:opacity-50"
            >
              {isSavingPin
                ? "Salvando..."
                : currentUser.hasPin
                ? "Alterar PIN de Assinatura"
                : "Cadastrar PIN de Assinatura"}
            </button>
          </form>

          {pinFeedback && (
            <div
              data-testid="pin-feedback"
              className={`mt-4 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                pinFeedback.type === "success"
                  ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                  : "bg-rose-500/15 border-rose-500/30 text-rose-300"
              }`}
            >
              {pinFeedback.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>{pinFeedback.text}</span>
            </div>
          )}

          {/* Verificação rápida do PIN atual */}
          <div className="mt-5 pt-4 border-t border-slate-800">
            <form onSubmit={handleTestPin} className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  Testar assinatura do PIN atual
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  data-testid="profile-test-pin-input"
                  value={testPinInput}
                  onChange={(e) => setTestPinInput(e.target.value.replace(/\D/g, ""))}
                  placeholder="Digite o PIN para testar"
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs font-mono tracking-widest text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                data-testid="btn-test-pin"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 transition"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
                Validar
              </button>
            </form>
            {testPinResult && (
              <p
                data-testid="profile-test-pin-result"
                className={`mt-2 text-xs font-medium ${
                  testPinResult.success ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {testPinResult.message}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
