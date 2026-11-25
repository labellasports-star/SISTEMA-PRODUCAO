import fs from "fs";
import path from "path";
import crypto from "crypto";
import { PrismaClient } from "@prisma/client";

function sha256(filePath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

async function main() {
  const backendDir = fs.existsSync(path.resolve(process.cwd(), "prisma"))
    ? process.cwd()
    : path.resolve(process.cwd(), "backend");

  const preCleanupDb = path.resolve(
    backendDir,
    "backups",
    "full_backup_2026-11-24_162359",
    "database.db"
  );
  const currentDevDb = path.resolve(backendDir, "prisma", "dev.db");

  const preHashBefore = sha256(preCleanupDb);
  const devHashBefore = sha256(currentDevDb);

  // Use uma cópia temporária somente-leitura para não tocar nem nos timestamps do backup
  const tempReadCopy = path.resolve(backendDir, "prisma", ".audit_readonly_tmp.db");
  fs.copyFileSync(preCleanupDb, tempReadCopy);

  const backupPrisma = new PrismaClient({
    datasources: { db: { url: `file:${tempReadCopy.replace(/\\/g, "/")}` } },
  });

  const livePrisma = new PrismaClient({
    datasources: { db: { url: `file:${currentDevDb.replace(/\\/g, "/")}` } },
  });

  try {
    const removedQuotationNumbers = [
      "ORC-2026-00010",
      "ORC-2026-00011",
      "ORC-2026-00012",
      "ORC-2026-00013",
    ];
    const removedOpNumbers = ["OP - 2005", "OP - 2006", "OP - 2007"];

    const quotations = await backupPrisma.quotation.findMany({
      where: { quotationNumber: { in: removedQuotationNumbers } },
      orderBy: { quotationNumber: "asc" },
      include: {
        customer: true,
        seller: { select: { name: true, email: true } },
        designer: { select: { name: true, email: true } },
        items: true,
        attachments: true,
        productionOrder: { select: { opNumber: true, status: true } },
      },
    });

    const orders = await backupPrisma.productionOrder.findMany({
      where: { opNumber: { in: removedOpNumbers } },
      orderBy: { opNumber: "asc" },
      include: {
        customer: true,
        quotation: { select: { quotationNumber: true, teamName: true } },
        batches: {
          include: {
            currentSector: { select: { sequenceOrder: true, name: true, code: true } },
            movements: true,
          },
        },
      },
    });

    const currentQuotations = await livePrisma.quotation.findMany({
      orderBy: { quotationNumber: "asc" },
      select: { quotationNumber: true, teamName: true, status: true, totalQuantity: true, budgetAmount: true },
    });

    const currentOrders = await livePrisma.productionOrder.findMany({
      orderBy: { opNumber: "asc" },
      select: { opNumber: true, title: true, status: true, totalQuantityOrdered: true, sacApprovalStatus: true },
    });

    console.log(
      JSON.stringify(
        {
          backupId: "full_backup_2026-11-24_162359",
          backupDbSha256: preHashBefore,
          removedQuotations: quotations.map((q) => ({
            quotationNumber: q.quotationNumber,
            createdAt: q.createdAt,
            updatedAt: q.updatedAt,
            customerCompany: q.customer.companyName,
            customerContact: q.customer.contactName,
            teamName: q.teamName,
            status: q.status,
            seller: `${q.seller.name} (${q.seller.email})`,
            designer: q.designer ? `${q.designer.name} (${q.designer.email})` : null,
            totalQuantity: q.totalQuantity,
            budgetAmount: q.budgetAmount,
            productsSummary: q.productsSummary,
            itemsCount: q.items.length,
            itemsDetail: q.items.map((it) => ({
              productModel: it.productModel,
              gender: it.gender,
              size: it.size,
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              customName: it.customName,
              customNumber: it.customNumber,
            })),
            attachmentsCount: q.attachments.length,
            linkedOp: q.productionOrder?.opNumber || null,
          })),
          removedOrders: orders.map((o) => ({
            opNumber: o.opNumber,
            createdAt: o.createdAt,
            title: o.title,
            productType: o.productType,
            customerCompany: o.customer.companyName,
            linkedQuotation: o.quotation?.quotationNumber || null,
            totalQuantityOrdered: o.totalQuantityOrdered,
            status: o.status,
            sacApprovalStatus: o.sacApprovalStatus,
            promisedDeliveryDate: o.promisedDeliveryDate,
            batches: o.batches.map((b) => ({
              batchNumber: b.batchNumber,
              quantity: b.quantity,
              batchStatus: b.batchStatus,
              sector: `${b.currentSector.sequenceOrder} - ${b.currentSector.name}`,
              movementsCount: b.movements.length,
            })),
          })),
          liveSummary: {
            quotationsCount: currentQuotations.length,
            quotationNumbers: currentQuotations.map((q) => q.quotationNumber),
            ordersCount: currentOrders.length,
            opNumbers: currentOrders.map((o) => o.opNumber),
          },
        },
        null,
        2
      )
    );
  } finally {
    await backupPrisma.$disconnect();
    await livePrisma.$disconnect();
    if (fs.existsSync(tempReadCopy)) {
      fs.unlinkSync(tempReadCopy);
    }
  }

  const preHashAfter = sha256(preCleanupDb);
  const devHashAfter = sha256(currentDevDb);
  if (preHashBefore !== preHashAfter || devHashBefore !== devHashAfter) {
    throw new Error("FALHA DE INTEGRIDADE: Hashes alterados durante auditoria somente-leitura!");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
