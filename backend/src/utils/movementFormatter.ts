export interface MovementMetricItem {
  label: string;
  value: string;
}

export interface ParsedMovementDetails {
  userNotes: string | null;
  metrics: MovementMetricItem[];
  actionLabel: string | null;
  isGenericSystemNote: boolean;
  summaryText: string | null;
}

export interface MovementParseContext {
  fromSectorCode?: string | null;
  toSectorCode?: string | null;
  movementType?: string | null;
  reworkDefectType?: string | null;
  reworkQuantity?: number | null;
}

const GENERIC_SYSTEM_NOTE_PATTERNS: RegExp[] = [
  /^iniciado pelo operador/i,
  /^assumiu (e iniciou a etapa|a responsabilidade)/i,
  /^op gerada a partir do orçamento/i,
];

function isGenericNoteText(text: string | null): boolean {
  if (!text) return false;
  const normalized = text.trim();
  if (!normalized) return false;
  return GENERIC_SYSTEM_NOTE_PATTERNS.some((re) => re.test(normalized));
}

function cleanString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function formatIsoDateBR(isoLike: unknown): string | null {
  const str = cleanString(isoLike);
  if (!str) return null;
  const date = new Date(str);
  if (Number.isNaN(date.getTime())) return str;
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = date.getUTCFullYear();
  return `${day}/${month}/${year}`;
}

function formatSizeGridSummary(grid: unknown): string | null {
  if (!grid || typeof grid !== "object" || Array.isArray(grid)) return null;
  const parts = Object.entries(grid as Record<string, unknown>)
    .filter(([, qty]) => Number(qty) > 0)
    .map(([size, qty]) => `${size}: ${Number(qty)}`);
  return parts.length > 0 ? parts.join(", ") : null;
}

function hasValidNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function parseMovementNotes(
  rawNotes: string | null | undefined,
  context?: MovementParseContext
): ParsedMovementDetails {
  const metrics: MovementMetricItem[] = [];
  let userNotes: string | null = null;
  let actionLabel: string | null = null;

  const trimmed = typeof rawNotes === "string" ? rawNotes.trim() : "";

  if (trimmed) {
    let parsedJson: Record<string, any> | null = null;
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const candidate = JSON.parse(trimmed);
        if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
          parsedJson = candidate;
        }
      } catch {
        parsedJson = null;
      }
    }

    if (parsedJson) {
      userNotes =
        cleanString(parsedJson.notes) ||
        cleanString(parsedJson.justification) ||
        cleanString(parsedJson.reason) ||
        cleanString(parsedJson.observations) ||
        null;

      const parsedAction = cleanString(parsedJson.action);
      const completedSector = (
        cleanString(parsedJson.completedSector) ||
        cleanString(context?.fromSectorCode) ||
        ""
      ).toUpperCase();

      if (parsedAction === "SEWING_RECEIPT" || context?.movementType === "SEWING_RECEIPT") {
        actionLabel = "Recebimento de Costura";
      } else if (
        parsedAction === "SEWING_RECEIPT_CLOSED" ||
        context?.movementType === "SEWING_RECEIPT_CLOSED"
      ) {
        actionLabel = "Encerramento com Divergência (Costura)";
      } else if (parsedAction === "QUALITY_APPROVED_TOTAL") {
        actionLabel = "Aprovação Integral na Qualidade";
      } else if (parsedAction === "QUALITY_APPROVED_PARTIAL_MAIN") {
        actionLabel = "Aprovação Parcial na Qualidade";
      } else if (parsedAction === "DELIVERY_COMPLETED") {
        actionLabel = "Entrega Concluída";
      }

      // Campos de Despache / Romaneio / Costura / Qualidade / Expedição no nível raiz
      const sewingPartner = cleanString(parsedJson.sewingPartner);
      if (sewingPartner) {
        if (!actionLabel) actionLabel = "Despache para Oficina";
        metrics.push({ label: "Oficina", value: sewingPartner });
      }

      const manifestNumber = cleanString(parsedJson.manifestNumber);
      if (manifestNumber) {
        metrics.push({ label: "Romaneio", value: manifestNumber });
      }

      const expectedReturn = formatIsoDateBR(parsedJson.expectedReturnDate);
      if (expectedReturn) {
        metrics.push({ label: "Retorno previsto", value: expectedReturn });
      }

      const sizeGridText = formatSizeGridSummary(parsedJson.sizeGrid);
      if (sizeGridText) {
        metrics.push({ label: "Grade despachada", value: sizeGridText });
      }

      if (hasValidNumber(parsedJson.receiptNumber)) {
        metrics.push({ label: "Recebimento", value: `#${parsedJson.receiptNumber}` });
      }
      if (hasValidNumber(parsedJson.totalReceivedOk)) {
        metrics.push({ label: "Recebidas OK", value: String(parsedJson.totalReceivedOk) });
      }
      if (hasValidNumber(parsedJson.totalMissing) && parsedJson.totalMissing > 0) {
        metrics.push({ label: "Faltas", value: String(parsedJson.totalMissing) });
      }
      if (hasValidNumber(parsedJson.totalDamaged) && parsedJson.totalDamaged > 0) {
        metrics.push({ label: "Avariadas", value: String(parsedJson.totalDamaged) });
      }

      if (hasValidNumber(parsedJson.inspected)) {
        metrics.push({ label: "Inspecionadas", value: `${parsedJson.inspected} pç(s)` });
      }
      if (hasValidNumber(parsedJson.quantityApproved)) {
        metrics.push({
          label: "Aprovadas p/ Expedição",
          value: `${parsedJson.quantityApproved} pç(s)`,
        });
      }

      const carrierName = cleanString(parsedJson.carrierName);
      if (carrierName) {
        metrics.push({ label: "Transportadora/Portador", value: carrierName });
      }
      const recipient = cleanString(parsedJson.recipient);
      if (recipient) {
        metrics.push({ label: "Recebedor", value: recipient });
      }

      // Parâmetros técnicos por setor (production.routes.ts -> sectorMetrics)
      const sm =
        parsedJson.sectorMetrics && typeof parsedJson.sectorMetrics === "object"
          ? (parsedJson.sectorMetrics as Record<string, unknown>)
          : null;

      if (sm) {
        // 06. Diagramação
        const diagramFileName = cleanString(sm.diagramFileName);
        const diagramFileUrl = cleanString(sm.diagramFileUrl);
        if (diagramFileName) {
          metrics.push({ label: "Arquivo de encaixe", value: diagramFileName });
        } else if (diagramFileUrl) {
          const baseName = diagramFileUrl.split("/").pop() || diagramFileUrl;
          metrics.push({ label: "Arquivo de encaixe", value: baseName });
        }
        if (
          hasValidNumber(sm.diagramVersion) &&
          (completedSector === "DIAGRAMACAO" || Boolean(diagramFileName) || Boolean(diagramFileUrl))
        ) {
          metrics.push({ label: "Versão", value: `v${sm.diagramVersion}` });
        }

        // 07. Impressão & 09. Calandra
        const machine = cleanString(sm.machine);
        if (machine) {
          metrics.push({ label: "Máquina", value: machine });
        }

        // 07. Impressão
        if (hasValidNumber(sm.quantityPlanned)) {
          metrics.push({ label: "Planejadas", value: String(sm.quantityPlanned) });
        }
        if (hasValidNumber(sm.quantityProduced)) {
          metrics.push({ label: "Produzidas", value: String(sm.quantityProduced) });
        }
        if (
          hasValidNumber(sm.quantityLost) &&
          (completedSector === "IMPRESSAO" || sm.quantityLost > 0)
        ) {
          metrics.push({ label: "Perdas", value: String(sm.quantityLost) });
        }

        // 08. Infesto
        if (hasValidNumber(sm.quantityReceived)) {
          metrics.push({ label: "Recebidas", value: String(sm.quantityReceived) });
        }
        if (hasValidNumber(sm.quantityPrepared)) {
          metrics.push({ label: "Preparadas", value: String(sm.quantityPrepared) });
        }
        if (
          hasValidNumber(sm.lossesOrDivergences) &&
          (completedSector === "INFESTO" || sm.lossesOrDivergences > 0)
        ) {
          metrics.push({
            label: "Perdas/Divergências",
            value: String(sm.lossesOrDivergences),
          });
        }

        // 09. Calandra
        const temperature = cleanString(sm.temperature);
        if (temperature) {
          metrics.push({ label: "Temperatura", value: temperature });
        }
        const speedOrTime = cleanString(sm.speedOrTime);
        if (speedOrTime) {
          metrics.push({ label: "Velocidade/Tempo", value: speedOrTime });
        }
        if (hasValidNumber(sm.quantityProcessed)) {
          metrics.push({ label: "Processadas", value: String(sm.quantityProcessed) });
        }

        // 10. Separação
        if (hasValidNumber(sm.quantitySeparated)) {
          metrics.push({ label: "Separadas", value: String(sm.quantitySeparated) });
        }
        if (
          hasValidNumber(sm.missingOrDivergences) &&
          (completedSector === "SEPARACAO" || sm.missingOrDivergences > 0)
        ) {
          metrics.push({
            label: "Faltas/Divergências",
            value: String(sm.missingOrDivergences),
          });
        }
        if (typeof sm.integrityVerified === "boolean") {
          metrics.push({
            label: "Integridade",
            value: sm.integrityVerified ? "Conferida" : "Não conferida",
          });
        }

        // Retrabalho
        if (hasValidNumber(sm.reworkQuantity) && sm.reworkQuantity > 0) {
          metrics.push({ label: "Qtd. retrabalhada", value: String(sm.reworkQuantity) });
        }
      }
    } else {
      userNotes = trimmed;
    }
  }

  // Campos estruturais de retrabalho no próprio registro OpMovement
  const defectType = cleanString(context?.reworkDefectType);
  if (defectType) {
    metrics.push({ label: "Defeito", value: defectType });
  }
  if (
    hasValidNumber(context?.reworkQuantity) &&
    context!.reworkQuantity! > 0 &&
    !metrics.some((m) => m.label.startsWith("Qtd. retrabalho") || m.label.startsWith("Qtd. retrabalhada"))
  ) {
    metrics.push({ label: "Qtd. retrabalho", value: String(context!.reworkQuantity) });
  }

  const isGenericSystemNote = isGenericNoteText(userNotes);

  let summaryText: string | null = null;
  if (userNotes && !isGenericSystemNote) {
    summaryText = userNotes;
  } else if (metrics.length > 0) {
    summaryText = metrics.map((m) => `${m.label}: ${m.value}`).join(" · ");
  }

  return {
    userNotes,
    metrics,
    actionLabel,
    isGenericSystemNote,
    summaryText,
  };
}
