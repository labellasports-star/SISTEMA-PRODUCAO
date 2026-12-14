import fs from "fs";
import path from "path";
import crypto from "crypto";

export interface VersionManifestConfig {
  webVersion: string;
  autoAppendBuildRevision?: boolean;
  repository?: string;
  releaseBranch?: string;
  publishedCommit?: string;
  announcedWebVersion?: string;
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

export interface InstalledReleaseRecord {
  webBaseVersion: string;
  announcedWebVersion: string;
  publishedCommit: string;
  publishedShortCommit: string;
  branch: string;
  repository?: string;
  installedWebBundleFile: string | null;
  installedWebBuildHash?: string | null;
  installedServerBuildHash?: string | null;
  publishedAt: string;
  githubVerifiedAt: string;
}

export interface PublishedReleaseStateFile {
  schemaVersion: number;
  repository?: string;
  branch?: string;
  current: InstalledReleaseRecord | null;
  previous?: InstalledReleaseRecord | null;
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
  servedBundleFile: string | null;
  enforceBundleMatch: boolean;
  filesSynchronized: boolean;
  releaseSource: "github_main" | "github_main_previous_fallback" | "github_main_local_build_ignored" | "manifest_static";
  publishedCommit: string | null;
  publishedShortCommit: string | null;
  githubVerifiedAt: string | null;
  pendingReleaseVersion: string | null;
  pendingReleaseCommit: string | null;
  updateEnforcementEnabled: boolean;
  latestInstallerVersion: string;
  manualDesktopUpgradeAvailable: boolean;
  installerAvailable: boolean;
  installerSize: number;
  installerSha256: string;
  installerSigned: boolean;
  timestamp: string;
}

const COMMIT_HEX_RE = /^[0-9a-f]{7,40}$/i;

function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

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

export function computeBackendDistBuildHash(): string {
  const candidates = [
    path.resolve(process.cwd(), "dist"),
    path.resolve(process.cwd(), "backend", "dist"),
  ];
  const distDir = candidates.find((d) => fs.existsSync(path.join(d, "server.js")));
  if (!distDir) return "dev";

  const files = collectJsFiles(distDir).sort();
  if (files.length === 0) return "dev";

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

export function extractWebBundleFile(indexHtmlPath: string | null): string | null {
  if (!indexHtmlPath || !fs.existsSync(indexHtmlPath)) return null;
  try {
    const html = fs.readFileSync(indexHtmlPath, "utf8");
    const match = html.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function hasEmbeddedAuthenticodeTable(pePath: string): boolean {
  try {
    const buf = fs.readFileSync(pePath);
    if (buf.length < 256) return false;
    if (buf[0] !== 0x4d || buf[1] !== 0x5a) return false;
    const peOffset = buf.readUInt32LE(0x3c);
    if (peOffset + 24 + 160 > buf.length) return false;
    if (
      buf[peOffset] !== 0x50 ||
      buf[peOffset + 1] !== 0x45 ||
      buf[peOffset + 2] !== 0x00 ||
      buf[peOffset + 3] !== 0x00
    ) {
      return false;
    }
    const magic = buf.readUInt16LE(peOffset + 24);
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
  if (process.env.PCP_FRONTEND_DIST_DIR) {
    const envIndex = path.resolve(process.env.PCP_FRONTEND_DIST_DIR, "index.html");
    if (fs.existsSync(envIndex)) return envIndex;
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

export function resolvePublishedReleaseStatePath(): string {
  if (process.env.PCP_PUBLISHED_RELEASE_PATH) {
    return path.resolve(process.env.PCP_PUBLISHED_RELEASE_PATH);
  }
  const candidates = [
    path.resolve(process.cwd(), "published-release.json"),
    path.resolve(process.cwd(), "backend", "published-release.json"),
  ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function isValidProductionGithubRelease(
  rec: InstalledReleaseRecord | null | undefined,
  expectedBranch: string
): rec is InstalledReleaseRecord {
  if (!rec) return false;
  if (!rec.announcedWebVersion || typeof rec.announcedWebVersion !== "string") return false;
  if (!rec.publishedCommit || !COMMIT_HEX_RE.test(rec.publishedCommit.trim())) return false;
  if (!rec.githubVerifiedAt || typeof rec.githubVerifiedAt !== "string") return false;
  const branch = (rec.branch || "").trim();
  if (branch !== expectedBranch) return false;
  return true;
}

function doesReleaseMatchServedFiles(
  rec: InstalledReleaseRecord,
  servedBundleFile: string | null,
  servedWebBuildHash: string
): boolean {
  if (!rec.installedWebBundleFile || !servedBundleFile) {
    return false;
  }
  if (rec.installedWebBundleFile !== servedBundleFile) {
    return false;
  }
  if (rec.installedWebBuildHash && servedWebBuildHash !== "dev") {
    return rec.installedWebBuildHash === servedWebBuildHash;
  }
  return true;
}

export function getPublishedVersionInfo(
  clientCtx?: PublishedVersionClientContext
): PublishedVersionInfo {
  const manifestPath = resolveManifestConfigPath();
  let cfg: VersionManifestConfig = {
    webVersion: "2.4.1",
    autoAppendBuildRevision: false,
    repository: "labellasports-star/SISTEMA-PRODUCAO",
    releaseBranch: "main",
    desktopVersion: "2.2.0",
    legacyCompatibleDesktopVersion: "2.1.0",
    installerUrl: "/download/instalador",
    installerFileName: "Instalador-PCP-Labella-Sports.exe",
    autoExeDistributionEnabled: false,
    trustedSignerThumbprint: "",
    trustedSignerSubject: "",
    pendingAutoExeReason:
      "Assinatura digital Authenticode ausente: configure um certificado Code Signing confiável nas estações antes de habilitar autoExeDistributionEnabled.",
    publishedAt: "2026-12-10T16:00:00.000Z",
  };

  if (fs.existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
      cfg = { ...cfg, ...parsed };
    } catch (err) {
      console.error("[AppVersion] Falha ao ler version-manifest.json:", err);
    }
  }

  const expectedBranch = (cfg.releaseBranch || "main").trim() || "main";
  const indexHtml = resolveFrontendIndexHtmlPath();
  const servedWebBuildHash = indexHtml ? sha256File(indexHtml).slice(0, 16) : "dev";
  const servedBundleFile = extractWebBundleFile(indexHtml);
  const servedServerBuildHash = computeBackendDistBuildHash();

  // Leitura do estado oficial de publicação no GitHub (somente promovido após push autorizado na branch principal)
  const releaseStatePath = resolvePublishedReleaseStatePath();
  let releaseState: PublishedReleaseStateFile | null = null;
  if (fs.existsSync(releaseStatePath)) {
    try {
      releaseState = JSON.parse(
        fs.readFileSync(releaseStatePath, "utf8").replace(/^\uFEFF/, "")
      ) as PublishedReleaseStateFile;
    } catch (err) {
      console.error("[AppVersion] Falha ao ler published-release.json:", err);
    }
  }

  const currentRel = isValidProductionGithubRelease(releaseState?.current, expectedBranch)
    ? releaseState!.current!
    : null;
  const previousRel = isValidProductionGithubRelease(releaseState?.previous, expectedBranch)
    ? releaseState!.previous!
    : null;

  let webBaseVersion = cfg.webVersion;
  let effectiveWebVersion = (cfg.announcedWebVersion || cfg.webVersion).trim();
  let announcedBundleFile: string | null = null;
  let enforceBundleMatch = false;
  let filesSynchronized = false;
  let releaseSource: PublishedVersionInfo["releaseSource"] = "manifest_static";
  let publishedCommit: string | null = cfg.publishedCommit || null;
  let publishedShortCommit: string | null = publishedCommit ? publishedCommit.slice(0, 7) : null;
  let githubVerifiedAt: string | null = null;
  let effectivePublishedAt = cfg.publishedAt;
  let pendingReleaseVersion: string | null = null;
  let pendingReleaseCommit: string | null = null;

  if (currentRel) {
    const currentSynced = doesReleaseMatchServedFiles(
      currentRel,
      servedBundleFile,
      servedWebBuildHash
    );

    if (currentSynced) {
      // Estado oficial sincronizado: commit publicado no GitHub main corresponde exatamente aos arquivos servidos
      webBaseVersion = currentRel.webBaseVersion || cfg.webVersion;
      effectiveWebVersion = currentRel.announcedWebVersion;
      announcedBundleFile = currentRel.installedWebBundleFile;
      enforceBundleMatch = Boolean(currentRel.installedWebBundleFile);
      filesSynchronized = true;
      releaseSource = "github_main";
      publishedCommit = currentRel.publishedCommit;
      publishedShortCommit = currentRel.publishedShortCommit || currentRel.publishedCommit.slice(0, 7);
      githubVerifiedAt = currentRel.githubVerifiedAt;
      effectivePublishedAt = currentRel.publishedAt || cfg.publishedAt;
    } else if (
      previousRel &&
      doesReleaseMatchServedFiles(previousRel, servedBundleFile, servedWebBuildHash)
    ) {
      // Proteção atômica: o servidor ainda está entregando os arquivos da versão anterior.
      // Continua anunciando a versão anterior até os arquivos da nova versão estarem efetivamente instalados.
      webBaseVersion = previousRel.webBaseVersion || cfg.webVersion;
      effectiveWebVersion = previousRel.announcedWebVersion;
      announcedBundleFile = previousRel.installedWebBundleFile;
      enforceBundleMatch = Boolean(previousRel.installedWebBundleFile);
      filesSynchronized = true;
      releaseSource = "github_main_previous_fallback";
      publishedCommit = previousRel.publishedCommit;
      publishedShortCommit = previousRel.publishedShortCommit || previousRel.publishedCommit.slice(0, 7);
      githubVerifiedAt = previousRel.githubVerifiedAt;
      effectivePublishedAt = previousRel.publishedAt || cfg.publishedAt;
      pendingReleaseVersion = currentRel.announcedWebVersion;
      pendingReleaseCommit = currentRel.publishedCommit;
    } else {
      // Compilação local / build de teste sem publicação autorizada no GitHub:
      // Mantém a última revisão publicada no GitHub sem alterar webVersion e sem disparar aviso de atualização.
      webBaseVersion = currentRel.webBaseVersion || cfg.webVersion;
      effectiveWebVersion = currentRel.announcedWebVersion;
      announcedBundleFile = null;
      enforceBundleMatch = false;
      filesSynchronized = false;
      releaseSource = "github_main_local_build_ignored";
      publishedCommit = currentRel.publishedCommit;
      publishedShortCommit = currentRel.publishedShortCommit || currentRel.publishedCommit.slice(0, 7);
      githubVerifiedAt = currentRel.githubVerifiedAt;
      effectivePublishedAt = currentRel.publishedAt || cfg.publishedAt;
    }
  }

  const systemRevision = publishedShortCommit || "static";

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

  const canEnableAutoExe =
    Boolean(cfg.autoExeDistributionEnabled) &&
    installerAvailable &&
    installerSigned &&
    Boolean(cfg.trustedSignerThumbprint && cfg.trustedSignerThumbprint.trim().length >= 40);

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
    autoAppendBuildRevision: false,
    repository: cfg.repository || "labellasports-star/SISTEMA-PRODUCAO",
    releaseBranch: expectedBranch,
    publishedCommit,
    publishedShortCommit,
    githubVerifiedAt,
    releaseSource,
    filesSynchronized,
    enforceBundleMatch,
    pendingReleaseVersion,
    pendingReleaseCommit,
    webBuildHash: servedWebBuildHash,
    serverBuildHash: servedServerBuildHash,
    systemRevision,
    webBundleFile: announcedBundleFile,
    servedBundleFile,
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
    trustedSignerThumbprint: cfg.trustedSignerThumbprint || "",
    trustedSignerSubject: cfg.trustedSignerSubject || "",
    pendingAutoExeReason: canEnableAutoExe
      ? ""
      : cfg.pendingAutoExeReason ||
        "Assinatura digital Authenticode ausente ou certificado não confiável: distribuição automática de .exe bloqueada por segurança.",
    publishedAt: effectivePublishedAt,
    timestamp: new Date().toISOString(),
  };
}
