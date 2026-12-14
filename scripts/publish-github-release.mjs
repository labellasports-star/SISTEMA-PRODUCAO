#!/usr/bin/env node
/**
 * Publicador controlado de revisão do PCP Industrial (Labella Sports)
 *
 * Só promove o estado de versão anunciado por /api/app-version (published-release.json)
 * quando TODOS os critérios abaixo forem verdadeiros:
 *  1. O repositório está na branch de produção configurada (padrão: main).
 *  2. A árvore de trabalho não possui alterações locais pendentes.
 *  3. O commit atual (HEAD) já foi efetivamente publicado no remoto GitHub (origin/refs/heads/main).
 *  4. Os arquivos compilados de frontend/dist e backend/dist correspondentes estão presentes em disco.
 *
 * Edições locais, builds de teste, commits locais e pushes em branches de trabalho
 * são rejeitados e NÃO alteram o anúncio de /api/app-version.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFileSync } from "child_process";

function parseArgs(argv) {
  const opts = {
    repoDir: process.cwd(),
    remote: "origin",
    branch: "main",
    stateFile: null,
    manifestFile: null,
    distDir: null,
    backendDistDir: null,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repo" && argv[i + 1]) opts.repoDir = path.resolve(argv[++i]);
    else if (a === "--remote" && argv[i + 1]) opts.remote = argv[++i];
    else if (a === "--branch" && argv[i + 1]) opts.branch = argv[++i];
    else if (a === "--state-file" && argv[i + 1]) opts.stateFile = path.resolve(argv[++i]);
    else if (a === "--manifest-file" && argv[i + 1]) opts.manifestFile = path.resolve(argv[++i]);
    else if (a === "--dist-dir" && argv[i + 1]) opts.distDir = path.resolve(argv[++i]);
    else if (a === "--backend-dist-dir" && argv[i + 1]) opts.backendDistDir = path.resolve(argv[++i]);
    else if (a === "--dry-run") opts.dryRun = true;
  }
  return opts;
}

function git(repoDir, args) {
  return execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function collectJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

function computeBackendHash(distDir) {
  const files = collectJsFiles(distDir).sort();
  if (files.length === 0) return "dev";
  const hash = crypto.createHash("sha256");
  for (const f of files) {
    hash.update(path.relative(distDir, f).replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(fs.readFileSync(f));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifestPath =
    opts.manifestFile || path.join(opts.repoDir, "backend", "version-manifest.json");
  const statePath =
    opts.stateFile ||
    (process.env.PCP_PUBLISHED_RELEASE_PATH
      ? path.resolve(process.env.PCP_PUBLISHED_RELEASE_PATH)
      : path.join(opts.repoDir, "backend", "published-release.json"));
  const frontendDistDir = opts.distDir || path.join(opts.repoDir, "frontend", "dist");
  const backendDistDir = opts.backendDistDir || path.join(opts.repoDir, "backend", "dist");

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Manifesto não encontrado em ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const expectedBranch = (manifest.releaseBranch || opts.branch || "main").trim();

  // 1. Verificar branch de produção
  const currentBranch = git(opts.repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (currentBranch !== expectedBranch) {
    throw new Error(
      `BLOQUEADO: branch atual '${currentBranch}' não é a branch de produção '${expectedBranch}'. Pushes ou builds em branches de trabalho não podem anunciar atualização.`
    );
  }

  // 2. Verificar árvore limpa (sem edições locais não commitadas)
  const dirty = git(opts.repoDir, ["status", "--porcelain"]);
  if (dirty.length > 0) {
    throw new Error(
      `BLOQUEADO: existem alterações locais não commitadas no repositório:\n${dirty}`
    );
  }

  // 3. Verificar se HEAD está efetivamente publicado no remoto GitHub (origin/refs/heads/main)
  const localHead = git(opts.repoDir, ["rev-parse", "HEAD"]);
  const remoteRefOutput = git(opts.repoDir, [
    "ls-remote",
    opts.remote,
    `refs/heads/${expectedBranch}`,
  ]);
  const remoteHead = (remoteRefOutput.split(/\s+/)[0] || "").trim();
  if (!remoteHead) {
    throw new Error(
      `BLOQUEADO: não foi possível confirmar refs/heads/${expectedBranch} no remoto '${opts.remote}'.`
    );
  }
  if (remoteHead.toLowerCase() !== localHead.toLowerCase()) {
    throw new Error(
      `BLOQUEADO: commit local (${localHead.slice(0, 7)}) difere do commit publicado no GitHub (${remoteHead.slice(0, 7)}). Faça o push autorizado para ${opts.remote}/${expectedBranch} antes de anunciar a atualização.`
    );
  }

  // 4. Verificar artefatos compilados efetivamente instalados no servidor
  const indexHtmlPath = path.join(frontendDistDir, "index.html");
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(`BLOQUEADO: frontend compilado ausente em ${indexHtmlPath}.`);
  }
  const indexHtml = fs.readFileSync(indexHtmlPath, "utf8");
  const bundleMatch = indexHtml.match(/assets\/(index-[A-Za-z0-9_-]+\.js)/);
  if (!bundleMatch) {
    throw new Error(`BLOQUEADO: bundle principal index-*.js não encontrado em ${indexHtmlPath}.`);
  }
  const installedWebBundleFile = bundleMatch[1];
  const bundleFullPath = path.join(frontendDistDir, "assets", installedWebBundleFile);
  if (!fs.existsSync(bundleFullPath)) {
    throw new Error(`BLOQUEADO: arquivo do bundle não existe em ${bundleFullPath}.`);
  }
  const installedWebBuildHash = sha256File(indexHtmlPath).slice(0, 16);

  const backendServerJs = path.join(backendDistDir, "server.js");
  if (!fs.existsSync(backendServerJs)) {
    throw new Error(`BLOQUEADO: backend compilado ausente em ${backendServerJs}.`);
  }
  const installedServerBuildHash = computeBackendHash(backendDistDir);

  // 5. Preparar novo registro de release vinculado ao commit publicado
  const shortCommit = localHead.slice(0, 7);
  const webBaseVersion = (manifest.webVersion || "2.4.1").trim();
  const announcedWebVersion = `${webBaseVersion}-g.${shortCommit}`;
  const nowIso = new Date().toISOString();

  let prevState = null;
  if (fs.existsSync(statePath)) {
    try {
      prevState = JSON.parse(fs.readFileSync(statePath, "utf8"));
    } catch {}
  }

  const previousRecord =
    prevState?.current && prevState.current.publishedCommit !== localHead
      ? prevState.current
      : prevState?.previous || null;

  const nextState = {
    schemaVersion: 1,
    repository: manifest.repository || "labellasports-star/SISTEMA-PRODUCAO",
    branch: expectedBranch,
    current: {
      webBaseVersion,
      announcedWebVersion,
      publishedCommit: localHead,
      publishedShortCommit: shortCommit,
      branch: expectedBranch,
      repository: manifest.repository || "labellasports-star/SISTEMA-PRODUCAO",
      installedWebBundleFile,
      installedWebBuildHash,
      installedServerBuildHash,
      publishedAt: nowIso,
      githubVerifiedAt: nowIso,
    },
    previous: previousRecord,
  };

  if (opts.dryRun) {
    console.log("DRY_RUN_RELEASE_OK");
    console.log(JSON.stringify(nextState, null, 2));
    return;
  }

  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextState, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, statePath);

  console.log("RELEASE_PUBLISHED_AND_SYNCED");
  console.log(JSON.stringify({ statePath, announcedWebVersion, publishedCommit: localHead, installedWebBundleFile }, null, 2));
}

try {
  main();
} catch (err) {
  console.error(err?.message || err);
  process.exit(1);
}
