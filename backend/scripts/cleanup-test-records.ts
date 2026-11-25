import { prisma } from "../src/prisma.js";

async function main() {
  console.log("=== REMOVENDO REGISTROS DE TESTE DA BASE OPERACIONAL (DEV.DB) ===");

  const testCodes = ["ORC-2026-00010", "ORC-2026-00011", "ORC-2026-00012", "ORC-2026-00013"];
  const testOpNumbers = ["OP - 2005", "OP - 2006", "OP - 2007"];

  // 1. Localizar OPs de teste
  const testOps = await prisma.productionOrder.findMany({
    where: { opNumber: { in: testOpNumbers } },
  });

  const opIds = testOps.map((o) => o.id);
  console.log(`Localizadas ${opIds.length} OPs de teste.`);

  if (opIds.length > 0) {
    await prisma.productionOrder.deleteMany({ where: { id: { in: opIds } } });
    console.log("✔ OPs de teste e lotes/movimentações em cascata removidos.");
  }

  // 2. Localizar Cotações de teste
  const testQuotes = await prisma.quotation.findMany({
    where: { quotationNumber: { in: testCodes } },
  });

  const quoteIds = testQuotes.map((q) => q.id);
  console.log(`Localizadas ${quoteIds.length} Cotações de teste.`);

  if (quoteIds.length > 0) {
    await prisma.quotation.deleteMany({ where: { id: { in: quoteIds } } });
    console.log("✔ Cotações de teste e itens/briefings em cascata removidos.");
  }

  // 3. Remover cliente de teste se existir
  const deletedCust = await prisma.customer.deleteMany({
    where: {
      companyName: { in: ["Gremio Esportivo Rede Local 2026", "Grêmio Esportivo Rede Local 2026"] },
    },
  });
  if (deletedCust.count > 0) {
    console.log(`✔ ${deletedCust.count} cliente(s) de teste removido(s).`);
  }

  console.log("=================================================");
  console.log("✔ BASE OPERACIONAL LIMPA E PRESERVADA COM SUCESSO!");
  console.log("=================================================");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
