import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { execFileSync } from "child_process";
import { prisma } from "../src/prisma.js";
import { hashPassword, hashPin } from "../src/utils/security.js";

function generateSecurePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let pwd = "";
  for (let i = 0; i < 12; i++) {
    pwd += chars.charAt(crypto.randomInt(0, chars.length));
  }
  return `Lb#${pwd}!`;
}

function generateSecurePin(): string {
  return String(crypto.randomInt(100000, 999999));
}

function resolveRestrictedVaultDir(): string {
  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "LabellaSports", "CredenciaisRestritas");
}

function lockWindowsAcl(targetPath: string): void {
  if (process.platform !== "win32") return;
  const currentUser = process.env.USERDOMAIN
    ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
    : process.env.USERNAME || os.userInfo().username;

  // Remove herança e restringe leitura/escrita exclusivamente ao proprietário atual, SYSTEM e Administradores
  // Usa SIDs universais do Windows (*S-1-5-18 = SYSTEM, *S-1-5-32-544 = Administradores) para compatibilidade PT-BR/EN
  execFileSync(
    "icacls.exe",
    [
      targetPath,
      "/inheritance:r",
      "/grant:r",
      `${currentUser}:(OI)(CI)F`,
      "*S-1-5-18:(OI)(CI)F",
      "*S-1-5-32-544:(OI)(CI)F",
    ],
    { stdio: "pipe" }
  );
}

function lockWindowsFileAcl(filePath: string): void {
  if (process.platform !== "win32") return;
  const currentUser = process.env.USERDOMAIN
    ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
    : process.env.USERNAME || os.userInfo().username;

  execFileSync(
    "icacls.exe",
    [
      filePath,
      "/inheritance:r",
      "/grant:r",
      `${currentUser}:F`,
      "*S-1-5-18:F",
      "*S-1-5-32-544:F",
    ],
    { stdio: "pipe" }
  );
}

async function main() {
  console.log("=== ROTAÇÃO SEGURA DE CREDENCIAIS INDIVIDUAIS (COFRE FORA DO REPOSITÓRIO) ===");

  const users = await prisma.user.findMany({
    orderBy: { email: "asc" },
    include: { sector: true },
  });

  const credentialReport: Array<{
    name: string;
    email: string;
    role: string;
    sector: string;
    newPassword: string;
    newPin: string;
  }> = [];

  for (const user of users) {
    const newPassword = generateSecurePassword();
    const newPin = generateSecurePin();

    const passwordHash = await hashPassword(newPassword);
    const pinHash = await hashPin(newPin);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        signaturePinHash: pinHash,
      },
    });

    credentialReport.push({
      name: user.name,
      email: user.email,
      role: user.role,
      sector: user.sector?.name || user.sector?.code || "Geral",
      newPassword,
      newPin,
    });

    console.log(`✔ Credenciais rotacionadas para: ${user.name} (${user.email})`);
  }

  // Grava exclusivamente fora da árvore do projeto, em pasta protegida por ACL NTFS
  const vaultDir = resolveRestrictedVaultDir();
  fs.mkdirSync(vaultDir, { recursive: true });
  lockWindowsAcl(vaultDir);

  const vaultFilePath = path.join(vaultDir, "CREDENCIAIS_INDIVIDUAIS_PCP.txt");
  let fileContent = "===============================================================================\n";
  fileContent += " LABELLA SPORTS - CREDENCIAIS INDIVIDUAIS DE ACESSO (RESTRITO)\n";
  fileContent += ` Data de Rotação: ${new Date().toLocaleString("pt-BR")}\n`;
  fileContent += " AVISO: Arquivo sob controle de acesso NTFS restrito fora do repositório.\n";
  fileContent += " Entregue a cada colaborador exclusivamente suas próprias credenciais.\n";
  fileContent += "===============================================================================\n\n";

  for (const c of credentialReport) {
    fileContent += `COLABORADOR:  ${c.name}\n`;
    fileContent += `SETOR / ROLE: ${c.sector} (${c.role})\n`;
    fileContent += `E-MAIL:       ${c.email}\n`;
    fileContent += `SENHA:        ${c.newPassword}\n`;
    fileContent += `PIN DE ASSIN: ${c.newPin}\n`;
    fileContent += "-------------------------------------------------------------------------------\n";
  }

  fs.writeFileSync(vaultFilePath, fileContent, { encoding: "utf8" });
  lockWindowsFileAcl(vaultFilePath);

  // Remove qualquer arquivo legado em texto puro na raiz do repositório
  const repoRoot = fs.existsSync(path.resolve(process.cwd(), "prisma"))
    ? path.resolve(process.cwd(), "..")
    : process.cwd();
  const legacyRepoFile = path.join(repoRoot, "CONFIDENCIAL_CREDENCIAIS_USUARIOS.txt");
  if (fs.existsSync(legacyRepoFile)) {
    fs.unlinkSync(legacyRepoFile);
    console.log(`✔ Arquivo legado removido do repositório: ${legacyRepoFile}`);
  }

  console.log(`\n✔ Cofre restrito atualizado com ACL NTFS exclusiva em:\n  ${vaultFilePath}`);
  console.log("===============================================================================");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
