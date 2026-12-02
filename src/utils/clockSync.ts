export const MIN_VALID_CLOCK_MS = Date.UTC(2025, 0, 1); // 2025-01-01T00:00:00Z
const LS_TRUSTED_CLOCK_KEY = 'car_control_trusted_clock_v1';
const CLOCK_POLL_INTERVAL_MS = 15000;
const BACKWARD_SKEW_TOLERANCE_MS = 12 * 60 * 60 * 1000; // 12h tolerância para fuso/horário de verão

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

interface StoredTrustedClock {
  trustedMs: number;
  savedAtIso: string;
}

type ClockListener = (snapshot: ClockSnapshot) => void;

function formatLocalIsoDate(ms: number): string {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '2025-01-01';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLocalDateBR(ms: number): string {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '--/--/----';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

function formatLocalTimeBR(ms: number): string {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${min}`;
}

function formatLocalShortBR(ms: number): string {
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '--/-- --:--';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month} · ${hh}:${min}`;
}

function readNativeAndroidClockInfo(): NativeAndroidClockInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const bridge = (
      window as unknown as {
        __ANDROID_CLOCK__?: { getSystemTimeInfo?: () => string | NativeAndroidClockInfo };
      }
    ).__ANDROID_CLOCK__;
    if (!bridge || typeof bridge.getSystemTimeInfo !== 'function') return null;
    const raw = bridge.getSystemTimeInfo();
    const parsed = typeof raw === 'string' ? (JSON.parse(raw) as NativeAndroidClockInfo) : raw;
    if (parsed && typeof parsed.nowMs === 'number' && Number.isFinite(parsed.nowMs)) {
      return parsed;
    }
  } catch {
    // Ignore bridge parsing failure
  }
  return null;
}

function getBrowserTimeZone(nativeInfo: NativeAndroidClockInfo | null): string {
  if (nativeInfo?.timeZone) return nativeInfo.timeZone;
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  } catch {
    return 'Local';
  }
}

function readStoredTrustedClock(): number | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LS_TRUSTED_CLOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTrustedClock;
    if (parsed && typeof parsed.trustedMs === 'number' && Number.isFinite(parsed.trustedMs)) {
      return parsed.trustedMs >= MIN_VALID_CLOCK_MS ? parsed.trustedMs : null;
    }
  } catch {
    // Ignore corrupt cache
  }
  return null;
}

function writeStoredTrustedClock(ms: number): void {
  if (typeof localStorage === 'undefined' || ms < MIN_VALID_CLOCK_MS) return;
  try {
    const payload: StoredTrustedClock = {
      trustedMs: ms,
      savedAtIso: new Date(ms).toISOString(),
    };
    localStorage.setItem(LS_TRUSTED_CLOCK_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota failure
  }
}

function parseDateIsoNoonMs(isoDate: string): number | null {
  if (!isoDate || typeof isoDate !== 'string') return null;
  const trimmed = isoDate.trim();
  const ymd = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) {
    const y = parseInt(ymd[1], 10);
    const m = parseInt(ymd[2], 10) - 1;
    const d = parseInt(ymd[3], 10);
    const dt = new Date(y, m, d, 12, 0, 0, 0);
    return isNaN(dt.getTime()) ? null : dt.getTime();
  }
  const parsed = new Date(trimmed).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

class ClockSyncService {
  private listeners: ClockListener[] = [];
  private started = false;
  private pollTimer: number | null = null;
  private lastTickWallMs = 0;
  private lastTickMonoMs = 0;
  private gpsSampleMs: number | null = null;
  private gpsReceivedAtMonoMs: number | null = null;
  private trustedAnchorMs: number | null = readStoredTrustedClock();
  private lastSyncedAtMs: number | null = null;
  private currentSnapshot: ClockSnapshot;

  constructor() {
    this.currentSnapshot = this.computeSnapshot();
  }

  private getMonoMs(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  private getLiveGpsClockMs(): number | null {
    if (this.gpsSampleMs === null || this.gpsSampleMs < MIN_VALID_CLOCK_MS) return null;
    if (this.gpsReceivedAtMonoMs === null) return this.gpsSampleMs;
    const elapsedSinceFix = Math.max(0, this.getMonoMs() - this.gpsReceivedAtMonoMs);
    return this.gpsSampleMs + elapsedSinceFix;
  }

  private isClockPlausible(candidateMs: number): boolean {
    if (!Number.isFinite(candidateMs) || candidateMs < MIN_VALID_CLOCK_MS) {
      return false;
    }
    if (this.trustedAnchorMs !== null && candidateMs < this.trustedAnchorMs - BACKWARD_SKEW_TOLERANCE_MS) {
      return false;
    }
    return true;
  }

  private computeSnapshot(): ClockSnapshot {
    const nativeInfo = readNativeAndroidClockInfo();
    const systemNowMs = nativeInfo?.nowMs ?? Date.now();
    const systemValid = this.isClockPlausible(systemNowMs);

    let effectiveNowMs = systemNowMs;
    let source: ClockSource = nativeInfo ? 'android-native' : 'system';
    let isSystemClockReset = false;

    if (systemValid) {
      if (this.trustedAnchorMs === null || systemNowMs > this.trustedAnchorMs) {
        this.trustedAnchorMs = systemNowMs;
        writeStoredTrustedClock(systemNowMs);
      }
      this.lastSyncedAtMs = systemNowMs;
    } else {
      isSystemClockReset = true;
      const gpsMs = this.getLiveGpsClockMs();
      if (gpsMs !== null && this.isClockPlausible(gpsMs)) {
        effectiveNowMs = gpsMs;
        source = 'gps-fallback';
      } else if (this.trustedAnchorMs !== null && this.trustedAnchorMs >= MIN_VALID_CLOCK_MS) {
        effectiveNowMs = this.trustedAnchorMs;
        source = 'saved-fallback';
      } else {
        effectiveNowMs = systemNowMs;
        source = nativeInfo ? 'android-native' : 'system';
      }
    }

    return {
      effectiveNowMs,
      systemNowMs,
      isSystemClockReset,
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
    // Re-evaluate directly so getTodayIso() or callers always reflect fresh time
    const next = this.computeSnapshot();
    this.currentSnapshot = next;
    return next.effectiveNowMs;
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
    if (!Number.isFinite(gpsTimestampMs) || gpsTimestampMs < MIN_VALID_CLOCK_MS) return;
    if (this.trustedAnchorMs !== null && gpsTimestampMs < this.trustedAnchorMs - BACKWARD_SKEW_TOLERANCE_MS) {
      return;
    }
    this.gpsSampleMs = gpsTimestampMs;
    this.gpsReceivedAtMonoMs = this.getMonoMs();
    if (this.trustedAnchorMs === null || gpsTimestampMs > this.trustedAnchorMs) {
      this.trustedAnchorMs = gpsTimestampMs;
      writeStoredTrustedClock(gpsTimestampMs);
    }
    this.refreshInternal(false);
  }

  public seedAnchorDates(isoStrings: Array<string | null | undefined>): void {
    let bestMs = this.trustedAnchorMs ?? 0;
    for (const s of isoStrings) {
      if (!s) continue;
      const parsed = parseDateIsoNoonMs(s);
      if (parsed !== null && parsed >= MIN_VALID_CLOCK_MS && parsed > bestMs) {
        bestMs = parsed;
      }
    }
    if (bestMs >= MIN_VALID_CLOCK_MS && (this.trustedAnchorMs === null || bestMs > this.trustedAnchorMs)) {
      this.trustedAnchorMs = bestMs;
      writeStoredTrustedClock(bestMs);
      this.refreshInternal(false);
    }
  }

  public resetForTests(trustedAnchorMs: number | null = null): void {
    this.stop();
    this.gpsSampleMs = null;
    this.gpsReceivedAtMonoMs = null;
    this.trustedAnchorMs = trustedAnchorMs;
    this.lastSyncedAtMs = null;
    this.currentSnapshot = this.computeSnapshot();
  }
}

export const clockSync = new ClockSyncService();
