/**
 * Utilitários de data no frontend para separar:
 * 1) Datas de calendário (entrega desejada, entrega acordada, previsão de devolução)
 *    que NUNCA devem sofrer deslocamento de fuso horário (ex: dia 01 virar dia 30/31 do mês anterior).
 * 2) Carimbos reais de data/hora (movimentações, auditoria, aprovações) em America/Sao_Paulo.
 */

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Normaliza entrada de `<input type="date">` ("AAAA-MM-DD") para "AAAA-MM-DDT12:00:00.000Z"
 * ao enviar para a API, evitando deslocamento para o dia anterior em UTC-3.
 */
export function serializeCalendarDateInput(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const m = trimmed.match(ISO_DATE_PREFIX_RE);
  if (m) {
    return `${m[1]}-${m[2]}-${m[3]}T12:00:00.000Z`;
  }
  const d = new Date(trimmed);
  if (isNaN(d.getTime())) return undefined;
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}T12:00:00.000Z`;
}

/**
 * Converte valor vindo da API (legado T00:00:00.000Z ou novo T12:00:00.000Z)
 * para "AAAA-MM-DD" compatível com `<input type="date">`.
 */
export function toCalendarDateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (typeof value === "string") {
    const m = value.trim().match(ISO_DATE_PREFIX_RE);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return "";
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

/**
 * Formata uma data de calendário no padrão brasileiro DD/MM/AAAA sem deslocamento de fuso.
 */
export function formatCalendarDateBR(value: string | Date | null | undefined, fallback = "—"): string {
  const ymd = toCalendarDateInputValue(value);
  if (!ymd) return fallback;
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Retorna a data de hoje ou hoje + offsetDays no fuso local (America/Sao_Paulo) como "AAAA-MM-DD".
 */
export function getTodayCalendarInputValue(offsetDays = 0): string {
  const now = new Date();
  now.setDate(now.getDate() + offsetDays);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
