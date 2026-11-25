import fs from "fs";
import path from "path";
import crypto from "crypto";

export interface VersionManifestConfig {
  webVersion: string;
  desktopVersion: string;
  installerUrl: string;
  installerFileName: string;
  autoExeDistributionEnabled: boolean;
  trustedSignerThumbprint: string;
  trustedSignerSubject: string;
  pendingAutoExeReason?: string;
  publishedAt: string;
}

export interface PublishedVersionInfo extends VersionManifestConfig {
  system: string;
  webBuildHash: string;
  installerAvailable: boolean;
  installerSize: number;
  installerSha256: string;
  installerSigned: boolean;
  timestamp: string;
}

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/**
 * Verifica no cabeçalho PE (IMAGE_DIRECTORY_ENTRY_SECURITY) se o binário possui tabela de assinatura Authenticode anexada.
 * Nota: A verificação completa da cadeia criptográfica confiável (WinVerifyTrust + Root CA) é exigida na estação Windows.
 */
function hasEmbeddedAuthenticodeTable(pePath: string): boolean {
  try {
    const buf = fs.readFileSync(pePath);
    if (buf.length < 256) return false;
    // 'MZ'
    if (buf[0] !== 0x4d || buf[1] !== 0x5a) return false;
    const peOffset = buf.readUInt32LE(0x3c);
    if (peOffset + 24 + 160 > buf.length) return false;
    // 'PE\0\0'
    if (
      buf[peOffset] !== 0x50 ||
      buf[peOffset + 1] !== 0x45 ||
      buf[peOffset + 2] !== 0x00 ||
      buf[peOffset + 3] !== 0x00
    ) {
      return false;
    }
    const magic = buf.readUInt16LE(peOffset + 24);
    // Security Directory (index 4): offset 128 em PE32 (0x10b), offset 144 em PE32+ (0x20b)
    const secDirOffset =
      magic === 0x20b
        ? peOffset + 24 + 144
        : magic === 0x10b
        ? peOffset + 24 + 128
        : -1;
    if (secDirOffset < 0 || secDirOffset + 8 > buf.length) return false;
    const virtualAddress = buf.readUInt32LE(secDirOffset);
    const size = buf.readUInt32LE(secDirOffset + 4);
    return virtualAddress > 0 && size > 0;
  } catch {
    return false;
  }
}

export function resolveInstallerBinaryPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "..", "dist-installer", "Instalador-PCP-Labella-Sports.exe"),
    path.resolve(process.cwd(), "dist-installer", "Instalador-PCP-Labella-Sports.exe"),
    path.resolve(process.cwd(), "public", "Instalador-PCP-Labella-Sports.exe"),
    path.resolve(process.cwd(), "backend", "public", "Instalador-PCP-Labella-Sports.exe"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export function resolveFrontendIndexHtmlPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "frontend", "dist", "index.html"),
    path.resolve(process.cwd(), "..", "frontend", "dist", "index.html"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

export function resolveManifestConfigPath(): string {
  if (process.env.PCP_VERSION_MANIFEST_PATH) {
    return path.resolve(process.env.PCP_VERSION_MANIFEST_PATH);
  }
  const candidates = [
    path.resolve(process.cwd(), "version-manifest.json"),
    path.resolve(process.cwd(), "backend", "version-manifest.json"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

export function getPublishedVersionInfo(): PublishedVersionInfo {
  const manifestPath = resolveManifestConfigPath();
  let cfg: VersionManifestConfig = {
    webVersion: "2.1.0",
    desktopVersion: "2.1.0",
    installerUrl: "/download/instalador",
    installerFileName: "Instalador-PCP-Labella-Sports.exe",
    autoExeDistributionEnabled: false,
    trustedSignerThumbprint: "",
    trustedSignerSubject: "",
    pendingAutoExeReason:
      "Assinatura digital Authenticode ausente: configure um certificado Code Signing confiável nas estações antes de habilitar autoExeDistributionEnabled.",
    publishedAt: new Date().toISOString(),
  };

  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      cfg = { ...cfg, ...parsed };
    } catch (err) {
      console.error("[AppVersion] Falha ao ler version-manifest.json:", err);
    }
  }

  const indexHtml = resolveFrontendIndexHtmlPath();
  const webBuildHash = indexHtml ? sha256File(indexHtml).slice(0, 16) : "dev";

  const installerPath = resolveInstallerBinaryPath();
  let installerAvailable = false;
  let installerSize = 0;
  let installerSha256 = "";
  let installerSigned = false;

  if (installerPath && fs.existsSync(installerPath)) {
    const stat = fs.statSync(installerPath);
    installerAvailable = stat.size > 0;
    installerSize = stat.size;
    installerSha256 = sha256File(installerPath);
    installerSigned = hasEmbeddedAuthenticodeTable(installerPath);
  }

  // Fail-safe de segurança: se o binário não possui tabela de assinatura Authenticode ou não há identidade confiável configurada,
  // a distribuição automática do executável permanece obrigatoriamente desabilitada.
  const canEnableAutoExe =
    Boolean(cfg.autoExeDistributionEnabled) &&
    installerAvailable &&
    installerSigned &&
    Boolean(cfg.trustedSignerThumbprint && cfg.trustedSignerThumbprint.trim().length >= 40);

  return {
    system: "PCP Industrial - Labella Sports",
    webVersion: cfg.webVersion,
    webBuildHash,
    desktopVersion: cfg.desktopVersion,
    installerUrl: cfg.installerUrl || "/download/instalador",
    installerFileName: cfg.installerFileName || "Instalador-PCP-Labella-Sports.exe",
    installerAvailable,
    installerSize,
    installerSha256,
    installerSigned,
    autoExeDistributionEnabled: canEnableAutoExe,
    trustedSignerThumbprint: (cfg.trustedSignerThumbprint || "").replace(/\s+/g, "").toUpperCase(),
    trustedSignerSubject: cfg.trustedSignerSubject || "",
    pendingAutoExeReason: canEnableAutoExe
      ? ""
      : cfg.pendingAutoExeReason ||
        "Distribuição automática do executável pendente: requer assinatura digital Authenticode por identidade confiável.",
    publishedAt: cfg.publishedAt,
    timestamp: new Date().toISOString(),
  };
}
