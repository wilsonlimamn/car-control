import {
  AppSettings,
  CategoryType,
  MaintenanceRecord,
  Part,
  TripOrigin,
  TripRecord,
  Vehicle,
} from '../types';

export type AppSettingKey =
  | 'theme'
  | 'bgStyle'
  | 'panelStyle'
  | 'stealthAccent'
  | 'autoStealthNight'
  | 'autoStealthStartHour'
  | 'autoStealthEndHour'
  | 'githubRepo'
  | 'gpsEnabled'
  | 'gpsCalibrationFactor'
  | 'gpsLastKmAt'
  | 'gpsLastKmVehicleId'
  | 'autoUpdateEnabled'
  | 'lastUpdateCheckAt'
  | 'lastAppUseAt'
  | 'lastFuelAt'
  | 'lastKmAdjustedAt'
  | 'alertWarningKm'
  | 'alertWarningDays'
  | 'schema_version';

export type StoreEngineName = 'sql.js';
export type StorageBackendType = 'indexeddb' | 'localstorage' | 'none';

export interface PersistenceStatus {
  backend: StorageBackendType;
  lastSavedAtMs: number | null;
  lastError: string | null;
  saving: boolean;
  allFailed: boolean;
  engineDetail: string;
}

export interface BackupValidationSummary {
  dateText: string;
  vehicleKm: number | null;
  vehicleName: string;
  partsCount: number;
  schemaVersion: number;
  summaryText: string;
}

export interface BackupValidationResult {
  valid: boolean;
  error?: string;
  summary?: BackupValidationSummary;
}

export interface DataStore {
  readonly engineName: StoreEngineName;
  init(): Promise<void>;
  getPersistenceStatus(): PersistenceStatus;
  subscribePersistenceStatus(cb: (status: PersistenceStatus) => void): () => void;
  retryPersistNow(): Promise<boolean>;
  getVehicles(): Promise<Vehicle[]>;
  getActiveVehicle(): Promise<Vehicle | null>;
  setActiveVehicle(vehicleId: number): Promise<void>;
  createVehicle(
    name: string,
    plate: string,
    km: number,
    tank: number,
    consumption: number,
    initialFuelLiters?: number
  ): Promise<Vehicle>;
  updateVehicle(
    vehicleId: number,
    name: string,
    plate: string,
    km?: number,
    tankCapacity?: number,
    avgConsumption?: number
  ): Promise<void>;
  updateVehicleKm(vehicleId: number, newKm: number, deductFuel?: boolean): Promise<void>;
  updateFuelLevel(vehicleId: number, fuelLevel: number): Promise<void>;
  addFuel(vehicleId: number, addedLitros: number): Promise<void>;
  updateAvgConsumption(vehicleId: number, avgConsumption: number): Promise<void>;
  getParts(vehicleId: number): Promise<Part[]>;
  renewPart(
    partId: number,
    changeKm: number,
    changeDate: string,
    nextChangeKm: number | null,
    nextChangeDate: string
  ): Promise<void>;
  updatePart(
    partId: number,
    name: string,
    category: CategoryType,
    last_change_km: number,
    last_change_date: string,
    next_change_km: number | null,
    next_change_date: string
  ): Promise<void>;
  createPart(
    vehicleId: number,
    name: string,
    category: CategoryType,
    last_change_km: number,
    last_change_date: string,
    next_change_km: number | null,
    next_change_date: string
  ): Promise<void>;
  deletePart(partId: number): Promise<void>;
  getHistory(vehicleId: number): Promise<MaintenanceRecord[]>;
  getSettings(): Promise<AppSettings>;
  updateSetting(key: AppSettingKey, val: string): Promise<void>;
  createTrip(veiculoId: number, inicio: string, origem: TripOrigin): Promise<number>;
  updateTripProgress(
    tripId: number,
    distanciaM: number,
    velMaxKmh: number,
    velMediaKmh: number,
    fim?: string | null
  ): Promise<void>;
  finishTrip(
    tripId: number,
    fim: string,
    distanciaM: number,
    velMaxKmh: number,
    velMediaKmh: number
  ): Promise<void>;
  getTrips(veiculoId: number, limit?: number): Promise<TripRecord[]>;
  applyGpsKmIncrement(vehicleId: number, kmToAdd: number, updatedAtIso: string): Promise<number>;
  getDbClockAnchorDates(): Promise<string[]>;
  syncClockAndRepairIfNeeded(): Promise<{ repaired: boolean }>;
  loadSampleData(): Promise<Vehicle>;
  resetToDefaults(): Promise<void>;
  exportSqliteBinary(): Promise<Uint8Array>;
  restoreSqliteBinary(bytes: Uint8Array): Promise<boolean>;
  validateBackupBinary(bytes: Uint8Array, overrideDateText?: string): Promise<BackupValidationResult>;
  inspectBackupMetadata(bytes: Uint8Array): Promise<{
    vehicleKm: number | null;
    vehicleName?: string;
    partsCount?: number;
  } | null>;
}
