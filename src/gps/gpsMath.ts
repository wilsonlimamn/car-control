import { GpsPoint, PersistedActiveTrip } from './types';

export const EARTH_RADIUS_M = 6371000;
export const MAX_ACCURACY_M = 30;
export const MAX_SPEED_MPS = 70; // 252 km/h
export const MIN_STATIONARY_DISPLACEMENT_M = 10;
export const STATIONARY_SPEED_MPS = 1;
export const AUTO_START_SPEED_MPS = 10 / 3.6; // ~2.7778 m/s (10 km/h)
export const AUTO_START_HOLD_MS = 4000;
export const AUTO_END_IDLE_MS = 5 * 60 * 1000; // 5 minutos parado
export const MIN_CALIBRATION_FACTOR = 0.95;
export const MAX_CALIBRATION_FACTOR = 1.1;
export const DEFAULT_CALIBRATION_FACTOR = 1.0;

export interface AccumulatorState {
  distanceM: number;
  remainderM: number;
  velMaxKmh: number;
  lastPoint: GpsPoint | null;
  lastAcceptedTimestamp: number;
}

export type DiscardReason =
  | 'invalid_coords'
  | 'stale_timestamp'
  | 'poor_accuracy'
  | 'speed_too_high'
  | 'throttled'
  | 'impossible_jump'
  | 'stationary_drift';

export interface ProcessGpsPointResult {
  accepted: boolean;
  reason?: DiscardReason;
  state: AccumulatorState;
  addedMeters: number;
  rawDeltaMeters: number;
  effectiveSpeedMps: number;
  isMoving: boolean;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  if (lat1 === lat2 && lon1 === lon2) return 0;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

export function clampCalibrationFactor(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) {
    return DEFAULT_CALIBRATION_FACTOR;
  }
  const clamped = Math.min(MAX_CALIBRATION_FACTOR, Math.max(MIN_CALIBRATION_FACTOR, factor));
  return Math.round(clamped * 10000) / 10000;
}

export function calculateCalibrationFactor(
  odometerStartKm: number,
  odometerEndKm: number,
  gpsDistanceKm: number
): {
  valid: boolean;
  factor: number;
  rawFactor?: number;
  clamped?: boolean;
  reason?: string;
} {
  if (!Number.isFinite(odometerStartKm) || !Number.isFinite(odometerEndKm) || odometerEndKm <= odometerStartKm) {
    return {
      valid: false,
      factor: DEFAULT_CALIBRATION_FACTOR,
      reason: 'O odômetro final precisa ser maior que o inicial.',
    };
  }
  if (!Number.isFinite(gpsDistanceKm) || gpsDistanceKm <= 0) {
    return {
      valid: false,
      factor: DEFAULT_CALIBRATION_FACTOR,
      reason: 'A distância medida pelo GPS precisa ser maior que zero.',
    };
  }

  const odometerDeltaKm = odometerEndKm - odometerStartKm;
  const rawFactor = odometerDeltaKm / gpsDistanceKm;
  const clampedFactor = clampCalibrationFactor(rawFactor);

  return {
    valid: true,
    factor: clampedFactor,
    rawFactor: Math.round(rawFactor * 10000) / 10000,
    clamped: Math.abs(clampedFactor - rawFactor) > 0.0001,
  };
}

export function createInitialAccumulatorState(lastPoint: GpsPoint | null = null): AccumulatorState {
  return {
    distanceM: 0,
    remainderM: 0,
    velMaxKmh: 0,
    lastPoint,
    lastAcceptedTimestamp: lastPoint ? lastPoint.timestamp : 0,
  };
}

export function processGpsPoint(
  state: AccumulatorState,
  point: GpsPoint,
  options: { minIntervalMs?: number } = {}
): ProcessGpsPointResult {
  const minIntervalMs = options.minIntervalMs ?? 0;

  if (
    !Number.isFinite(point.lat) ||
    !Number.isFinite(point.lon) ||
    Math.abs(point.lat) > 90 ||
    Math.abs(point.lon) > 180 ||
    !Number.isFinite(point.timestamp) ||
    point.timestamp <= 0
  ) {
    return {
      accepted: false,
      reason: 'invalid_coords',
      state,
      addedMeters: 0,
      rawDeltaMeters: 0,
      effectiveSpeedMps: 0,
      isMoving: false,
    };
  }

  if (state.lastAcceptedTimestamp > 0 && point.timestamp <= state.lastAcceptedTimestamp) {
    return {
      accepted: false,
      reason: 'stale_timestamp',
      state,
      addedMeters: 0,
      rawDeltaMeters: 0,
      effectiveSpeedMps: 0,
      isMoving: false,
    };
  }

  if (!Number.isFinite(point.accuracy) || point.accuracy < 0 || point.accuracy > MAX_ACCURACY_M) {
    return {
      accepted: false,
      reason: 'poor_accuracy',
      state,
      addedMeters: 0,
      rawDeltaMeters: 0,
      effectiveSpeedMps: 0,
      isMoving: false,
    };
  }

  const hasReportedSpeed =
    point.speed !== null && point.speed !== undefined && Number.isFinite(point.speed) && point.speed >= 0;

  if (hasReportedSpeed && (point.speed as number) > MAX_SPEED_MPS) {
    return {
      accepted: false,
      reason: 'speed_too_high',
      state,
      addedMeters: 0,
      rawDeltaMeters: 0,
      effectiveSpeedMps: point.speed as number,
      isMoving: false,
    };
  }

  if (minIntervalMs > 0 && state.lastAcceptedTimestamp > 0) {
    if (point.timestamp - state.lastAcceptedTimestamp < minIntervalMs) {
      return {
        accepted: false,
        reason: 'throttled',
        state,
        addedMeters: 0,
        rawDeltaMeters: 0,
        effectiveSpeedMps: hasReportedSpeed ? (point.speed as number) : 0,
        isMoving: false,
      };
    }
  }

  if (!state.lastPoint) {
    const initialSpeed = hasReportedSpeed ? (point.speed as number) : 0;
    const isMoving = initialSpeed >= STATIONARY_SPEED_MPS;
    return {
      accepted: true,
      state: {
        ...state,
        lastPoint: point,
        lastAcceptedTimestamp: point.timestamp,
        velMaxKmh: Math.max(state.velMaxKmh, initialSpeed * 3.6),
      },
      addedMeters: 0,
      rawDeltaMeters: 0,
      effectiveSpeedMps: initialSpeed,
      isMoving,
    };
  }

  const dtSec = (point.timestamp - state.lastPoint.timestamp) / 1000;
  if (dtSec <= 0) {
    return {
      accepted: false,
      reason: 'stale_timestamp',
      state,
      addedMeters: 0,
      rawDeltaMeters: 0,
      effectiveSpeedMps: 0,
      isMoving: false,
    };
  }

  const rawDeltaMeters = haversineMeters(state.lastPoint.lat, state.lastPoint.lon, point.lat, point.lon);
  const impliedSpeedMps = rawDeltaMeters / dtSec;

  if (impliedSpeedMps > MAX_SPEED_MPS) {
    return {
      accepted: false,
      reason: 'impossible_jump',
      state,
      addedMeters: 0,
      rawDeltaMeters,
      effectiveSpeedMps: impliedSpeedMps,
      isMoving: false,
    };
  }

  const effectiveSpeedMps = hasReportedSpeed ? (point.speed as number) : impliedSpeedMps;
  const minMovingDistM = Math.max(point.accuracy, MIN_STATIONARY_DISPLACEMENT_M);

  if (effectiveSpeedMps < STATIONARY_SPEED_MPS && rawDeltaMeters < minMovingDistM) {
    return {
      accepted: false,
      reason: 'stationary_drift',
      state,
      addedMeters: 0,
      rawDeltaMeters,
      effectiveSpeedMps,
      isMoving: false,
    };
  }

  const totalRaw = state.remainderM + rawDeltaMeters;
  const addedMeters = Math.floor(totalRaw);
  const nextRemainderM = totalRaw - addedMeters;
  const nextDistanceM = state.distanceM + addedMeters;
  const nextVelMaxKmh = Math.max(state.velMaxKmh, effectiveSpeedMps * 3.6);
  const isMoving = effectiveSpeedMps >= STATIONARY_SPEED_MPS || rawDeltaMeters >= minMovingDistM;

  return {
    accepted: true,
    state: {
      distanceM: nextDistanceM,
      remainderM: nextRemainderM,
      velMaxKmh: Math.round(nextVelMaxKmh * 10) / 10,
      lastPoint: point,
      lastAcceptedTimestamp: point.timestamp,
    },
    addedMeters,
    rawDeltaMeters,
    effectiveSpeedMps,
    isMoving,
  };
}

export function accumulateCalibratedOdometer(
  pendingCalibratedM: number,
  rawDeltaMeters: number,
  calibrationFactor: number,
  flushRemainderAtTripEnd = false
): {
  kmToAdd: number;
  remainingCalibratedM: number;
} {
  const safePending = Math.max(0, Number.isFinite(pendingCalibratedM) ? pendingCalibratedM : 0);
  const safeDelta = Math.max(0, Number.isFinite(rawDeltaMeters) ? rawDeltaMeters : 0);
  const factor = clampCalibrationFactor(calibrationFactor);
  const totalCalibratedM = safePending + safeDelta * factor;

  if (flushRemainderAtTripEnd) {
    const kmToAdd = Math.max(0, Math.round(totalCalibratedM / 1000));
    const remainingCalibratedM = kmToAdd > 0 ? Math.max(0, totalCalibratedM - kmToAdd * 1000) : totalCalibratedM;
    return {
      kmToAdd,
      remainingCalibratedM,
    };
  }

  const kmToAdd = Math.max(0, Math.floor(totalCalibratedM / 1000));
  const remainingCalibratedM = totalCalibratedM - kmToAdd * 1000;
  return {
    kmToAdd,
    remainingCalibratedM,
  };
}

export function computeAverageSpeedKmh(
  distanceM: number,
  startedAtMs: number,
  endedAtMs: number
): number {
  const elapsedHours = (endedAtMs - startedAtMs) / 3600000;
  if (elapsedHours <= 0 || distanceM <= 0) return 0;
  return Math.round(((distanceM / 1000) / elapsedHours) * 10) / 10;
}

export type StartupTripDecision =
  | { action: 'none' }
  | { action: 'resume'; trip: PersistedActiveTrip }
  | {
      action: 'finalize';
      trip: PersistedActiveTrip;
      endIso: string;
      kmToAdd: number;
      remainingCalibratedM: number;
    };

export function evaluateSavedTripOnStartup(
  saved: PersistedActiveTrip | null,
  nowMs: number,
  gpsEnabled: boolean,
  maxResumeGapMs = AUTO_END_IDLE_MS
): StartupTripDecision {
  if (!saved || !saved.vehicleId || saved.vehicleId <= 0) {
    return { action: 'none' };
  }

  const lastUpdate = saved.lastUpdateAtMs || saved.startedAtMs || nowMs;
  const gapMs = Math.max(0, nowMs - lastUpdate);

  if (gpsEnabled && gapMs <= maxResumeGapMs) {
    return {
      action: 'resume',
      trip: saved,
    };
  }

  const { kmToAdd, remainingCalibratedM } = accumulateCalibratedOdometer(
    saved.calibratedBufferM,
    0,
    saved.calibrationFactor,
    true
  );

  return {
    action: 'finalize',
    trip: saved,
    endIso: new Date(lastUpdate).toISOString(),
    kmToAdd,
    remainingCalibratedM,
  };
}
