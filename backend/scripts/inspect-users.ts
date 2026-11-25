import { prisma } from "../src/prisma.js";

async function main() {
  const users = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isActive: true,
      signaturePinHash: true,
      sector: { select: { code: true, name: true } },
    },
    orderBy: { role: "asc" },
  });

  console.log("=== USUÁRIOS CADASTRADOS EM DEV.DB ===");
  console.table(
    users.map((u) => ({
      id: u.id.slice(0, 8),
      name: u.name,
      email: u.email,
      role: u.role,
      sector: u.sector?.code || "N/A",
      hasPin: Boolean(u.signaturePinHash),
    }))
  );
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
