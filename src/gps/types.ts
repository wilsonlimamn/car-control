export type GpsSignalStatus =
  | 'off'
  | 'searching'
  | 'active'
  | 'no_signal'
  | 'denied'
  | 'unavailable';

export type GpsPermissionState =
  | 'unknown'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'timeout';

export type LocationProviderMode = 'web' | 'native-background';

export interface GpsPoint {
  lat: number;
  lon: number;
  accuracy: number;
  speed: number | null;
  timestamp: number;
}

export interface GpsReadingSnapshot {
  lat: number;
  lon: number;
  accuracy: number;
  speedMps: number | null;
  timestamp: number;
}

export interface PersistedActiveTrip {
  tripDbId: number | null;
  vehicleId: number;
  inicioIso: string;
  startedAtMs: number;
  origem: 'auto' | 'manual';
  distanciaM: number;
  remainderM: number;
  calibratedBufferM: number;
  velMaxKmh: number;
  lastPoint: GpsPoint | null;
  lastMoveAtMs: number;
  lastUpdateAtMs: number;
  calibrationFactor: number;
}

export interface GpsUiSnapshot {
  enabled: boolean;
  signalStatus: GpsSignalStatus;
  permissionState: GpsPermissionState;
  providerMode: LocationProviderMode;
  errorMessage: string | null;
  tripActive: boolean;
  tripOrigin: 'auto' | 'manual' | null;
  tripDistanceM: number;
  tripStartedAtMs: number | null;
  currentSpeedKmh: number;
  velMaxKmh: number;
  calibrationFactor: number;
  lastReading: GpsReadingSnapshot | null;
  lastKmUpdateAt: string | null;
  lastKmVehicleId: number | null;
  pendingKmM: number;
}
