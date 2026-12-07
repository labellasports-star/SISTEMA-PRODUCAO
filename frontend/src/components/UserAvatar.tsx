import React, { useState, useEffect } from "react";
import { api } from "../services/api.js";

export interface UserAvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
  testId?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps["size"]>, string> = {
  xs: "h-5 w-5 text-[9px]",
  sm: "h-6 w-6 text-[10px]",
  md: "h-8 w-8 text-xs",
  lg: "h-11 w-11 text-sm",
  xl: "h-20 w-20 text-2xl",
};

const BG_PALETTE = [
  "bg-sky-600",
  "bg-emerald-600",
  "bg-indigo-600",
  "bg-purple-600",
  "bg-teal-600",
  "bg-amber-600",
  "bg-rose-600",
  "bg-blue-600",
];

export function getUserInitials(name?: string | null): string {
  const clean = (name || "").trim();
  if (!clean) return "?";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function pickColorClass(name?: string | null): string {
  const clean = (name || "PCP").trim();
  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return BG_PALETTE[hash % BG_PALETTE.length];
}

export function UserAvatar({
  name,
  avatarUrl,
  size = "sm",
  className = "",
  testId,
}: UserAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);

  const resolvedUrl = avatarUrl ? api.getAuthenticatedFileUrl(avatarUrl) : "";
  const showImage = Boolean(resolvedUrl && !imgFailed);
  const initials = getUserInitials(name);
  const sizeClass = SIZE_CLASSES[size];

  if (showImage) {
    return (
      <img
        src={resolvedUrl}
        alt={name || "Foto do usuário"}
        data-testid={testId}
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-slate-600/80 shrink-0 bg-slate-800 ${className}`}
      />
    );
  }

  return (
    <span
      data-testid={testId}
      aria-label={name || "Iniciais do usuário"}
      title={name || undefined}
      className={`${sizeClass} ${pickColorClass(
        name
      )} inline-flex items-center justify-center rounded-full font-bold text-white uppercase select-none shrink-0 border border-white/15 ${className}`}
    >
      {initials}
    </span>
  );
}
