import {
  applyGpsKmIncrement,
  createTrip,
  finishTrip,
  getSettings,
  subscribeManualKmChange,
  updateSetting,
  updateTripProgress,
} from '../db/sqlite';
import { clockSync } from '../utils/clockSync';
import { isLowPerfActive, recordBootWarning } from '../utils/diagnostics';
import {
  accumulateCalibratedOdometer,
  AccumulatorState,
  AUTO_END_IDLE_MS,
  AUTO_START_HOLD_MS,
  AUTO_START_SPEED_MPS,
  calculateCalibrationFactor,
  clampCalibrationFactor,
  computeAverageSpeedKmh,
  createInitialAccumulatorState,
  DEFAULT_CALIBRATION_FACTOR,
  evaluateSavedTripOnStartup,
  processGpsPoint,
} from './gpsMath';
import {
  createPreferredLocationProvider,
  LocationProvider,
  WebLocationProvider,
} from './locationProvider';
import { GpsPoint, GpsUiSnapshot, PersistedActiveTrip } from './types';

const LS_ACTIVE_TRIP_KEY = 'car_control_gps_active_trip_v1';
const LS_GPS_ENABLED_CACHE_KEY = 'car_control_gps_enabled_v1';
const LS_PENDING_KM_BUFFER_KEY = 'car_control_gps_pending_km_m_v1';

const ACC_OFF_SAVE_INTERVAL_MS = 15000;
const DB_BATCH_INTERVAL_MS = 60000;
const UI_THROTTLE_MS = 2000;
const NO_SIGNAL_TIMEOUT_MS = 35000;

export type GpsSubscriber = (snapshot: GpsUiSnapshot) => void;

export interface GpsTestResult {
  ok: boolean;
  lat?: number;
  lon?: number;
  accuracyM?: number;
  speedKmh?: number;
  ageSeconds?: number;
  hasSignal: boolean;
  message: string;
}

class GpsTrackerService {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private provider: LocationProvider = new WebLocationProvider();
  private watching = false;
  private activeVehicleId: number | null = null;
  private enabled = false;
  private calibrationFactor = DEFAULT_CALIBRATION_FACTOR;

  private accState: AccumulatorState = createInitialAccumulatorState();
  private calibratedBufferM = 0;

  private tripActive = false;
  private tripDbId: number | null = null;
  private tripStartedAtMs: number | null = null;
  private tripInicioIso: string | null = null;
  private tripOrigin: 'auto' | 'manual' | null = null;
  private lastMoveAtMs = 0;

  // Auto-start trigger tracking (speed > 10 km/h for a few seconds)
  private aboveThresholdSinceMs: number | null = null;
  private aboveThresholdAnchorPoint: GpsPoint | null = null;

  private currentSpeedKmh = 0;
  private lastReadingMs = 0;
  private dbDirty = false;
  private lastDbFlushMs = 0;
  private lastUiEmitMs = 0;
  private uiThrottleTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private lifecycleBound = false;
  private unsubManualKm: (() => void) | null = null;

  private onKmUpdatedCallbacks: Array<(vehicleId: number, nextKm: number) => void> = [];
  private subscribers: GpsSubscriber[] = [];
  private inFlightKmByVehicle = new Map<number, number>();

  private snapshot: GpsUiSnapshot = {
    enabled: false,
    signalStatus: 'off',
    permissionState: 'unknown',
    providerMode: 'web',
    errorMessage: null,
    tripActive: false,
    tripOrigin: null,
    tripDistanceM: 0,
    tripStartedAtMs: null,
    currentSpeedKmh: 0,
    velMaxKmh: 0,
    calibrationFactor: DEFAULT_CALIBRATION_FACTOR,
    lastReading: null,
    lastKmUpdateAt: null,
    lastKmVehicleId: null,
    pendingKmM: 0,
  };

  private readSavedTrip(): PersistedActiveTrip | null {
    try {
      const raw = localStorage.getItem(LS_ACTIVE_TRIP_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as PersistedActiveTrip;
      if (parsed && typeof parsed.vehicleId === 'number' && parsed.vehicleId > 0) {
        return parsed;
      }
    } catch {
      // Ignore corrupt snapshot
    }
    return null;
  }

  private writeSavedTrip(): void {
    try {
      if (!this.tripActive || !this.activeVehicleId || !this.tripInicioIso || !this.tripStartedAtMs) {
        localStorage.removeItem(LS_ACTIVE_TRIP_KEY);
        localStorage.setItem(LS_PENDING_KM_BUFFER_KEY, String(Math.round(this.calibratedBufferM * 100) / 100));
        return;
      }
      const payload: PersistedActiveTrip = {
        tripDbId: this.tripDbId,
        vehicleId: this.activeVehicleId,
        inicioIso: this.tripInicioIso,
        startedAtMs: this.tripStartedAtMs,
        origem: this.tripOrigin || 'auto',
        distanciaM: this.accState.distanceM,
        remainderM: this.accState.remainderM,
        calibratedBufferM: this.calibratedBufferM,
        velMaxKmh: this.accState.velMaxKmh,
        lastPoint: this.accState.lastPoint,
        lastMoveAtMs: this.lastMoveAtMs || Date.now(),
        lastUpdateAtMs: Date.now(),
        calibrationFactor: this.calibrationFactor,
      };
      localStorage.setItem(LS_ACTIVE_TRIP_KEY, JSON.stringify(payload));
      localStorage.setItem(LS_PENDING_KM_BUFFER_KEY, String(Math.round(this.calibratedBufferM * 100) / 100));
    } catch {
      // Ignore localStorage quota/availability errors
    }
  }

  private readPendingKmBuffer(): number {
    try {
      const raw = localStorage.getItem(LS_PENDING_KM_BUFFER_KEY);
      const val = raw ? Number(raw) : 0;
      return Number.isFinite(val) && val >= 0 ? val : 0;
    } catch {
      return 0;
    }
  }

  private writeEnabledCache(enabled: boolean): void {
    try {
      localStorage.setItem(LS_GPS_ENABLED_CACHE_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore
    }
  }

  private getMinIntervalMs(): number {
    return isLowPerfActive() ? 5000 : 3000;
  }

  private bindLifecycleHandlers(): void {
    if (!this.unsubManualKm) {
      this.unsubManualKm = subscribeManualKmChange((vehicleId) => {
        // User manual odometer entry takes precedence: reset unapplied sub-km buffer and clear GPS badge
        if (vehicleId === this.activeVehicleId) {
          this.calibratedBufferM = 0;
          this.snapshot = {
            ...this.snapshot,
            lastKmUpdateAt: null,
            lastKmVehicleId: null,
          };
          this.writeSavedTrip();
          this.emitUi(true);
        }
      });
    }

    if (this.lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    this.lifecycleBound = true;

    const persistOnExit = () => {
      this.writeSavedTrip();
      if (this.dbDirty && this.tripActive && this.tripDbId) {
        const started = this.tripStartedAtMs || Date.now();
        const avg = computeAverageSpeedKmh(this.accState.distanceM, started, Date.now());
        void updateTripProgress(
          this.tripDbId,
          this.accState.distanceM,
          this.accState.velMaxKmh,
          avg,
          null
        ).catch(() => {});
        this.dbDirty = false;
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        persistOnExit();
      }
    });
    window.addEventListener('pagehide', persistOnExit);
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null || typeof window === 'undefined') return;
    this.heartbeatTimer = window.setInterval(() => {
      const now = Date.now();
      this.writeSavedTrip();

      if (this.tripActive && this.lastMoveAtMs > 0 && now - this.lastMoveAtMs >= AUTO_END_IDLE_MS) {
        void this.finishCurrentTrip(this.lastMoveAtMs);
        return;
      }

      if (this.watching && this.lastReadingMs > 0 && now - this.lastReadingMs >= NO_SIGNAL_TIMEOUT_MS) {
        if (this.snapshot.signalStatus === 'active') {
          this.snapshot = {
            ...this.snapshot,
            signalStatus: 'no_signal',
            currentSpeedKmh: 0,
          };
          this.emitUi(true);
        }
      }

      if (this.dbDirty && this.tripActive && now - this.lastDbFlushMs >= DB_BATCH_INTERVAL_MS) {
        void this.flushTripToDb();
      }
    }, ACC_OFF_SAVE_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private emitUi(immediate = false): void {
    const syncSnapshot = () => {
      const inFlightKm = this.activeVehicleId
        ? this.inFlightKmByVehicle.get(this.activeVehicleId) || 0
        : 0;
      const pendingKmM = Math.max(0, Math.round(this.calibratedBufferM + inFlightKm * 1000));
      this.snapshot = {
        ...this.snapshot,
        enabled: this.enabled,
        providerMode: this.provider.mode,
        tripActive: this.tripActive,
        tripOrigin: this.tripOrigin,
        tripDistanceM: this.accState.distanceM,
        tripStartedAtMs: this.tripStartedAtMs,
        currentSpeedKmh: Math.round(this.currentSpeedKmh * 10) / 10,
        velMaxKmh: Math.round(this.accState.velMaxKmh * 10) / 10,
        calibrationFactor: this.calibrationFactor,
        pendingKmM,
      };
      const out = { ...this.snapshot };
      for (const cb of this.subscribers) {
        try {
          cb(out);
        } catch {
          // Ignore UI subscriber error
        }
      }
      this.lastUiEmitMs = Date.now();
    };

    if (immediate) {
      if (this.uiThrottleTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.uiThrottleTimer);
        this.uiThrottleTimer = null;
      }
      syncSnapshot();
      return;
    }

    const now = Date.now();
    if (now - this.lastUiEmitMs >= UI_THROTTLE_MS) {
      syncSnapshot();
      return;
    }

    if (this.uiThrottleTimer === null && typeof window !== 'undefined') {
      const delay = Math.max(50, UI_THROTTLE_MS - (now - this.lastUiEmitMs));
      this.uiThrottleTimer = window.setTimeout(() => {
        this.uiThrottleTimer = null;
        syncSnapshot();
      }, delay);
    }
  }

  public getSnapshot(): GpsUiSnapshot {
    return { ...this.snapshot };
  }

  public subscribe(cb: GpsSubscriber): () => void {
    this.subscribers.push(cb);
    cb(this.getSnapshot());
    return () => {
      this.subscribers = this.subscribers.filter((fn) => fn !== cb);
    };
  }

  public onKmUpdated(cb: (vehicleId: number, nextKm: number) => void): () => void {
    this.onKmUpdatedCallbacks.push(cb);
    return () => {
      this.onKmUpdatedCallbacks = this.onKmUpdatedCallbacks.filter((fn) => fn !== cb);
    };
  }

  private notifyKmUpdated(vehicleId: number, nextKm: number): void {
    for (const cb of this.onKmUpdatedCallbacks) {
      try {
        cb(vehicleId, nextKm);
      } catch {
        // Ignore
      }
    }
  }

  public async init(activeVehicleId: number | null): Promise<void> {
    this.activeVehicleId = activeVehicleId;
    if (this.initialized) {
      if (this.enabled && !this.watching && activeVehicleId) {
        await this.startWatch();
      }
      return;
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      this.bindLifecycleHandlers();
      const settings = await getSettings();
      this.enabled = settings.gpsEnabled;
      this.calibrationFactor = clampCalibrationFactor(settings.gpsCalibrationFactor);
      this.calibratedBufferM = this.readPendingKmBuffer();
      this.writeEnabledCache(this.enabled);

      this.snapshot = {
        ...this.snapshot,
        enabled: this.enabled,
        calibrationFactor: this.calibrationFactor,
        lastKmUpdateAt: settings.gpsLastKmAt || null,
        lastKmVehicleId: settings.gpsLastKmVehicleId || null,
        signalStatus: this.enabled ? 'searching' : 'off',
      };

      const saved = this.readSavedTrip();
      const decision = evaluateSavedTripOnStartup(saved, Date.now(), this.enabled);

      if (decision.action === 'resume') {
        const t = decision.trip;
        this.activeVehicleId = this.activeVehicleId || t.vehicleId;
        this.tripActive = true;
        this.tripDbId = t.tripDbId;
        this.tripStartedAtMs = t.startedAtMs;
        this.tripInicioIso = t.inicioIso;
        this.tripOrigin = t.origem;
        this.calibratedBufferM = t.calibratedBufferM;
        this.lastMoveAtMs = t.lastMoveAtMs;
        this.accState = {
          distanceM: t.distanciaM,
          remainderM: t.remainderM,
          velMaxKmh: t.velMaxKmh,
          lastPoint: t.lastPoint,
          lastAcceptedTimestamp: t.lastPoint ? t.lastPoint.timestamp : 0,
        };
        this.startHeartbeat();
      } else if (decision.action === 'finalize') {
        const t = decision.trip;
        try {
          if (t.tripDbId && t.tripDbId > 0) {
            const avg = computeAverageSpeedKmh(t.distanciaM, t.startedAtMs, new Date(decision.endIso).getTime());
            await finishTrip(t.tripDbId, decision.endIso, t.distanciaM, t.velMaxKmh, avg);
          } else if (t.distanciaM > 0) {
            const newId = await createTrip(t.vehicleId, t.inicioIso, t.origem);
            const avg = computeAverageSpeedKmh(t.distanciaM, t.startedAtMs, new Date(decision.endIso).getTime());
            await finishTrip(newId, decision.endIso, t.distanciaM, t.velMaxKmh, avg);
          }
          if (decision.kmToAdd > 0) {
            const nextKm = await applyGpsKmIncrement(t.vehicleId, decision.kmToAdd, decision.endIso);
            this.snapshot.lastKmUpdateAt = decision.endIso;
            this.snapshot.lastKmVehicleId = t.vehicleId;
            this.notifyKmUpdated(t.vehicleId, nextKm);
          }
          this.calibratedBufferM = decision.remainingCalibratedM;
        } catch (err) {
          recordBootWarning(`GPS: falha ao finalizar viagem anterior: ${(err as Error)?.message || err}`);
        } finally {
          try {
            localStorage.removeItem(LS_ACTIVE_TRIP_KEY);
            localStorage.setItem(LS_PENDING_KM_BUFFER_KEY, String(Math.round(this.calibratedBufferM * 100) / 100));
          } catch {
            // Ignore
          }
        }
      }

      this.initialized = true;
      this.emitUi(true);

      if (this.enabled && this.activeVehicleId) {
        await this.startWatch();
      }
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  public async setActiveVehicleId(vehicleId: number | null): Promise<void> {
    if (this.activeVehicleId === vehicleId) return;
    if (this.tripActive && this.activeVehicleId !== null && vehicleId !== this.activeVehicleId) {
      await this.finishCurrentTrip(Date.now());
    }
    this.activeVehicleId = vehicleId;
    if (this.enabled && vehicleId && !this.watching) {
      await this.startWatch();
    } else if (!vehicleId && this.watching) {
      await this.stopWatch();
    }
  }

  public async setGpsEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    this.writeEnabledCache(enabled);
    await updateSetting('gpsEnabled', enabled ? '1' : '0');

    if (enabled) {
      this.snapshot = {
        ...this.snapshot,
        enabled: true,
        errorMessage: null,
        signalStatus: 'searching',
      };
      this.emitUi(true);
      await this.startWatch();
    } else {
      if (this.tripActive) {
        await this.finishCurrentTrip(Date.now());
      }
      await this.stopWatch();
      this.snapshot = {
        ...this.snapshot,
        enabled: false,
        signalStatus: 'off',
        currentSpeedKmh: 0,
        errorMessage: null,
      };
      this.emitUi(true);
    }
  }

  public async setCalibrationFactor(factor: number): Promise<number> {
    const safe = clampCalibrationFactor(factor);
    this.calibrationFactor = safe;
    await updateSetting('gpsCalibrationFactor', String(safe));
    this.writeSavedTrip();
    this.emitUi(true);
    return safe;
  }

  public async applyCalibrationFromStretch(
    odometerStartKm: number,
    odometerEndKm: number,
    gpsDistanceKm: number
  ) {
    const result = calculateCalibrationFactor(odometerStartKm, odometerEndKm, gpsDistanceKm);
    if (!result.valid) {
      return result;
    }
    await this.setCalibrationFactor(result.factor);
    return result;
  }

  public async startManualTrip(): Promise<void> {
    if (!this.activeVehicleId) {
      throw new Error('Selecione um veículo antes de iniciar a viagem.');
    }
    if (!this.enabled) {
      await this.setGpsEnabled(true);
    } else if (!this.watching) {
      await this.startWatch();
    }

    if (!this.tripActive) {
      await this.beginTrip('manual', Date.now(), null);
    }
  }

  public async stopManualTrip(): Promise<void> {
    if (this.tripActive) {
      await this.finishCurrentTrip(Date.now());
    }
  }

  private async startWatch(): Promise<void> {
    if (this.watching) return;
    if (!this.activeVehicleId) return;

    this.startHeartbeat();
    const callbacks = {
      onPoint: (point: GpsPoint) => this.handleIncomingPoint(point),
      onStatusError: (permState: GpsUiSnapshot['permissionState'], message: string) => {
        const nextSignal =
          permState === 'denied'
            ? 'denied'
            : permState === 'unavailable'
            ? 'unavailable'
            : 'no_signal';
        this.snapshot = {
          ...this.snapshot,
          permissionState: permState,
          signalStatus: nextSignal,
          errorMessage: permState === 'denied' || permState === 'unavailable' ? message : null,
          currentSpeedKmh: 0,
        };
        recordBootWarning(`GPS (${permState}): ${message}`);
        this.emitUi(true);
      },
    };

    const preferred = createPreferredLocationProvider();
    try {
      this.provider = preferred;
      await this.provider.start(callbacks, {
        enableHighAccuracy: true,
        timeoutMs: 15000,
        distanceFilterM: 5,
      });
      this.watching = true;
    } catch (err) {
      if (preferred.mode === 'native-background') {
        // Silent automatic fallback to web navigator.geolocation without visible error
        recordBootWarning(
          `GPS nativo indisponível, alternando para WebView geolocation: ${(err as Error)?.message || err}`
        );
        try {
          this.provider = new WebLocationProvider();
          await this.provider.start(callbacks, { enableHighAccuracy: true, timeoutMs: 15000 });
          this.watching = true;
        } catch (webErr) {
          recordBootWarning(`GPS Web fallback falhou: ${(webErr as Error)?.message || webErr}`);
          this.watching = false;
        }
      } else {
        recordBootWarning(`GPS não pôde iniciar: ${(err as Error)?.message || err}`);
        this.watching = false;
      }
    }
    this.emitUi(true);
  }

  private async stopWatch(): Promise<void> {
    this.watching = false;
    this.aboveThresholdSinceMs = null;
    this.aboveThresholdAnchorPoint = null;
    this.stopHeartbeat();
    try {
      await this.provider.stop();
    } catch {
      // Ignore
    }
  }

  private async beginTrip(
    origem: 'auto' | 'manual',
    startedAtMs: number,
    anchorPoint: GpsPoint | null
  ): Promise<void> {
    if (!this.activeVehicleId) return;
    const inicioIso = new Date(startedAtMs).toISOString();
    this.tripActive = true;
    this.tripOrigin = origem;
    this.tripStartedAtMs = startedAtMs;
    this.tripInicioIso = inicioIso;
    this.lastMoveAtMs = startedAtMs;
    this.accState = createInitialAccumulatorState(anchorPoint);
    this.dbDirty = true;
    this.aboveThresholdSinceMs = null;
    this.aboveThresholdAnchorPoint = null;

    try {
      this.tripDbId = await createTrip(this.activeVehicleId, inicioIso, origem);
      this.lastDbFlushMs = Date.now();
    } catch (err) {
      this.tripDbId = null;
      recordBootWarning(`GPS: falha ao registrar início de viagem no banco: ${(err as Error)?.message || err}`);
    }

    this.writeSavedTrip();
    this.emitUi(true);
  }

  private async flushTripToDb(): Promise<void> {
    if (!this.tripActive || !this.activeVehicleId || !this.tripInicioIso || !this.tripStartedAtMs) return;
    try {
      if (!this.tripDbId) {
        this.tripDbId = await createTrip(this.activeVehicleId, this.tripInicioIso, this.tripOrigin || 'auto');
      }
      const avg = computeAverageSpeedKmh(this.accState.distanceM, this.tripStartedAtMs, Date.now());
      await updateTripProgress(
        this.tripDbId,
        this.accState.distanceM,
        this.accState.velMaxKmh,
        avg,
        null
      );
      this.dbDirty = false;
      this.lastDbFlushMs = Date.now();
    } catch (err) {
      recordBootWarning(`GPS: falha ao atualizar viagem em lote: ${(err as Error)?.message || err}`);
    }
  }

  private async finishCurrentTrip(endedAtMs: number): Promise<void> {
    if (!this.tripActive || !this.activeVehicleId) return;

    const vehId = this.activeVehicleId;
    const dbId = this.tripDbId;
    const inicioIso = this.tripInicioIso || new Date(endedAtMs).toISOString();
    const startedAtMs = this.tripStartedAtMs || endedAtMs;
    const origem = this.tripOrigin || 'auto';
    const distanceM = this.accState.distanceM;
    const velMaxKmh = this.accState.velMaxKmh;
    const endIso = new Date(Math.max(startedAtMs, endedAtMs)).toISOString();
    const avgKmh = computeAverageSpeedKmh(distanceM, startedAtMs, Math.max(startedAtMs, endedAtMs));

    const { kmToAdd, remainingCalibratedM } = accumulateCalibratedOdometer(
      this.calibratedBufferM,
      0,
      this.calibrationFactor,
      true
    );
    this.calibratedBufferM = remainingCalibratedM;

    this.tripActive = false;
    this.tripDbId = null;
    this.tripStartedAtMs = null;
    this.tripInicioIso = null;
    this.tripOrigin = null;
    this.lastMoveAtMs = 0;
    this.dbDirty = false;
    this.accState = createInitialAccumulatorState(null);
    this.writeSavedTrip();

    try {
      if (dbId && dbId > 0) {
        await finishTrip(dbId, endIso, distanceM, velMaxKmh, avgKmh);
      } else if (distanceM > 0) {
        const createdId = await createTrip(vehId, inicioIso, origem);
        await finishTrip(createdId, endIso, distanceM, velMaxKmh, avgKmh);
      }

      if (kmToAdd > 0) {
        const nextKm = await applyGpsKmIncrement(vehId, kmToAdd, endIso);
        this.snapshot = {
          ...this.snapshot,
          lastKmUpdateAt: endIso,
          lastKmVehicleId: vehId,
        };
        this.notifyKmUpdated(vehId, nextKm);
      }
    } catch (err) {
      recordBootWarning(`GPS: falha ao finalizar viagem no banco: ${(err as Error)?.message || err}`);
    }

    this.emitUi(true);
  }

  private handleIncomingPoint(point: GpsPoint): void {
    const now = Date.now();
    this.lastReadingMs = now;
    clockSync.notifyGpsClockSample(point.timestamp);

    // Basic coordinate/accuracy preview for Diagnostics even if throttled
    const readingValidAccuracy = Number.isFinite(point.accuracy) && point.accuracy >= 0 && point.accuracy <= 30;
    const pointSpeedMps =
      point.speed !== null && point.speed !== undefined && Number.isFinite(point.speed) && point.speed >= 0
        ? point.speed
        : null;

    this.snapshot = {
      ...this.snapshot,
      permissionState: 'granted',
      signalStatus: readingValidAccuracy ? 'active' : 'no_signal',
      errorMessage: null,
      lastReading: {
        lat: point.lat,
        lon: point.lon,
        accuracy: point.accuracy,
        speedMps: pointSpeedMps,
        timestamp: point.timestamp,
      },
    };

    if (!this.enabled || !this.activeVehicleId) {
      this.emitUi(false);
      return;
    }

    const minIntervalMs = this.getMinIntervalMs();

    // If no trip is active yet, evaluate auto-start (> 10 km/h for ~4 seconds)
    if (!this.tripActive) {
      const preCheck = processGpsPoint(this.accState, point, { minIntervalMs });
      if (!preCheck.accepted) {
        this.emitUi(false);
        return;
      }

      this.accState = {
        ...preCheck.state,
        distanceM: 0,
        remainderM: 0,
        velMaxKmh: 0,
      };
      this.currentSpeedKmh = preCheck.effectiveSpeedMps * 3.6;

      if (preCheck.effectiveSpeedMps > AUTO_START_SPEED_MPS) {
        if (this.aboveThresholdSinceMs === null) {
          this.aboveThresholdSinceMs = point.timestamp;
          this.aboveThresholdAnchorPoint = point;
        } else if (point.timestamp - this.aboveThresholdSinceMs >= AUTO_START_HOLD_MS) {
          const anchor = this.aboveThresholdAnchorPoint || point;
          const startTime = this.aboveThresholdSinceMs;
          void this.beginTrip('auto', startTime, anchor).then(() => {
            if (anchor !== point) {
              this.handleTripAcceptedDelta(point);
            }
          });
          return;
        }
      } else {
        this.aboveThresholdSinceMs = null;
        this.aboveThresholdAnchorPoint = null;
      }

      this.emitUi(false);
      return;
    }

    const res = processGpsPoint(this.accState, point, { minIntervalMs });
    if (!res.accepted) {
      if (res.reason === 'stationary_drift' && this.lastMoveAtMs > 0) {
        if (point.timestamp - this.lastMoveAtMs >= AUTO_END_IDLE_MS) {
          void this.finishCurrentTrip(this.lastMoveAtMs);
          return;
        }
      }
      this.emitUi(false);
      return;
    }

    this.applyAcceptedTripResult(res, point.timestamp);
  }

  private handleTripAcceptedDelta(point: GpsPoint): void {
    const res = processGpsPoint(this.accState, point, { minIntervalMs: 0 });
    if (res.accepted) {
      this.applyAcceptedTripResult(res, point.timestamp);
    }
  }

  private applyAcceptedTripResult(
    res: ReturnType<typeof processGpsPoint>,
    pointTimestamp: number
  ): void {
    this.accState = res.state;
    this.currentSpeedKmh = res.effectiveSpeedMps * 3.6;

    if (res.isMoving) {
      this.lastMoveAtMs = pointTimestamp;
    } else if (this.lastMoveAtMs > 0 && pointTimestamp - this.lastMoveAtMs >= AUTO_END_IDLE_MS) {
      void this.finishCurrentTrip(this.lastMoveAtMs);
      return;
    }

    if (res.rawDeltaMeters > 0) {
      this.dbDirty = true;
      const { kmToAdd, remainingCalibratedM } = accumulateCalibratedOdometer(
        this.calibratedBufferM,
        res.rawDeltaMeters,
        this.calibrationFactor,
        false
      );
      this.calibratedBufferM = remainingCalibratedM;

      if (kmToAdd > 0 && this.activeVehicleId) {
        const vehId = this.activeVehicleId;
        const nowIso = new Date().toISOString();
        this.inFlightKmByVehicle.set(vehId, (this.inFlightKmByVehicle.get(vehId) || 0) + kmToAdd);
        void applyGpsKmIncrement(vehId, kmToAdd, nowIso)
          .then((nextKm) => {
            const left = Math.max(0, (this.inFlightKmByVehicle.get(vehId) || 0) - kmToAdd);
            this.inFlightKmByVehicle.set(vehId, left);
            this.snapshot = {
              ...this.snapshot,
              lastKmUpdateAt: nowIso,
              lastKmVehicleId: vehId,
            };
            this.notifyKmUpdated(vehId, nextKm);
            this.emitUi(true);
          })
          .catch((err) => {
            const left = Math.max(0, (this.inFlightKmByVehicle.get(vehId) || 0) - kmToAdd);
            this.inFlightKmByVehicle.set(vehId, left);
            recordBootWarning(`GPS: falha ao somar km no veículo: ${(err as Error)?.message || err}`);
          });
        void this.flushTripToDb();
      }
    }

    if (this.dbDirty && Date.now() - this.lastDbFlushMs >= DB_BATCH_INTERVAL_MS) {
      void this.flushTripToDb();
    }

    this.emitUi(false);
  }

  public async testGpsSignal(): Promise<GpsTestResult> {
    try {
      const point = await this.provider.getSingleFix(12000);
      const now = Date.now();
      const ageSeconds = Math.max(0, Math.round((now - point.timestamp) / 1000));
      const speedKmh =
        point.speed !== null && Number.isFinite(point.speed) && point.speed >= 0
          ? Math.round(point.speed * 3.6 * 10) / 10
          : 0;
      const hasSignal = Number.isFinite(point.accuracy) && point.accuracy <= 30;

      this.snapshot = {
        ...this.snapshot,
        permissionState: 'granted',
        signalStatus: this.enabled ? (hasSignal ? 'active' : 'no_signal') : this.snapshot.signalStatus,
        errorMessage: null,
        lastReading: {
          lat: point.lat,
          lon: point.lon,
          accuracy: point.accuracy,
          speedMps: point.speed,
          timestamp: point.timestamp,
        },
      };
      this.emitUi(true);

      return {
        ok: true,
        lat: point.lat,
        lon: point.lon,
        accuracyM: Math.round(point.accuracy * 10) / 10,
        speedKmh,
        ageSeconds,
        hasSignal,
        message: hasSignal
          ? 'Sinal GPS bom para contagem de km.'
          : 'Sinal fraco (precisão acima de 30 m); mova para área aberta.',
      };
    } catch (err) {
      const errObj = err as Error & { permissionState?: GpsUiSnapshot['permissionState'] };
      const permState = errObj.permissionState || 'unavailable';
      const msg = errObj.message || 'Não foi possível ler o GPS.';
      this.snapshot = {
        ...this.snapshot,
        permissionState: permState,
        signalStatus: permState === 'denied' ? 'denied' : 'no_signal',
        errorMessage: msg,
      };
      recordBootWarning(`Teste GPS (${permState}): ${msg}`);
      this.emitUi(true);
      return {
        ok: false,
        hasSignal: false,
        message: msg,
      };
    }
  }
}

export const gpsTracker = new GpsTrackerService();
