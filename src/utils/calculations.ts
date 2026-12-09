import { Part, PartWithStats, StatusType } from '../types';
import { clockSync } from './clockSync';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export const DEFAULT_ALERT_WARNING_KM = 500;
export const DEFAULT_ALERT_WARNING_DAYS = 30;

/**
 * Safely parse ISO date string (YYYY-MM-DD) avoiding timezone shifts
 */
export function parseIsoDate(dateStr: string): Date {
  if (!dateStr || typeof dateStr !== 'string') return new Date(clockSync.getEffectiveNowMs());
  const parts = dateStr.trim().split('-');
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
      return new Date(y, m, d);
    }
  }
  return new Date(dateStr);
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return false;
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const d = parseInt(match[3], 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function toIsoDate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function stripTime(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Add months/days cleanly onto a YYYY-MM-DD base date without month-overflow surprises
 */
export function addToIsoDate(baseIso: string, addMonths = 0, addDays = 0): string {
  const base = parseIsoDate(baseIso);
  if (isNaN(base.getTime())) return getTodayIso();
  const targetYear = base.getFullYear();
  const targetMonth = base.getMonth() + addMonths;
  const maxDayInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(base.getDate(), maxDayInMonth);
  const next = new Date(targetYear, targetMonth, clampedDay + addDays);
  return toIsoDate(next);
}

/**
 * Computes next change date when renewing ("Troquei") by carrying over the previous interval (next - last)
 */
export function computeRepeatedNextDate(
  oldLastDate: string,
  oldNextDate: string,
  newChangeDate: string
): string {
  if (!isValidIsoDate(oldLastDate) || !isValidIsoDate(oldNextDate) || !isValidIsoDate(newChangeDate)) {
    return '';
  }
  const dLast = stripTime(parseIsoDate(oldLastDate));
  const dNext = stripTime(parseIsoDate(oldNextDate));
  if (dNext.getTime() <= dLast.getTime()) return '';

  const monthsDiff =
    (dNext.getFullYear() - dLast.getFullYear()) * 12 + (dNext.getMonth() - dLast.getMonth());
  const lastDayOfNextMonth = new Date(dNext.getFullYear(), dNext.getMonth() + 1, 0).getDate();
  const sameDayOrEndOfMonth =
    dNext.getDate() === dLast.getDate() ||
    (dLast.getDate() > lastDayOfNextMonth && dNext.getDate() === lastDayOfNextMonth);

  if (monthsDiff > 0 && sameDayOrEndOfMonth) {
    return addToIsoDate(newChangeDate, monthsDiff, 0);
  }

  const spanDays = Math.round((dNext.getTime() - dLast.getTime()) / MS_PER_DAY);
  if (spanDays <= 0) return '';
  return addToIsoDate(newChangeDate, 0, spanDays);
}

/**
 * Mask and conversion helpers for dd/mm/aaaa numeric input
 */
export function isoToBrDate(isoStr: string): string {
  if (!isoStr || typeof isoStr !== 'string') return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoStr.trim());
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatBrDateMask(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export function brDateToIso(brStr: string): string | null {
  const digits = String(brStr || '').replace(/\D/g, '');
  if (digits.length !== 8) return null;
  const dd = parseInt(digits.slice(0, 2), 10);
  const mm = parseInt(digits.slice(2, 4), 10);
  const yyyy = parseInt(digits.slice(4, 8), 10);
  if (yyyy < 1990 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return null;
  }
  const dt = new Date(yyyy, mm - 1, dd);
  if (dt.getFullYear() !== yyyy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) {
    return null;
  }
  return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export function parseKmInput(raw: string): number | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  const parsed = parseInt(digits, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function formatKmWithDots(rawOrNum: string | number | null | undefined): string {
  if (rawOrNum === null || rawOrNum === undefined) return '';
  if (typeof rawOrNum === 'number') {
    if (!Number.isFinite(rawOrNum) || rawOrNum < 0) return '';
    return Math.round(rawOrNum).toLocaleString('pt-BR');
  }
  const digits = rawOrNum.replace(/\D/g, '');
  if (!digits) return '';
  const num = parseInt(digits, 10);
  if (!Number.isFinite(num)) return '';
  return num.toLocaleString('pt-BR');
}

export interface PartValidationResult {
  valid: boolean;
  error: string | null;
  warning: string | null;
  parsedLastKm: number;
  parsedLastDateIso: string;
  parsedNextKm: number | null;
  parsedNextDateIso: string;
}

export function validatePartFormFields(input: {
  name?: string;
  requireName?: boolean;
  lastKmText: string;
  lastDateBr: string;
  nextKmText: string;
  nextDateBr: string;
  currentVehicleKm: number;
  todayIso?: string;
}): PartValidationResult {
  const today = input.todayIso || getTodayIso();
  const requireName = input.requireName !== false;

  if (requireName && !(input.name || '').trim()) {
    return {
      valid: false,
      error: 'Informe o nome da peça ou fluido.',
      warning: null,
      parsedLastKm: 0,
      parsedLastDateIso: '',
      parsedNextKm: null,
      parsedNextDateIso: '',
    };
  }

  const lastKm = parseKmInput(input.lastKmText);
  if (lastKm === null) {
    return {
      valid: false,
      error: 'Informe a quilometragem da última troca.',
      warning: null,
      parsedLastKm: 0,
      parsedLastDateIso: '',
      parsedNextKm: null,
      parsedNextDateIso: '',
    };
  }

  const lastDateIso = brDateToIso(input.lastDateBr);
  if (!lastDateIso) {
    return {
      valid: false,
      error: 'Informe uma data válida na última troca (dd/mm/aaaa).',
      warning: null,
      parsedLastKm: lastKm,
      parsedLastDateIso: '',
      parsedNextKm: null,
      parsedNextDateIso: '',
    };
  }

  const hasNextKmRaw = input.nextKmText.replace(/\D/g, '').length > 0;
  const nextKm = hasNextKmRaw ? parseKmInput(input.nextKmText) : null;
  if (hasNextKmRaw && (nextKm === null || nextKm <= 0)) {
    return {
      valid: false,
      error: 'Informe uma quilometragem válida para a próxima troca.',
      warning: null,
      parsedLastKm: lastKm,
      parsedLastDateIso: lastDateIso,
      parsedNextKm: null,
      parsedNextDateIso: '',
    };
  }

  const hasNextDateRaw = input.nextDateBr.replace(/\D/g, '').length > 0;
  const nextDateIso = hasNextDateRaw ? brDateToIso(input.nextDateBr) : '';
  if (hasNextDateRaw && !nextDateIso) {
    return {
      valid: false,
      error: 'Informe uma data válida na próxima troca (dd/mm/aaaa).',
      warning: null,
      parsedLastKm: lastKm,
      parsedLastDateIso: lastDateIso,
      parsedNextKm: nextKm,
      parsedNextDateIso: '',
    };
  }

  if (nextKm === null && !nextDateIso) {
    return {
      valid: false,
      error: 'Informe pelo menos uma próxima troca: por km, por data ou as duas.',
      warning: null,
      parsedLastKm: lastKm,
      parsedLastDateIso: lastDateIso,
      parsedNextKm: null,
      parsedNextDateIso: '',
    };
  }

  if (nextKm !== null && nextKm <= lastKm) {
    return {
      valid: false,
      error: `A próxima troca em km deve ser maior que a última troca (${formatNumber(lastKm)} km).`,
      warning: null,
      parsedLastKm: lastKm,
      parsedLastDateIso: lastDateIso,
      parsedNextKm: nextKm,
      parsedNextDateIso: nextDateIso || '',
    };
  }

  if (nextDateIso && nextDateIso <= lastDateIso) {
    return {
      valid: false,
      error: 'A próxima troca em data deve ser posterior à data da última troca.',
      warning: null,
      parsedLastKm: lastKm,
      parsedLastDateIso: lastDateIso,
      parsedNextKm: nextKm,
      parsedNextDateIso: nextDateIso,
    };
  }

  const dateAlertsPaused =
    input.todayIso === undefined && clockSync.getSnapshot().areDateAlertsPaused;
  const alreadyExpiredByKm = nextKm !== null && input.currentVehicleKm >= nextKm;
  const alreadyExpiredByDate = !dateAlertsPaused && Boolean(nextDateIso && today >= nextDateIso);
  let warning: string | null = null;
  if (alreadyExpiredByKm && alreadyExpiredByDate) {
    warning = 'Aviso: a próxima troca em km e em data já está vencida em relação ao veículo/data de hoje.';
  } else if (alreadyExpiredByKm) {
    warning = `Aviso: a próxima troca (${formatNumber(nextKm!)} km) já está vencida em relação ao km atual (${formatNumber(input.currentVehicleKm)} km).`;
  } else if (alreadyExpiredByDate) {
    warning = `Aviso: a próxima troca (${isoToBrDate(nextDateIso!)}) já está vencida em relação à data de hoje.`;
  }

  return {
    valid: true,
    error: null,
    warning,
    parsedLastKm: lastKm,
    parsedLastDateIso: lastDateIso,
    parsedNextKm: nextKm,
    parsedNextDateIso: nextDateIso || '',
  };
}

/**
 * Calculates months between two date strings (or from date to now)
 */
export function getMonthsPassed(
  fromDateStr: string,
  toDate: Date = new Date(clockSync.getEffectiveNowMs())
): number {
  const fromDate = parseIsoDate(fromDateStr);
  if (isNaN(fromDate.getTime())) return 0;

  const diffMs = toDate.getTime() - fromDate.getTime();
  const daysPassed = Math.max(0, diffMs / MS_PER_DAY);
  return daysPassed / 30.4375;
}

/**
 * Core calculation rule (4-field model):
 * - Vencida: km atual >= próxima troca km OU hoje >= próxima troca data
 * - Trocar em breve: faltam <= warningKm (padrão 500 km) OU faltam <= warningDays (padrão 30 dias)
 * - Barra de progresso: maior avanço entre (última -> próxima) em km e em tempo
 * - Prazo curto: o que vencer primeiro, nunca com números negativos
 */
export function calculatePartStats(
  part: Part,
  currentVehicleKm: number,
  referenceDate?: Date,
  warningKm: number = DEFAULT_ALERT_WARNING_KM,
  warningDays: number = DEFAULT_ALERT_WARNING_DAYS,
  options?: { pauseDateAlerts?: boolean }
): PartWithStats {
  const pauseDateAlerts =
    typeof options?.pauseDateAlerts === 'boolean'
      ? options.pauseDateAlerts
      : referenceDate === undefined
      ? clockSync.getSnapshot().areDateAlertsPaused
      : false;

  const nowDate = referenceDate ?? new Date(clockSync.getEffectiveNowMs());
  const todayZero = stripTime(nowDate);
  const lastDate = parseIsoDate(part.last_change_date);
  const lastZero = isNaN(lastDate.getTime()) ? todayZero : stripTime(lastDate);

  const safeWarningKm = Math.max(0, Math.round(warningKm));
  const safeWarningDays = Math.max(0, Math.round(warningDays));

  const hasNextKm =
    typeof part.next_change_km === 'number' &&
    Number.isFinite(part.next_change_km) &&
    part.next_change_km > 0;
  const nextKm = hasNextKm ? Math.round(part.next_change_km!) : null;

  const cleanNextDate = typeof part.next_change_date === 'string' ? part.next_change_date.trim() : '';
  const hasNextDate = isValidIsoDate(cleanNextDate);
  const nextZero = hasNextDate ? stripTime(parseIsoDate(cleanNextDate)) : null;

  // 1. Progress & remaining in KM
  let wearByKm = 0;
  let remainingKm = 999999;
  let overdueKm = 0;
  let expiredByKm = false;
  let warningByKm = false;

  if (nextKm !== null) {
    expiredByKm = currentVehicleKm >= nextKm;
    remainingKm = Math.max(0, nextKm - currentVehicleKm);
    overdueKm = Math.max(0, currentVehicleKm - nextKm);
    warningByKm = !expiredByKm && remainingKm <= safeWarningKm;

    const kmSpan = nextKm - part.last_change_km;
    if (kmSpan > 0) {
      const kmDriven = Math.max(0, currentVehicleKm - part.last_change_km);
      wearByKm = (kmDriven / kmSpan) * 100;
    } else {
      wearByKm = expiredByKm ? 100 : 0;
    }
    if (expiredByKm && wearByKm < 100) {
      wearByKm = 100;
    }
  }

  // 2. Progress & remaining in TIME (paused when device clock is invalid)
  let wearByTime = 0;
  let rawRemainingDays = 99999;
  let remainingDays = 99999;
  let overdueDays = 0;
  let expiredByDate = false;
  let warningByDate = false;

  if (nextZero !== null && !pauseDateAlerts) {
    rawRemainingDays = Math.round((nextZero.getTime() - todayZero.getTime()) / MS_PER_DAY);
    expiredByDate = rawRemainingDays <= 0;
    remainingDays = Math.max(0, rawRemainingDays);
    overdueDays = Math.max(0, -rawRemainingDays);
    warningByDate = !expiredByDate && remainingDays <= safeWarningDays;

    const totalDaysSpan = Math.round((nextZero.getTime() - lastZero.getTime()) / MS_PER_DAY);
    const elapsedDays = Math.max(0, Math.round((todayZero.getTime() - lastZero.getTime()) / MS_PER_DAY));
    if (totalDaysSpan > 0) {
      wearByTime = (elapsedDays / totalDaysSpan) * 100;
    } else {
      wearByTime = expiredByDate ? 100 : 0;
    }
    if (expiredByDate && wearByTime < 100) {
      wearByTime = 100;
    }
  }

  // 3. Combined wear = max of km & active time
  const rawWear = pauseDateAlerts ? wearByKm : Math.max(wearByKm, wearByTime);
  let wearPercent = Math.round(Math.max(0, rawWear));

  // 4. Status
  let status: StatusType = 'ok';
  if (expiredByKm || (!pauseDateAlerts && expiredByDate)) {
    status = 'expired';
    if (wearPercent < 100) wearPercent = 100;
  } else if (warningByKm || (!pauseDateAlerts && warningByDate)) {
    status = 'warning';
  } else {
    status = 'ok';
  }

  const lifeRemainingPercent =
    status === 'expired' ? 0 : Math.max(0, Math.min(100, Math.round(100 - wearPercent)));

  // 5. Primary metric & short due text (never negative)
  let primaryMetric: 'km' | 'time' = 'km';
  let shortDueText = 'Em dia';

  if (pauseDateAlerts) {
    if (hasNextKm && nextKm !== null) {
      primaryMetric = 'km';
      if (expiredByKm) {
        shortDueText =
          overdueKm > 0 ? `Vencida há ${formatNumber(overdueKm)} km` : 'Vencida (km atingido)';
      } else {
        shortDueText = `Faltam ${formatNumber(remainingKm)} km`;
      }
    } else if (hasNextDate) {
      primaryMetric = 'time';
      shortDueText = 'Alertas por data pausados';
    }
  } else if (status === 'expired') {
    if (expiredByKm && expiredByDate) {
      if (overdueDays > 0 && wearByTime >= wearByKm) {
        primaryMetric = 'time';
      } else if (overdueKm > 0) {
        primaryMetric = 'km';
      } else {
        primaryMetric = overdueDays > 0 ? 'time' : 'km';
      }
    } else if (expiredByKm) {
      primaryMetric = 'km';
    } else {
      primaryMetric = 'time';
    }

    if (primaryMetric === 'km') {
      shortDueText =
        overdueKm > 0 ? `Vencida há ${formatNumber(overdueKm)} km` : 'Vencida (km atingido)';
    } else {
      shortDueText =
        overdueDays === 0
          ? 'Vence hoje'
          : `Vencida há ${overdueDays} ${overdueDays === 1 ? 'dia' : 'dias'}`;
    }
  } else if (hasNextKm || hasNextDate) {
    if (hasNextKm && !hasNextDate) {
      primaryMetric = 'km';
    } else if (!hasNextKm && hasNextDate) {
      primaryMetric = 'time';
    } else if (warningByKm && !warningByDate) {
      primaryMetric = 'km';
    } else if (warningByDate && !warningByKm) {
      primaryMetric = 'time';
    } else if (warningByKm && warningByDate) {
      const ratioKm = safeWarningKm > 0 ? remainingKm / safeWarningKm : remainingKm;
      const ratioDays = safeWarningDays > 0 ? remainingDays / safeWarningDays : remainingDays;
      primaryMetric = ratioKm <= ratioDays ? 'km' : 'time';
    } else {
      primaryMetric = wearByKm >= wearByTime ? 'km' : 'time';
    }

    if (primaryMetric === 'km') {
      shortDueText = `Faltam ${formatNumber(remainingKm)} km`;
    } else {
      shortDueText =
        remainingDays === 1 ? 'Falta 1 dia' : `Faltam ${remainingDays} dias`;
    }
  }

  return {
    ...part,
    next_change_km: nextKm,
    next_change_date: hasNextDate ? cleanNextDate : '',
    wearPercent,
    lifeRemainingPercent,
    status,
    remainingKm,
    remainingDays,
    hasNextKm,
    hasNextDate,
    primaryMetric,
    shortDueText,
    targetDueDate: hasNextDate ? cleanNextDate : '',
    dateAlertsPaused: pauseDateAlerts,
  };
}

/**
 * Format numbers with dots (e.g. 78.450)
 */
export function formatNumber(val: number): string {
  if (isNaN(val)) return '0';
  return Math.round(val).toLocaleString('pt-BR');
}

/**
 * Format decimal numbers (e.g. 11,8 or 38,5)
 */
export function formatDecimal(val: number, decimals: number = 1): string {
  if (isNaN(val)) return '0';
  return val.toLocaleString('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Format ISO date string YYYY-MM-DD to DD/MM/YYYY
 */
export function formatDate(isoStr: string): string {
  if (!isoStr) return '--/--/----';
  const parts = isoStr.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return isoStr;
}

/**
 * Format ISO date string YYYY-MM-DD (or full ISO timestamp) to short DD/MM/YY (dd/mm/aa)
 */
export function formatShortDate(isoStr: string): string {
  if (!isoStr || typeof isoStr !== 'string') return '--/--/--';
  const trimmed = isoStr.trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1].slice(-2)}`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const dd = String(parsed.getDate()).padStart(2, '0');
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const yy = String(parsed.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
  }
  return isoStr;
}

/**
 * Get current date as YYYY-MM-DD using Android/clockSync reliable time
 */
export function getTodayIso(nowMs?: number): string {
  const d = new Date(nowMs ?? clockSync.getEffectiveNowMs());
  return toIsoDate(d);
}
