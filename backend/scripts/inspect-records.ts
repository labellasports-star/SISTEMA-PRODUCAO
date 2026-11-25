import { prisma } from "../src/prisma.js";

async function main() {
  const quotations = await prisma.quotation.findMany({
    select: {
      id: true,
      quotationNumber: true,
      teamName: true,
      status: true,
      createdAt: true,
      totalQuantity: true,
      seller: { select: { name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  console.log("=== COTAÇÕES EM DEV.DB ===");
  console.table(
    quotations.map((q) => ({
      id: q.id.slice(0, 8),
      code: q.quotationNumber,
      team: q.teamName,
      status: q.status,
      qty: q.totalQuantity,
      seller: q.seller?.name || "N/A",
      created: q.createdAt.toISOString(),
    }))
  );

  const ops = await prisma.productionOrder.findMany({
    select: {
      id: true,
      opNumber: true,
      status: true,
      totalQuantityOrdered: true,
      createdAt: true,
      quotation: { select: { quotationNumber: true, teamName: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  console.log("=== ORDENS DE PRODUÇÃO EM DEV.DB ===");
  console.table(
    ops.map((o) => ({
      id: o.id.slice(0, 8),
      op: o.opNumber,
      status: o.status,
      qty: o.totalQuantityOrdered,
      quote: o.quotation?.quotationNumber || "N/A",
      team: o.quotation?.teamName || "N/A",
      created: o.createdAt.toISOString(),
    }))
  );
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
