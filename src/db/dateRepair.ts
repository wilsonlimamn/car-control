import type { Database } from 'sql.js';
import { addToIsoDate, computeRepeatedNextDate, isValidIsoDate } from '../utils/calculations';
import { formatLocalIsoDate, isYearAtLeast2024, readRawSystemClock } from '../utils/clockSync';
import { sanitizeFutureBackupLocalStorage } from './backupManager';
import { getExistingTableNames, getTableColumnNames } from './migrations';

const LS_LAST_UPDATE_CHECK_KEY = 'car_control_last_update_check_v1';
const LS_LEGACY_TRUSTED_CLOCK_KEY = 'car_control_trusted_clock_v1';
const LS_DB_ANCHOR_KEY = 'car_control_db_clock_anchor_v2';

const TIMESTAMP_SETTING_KEYS = [
  'lastAppUseAt',
  'lastFuelAt',
  'lastKmAdjustedAt',
  'gpsLastKmAt',
  'lastUpdateCheckAt',
] as const;

export interface RepairBackupMetadata {
  vehicleKm: number | null;
  vehicleName?: string;
  partsCount?: number;
  nowMs: number;
}

export interface FutureDateRepairResult {
  repaired: boolean;
  backupSaved: boolean;
  repairedPartsCount: number;
  repairedHistoryCount: number;
  repairedSettingsCount: number;
  repairedTripsCount: number;
  cleanedLocalStorage: boolean;
}

function queryRows<T>(db: Database, sql: string, params: (string | number | null)[] = []): T[] {
  const stmt = db.prepare(sql);
  const rows: T[] = [];
  try {
    if (params.length > 0) {
      stmt.bind(params);
    }
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as T);
    }
  } finally {
    stmt.free();
  }
  return rows;
}

function isFutureTimestampOrDate(raw: string | null | undefined, todayIso: string, cutoffMs: number): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;

  const ymdOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymdOnly) {
    return trimmed > todayIso;
  }

  const ms = new Date(trimmed).getTime();
  if (!Number.isFinite(ms)) return false;
  return ms > cutoffMs;
}

function sanitizeFutureLocalStorage(rawNowMs: number): boolean {
  if (!isYearAtLeast2024(rawNowMs) || typeof localStorage === 'undefined') {
    return false;
  }
  let cleaned = sanitizeFutureBackupLocalStorage(rawNowMs);
  const todayIso = formatLocalIsoDate(rawNowMs);
  const cutoffMs = rawNowMs + 60_000;

  try {
    if (localStorage.getItem(LS_LEGACY_TRUSTED_CLOCK_KEY) !== null) {
      localStorage.removeItem(LS_LEGACY_TRUSTED_CLOCK_KEY);
      cleaned = true;
    }
  } catch {
    // Ignore
  }

  try {
    const rawAnchor = localStorage.getItem(LS_DB_ANCHOR_KEY);
    if (rawAnchor) {
      const parsed = JSON.parse(rawAnchor) as { anchorDateIso?: string; anchorMs?: number };
      const anchorFuture =
        (parsed?.anchorDateIso && parsed.anchorDateIso > todayIso) ||
        (typeof parsed?.anchorMs === 'number' && parsed.anchorMs > cutoffMs);
      if (anchorFuture) {
        localStorage.removeItem(LS_DB_ANCHOR_KEY);
        cleaned = true;
      }
    }
  } catch {
    // Ignore
  }

  try {
    const rawUpdateCheck = localStorage.getItem(LS_LAST_UPDATE_CHECK_KEY);
    if (rawUpdateCheck && isFutureTimestampOrDate(rawUpdateCheck, todayIso, cutoffMs)) {
      localStorage.removeItem(LS_LAST_UPDATE_CHECK_KEY);
      cleaned = true;
    }
  } catch {
    // Ignore
  }

  return cleaned;
}

/**
 * Collects ONLY real recorded event/usage dates from the database:
 * - last app use (settings.lastAppUseAt + viagens.inicio/fim)
 * - last part change (parts.last_change_date + maintenance_history.change_date)
 * - last refueling (settings.lastFuelAt)
 * - last km adjustment (settings.lastKmAdjustedAt + settings.gpsLastKmAt)
 * Never includes planned due dates (next_change_date / due_date).
 */
export function collectDbClockAnchorDates(db: Database): string[] {
  const candidates: string[] = [];
  const tables = getExistingTableNames(db);

  if (tables.has('settings')) {
    const rows = queryRows<{ key: string; value: string }>(
      db,
      `SELECT key, value FROM settings WHERE key IN ('lastAppUseAt', 'lastFuelAt', 'lastKmAdjustedAt', 'gpsLastKmAt')`
    );
    for (const r of rows) {
      if (r.value && r.value.trim()) {
        candidates.push(r.value.trim());
      }
    }
  }

  if (tables.has('parts')) {
    const rows = queryRows<{ last_change_date: string }>(
      db,
      'SELECT last_change_date FROM parts'
    );
    for (const r of rows) {
      if (r.last_change_date && r.last_change_date.trim()) {
        candidates.push(r.last_change_date.trim());
      }
    }
  }

  if (tables.has('maintenance_history')) {
    const rows = queryRows<{ change_date: string }>(
      db,
      'SELECT change_date FROM maintenance_history'
    );
    for (const r of rows) {
      if (r.change_date && r.change_date.trim()) {
        candidates.push(r.change_date.trim());
      }
    }
  }

  if (tables.has('viagens')) {
    const rows = queryRows<{ inicio: string | null; fim: string | null }>(
      db,
      'SELECT inicio, fim FROM viagens'
    );
    for (const r of rows) {
      if (r.inicio && r.inicio.trim()) candidates.push(r.inicio.trim());
      if (r.fim && r.fim.trim()) candidates.push(r.fim.trim());
    }
  }

  return candidates;
}

/**
 * Repairs any future reference/change dates saved by the previous clock bug,
 * recalculating parts from real swap history while leaving legitimate future next_change_date intact.
 * Always triggers an automatic backup before modifying DB rows when user data exists.
 */
export async function repairCorruptedFutureDates(
  db: Database,
  options: {
    rawNowMs?: number;
    autoDetectBugOnly?: boolean;
    saveBackup?: (bytes: Uint8Array, meta: RepairBackupMetadata) => Promise<unknown>;
  } = {}
): Promise<FutureDateRepairResult> {
  const rawNowMs = options.rawNowMs ?? readRawSystemClock().nowMs;
  if (!isYearAtLeast2024(rawNowMs)) {
    return {
      repaired: false,
      backupSaved: false,
      repairedPartsCount: 0,
      repairedHistoryCount: 0,
      repairedSettingsCount: 0,
      repairedTripsCount: 0,
      cleanedLocalStorage: false,
    };
  }

  let hadLegacyFuturePoison = false;
  const cutoffMs = rawNowMs + 60_000;
  try {
    if (typeof localStorage !== 'undefined') {
      const legacyRaw = localStorage.getItem(LS_LEGACY_TRUSTED_CLOCK_KEY);
      if (legacyRaw) {
        const parsedLegacy = JSON.parse(legacyRaw) as { trustedMs?: number };
        if (typeof parsedLegacy?.trustedMs === 'number' && parsedLegacy.trustedMs > cutoffMs) {
          hadLegacyFuturePoison = true;
        }
      }
    }
  } catch {
    // Ignore
  }

  const cleanedLocalStorage = sanitizeFutureLocalStorage(rawNowMs);
  const todayIso = formatLocalIsoDate(rawNowMs);
  const nowIso = new Date(rawNowMs).toISOString();
  const tables = getExistingTableNames(db);

  // 1. Inspect parts with future last_change_date
  interface PartRepairPlan {
    id: number;
    newLastDate: string;
    newNextDate: string;
    updateDueDate: boolean;
  }
  const partPlans: PartRepairPlan[] = [];

  if (tables.has('parts')) {
    const partCols = getTableColumnNames(db, 'parts');
    const hasIntervalMonths = partCols.has('interval_months');
    const hasIntervalDays = partCols.has('interval_days');
    const hasDueDate = partCols.has('due_date');
    const hasNextDate = partCols.has('next_change_date');

    const partRows = queryRows<{
      id: number;
      vehicle_id: number;
      name: string;
      last_change_date: string;
      next_change_date: string;
      due_date: string;
      interval_months: number;
      interval_days: number;
    }>(
      db,
      `SELECT id, vehicle_id, name, last_change_date,
        ${hasNextDate ? 'next_change_date' : "'' AS next_change_date"},
        ${hasDueDate ? 'due_date' : "'' AS due_date"},
        ${hasIntervalMonths ? 'interval_months' : '0 AS interval_months'},
        ${hasIntervalDays ? 'interval_days' : '0 AS interval_days'}
       FROM parts`
    );

    const historyRows = tables.has('maintenance_history')
      ? queryRows<{ id: number; vehicle_id: number; part_name: string; change_date: string }>(
          db,
          'SELECT id, vehicle_id, part_name, change_date FROM maintenance_history ORDER BY change_date DESC, id DESC'
        )
      : [];

    for (const p of partRows) {
      const oldLast = typeof p.last_change_date === 'string' ? p.last_change_date.trim() : '';
      if (!isValidIsoDate(oldLast) || oldLast <= todayIso) {
        continue;
      }

      const normPartName = (p.name || '').trim().toLowerCase();
      const matchingValidHist = historyRows.find((h) => {
        if (h.vehicle_id !== p.vehicle_id) return false;
        const hDate = (h.change_date || '').trim();
        if (!isValidIsoDate(hDate) || hDate > todayIso) return false;
        return (h.part_name || '').trim().toLowerCase() === normPartName;
      });

      const realLastDate = matchingValidHist ? matchingValidHist.change_date.trim() : todayIso;
      const oldNext = typeof p.next_change_date === 'string' ? p.next_change_date.trim() : '';
      let recalculatedNext = '';

      if (isValidIsoDate(oldNext) && oldNext > oldLast) {
        recalculatedNext = computeRepeatedNextDate(oldLast, oldNext, realLastDate);
      }
      if (!recalculatedNext) {
        const months = Math.max(0, Math.round(Number(p.interval_months) || 0));
        const days = Math.max(0, Math.round(Number(p.interval_days) || 0));
        if (months > 0 || days > 0) {
          recalculatedNext = addToIsoDate(realLastDate, months, days);
        }
      }

      partPlans.push({
        id: p.id,
        newLastDate: realLastDate,
        newNextDate: recalculatedNext,
        updateDueDate: hasDueDate && typeof p.due_date === 'string' && p.due_date.trim() > todayIso,
      });
    }
  }

  // 2. Inspect maintenance_history rows with future change_date
  const futureHistoryIds: number[] = [];
  if (tables.has('maintenance_history')) {
    const hRows = queryRows<{ id: number; change_date: string }>(
      db,
      'SELECT id, change_date FROM maintenance_history'
    );
    for (const h of hRows) {
      const d = (h.change_date || '').trim();
      if (isValidIsoDate(d) && d > todayIso) {
        futureHistoryIds.push(h.id);
      }
    }
  }

  // 3. Inspect settings timestamps in the future
  const futureSettingsKeys: string[] = [];
  if (tables.has('settings')) {
    const sRows = queryRows<{ key: string; value: string }>(
      db,
      `SELECT key, value FROM settings WHERE key IN (${TIMESTAMP_SETTING_KEYS.map(() => '?').join(', ')})`,
      [...TIMESTAMP_SETTING_KEYS]
    );
    for (const s of sRows) {
      if (isFutureTimestampOrDate(s.value, todayIso, cutoffMs)) {
        futureSettingsKeys.push(s.key);
      }
    }
  }

  // 4. Inspect viagens with future inicio / fim
  const tripPlans: Array<{ id: number; inicio: string; fim: string | null }> = [];
  if (tables.has('viagens')) {
    const tRows = queryRows<{ id: number; inicio: string; fim: string | null }>(
      db,
      'SELECT id, inicio, fim FROM viagens'
    );
    for (const t of tRows) {
      const inicioFuture = isFutureTimestampOrDate(t.inicio, todayIso, cutoffMs);
      const fimFuture = isFutureTimestampOrDate(t.fim, todayIso, cutoffMs);
      if (inicioFuture || fimFuture) {
        const fixedInicio = inicioFuture ? nowIso : t.inicio;
        let fixedFim = fimFuture ? nowIso : t.fim;
        if (fixedFim && fixedInicio && fixedFim < fixedInicio) {
          fixedFim = fixedInicio;
        }
        tripPlans.push({
          id: t.id,
          inicio: fixedInicio,
          fim: fixedFim,
        });
      }
    }
  }

  const hasDbCorruption =
    partPlans.length > 0 ||
    futureHistoryIds.length > 0 ||
    futureSettingsKeys.length > 0 ||
    tripPlans.length > 0;

  // When running automatically during boot/runtime, avoid overwriting genuine recent DB dates
  // on a device whose clock merely rolled back (e.g. firmware reset to 2024/2025 or minor skew).
  // Repair automatically only if legacy future poison was detected OR DB dates are >= 90 days ahead of a >= Dec 2026 clock.
  if (hasDbCorruption && options.autoDetectBugOnly && !hadLegacyFuturePoison) {
    const isModernBaseline = rawNowMs >= Date.UTC(2026, 11, 1);
    const farFutureCutoffMs = rawNowMs + 90 * 24 * 60 * 60 * 1000;
    const farFutureIso = formatLocalIsoDate(farFutureCutoffMs);

    let hasFarFutureDate = false;
    for (const plan of partPlans) {
      // Check against farFutureIso by querying the original last_change_date or checking recalculated gap
      const row = queryRows<{ last_change_date: string }>(
        db,
        'SELECT last_change_date FROM parts WHERE id = ? LIMIT 1',
        [plan.id]
      )[0];
      if (row?.last_change_date && row.last_change_date.trim() >= farFutureIso) {
        hasFarFutureDate = true;
        break;
      }
    }
    if (!hasFarFutureDate && futureHistoryIds.length > 0 && tables.has('maintenance_history')) {
      const hRows = queryRows<{ change_date: string }>(
        db,
        'SELECT change_date FROM maintenance_history'
      );
      if (hRows.some((r) => (r.change_date || '').trim() >= farFutureIso)) {
        hasFarFutureDate = true;
      }
    }
    if (!hasFarFutureDate && futureSettingsKeys.length > 0 && tables.has('settings')) {
      const sRows = queryRows<{ value: string }>(
        db,
        `SELECT value FROM settings WHERE key IN (${futureSettingsKeys.map(() => '?').join(', ')})`,
        [...futureSettingsKeys]
      );
      if (sRows.some((r) => isFutureTimestampOrDate(r.value, farFutureIso, farFutureCutoffMs))) {
        hasFarFutureDate = true;
      }
    }

    if (!isModernBaseline || !hasFarFutureDate) {
      return {
        repaired: false,
        backupSaved: false,
        repairedPartsCount: 0,
        repairedHistoryCount: 0,
        repairedSettingsCount: 0,
        repairedTripsCount: 0,
        cleanedLocalStorage,
      };
    }
  }

  if (!hasDbCorruption) {
    return {
      repaired: false,
      backupSaved: false,
      repairedPartsCount: 0,
      repairedHistoryCount: 0,
      repairedSettingsCount: 0,
      repairedTripsCount: 0,
      cleanedLocalStorage,
    };
  }

  // Always create automatic backup BEFORE modifying user data in the DB
  let backupSaved = false;
  let vehicleCount = 0;
  let activeVeh: { id: number; current_km: number; name: string } | undefined;
  if (tables.has('vehicles')) {
    const vehRows = queryRows<{ id: number; current_km: number; name: string; is_active: number }>(
      db,
      'SELECT id, current_km, name, is_active FROM vehicles ORDER BY is_active DESC, id ASC'
    );
    vehicleCount = vehRows.length;
    activeVeh = vehRows[0];
  }

  if (vehicleCount > 0 && options.saveBackup) {
    let partsCount: number | undefined;
    if (activeVeh && tables.has('parts')) {
      const cntRows = queryRows<{ cnt: number }>(
        db,
        'SELECT COUNT(*) AS cnt FROM parts WHERE vehicle_id = ?',
        [activeVeh.id]
      );
      partsCount = cntRows[0]?.cnt || 0;
    }
    const bytes = db.export();
    await options.saveBackup(bytes, {
      vehicleKm: activeVeh ? activeVeh.current_km : null,
      vehicleName: activeVeh?.name,
      partsCount,
      nowMs: rawNowMs,
    });
    backupSaved = true;
  }

  db.run('BEGIN TRANSACTION');
  try {
    for (const plan of partPlans) {
      if (plan.updateDueDate) {
        db.run(
          'UPDATE parts SET last_change_date = ?, next_change_date = ?, due_date = ? WHERE id = ?',
          [plan.newLastDate, plan.newNextDate, plan.newNextDate, plan.id]
        );
      } else {
        db.run(
          'UPDATE parts SET last_change_date = ?, next_change_date = ? WHERE id = ?',
          [plan.newLastDate, plan.newNextDate, plan.id]
        );
      }
    }

    for (const hId of futureHistoryIds) {
      db.run('UPDATE maintenance_history SET change_date = ? WHERE id = ?', [todayIso, hId]);
    }

    for (const sKey of futureSettingsKeys) {
      const replacement = sKey === 'lastUpdateCheckAt' || sKey === 'gpsLastKmAt' ? '' : nowIso;
      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [sKey, replacement]);
    }

    for (const tp of tripPlans) {
      db.run('UPDATE viagens SET inicio = ?, fim = ? WHERE id = ?', [tp.inicio, tp.fim, tp.id]);
    }

    db.run('COMMIT');
  } catch (err) {
    try {
      db.run('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    throw err;
  }

  return {
    repaired: true,
    backupSaved,
    repairedPartsCount: partPlans.length,
    repairedHistoryCount: futureHistoryIds.length,
    repairedSettingsCount: futureSettingsKeys.length,
    repairedTripsCount: tripPlans.length,
    cleanedLocalStorage,
  };
}
