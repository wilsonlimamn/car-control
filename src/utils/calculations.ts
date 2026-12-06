import { Part, PartWithStats, StatusType } from '../types';
import { clockSync } from './clockSync';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/**
 * Safely parse ISO date string (YYYY-MM-DD) avoiding timezone shifts
 */
export function parseIsoDate(dateStr: string): Date {
  if (!dateStr || typeof dateStr !== 'string') return new Date(clockSync.getEffectiveNowMs());
  const parts = dateStr.split('-');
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
 * Add days/months cleanly onto a YYYY-MM-DD base date
 */
export function addToIsoDate(baseIso: string, addMonths = 0, addDays = 0): string {
  const base = parseIsoDate(baseIso);
  if (isNaN(base.getTime())) return getTodayIso();
  const next = new Date(
    base.getFullYear(),
    base.getMonth() + addMonths,
    base.getDate() + addDays
  );
  return toIsoDate(next);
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
  return daysPassed / 30.4375; // average month length
}

/**
 * Computes remaining days from last change date + interval in months.
 * Returns negative if overdue.
 */
export function getRemainingDays(
  fromDateStr: string,
  intervalMonths: number,
  nowDate: Date = new Date(clockSync.getEffectiveNowMs())
): number {
  if (intervalMonths <= 0) return 99999;
  const fromDate = parseIsoDate(fromDateStr);
  if (isNaN(fromDate.getTime())) return 0;

  const dueDate = new Date(
    fromDate.getFullYear(),
    fromDate.getMonth() + intervalMonths,
    fromDate.getDate()
  );
  const todayZero = stripTime(nowDate);
  const diffMs = dueDate.getTime() - todayZero.getTime();
  return Math.round(diffMs / MS_PER_DAY);
}

interface TimeCriterionResult {
  wear: number;
  rawRemainingDays: number;
  targetDueDate: string;
}

/**
 * Core calculation rule:
 * Desgaste da peça = o MAIOR entre:
 * - km rodados / intervalo em km
 * - tempo/data (o mais crítico entre intervalo em meses, intervalo em dias e data fixa de vencimento)
 * Intervalos 0 / datas vazias são ignorados.
 */
export function calculatePartStats(
  part: Part,
  currentVehicleKm: number,
  referenceDate?: Date
): PartWithStats {
  const nowDate = referenceDate ?? new Date(clockSync.getEffectiveNowMs());
  const todayZero = stripTime(nowDate);
  const lastDate = parseIsoDate(part.last_change_date);
  const lastZero = isNaN(lastDate.getTime()) ? todayZero : stripTime(lastDate);
  const elapsedDays = Math.max(
    0,
    Math.round((todayZero.getTime() - lastZero.getTime()) / MS_PER_DAY)
  );

  const kmDriven = Math.max(0, currentVehicleKm - part.last_change_km);
  let wearByKm = 0;
  if (part.interval_km > 0) {
    wearByKm = (kmDriven / part.interval_km) * 100;
  }

  const timeCandidates: TimeCriterionResult[] = [];

  if (part.interval_months > 0) {
    const dueMonths = new Date(
      lastZero.getFullYear(),
      lastZero.getMonth() + part.interval_months,
      lastZero.getDate()
    );
    const totalDays = Math.max(
      1,
      Math.round((dueMonths.getTime() - lastZero.getTime()) / MS_PER_DAY)
    );
    const rawRem = Math.round((dueMonths.getTime() - todayZero.getTime()) / MS_PER_DAY);
    const wear = rawRem <= 0 ? Math.max(100, (elapsedDays / totalDays) * 100) : (elapsedDays / totalDays) * 100;
    timeCandidates.push({
      wear,
      rawRemainingDays: rawRem,
      targetDueDate: toIsoDate(dueMonths),
    });
  }

  const intervalDays = typeof part.interval_days === 'number' ? part.interval_days : 0;
  if (intervalDays > 0) {
    const dueByDays = new Date(
      lastZero.getFullYear(),
      lastZero.getMonth(),
      lastZero.getDate() + intervalDays
    );
    const totalDays = Math.max(1, intervalDays);
    const rawRem = Math.round((dueByDays.getTime() - todayZero.getTime()) / MS_PER_DAY);
    const wear = rawRem <= 0 ? Math.max(100, (elapsedDays / totalDays) * 100) : (elapsedDays / totalDays) * 100;
    timeCandidates.push({
      wear,
      rawRemainingDays: rawRem,
      targetDueDate: toIsoDate(dueByDays),
    });
  }

  const fixedDueStr = typeof part.due_date === 'string' ? part.due_date.trim() : '';
  if (fixedDueStr && /^\d{4}-\d{2}-\d{2}$/.test(fixedDueStr)) {
    const fixedDue = stripTime(parseIsoDate(fixedDueStr));
    if (!isNaN(fixedDue.getTime())) {
      const rawRem = Math.round((fixedDue.getTime() - todayZero.getTime()) / MS_PER_DAY);
      const totalDays = Math.max(
        1,
        Math.round((fixedDue.getTime() - lastZero.getTime()) / MS_PER_DAY)
      );
      const wear =
        rawRem <= 0
          ? Math.max(100, (elapsedDays / totalDays) * 100)
          : Math.min(99.9, (elapsedDays / totalDays) * 100);
      timeCandidates.push({
        wear,
        rawRemainingDays: rawRem,
        targetDueDate: fixedDueStr,
      });
    }
  }

  let bestTime: TimeCriterionResult | null = null;
  for (const cand of timeCandidates) {
    if (
      !bestTime ||
      cand.wear > bestTime.wear ||
      (Math.abs(cand.wear - bestTime.wear) < 0.01 &&
        cand.rawRemainingDays < bestTime.rawRemainingDays)
    ) {
      bestTime = cand;
    }
  }

  const wearByTime = bestTime ? bestTime.wear : 0;

  // Desgaste da peça = o MAIOR entre km e tempo/data
  const rawWear = Math.max(wearByKm, wearByTime);
  const wearPercent = Math.round(rawWear);

  // Status determination
  let status: StatusType = 'ok';
  if (wearPercent >= 100 || rawWear >= 99.9 || (bestTime && bestTime.rawRemainingDays <= 0 && wearByTime >= wearByKm)) {
    status = 'expired';
  } else if (wearPercent >= 80) {
    status = 'warning';
  } else {
    status = 'ok';
  }

  // Life remaining percentage (strictly 0% if expired)
  const lifeRemainingPercent =
    status === 'expired' ? 0 : Math.max(0, Math.min(100, Math.round(100 - wearPercent)));

  // Remaining positive metrics
  const remainingKm = part.interval_km > 0 ? Math.max(0, part.interval_km - kmDriven) : 999999;
  const rawRemainingDays = bestTime ? bestTime.rawRemainingDays : 99999;
  const remainingDays = Math.max(0, rawRemainingDays);
  const targetDueDate = bestTime ? bestTime.targetDueDate : '';

  const primaryMetric: 'km' | 'time' =
    part.interval_km > 0 && (wearByKm >= wearByTime || !bestTime) ? 'km' : 'time';

  let shortDueText = '';

  if (status === 'expired') {
    if (primaryMetric === 'km' && part.interval_km > 0) {
      const overdueKm = Math.max(0, kmDriven - part.interval_km);
      shortDueText = overdueKm > 0 ? `Vencida há ${formatNumber(overdueKm)} km` : 'Vencida';
    } else if (bestTime) {
      if (rawRemainingDays === 0) {
        shortDueText = 'Vence hoje';
      } else {
        const overdueDays = Math.max(1, -rawRemainingDays);
        if (overdueDays < 60) {
          shortDueText = `Vencida há ${overdueDays} ${overdueDays === 1 ? 'dia' : 'dias'}`;
        } else {
          const overdueMonths = Math.max(2, Math.round(overdueDays / 30.4375));
          shortDueText = `Vencida há ${overdueMonths} meses`;
        }
      }
    } else {
      shortDueText = 'Vencida';
    }
  } else {
    if (primaryMetric === 'km' && part.interval_km > 0) {
      shortDueText = `Faltam ${formatNumber(remainingKm)} km`;
    } else if (bestTime) {
      if (remainingDays === 0) {
        shortDueText = 'Vence hoje';
      } else if (remainingDays < 60) {
        shortDueText = `Faltam ${remainingDays} ${remainingDays === 1 ? 'dia' : 'dias'}`;
      } else {
        const months = Math.ceil(remainingDays / 30.4375);
        shortDueText = `Faltam ~${months} meses`;
      }
    } else {
      shortDueText = 'Em dia';
    }
  }

  return {
    ...part,
    interval_days: intervalDays,
    due_date: fixedDueStr,
    wearPercent,
    lifeRemainingPercent,
    status,
    remainingKm,
    remainingDays,
    primaryMetric,
    shortDueText,
    targetDueDate,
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
