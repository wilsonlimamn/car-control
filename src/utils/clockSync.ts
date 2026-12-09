export const MIN_VALID_CLOCK_YEAR = 2024;
export const MIN_VALID_CLOCK_MS = Date.UTC(MIN_VALID_CLOCK_YEAR, 0, 1);

const LS_LEGACY_TRUSTED_CLOCK_KEY = 'car_control_trusted_clock_v1';
const LS_DB_ANCHOR_KEY = 'car_control_db_clock_anchor_v2';
const CLOCK_POLL_INTERVAL_MS = 15000;

export type ClockSource = 'android-native' | 'system' | 'gps-fallback' | 'saved-fallback';

export interface NativeAndroidClockInfo {
  nowMs: number;
  timeZone?: string;
  autoTime?: boolean | null;
}

export interface ClockSnapshot {
  effectiveNowMs: number;
  systemNowMs: number;
  isSystemClockReset: boolean;
  areDateAlertsPaused: boolean;
  isRawSystemClockInvalid: boolean;
  dbAnchorDateIso: string | null;
  source: ClockSource;
  todayIso: string;
  dateText: string;
  timeText: string;
  dateTimeShort: string;
  systemDateText: string;
  timeZone: string;
  autoTimeEnabled: boolean | null;
  lastSyncedAtMs: number | null;
}

interface StoredDbClockAnchor {
  version: 2;
  anchorMs: number;
  anchorDateIso: string;
}

type ClockListener = (snapshot: ClockSnapshot) => void;

export function isYearAtLeast2024(ms: number): boolean {
  if (!Number.isFinite(ms)) return false;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() >= MIN_VALID_CLOCK_YEAR;
}

export function formatLocalIsoDate(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '2024-01-01';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLocalDateBR(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--/--/----';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

function formatLocalTimeBR(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

function formatLocalShortBR(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--/-- --:--';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month} · ${hh}:${min}`;
}

export function readRawSystemClock(): {
  nowMs: number;
  nativeInfo: NativeAndroidClockInfo | null;
} {
  let nativeInfo: NativeAndroidClockInfo | null = null;
  if (typeof window !== 'undefined') {
    try {
      const bridge = (
        window as unknown as {
          __ANDROID_CLOCK__?: { getSystemTimeInfo?: () => string | NativeAndroidClockInfo };
        }
      ).__ANDROID_CLOCK__;
      if (bridge && typeof bridge.getSystemTimeInfo === 'function') {
        const raw = bridge.getSystemTimeInfo();
        const parsed = typeof raw === 'string' ? (JSON.parse(raw) as NativeAndroidClockInfo) : raw;
        if (parsed && typeof parsed.nowMs === 'number' && Number.isFinite(parsed.nowMs)) {
          nativeInfo = parsed;
        }
      }
    } catch {
      nativeInfo = null;
    }
  }
  return {
    nowMs: nativeInfo?.nowMs ?? Date.now(),
    nativeInfo,
  };
}

function getBrowserTimeZone(nativeInfo: NativeAndroidClockInfo | null): string {
  if (nativeInfo?.timeZone) return nativeInfo.timeZone;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  } catch {
    return 'Local';
  }
}

export function parseClockCandidate(
  raw: string
): { ms: number; dateIso: string } | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ymdOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdOnly) {
    const y = parseInt(ymdOnly[1], 10);
    const m = parseInt(ymdOnly[2], 10);
    const d = parseInt(ymdOnly[3], 10);
    if (y < MIN_VALID_CLOCK_YEAR || m < 1 || m > 12 || d < 1 || d > 31) {
      return null;
    }
    const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== y ||
      dt.getMonth() !== m - 1 ||
      dt.getDate() !== d
    ) {
      return null;
    }
    return {
      ms: dt.getTime(),
      dateIso: `${ymdOnly[1]}-${ymdOnly[2]}-${ymdOnly[3]}`,
    };
  }

  const parsedMs = new Date(trimmed).getTime();
  if (!isYearAtLeast2024(parsedMs)) return null;
  return {
    ms: parsedMs,
    dateIso: formatLocalIsoDate(parsedMs),
  };
}

function purgeLegacyTrustedClockKey(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(LS_LEGACY_TRUSTED_CLOCK_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

function readStoredDbAnchor(): { anchorMs: number; anchorDateIso: string } | null {
  purgeLegacyTrustedClockKey();
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LS_DB_ANCHOR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDbClockAnchor>;
    if (
      !parsed ||
      parsed.version !== 2 ||
      typeof parsed.anchorMs !== 'number' ||
      !isYearAtLeast2024(parsed.anchorMs)
    ) {
      localStorage.removeItem(LS_DB_ANCHOR_KEY);
      return null;
    }
    const dateIso =
      typeof parsed.anchorDateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.anchorDateIso)
        ? parsed.anchorDateIso
        : formatLocalIsoDate(parsed.anchorMs);

    // Discard legacy/implausible cache only if >90 days in the future vs a >= 2024 device clock
    const { nowMs } = readRawSystemClock();
    if (
      isYearAtLeast2024(nowMs) &&
      nowMs >= Date.UTC(2026, 11, 1) &&
      parsed.anchorMs > nowMs + 90 * 24 * 60 * 60 * 1000
    ) {
      localStorage.removeItem(LS_DB_ANCHOR_KEY);
      return null;
    }

    return { anchorMs: parsed.anchorMs, anchorDateIso: dateIso };
  } catch {
    return null;
  }
}

function writeStoredDbAnchor(anchorMs: number | null, anchorDateIso: string | null): void {
  purgeLegacyTrustedClockKey();
  if (typeof localStorage === 'undefined') return;
  try {
    if (anchorMs === null || anchorDateIso === null || !isYearAtLeast2024(anchorMs)) {
      localStorage.removeItem(LS_DB_ANCHOR_KEY);
      return;
    }
    const payload: StoredDbClockAnchor = {
      version: 2,
      anchorMs,
      anchorDateIso,
    };
    localStorage.setItem(LS_DB_ANCHOR_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

class ClockSyncService {
  private listeners: ClockListener[] = [];
  private started = false;
  private pollTimer: number | null = null;
  private lastTickWallMs = 0;
  private lastTickMonoMs = 0;
  private gpsSampleMs: number | null = null;
  private gpsReceivedAtMonoMs: number | null = null;
  private dbAnchorMs: number | null = null;
  private dbAnchorDateIso: string | null = null;
  private lastSyncedAtMs: number | null = null;
  private currentSnapshot: ClockSnapshot;

  constructor() {
    const initialAnchor = readStoredDbAnchor();
    if (initialAnchor) {
      this.dbAnchorMs = initialAnchor.anchorMs;
      this.dbAnchorDateIso = initialAnchor.anchorDateIso;
    }
    this.currentSnapshot = this.computeSnapshot();
  }

  private getMonoMs(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  private getLiveGpsClockMs(): number | null {
    if (this.gpsSampleMs === null || !isYearAtLeast2024(this.gpsSampleMs)) return null;
    if (this.gpsReceivedAtMonoMs === null) return this.gpsSampleMs;
    const elapsedSinceFix = Math.max(0, this.getMonoMs() - this.gpsReceivedAtMonoMs);
    return this.gpsSampleMs + elapsedSinceFix;
  }

  private isClockValidAgainstDb(candidateMs: number): boolean {
    if (!isYearAtLeast2024(candidateMs)) {
      return false;
    }
    if (this.dbAnchorDateIso !== null) {
      const candidateDateIso = formatLocalIsoDate(candidateMs);
      if (candidateDateIso < this.dbAnchorDateIso) {
        return false;
      }
    }
    return true;
  }

  private computeSnapshot(): ClockSnapshot {
    const { nowMs: systemNowMs, nativeInfo } = readRawSystemClock();
    const systemDateIso = formatLocalIsoDate(systemNowMs);

    const rawSystemValid = this.isClockValidAgainstDb(systemNowMs);

    let effectiveNowMs = systemNowMs;
    let source: ClockSource = nativeInfo ? 'android-native' : 'system';
    let isSystemClockReset = false;
    let areDateAlertsPaused = false;
    const isRawSystemClockInvalid = !rawSystemValid;

    if (rawSystemValid) {
      // Valid device clock: always use device date/time and update last-use anchor
      effectiveNowMs = systemNowMs;
      source = nativeInfo ? 'android-native' : 'system';
      isSystemClockReset = false;
      areDateAlertsPaused = false;
      this.lastSyncedAtMs = systemNowMs;

      if (
        this.dbAnchorDateIso === null ||
        systemDateIso > this.dbAnchorDateIso ||
        (systemDateIso === this.dbAnchorDateIso &&
          (this.dbAnchorMs === null || systemNowMs > this.dbAnchorMs))
      ) {
        this.dbAnchorMs = systemNowMs;
        this.dbAnchorDateIso = systemDateIso;
        writeStoredDbAnchor(systemNowMs, systemDateIso);
      }
    } else {
      // Device clock is invalid (year < 2024 or earlier than last recorded DB date)
      const gpsMs = this.getLiveGpsClockMs();
      if (gpsMs !== null && this.isClockValidAgainstDb(gpsMs)) {
        // Valid GPS fix restores valid clock & resumes date alerts
        effectiveNowMs = gpsMs;
        source = 'gps-fallback';
        isSystemClockReset = false;
        areDateAlertsPaused = false;
        this.lastSyncedAtMs = gpsMs;

        const gpsDateIso = formatLocalIsoDate(gpsMs);
        if (
          this.dbAnchorDateIso === null ||
          gpsDateIso > this.dbAnchorDateIso ||
          (gpsDateIso === this.dbAnchorDateIso &&
            (this.dbAnchorMs === null || gpsMs > this.dbAnchorMs))
        ) {
          this.dbAnchorMs = gpsMs;
          this.dbAnchorDateIso = gpsDateIso;
          writeStoredDbAnchor(gpsMs, gpsDateIso);
        }
      } else {
        // Pause date alerts; use LAST known DB date as reference, never a future/fixed/+years date
        isSystemClockReset = true;
        areDateAlertsPaused = true;
        if (this.dbAnchorMs !== null && isYearAtLeast2024(this.dbAnchorMs)) {
          effectiveNowMs = this.dbAnchorMs;
          source = 'saved-fallback';
        } else {
          effectiveNowMs = systemNowMs;
          source = nativeInfo ? 'android-native' : 'system';
        }
      }
    }

    return {
      effectiveNowMs,
      systemNowMs,
      isSystemClockReset,
      areDateAlertsPaused,
      isRawSystemClockInvalid,
      dbAnchorDateIso: this.dbAnchorDateIso,
      source,
      todayIso: formatLocalIsoDate(effectiveNowMs),
      dateText: formatLocalDateBR(effectiveNowMs),
      timeText: formatLocalTimeBR(effectiveNowMs),
      dateTimeShort: formatLocalShortBR(effectiveNowMs),
      systemDateText: formatLocalDateBR(systemNowMs),
      timeZone: getBrowserTimeZone(nativeInfo),
      autoTimeEnabled: nativeInfo?.autoTime ?? null,
      lastSyncedAtMs: this.lastSyncedAtMs,
    };
  }

  private refreshInternal(forceNotify = false): ClockSnapshot {
    const prev = this.currentSnapshot;
    const next = this.computeSnapshot();
    this.currentSnapshot = next;

    const changed =
      forceNotify ||
      prev.todayIso !== next.todayIso ||
      prev.timeText !== next.timeText ||
      prev.isSystemClockReset !== next.isSystemClockReset ||
      prev.areDateAlertsPaused !== next.areDateAlertsPaused ||
      prev.isRawSystemClockInvalid !== next.isRawSystemClockInvalid ||
      prev.source !== next.source ||
      prev.timeZone !== next.timeZone;

    if (changed) {
      for (const cb of this.listeners) {
        try {
          cb(next);
        } catch {
          // Ignore UI listener error
        }
      }
    }
    return next;
  }

  public start(): void {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.lastTickWallMs = Date.now();
    this.lastTickMonoMs = this.getMonoMs();
    this.refreshInternal(false);

    const onSystemEvent = () => {
      this.lastTickWallMs = Date.now();
      this.lastTickMonoMs = this.getMonoMs();
      this.refreshInternal(true);
    };

    window.addEventListener('android-clock-changed', onSystemEvent);
    window.addEventListener('online', onSystemEvent);
    window.addEventListener('focus', onSystemEvent);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          onSystemEvent();
        }
      });
    }

    this.pollTimer = window.setInterval(() => {
      const nowWall = Date.now();
      const nowMono = this.getMonoMs();
      const wallDelta = nowWall - this.lastTickWallMs;
      const monoDelta = nowMono - this.lastTickMonoMs;
      const clockJumped = Math.abs(wallDelta - monoDelta) > 60000;
      this.lastTickWallMs = nowWall;
      this.lastTickMonoMs = nowMono;
      this.refreshInternal(clockJumped);
    }, CLOCK_POLL_INTERVAL_MS);
  }

  public stop(): void {
    if (this.pollTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.started = false;
  }

  public getSnapshot(): ClockSnapshot {
    return this.currentSnapshot;
  }

  public getEffectiveNowMs(): number {
    const next = this.computeSnapshot();
    this.currentSnapshot = next;
    return next.effectiveNowMs;
  }

  /**
   * Returns a valid ISO timestamp only when the active reference clock (system or GPS) is valid.
   * Prevents saving invalid 2018-era timestamps into DB activity columns.
   */
  public getValidTimestampIso(): string | null {
    const next = this.computeSnapshot();
    this.currentSnapshot = next;
    if (next.areDateAlertsPaused || next.isSystemClockReset) {
      return null;
    }
    if (!isYearAtLeast2024(next.effectiveNowMs)) {
      return null;
    }
    return new Date(next.effectiveNowMs).toISOString();
  }

  public refreshNow(): ClockSnapshot {
    return this.refreshInternal(true);
  }

  public subscribe(cb: ClockListener): () => void {
    this.start();
    this.listeners.push(cb);
    cb(this.currentSnapshot);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  public notifyGpsClockSample(gpsTimestampMs: number): void {
    if (!isYearAtLeast2024(gpsTimestampMs)) return;

    // Never accept an absurd future GPS timestamp compared to a valid (>= 2024) device clock
    const { nowMs: sysNowMs } = readRawSystemClock();
    if (isYearAtLeast2024(sysNowMs) && gpsTimestampMs > sysNowMs + 24 * 60 * 60 * 1000) {
      return;
    }

    const gpsDateIso = formatLocalIsoDate(gpsTimestampMs);
    if (this.dbAnchorDateIso !== null && gpsDateIso < this.dbAnchorDateIso) {
      return;
    }

    this.gpsSampleMs = gpsTimestampMs;
    this.gpsReceivedAtMonoMs = this.getMonoMs();
    this.refreshInternal(true);
  }

  /**
   * Replaces the authoritative DB anchor using ONLY actual recorded event/usage dates
   * (last use, last part change, last refuel, last km adjustment).
   * Never accepts future next_change_date values and discards any future candidate
   * when the raw system clock is already >= 2024.
   */
  public setDbAnchorDates(isoStrings: Array<string | null | undefined>): void {
    let bestMs: number | null = null;
    let bestDateIso: string | null = null;

    for (const s of isoStrings) {
      if (!s) continue;
      const parsed = parseClockCandidate(s);
      if (!parsed) continue;

      if (
        bestDateIso === null ||
        parsed.dateIso > bestDateIso ||
        (parsed.dateIso === bestDateIso && (bestMs === null || parsed.ms > bestMs))
      ) {
        bestMs = parsed.ms;
        bestDateIso = parsed.dateIso;
      }
    }

    this.dbAnchorMs = bestMs;
    this.dbAnchorDateIso = bestDateIso;
    writeStoredDbAnchor(bestMs, bestDateIso);
    this.refreshInternal(true);
  }

  public seedAnchorDates(isoStrings: Array<string | null | undefined>): void {
    this.setDbAnchorDates(isoStrings);
  }

  public resetForTests(dbAnchorMs: number | null = null): void {
    this.stop();
    this.gpsSampleMs = null;
    this.gpsReceivedAtMonoMs = null;
    if (dbAnchorMs !== null && isYearAtLeast2024(dbAnchorMs)) {
      this.dbAnchorMs = dbAnchorMs;
      this.dbAnchorDateIso = formatLocalIsoDate(dbAnchorMs);
    } else {
      this.dbAnchorMs = null;
      this.dbAnchorDateIso = null;
    }
    this.lastSyncedAtMs = null;
    writeStoredDbAnchor(this.dbAnchorMs, this.dbAnchorDateIso);
    this.currentSnapshot = this.computeSnapshot();
  }
}

export const clockSync = new ClockSyncService();
