-- Migração não-destrutiva: desativa as 9 modelagens pré-cadastradas de demonstração
-- para novas fichas, preservando 100% dos registros e vínculos com orçamentos/OPs existentes
-- e preservando intactas eventuais modelagens já cadastradas pela equipe.
UPDATE "CatalogProduct"
SET "isActive" = false,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" IN (
    'CAMISA_CLASSIC',
    'CAMISA_PRIME',
    'CAMISA_RAGLAN_V',
    'CAMISA_VARSITY',
    'CAMISA_POLO_DRY',
    'CALCAO_JOGO',
    'REGATA_CONFORT',
    'COLETE_TREINO',
    'JAQUETA_AGASALHO'
);
