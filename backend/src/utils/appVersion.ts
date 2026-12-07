import fs from "fs";
import path from "path";
import crypto from "crypto";

export interface VersionManifestConfig {
  webVersion: string;
  autoAppendBuildRevision?: boolean;
  desktopVersion: string;
  legacyCompatibleDesktopVersion?: string;
  installerUrl: string;
  installerFileName: string;
  autoExeDistributionEnabled: boolean;
  trustedSignerThumbprint: string;
  trustedSignerSubject: string;
  pendingAutoExeReason?: string;
  publishedAt: string;
}

export interface PublishedVersionClientContext {
  clientDesktopVersion?: string | null;
  rawQueryT?: string | null;
}

export interface PublishedVersionInfo extends VersionManifestConfig {
  system: string;
  webBaseVersion: string;
  webBuildHash: string;
  serverBuildHash: string;
  systemRevision: string;
  webBundleFile: string | null;
  updateEnforcementEnabled: boolean;
  latestInstallerVersion: string;
  manualDesktopUpgradeAvailable: boolean;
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
 * Coleta recursivamente todos os arquivos .js compilados do backend (dist/)
 * para gerar um hash determinístico que muda automaticamente a cada alteração compilada.
 */
function collectJsFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  return out;
}

let cachedServerHashKey = "";
let cachedServerHashValue = "dev";

function computeBackendDistBuildHash(): string {
  const candidates = [
    path.resolve(process.cwd(), "dist"),
    path.resolve(process.cwd(), "backend", "dist"),
  ];
  const distDir = candidates.find((d) => fs.existsSync(path.join(d, "server.js")));
  if (!distDir) return "dev";

  const files = collectJsFiles(distDir).sort();
  if (files.length === 0) return "dev";

  // Fingerprint rápido por mtime+size para evitar reler arquivos sem mudança
  const statSig = files
    .map((f) => {
      const st = fs.statSync(f);
      return `${path.relative(distDir, f)}:${st.size}:${Math.floor(st.mtimeMs)}`;
    })
    .join("|");

  if (statSig === cachedServerHashKey && cachedServerHashValue) {
    return cachedServerHashValue;
  }

  const hash = crypto.createHash("sha256");
  for (const f of files) {
    hash.update(path.relative(distDir, f).replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(fs.readFileSync(f));
    hash.update("\0");
  }
  cachedServerHashKey = statSig;
  cachedServerHashValue = hash.digest("hex").slice(0, 16);
  return cachedServerHashValue;
}

function extractWebBundleFile(indexHtmlPath: string | null): string | null {
  if (!indexHtmlPath || !fs.existsSync(indexHtmlPath)) return null;
  try {
    const html = fs.readFileSync(indexHtmlPath, "utf8");
    const match = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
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
  if (process.env.PCP_FRONTEND_INDEX_PATH && fs.existsSync(process.env.PCP_FRONTEND_INDEX_PATH)) {
    return path.resolve(process.env.PCP_FRONTEND_INDEX_PATH);
  }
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

export function getPublishedVersionInfo(
  clientCtx?: PublishedVersionClientContext
): PublishedVersionInfo {
  const manifestPath = resolveManifestConfigPath();
  let cfg: VersionManifestConfig = {
    webVersion: "2.3.0",
    autoAppendBuildRevision: true,
    desktopVersion: "2.2.0",
    legacyCompatibleDesktopVersion: "2.1.0",
    installerUrl: "/download/instalador",
    installerFileName: "Instalador-PCP-Labella-Sports.exe",
    autoExeDistributionEnabled: false,
    trustedSignerThumbprint: "",
    trustedSignerSubject: "",
    pendingAutoExeReason:
      "Assinatura digital Authenticode ausente: configure um certificado Code Signing confiável nas estações antes de habilitar autoExeDistributionEnabled.",
    publishedAt: new Date().toISOString(),
  };

  let explicitManifestLoaded = false;
  let parsedAutoAppend: boolean | undefined = undefined;
  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      explicitManifestLoaded = true;
      parsedAutoAppend = parsed.autoAppendBuildRevision;
      cfg = { ...cfg, ...parsed };
    } catch (err) {
      console.error("[AppVersion] Falha ao ler version-manifest.json:", err);
    }
  }

  const indexHtml = resolveFrontendIndexHtmlPath();
  const webBuildHash = indexHtml ? sha256File(indexHtml).slice(0, 16) : "dev";
  const webBundleFile = extractWebBundleFile(indexHtml);
  const serverBuildHash = computeBackendDistBuildHash();

  const webBaseVersion = cfg.webVersion;
  const systemRevision = crypto
    .createHash("sha256")
    .update(`${webBaseVersion}|${webBuildHash}|${serverBuildHash}`)
    .digest("hex")
    .slice(0, 8);

  // Quando autoAppendBuildRevision estiver habilitado no manifesto, qualquer nova alteração
  // compilada no frontend ou backend gera automaticamente um novo webVersion (ex.: 2.3.0-r.a1b2c3d4),
  // obrigando todas as estações (Windows e navegador) a atualizar antes de entrar.
  const shouldAppendRevision =
    parsedAutoAppend === true || (!explicitManifestLoaded && cfg.autoAppendBuildRevision === true);

  const effectiveWebVersion = shouldAppendRevision
    ? `${webBaseVersion}-r.${systemRevision}`
    : webBaseVersion;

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

  // Compatibilidade sem bloqueio para estações já instaladas na v2.1.0 enquanto o pacote estiver sem assinatura digital:
  // O Launcher v2.1.0 consulta /api/app-version?_t=<.NET ticks> sem enviar X-PCP-Desktop-Version/clientDesktop.
  // Retornando desktopVersion=2.1.0 apenas para o cliente legado 2.1.0 (mantendo webVersion dinâmico atualizado),
  // a estação solicita atualização obrigatória da interface web e opera sem travar por .exe sem assinatura.
  const rawT = (clientCtx?.rawQueryT || "").trim();
  const clientDesktop = (clientCtx?.clientDesktopVersion || "").trim();
  const isLegacyLauncherV210 =
    !canEnableAutoExe &&
    !clientDesktop &&
    /^\d{15,20}$/.test(rawT) &&
    Boolean(cfg.legacyCompatibleDesktopVersion) &&
    cfg.legacyCompatibleDesktopVersion !== cfg.desktopVersion;

  const effectiveDesktopVersion = isLegacyLauncherV210
    ? cfg.legacyCompatibleDesktopVersion!
    : cfg.desktopVersion;

  const manualDesktopUpgradeAvailable =
    !canEnableAutoExe &&
    (isLegacyLauncherV210 ||
      (Boolean(clientDesktop) &&
        clientDesktop.toLowerCase() !== cfg.desktopVersion.toLowerCase()));

  return {
    system: "PCP Industrial - Labella Sports",
    webVersion: effectiveWebVersion,
    webBaseVersion,
    autoAppendBuildRevision: shouldAppendRevision,
    webBuildHash,
    serverBuildHash,
    systemRevision,
    webBundleFile,
    updateEnforcementEnabled: true,
    desktopVersion: effectiveDesktopVersion,
    latestInstallerVersion: cfg.desktopVersion,
    manualDesktopUpgradeAvailable,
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
