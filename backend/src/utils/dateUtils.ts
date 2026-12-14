/**
 * Utilitários para datas de calendário (sem deslocamento de fuso horário em America/Sao_Paulo)
 * e carimbos de data/hora reais para movimentações e auditoria.
 */

const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Converte uma entrada de data de calendário ("AAAA-MM-DD", ISO string ou Date)
 * para meio-dia UTC (12:00:00.000Z) daquele dia de calendário.
 * Assim, em qualquer fuso horário de UTC-11 a UTC+11 (incluindo America/Sao_Paulo UTC-3),
 * a data nunca retrocede para o dia anterior.
 */
export function parseCalendarDateToUtcNoon(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null;
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate(), 12, 0, 0, 0));
  }
  const str = String(value).trim();
  if (!str) return null;
  const m = str.match(ISO_DATE_PREFIX_RE);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year >= 1900 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
    }
  }
  const d = new Date(str);
  if (isNaN(d.getTime())) return null;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0, 0));
}

/**
 * Extrai "AAAA-MM-DD" preservando o dia de calendário gravado (funciona tanto para registros
 * legados em T00:00:00.000Z quanto para registros em T12:00:00.000Z).
 */
export function toCalendarDateString(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    const m = trimmed.match(ISO_DATE_PREFIX_RE);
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
 * Formata uma data de calendário no padrão brasileiro DD/MM/AAAA sem deslocar o dia por fuso.
 */
export function formatCalendarDateBR(
  value: string | Date | null | undefined,
  fallback = "—"
): string {
  const ymd = toCalendarDateString(value);
  if (!ymd) return fallback;
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Formata timestamp real (movimentações, auditoria, recebimentos) no fuso America/Sao_Paulo.
 */
export function formatTimestampBR(value: string | Date | null | undefined): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
}
