import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { clockSync } from '../utils/clockSync';
import { recordBackupDiagnostic, recordRestoreDiagnostic } from '../utils/diagnostics';
import { idbGet, idbPutStrictJson } from './legacyIndexedDb';
import { base64ToUint8, hasSqliteMagicHeader, uint8ToBase64 } from './schema';
import { DataStore } from './types';

export const BACKUP_FOLDER_RELATIVE_PATH = 'CarControl/backups';
export const BACKUP_FOLDER_DISPLAY_PATH = 'Documents/CarControl/backups';
const LEGACY_DATA_BACKUP_DIR = 'car-control-backups';

export const MAX_INTERNAL_BACKUPS = 10;
export const MAX_FOLDER_BACKUPS = 20;
export const MUTATIONS_PER_AUTO_BACKUP = 20;
const DEBOUNCE_MS = 2000;

const APP_VERSION_STR =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APP_VERSION) ||
  '1.0.0';

const IDB_INTERNAL_BACKUPS_KEY = 'car_control_internal_backups_v2';
const IDB_LEGACY_WEB_BACKUPS_KEY = 'car_control_auto_backups_v1';
const IDB_PRE_MIGRATION_BACKUPS_KEY = 'car_control_pre_migration_backups_v1';

const LS_INTERNAL_BACKUPS_FALLBACK_KEY = 'car_control_internal_backups_ls_v1';
const LS_BACKUP_META_KEY = 'car_control_auto_backup_meta_v1';
const LS_FILE_INSPECT_CACHE_KEY = 'car_control_backup_file_inspect_v1';
const LS_MUTATION_COUNT_KEY = 'car_control_backup_mutation_count_v1';
const LS_LAST_DAILY_BACKUP_DAY_KEY = 'car_control_last_daily_backup_day_v1';
const LS_FIRST_DATA_AT_KEY = 'car_control_first_data_at_v1';
const LS_SKIP_AUTORESTORE_KEY = 'car_control_skip_autorestore';
const LS_FOLDER_PERM_PROMPTED_KEY = 'car_control_fs_perm_prompted_v1';
const LS_RESTORE_SUCCESS_BANNER_KEY = 'car_control_restore_success_banner_v1';

export const PRE_MIGRATION_PREFIX = 'pre-migracao-';
export const PRE_MIGRATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type BackupOrigin = 'folder' | 'internal';
export type BackupReason =
  | 'manual'
  | 'daily'
  | 'changes'
  | 'pre-update'
  | 'pre-restore'
  | 'pre-repair'
  | 'external'
  | 'pre-migration';

export interface AutoBackupEntry {
  id: string;
  fileName: string;
  createdAtMs: number;
  dateText: string;
  dateTimeText: string;
  sizeBytes: number;
  sizeText: string;
  vehicleKm: number | null;
  vehicleName?: string;
  partsCount?: number;
  origin: BackupOrigin;
  reason: BackupReason;
  appVersion?: string;
  filePath?: string;
  kind?: 'auto' | 'pre-migration';
  migrationVersion?: number;
}

export type BackupListEntry = AutoBackupEntry;

interface StoredInternalBackupRecord extends AutoBackupEntry {
  base64: string;
}

export interface BackupFolderStatus {
  available: boolean;
  displayPath: string;
  relativePath: string;
  needsPermission: boolean;
  permissionState: 'granted' | 'prompt' | 'denied' | 'unavailable';
  androidLegacyStorage: boolean;
  permissionExplanation: string | null;
  unavailableMessage: string | null;
}

export interface BackupSnapshotContext {
  vehicleKm?: number | null;
  vehicleName?: string;
  partsCount?: number;
  reason?: BackupReason;
  nowMs?: number;
}

export interface SaveBackupResult {
  entry: AutoBackupEntry | null;
  folderEntry: AutoBackupEntry | null;
  internalEntry: AutoBackupEntry | null;
  savedToFolder: boolean;
  savedToInternal: boolean;
  savedLocationText: string;
  folderError?: string;
}

export type BackupInspectFn = (bytes: Uint8Array) => Promise<{
  vehicleKm: number | null;
  vehicleName?: string;
  partsCount?: number;
} | null>;

interface CachedInspectMeta {
  sizeBytes: number;
  mtimeMs: number;
  vehicleKm: number | null;
  vehicleName?: string;
  partsCount?: number;
}

function getEffectiveNowMs(): number {
  try {
    return clockSync.getEffectiveNowMs();
  } catch {
    return Date.now();
  }
}

export function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const winCap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  }).Capacitor;
  if (typeof winCap?.isNativePlatform === 'function') {
    return Boolean(winCap.isNativePlatform());
  }
  if (typeof Capacitor?.isNativePlatform === 'function') {
    return Boolean(Capacitor.isNativePlatform());
  }
  return false;
}

export function isFilesystemPluginAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const winCap = (window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      isPluginAvailable?: (name: string) => boolean;
    };
  }).Capacitor;

  if (!isNativePlatform()) {
    return false;
  }

  if (typeof winCap?.isPluginAvailable === 'function') {
    return Boolean(winCap.isPluginAvailable('Filesystem'));
  }
  if (typeof Capacitor?.isPluginAvailable === 'function') {
    return Boolean(Capacitor.isPluginAvailable('Filesystem'));
  }
  return typeof Filesystem?.readFile === 'function';
}

export function isAndroid9OrOlder(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const m = ua.match(/Android\s+(\d+)/i);
  if (!m) return false;
  const major = parseInt(m[1], 10);
  return Number.isFinite(major) && major > 0 && major <= 9;
}

export function getAutoBackupLocationLabel(): string {
  return isFilesystemPluginAvailable()
    ? `Salvo em: ${BACKUP_FOLDER_DISPLAY_PATH}`
    : 'Pasta do aparelho indisponível; usando backup interno';
}

export function formatDateDDMMYYYY(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--/--/----';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeBR(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '--/--/----';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatDateDDMMYYYY(ms)} às ${hh}:${min}`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export function makeCarControlBackupFilename(
  ms: number,
  appVersion = APP_VERSION_STR,
  existingNames?: Set<string>
): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const cleanVer = String(appVersion || '1.0.0').replace(/[^0-9A-Za-z._-]/g, '');
  const base = `carcontrol-${yyyy}-${mm}-${dd}_${hh}${min}-v${cleanVer}`;
  const first = `${base}.sqlite`;
  if (!existingNames || !existingNames.has(first)) {
    return first;
  }
  let suffix = 2;
  while (existingNames.has(`${base}-${suffix}.sqlite`)) {
    suffix += 1;
  }
  return `${base}-${suffix}.sqlite`;
}

export function makePreMigrationFilename(
  targetVersion: number,
  ms: number,
  existingNames?: Set<string>
): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const safeVer = Math.max(1, Math.floor(targetVersion));
  const base = `${PRE_MIGRATION_PREFIX}v${safeVer}-${yyyy}-${mm}-${dd}`;
  const first = `${base}.sqlite`;
  if (!existingNames || !existingNames.has(first)) {
    return first;
  }
  let suffix = 2;
  while (existingNames.has(`${base}-${suffix}.sqlite`)) {
    suffix += 1;
  }
  return `${base}-${suffix}.sqlite`;
}

export function parseCarControlFilename(
  name: string
): { createdAtMs: number; appVersion: string } | null {
  const m = name.match(
    /^carcontrol-(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})-v([0-9]+(?:\.[0-9]+)*)(?:-(\d+))?\.sqlite$/i
  );
  if (!m) return null;
  const secOffset = m[7] ? Math.min(59, parseInt(m[7], 10)) : 0;
  const dt = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    secOffset,
    0
  );
  const ms = dt.getTime();
  if (Number.isNaN(ms)) return null;
  return { createdAtMs: ms, appVersion: m[6] };
}

function parseLegacyBackupFilename(name: string): number | null {
  const m = name.match(/^backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-(\d{3}))?\.sqlite$/);
  if (!m) return null;
  const dt = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
    Number(m[7] || 0)
  );
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function parsePreMigrationFilename(
  name: string
): { version: number; createdAtMs: number } | null {
  const m = name.match(/^pre-migracao-v(\d+)-(\d{4})-(\d{2})-(\d{2})(?:-(\d+))?\.sqlite$/);
  if (!m) return null;
  const version = Number(m[1]);
  const dt = new Date(Number(m[2]), Number(m[3]) - 1, Number(m[4]), 12, 0, 0, 0);
  const ms = dt.getTime();
  if (!Number.isFinite(version) || Number.isNaN(ms)) return null;
  return { version, createdAtMs: ms };
}

function normalizeMtimeMs(rawMtime: unknown): number | null {
  if (typeof rawMtime !== 'number' || !Number.isFinite(rawMtime) || rawMtime <= 0) {
    return null;
  }
  return rawMtime < 10_000_000_000 ? rawMtime * 1000 : rawMtime;
}

function readInspectCache(): Record<string, CachedInspectMeta> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LS_FILE_INSPECT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedInspectMeta>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeInspectCacheEntry(fileName: string, meta: CachedInspectMeta): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const all = readInspectCache();
    all[fileName] = meta;
    // Keep cache bounded to last 60 entries
    const keys = Object.keys(all);
    if (keys.length > 60) {
      for (let i = 0; i < keys.length - 60; i++) {
        delete all[keys[i]];
      }
    }
    localStorage.setItem(LS_FILE_INSPECT_CACHE_KEY, JSON.stringify(all));
  } catch {
    // Ignore cache write errors
  }
}

function saveMetaSummary(entries: AutoBackupEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const slim = entries.slice(0, MAX_INTERNAL_BACKUPS).map((e) => ({
      id: e.id,
      fileName: e.fileName,
      createdAtMs: e.createdAtMs,
      dateText: e.dateText,
      dateTimeText: e.dateTimeText,
      sizeBytes: e.sizeBytes,
      sizeText: e.sizeText,
      vehicleKm: e.vehicleKm,
      vehicleName: e.vehicleName,
      partsCount: e.partsCount,
      origin: e.origin,
      reason: e.reason,
      appVersion: e.appVersion,
      filePath: e.filePath,
      kind: e.kind || 'auto',
    }));
    localStorage.setItem(LS_BACKUP_META_KEY, JSON.stringify(slim));
  } catch {
    // Ignore localStorage quota/availability errors
  }
}

export function getCachedLastBackupInfo(): AutoBackupEntry | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LS_BACKUP_META_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as AutoBackupEntry[];
    return Array.isArray(list) && list.length > 0 ? list[0] : null;
  } catch {
    return null;
  }
}

export function markFirstDataSeenAt(nowMs = getEffectiveNowMs()): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!localStorage.getItem(LS_FIRST_DATA_AT_KEY)) {
      localStorage.setItem(LS_FIRST_DATA_AT_KEY, String(nowMs));
    }
  } catch {
    // Ignore
  }
}

export function sanitizeFutureBackupLocalStorage(rawNowMs: number): boolean {
  if (!Number.isFinite(rawNowMs) || new Date(rawNowMs).getFullYear() < 2024) {
    return false;
  }
  if (typeof localStorage === 'undefined') return false;
  let cleaned = false;
  const cutoffMs = rawNowMs + 60_000;
  const todayIso = dateIsoFromMs(rawNowMs);

  try {
    const lastDay = localStorage.getItem(LS_LAST_DAILY_BACKUP_DAY_KEY);
    if (lastDay && /^\d{4}-\d{2}-\d{2}$/.test(lastDay) && lastDay > todayIso) {
      localStorage.removeItem(LS_LAST_DAILY_BACKUP_DAY_KEY);
      cleaned = true;
    }
  } catch {
    // Ignore
  }

  try {
    const rawFirst = localStorage.getItem(LS_FIRST_DATA_AT_KEY);
    if (rawFirst) {
      const firstMs = Number(rawFirst);
      if (Number.isFinite(firstMs) && firstMs > cutoffMs) {
        localStorage.setItem(LS_FIRST_DATA_AT_KEY, String(rawNowMs));
        cleaned = true;
      }
    }
  } catch {
    // Ignore
  }

  return cleaned;
}

export function getBackupAgeDays(nowMs = getEffectiveNowMs()): number | null {
  const cached = getCachedLastBackupInfo();
  if (cached && Number.isFinite(cached.createdAtMs) && cached.createdAtMs > 0) {
    const diffMs = nowMs - cached.createdAtMs;
    if (diffMs <= 0) return 0;
    return Math.floor(diffMs / (24 * 60 * 60 * 1000));
  }
  try {
    if (typeof localStorage === 'undefined') return null;
    const rawFirst = localStorage.getItem(LS_FIRST_DATA_AT_KEY);
    if (!rawFirst) return null;
    const firstMs = Number(rawFirst);
    if (!Number.isFinite(firstMs) || firstMs <= 0) return null;
    const diffMs = nowMs - firstMs;
    if (diffMs <= 0) return 0;
    return Math.floor(diffMs / (24 * 60 * 60 * 1000));
  } catch {
    return null;
  }
}

export function setPendingRestoreSuccessBanner(detail?: string): void {
  try {
    const payload = JSON.stringify({
      atMs: Date.now(),
      text: 'Backup restaurado ✔',
      detail: detail || 'Dados restaurados com segurança.',
    });
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(LS_RESTORE_SUCCESS_BANNER_KEY, payload);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_RESTORE_SUCCESS_BANNER_KEY, payload);
    }
  } catch {
    // Ignore
  }
}

export function consumePendingRestoreSuccessBanner(): { text: string; detail?: string } | null {
  try {
    let raw: string | null = null;
    if (typeof sessionStorage !== 'undefined') {
      raw = sessionStorage.getItem(LS_RESTORE_SUCCESS_BANNER_KEY);
      sessionStorage.removeItem(LS_RESTORE_SUCCESS_BANNER_KEY);
    }
    if (!raw && typeof localStorage !== 'undefined') {
      raw = localStorage.getItem(LS_RESTORE_SUCCESS_BANNER_KEY);
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LS_RESTORE_SUCCESS_BANNER_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { text?: string; detail?: string; atMs?: number };
    if (!parsed || !parsed.text) return null;
    return { text: parsed.text, detail: parsed.detail };
  } catch {
    return null;
  }
}

export function markManualFactoryReset(active: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (active) {
      localStorage.setItem(LS_SKIP_AUTORESTORE_KEY, '1');
    } else {
      localStorage.removeItem(LS_SKIP_AUTORESTORE_KEY);
    }
  } catch {
    // Ignore
  }
}

function isAutoRestoreSuppressed(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(LS_SKIP_AUTORESTORE_KEY) === '1';
  } catch {
    return false;
  }
}

function getErrMsg(err: unknown): string {
  if (!err) return 'Erro desconhecido';
  if (typeof err === 'string') return err;
  const e = err as { message?: string; name?: string };
  if (e.name && e.message) return `${e.name}: ${e.message}`;
  return e.message || String(err);
}

export async function getBackupFolderStatus(): Promise<BackupFolderStatus> {
  if (!isFilesystemPluginAvailable()) {
    return {
      available: false,
      displayPath: BACKUP_FOLDER_DISPLAY_PATH,
      relativePath: BACKUP_FOLDER_RELATIVE_PATH,
      needsPermission: false,
      permissionState: 'unavailable',
      androidLegacyStorage: isAndroid9OrOlder(),
      permissionExplanation: null,
      unavailableMessage: 'Pasta do aparelho indisponível; usando backup interno',
    };
  }

  const androidLegacy = isAndroid9OrOlder();
  let permissionState: 'granted' | 'prompt' | 'denied' = 'granted';
  try {
    if (typeof Filesystem.checkPermissions === 'function') {
      const perm = await Filesystem.checkPermissions();
      const pub = (perm as { publicStorage?: string } | undefined)?.publicStorage;
      if (pub === 'denied') {
        permissionState = 'denied';
      } else if (pub === 'prompt' || pub === 'prompt-with-rationale') {
        permissionState = 'prompt';
      } else if (pub === 'granted') {
        permissionState = 'granted';
      } else if (androidLegacy) {
        permissionState = 'prompt';
      }
    }
  } catch {
    permissionState = androidLegacy ? 'prompt' : 'granted';
  }

  const needsPermission =
    permissionState !== 'granted' && (androidLegacy || permissionState === 'denied' || permissionState === 'prompt');

  return {
    available: true,
    displayPath: BACKUP_FOLDER_DISPLAY_PATH,
    relativePath: BACKUP_FOLDER_RELATIVE_PATH,
    needsPermission,
    permissionState,
    androidLegacyStorage: androidLegacy,
    permissionExplanation: needsPermission
      ? 'No Android 9 ou inferior, o Car Control precisa da permissão de armazenamento para salvar e ler backups em Documents/CarControl/backups.'
      : null,
    unavailableMessage: null,
  };
}

export async function requestBackupFolderPermission(): Promise<{
  granted: boolean;
  message: string;
}> {
  if (!isFilesystemPluginAvailable()) {
    return {
      granted: false,
      message: 'Pasta do aparelho indisponível; usando backup interno.',
    };
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_FOLDER_PERM_PROMPTED_KEY, '1');
    }
  } catch {
    // Ignore
  }

  try {
    if (typeof Filesystem.checkPermissions === 'function') {
      const current = await Filesystem.checkPermissions();
      if ((current as { publicStorage?: string } | undefined)?.publicStorage === 'granted') {
        return { granted: true, message: 'Permissão de armazenamento já concedida.' };
      }
    }
    if (typeof Filesystem.requestPermissions === 'function') {
      const req = await Filesystem.requestPermissions();
      const pub = (req as { publicStorage?: string } | undefined)?.publicStorage;
      if (pub === 'granted') {
        return { granted: true, message: 'Permissão de armazenamento concedida.' };
      }
      return {
        granted: false,
        message:
          'Permissão de armazenamento negada. Libere em Configurações > Apps > Car Control > Permissões ou use o backup interno.',
      };
    }
    return { granted: true, message: 'Acesso à pasta verificado.' };
  } catch (err) {
    return {
      granted: false,
      message: `Não foi possível solicitar permissão de armazenamento: ${getErrMsg(err)}`,
    };
  }
}

async function ensureBackupFolderExists(requestIfFirstTime = false): Promise<void> {
  if (!isFilesystemPluginAvailable()) return;

  if (requestIfFirstTime && isAndroid9OrOlder()) {
    let alreadyPrompted = false;
    try {
      alreadyPrompted = localStorage.getItem(LS_FOLDER_PERM_PROMPTED_KEY) === '1';
    } catch {
      alreadyPrompted = false;
    }
    if (!alreadyPrompted) {
      await requestBackupFolderPermission();
    }
  }

  try {
    await Filesystem.mkdir({
      path: BACKUP_FOLDER_RELATIVE_PATH,
      directory: Directory.Documents,
      recursive: true,
    });
  } catch {
    // Directory may already exist
  }
}

function readInternalLocalStorageFallback(): StoredInternalBackupRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LS_INTERNAL_BACKUPS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredInternalBackupRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeInternalLocalStorageFallback(records: StoredInternalBackupRecord[]): void {
  if (typeof localStorage === 'undefined') return;
  // Save up to MAX_INTERNAL_BACKUPS; if quota is tight, keep newest subset
  let slice = records.slice(0, MAX_INTERNAL_BACKUPS);
  while (slice.length > 0) {
    try {
      localStorage.setItem(LS_INTERNAL_BACKUPS_FALLBACK_KEY, JSON.stringify(slice));
      return;
    } catch {
      slice = slice.slice(0, slice.length - 1);
    }
  }
}

async function readInternalBackupRecords(): Promise<StoredInternalBackupRecord[]> {
  const modern = await idbGet<StoredInternalBackupRecord[]>(IDB_INTERNAL_BACKUPS_KEY);
  const legacy = await idbGet<Array<Partial<StoredInternalBackupRecord>>>(IDB_LEGACY_WEB_BACKUPS_KEY);
  const lsFallback = readInternalLocalStorageFallback();

  const merged: StoredInternalBackupRecord[] = [];
  const seenIds = new Set<string>();

  const pushNormalized = (raw: Partial<StoredInternalBackupRecord>) => {
    if (!raw || !raw.fileName || !raw.base64) return;
    if (raw.fileName.startsWith(PRE_MIGRATION_PREFIX)) return;
    const id = raw.id || `internal:${raw.fileName}`;
    if (seenIds.has(id)) return;
    seenIds.add(id);
    const createdAtMs =
      typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs)
        ? raw.createdAtMs
        : Date.now();
    const sizeBytes =
      typeof raw.sizeBytes === 'number' && raw.sizeBytes > 0
        ? raw.sizeBytes
        : Math.floor((raw.base64.length * 3) / 4);
    merged.push({
      id,
      fileName: raw.fileName,
      createdAtMs,
      dateText: raw.dateText || formatDateDDMMYYYY(createdAtMs),
      dateTimeText: raw.dateTimeText || formatDateTimeBR(createdAtMs),
      sizeBytes,
      sizeText: raw.sizeText || formatByteSize(sizeBytes),
      vehicleKm: typeof raw.vehicleKm === 'number' ? raw.vehicleKm : null,
      vehicleName: raw.vehicleName,
      partsCount: typeof raw.partsCount === 'number' ? raw.partsCount : undefined,
      origin: 'internal',
      reason: raw.reason || 'daily',
      appVersion: raw.appVersion || APP_VERSION_STR,
      kind: 'auto',
      base64: raw.base64,
    });
  };

  if (Array.isArray(modern)) modern.forEach(pushNormalized);
  if (Array.isArray(lsFallback)) lsFallback.forEach(pushNormalized);
  if (Array.isArray(legacy)) legacy.forEach(pushNormalized);

  merged.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return merged.slice(0, MAX_INTERNAL_BACKUPS);
}

async function writeInternalBackupRecords(records: StoredInternalBackupRecord[]): Promise<void> {
  const trimmed = records.slice(0, MAX_INTERNAL_BACKUPS);
  try {
    await idbPutStrictJson(IDB_INTERNAL_BACKUPS_KEY, trimmed);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(LS_INTERNAL_BACKUPS_FALLBACK_KEY);
      }
    } catch {
      // Ignore cleanup
    }
  } catch {
    // IndexedDB unavailable or failed -> fall back to base64 in localStorage
    writeInternalLocalStorageFallback(trimmed);
  }
}

async function readFolderFileBytes(fileName: string, directory = Directory.Documents): Promise<Uint8Array | null> {
  const basePath =
    directory === Directory.Documents ? BACKUP_FOLDER_RELATIVE_PATH : LEGACY_DATA_BACKUP_DIR;
  const readRes = await Filesystem.readFile({
    path: `${basePath}/${fileName}`,
    directory,
  });
  let bytes: Uint8Array | null = null;
  if (typeof readRes.data === 'string') {
    bytes = base64ToUint8(readRes.data);
  } else if (readRes.data instanceof Blob) {
    const buf = await readRes.data.arrayBuffer();
    bytes = new Uint8Array(buf);
  }
  return bytes;
}

export async function listFolderBackups(options?: {
  inspectBackup?: BackupInspectFn;
  requestPermissionIfFirstTime?: boolean;
}): Promise<AutoBackupEntry[]> {
  if (!isFilesystemPluginAvailable()) {
    return [];
  }

  try {
    await ensureBackupFolderExists(Boolean(options?.requestPermissionIfFirstTime));
    const res = await Filesystem.readdir({
      path: BACKUP_FOLDER_RELATIVE_PATH,
      directory: Directory.Documents,
    });

    const inspectCache = readInspectCache();
    const parsed: AutoBackupEntry[] = [];

    for (const f of res.files) {
      const name = typeof f === 'string' ? f : f.name;
      if (!name) continue;
      const lower = name.toLowerCase();
      if (!lower.endsWith('.sqlite') && !lower.endsWith('.db')) continue;
      if (name.startsWith(PRE_MIGRATION_PREFIX)) continue;

      const parsedNew = parseCarControlFilename(name);
      const fromLegacy = parseLegacyBackupFilename(name);
      const fromMtime = typeof f !== 'string' ? normalizeMtimeMs(f.mtime) : null;
      const createdAtMs = parsedNew?.createdAtMs || fromLegacy || fromMtime || Date.now();
      const rawSize = typeof f !== 'string' && typeof f.size === 'number' ? f.size : 0;

      const cached = inspectCache[name];
      let sizeBytes = rawSize || cached?.sizeBytes || 0;
      let vehicleKm: number | null = cached?.vehicleKm ?? null;
      let vehicleName: string | undefined = cached?.vehicleName;
      let partsCount: number | undefined = cached?.partsCount;

      const cacheStale =
        !cached ||
        (rawSize > 0 && cached.sizeBytes !== rawSize) ||
        (fromMtime !== null && cached.mtimeMs !== fromMtime);

      if (cacheStale && options?.inspectBackup) {
        try {
          const bytes = await readFolderFileBytes(name, Directory.Documents);
          if (bytes) {
            sizeBytes = bytes.byteLength;
            const info = await options.inspectBackup(bytes);
            if (info) {
              vehicleKm = info.vehicleKm;
              vehicleName = info.vehicleName;
              partsCount = info.partsCount;
            }
            writeInspectCacheEntry(name, {
              sizeBytes,
              mtimeMs: fromMtime || createdAtMs,
              vehicleKm,
              vehicleName,
              partsCount,
            });
          }
        } catch {
          // Ignore single unreadable file while scanning folder
        }
      }

      parsed.push({
        id: `folder:${name}`,
        fileName: name,
        createdAtMs,
        dateText: formatDateDDMMYYYY(createdAtMs),
        dateTimeText: formatDateTimeBR(createdAtMs),
        sizeBytes,
        sizeText: sizeBytes > 0 ? formatByteSize(sizeBytes) : '—',
        vehicleKm,
        vehicleName,
        partsCount,
        origin: 'folder',
        reason: parsedNew || fromLegacy ? 'manual' : 'external',
        appVersion: parsedNew?.appVersion,
        filePath: `${BACKUP_FOLDER_DISPLAY_PATH}/${name}`,
        kind: 'auto',
      });
    }

    parsed.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return parsed;
  } catch (err) {
    console.warn('Falha ao ler pasta Documents/CarControl/backups:', err);
    return [];
  }
}

async function listLegacyDataPreMigrationBackups(): Promise<AutoBackupEntry[]> {
  if (!isFilesystemPluginAvailable()) return [];
  const results: AutoBackupEntry[] = [];
  const targets: Array<{ dir: Directory; path: string }> = [
    { dir: Directory.Documents, path: BACKUP_FOLDER_RELATIVE_PATH },
    { dir: Directory.Data, path: LEGACY_DATA_BACKUP_DIR },
  ];

  for (const t of targets) {
    try {
      const res = await Filesystem.readdir({
        path: t.path,
        directory: t.dir,
      });
      for (const f of res.files) {
        const name = typeof f === 'string' ? f : f.name;
        if (!name || !name.startsWith(PRE_MIGRATION_PREFIX) || !name.endsWith('.sqlite')) continue;
        if (results.some((r) => r.fileName === name)) continue;
        const fromName = parsePreMigrationFilename(name);
        const fromMtime = typeof f !== 'string' ? normalizeMtimeMs(f.mtime) : null;
        const rawSize = typeof f !== 'string' && typeof f.size === 'number' ? f.size : 0;
        const createdAtMs = fromMtime || fromName?.createdAtMs || Date.now();
        results.push({
          id: name,
          fileName: name,
          createdAtMs,
          dateText: formatDateDDMMYYYY(createdAtMs),
          dateTimeText: formatDateTimeBR(createdAtMs),
          sizeBytes: rawSize,
          sizeText: rawSize > 0 ? formatByteSize(rawSize) : '—',
          vehicleKm: null,
          origin: 'folder',
          reason: 'pre-migration',
          kind: 'pre-migration',
          migrationVersion: fromName?.version,
          filePath: t.dir === Directory.Documents ? `${BACKUP_FOLDER_DISPLAY_PATH}/${name}` : `${t.path}/${name}`,
        });
      }
    } catch {
      // Directory may not exist yet
    }
  }

  results.sort((a, b) => b.createdAtMs - a.createdAtMs);
  return results;
}

async function listWebPreMigrationBackups(): Promise<StoredInternalBackupRecord[]> {
  const saved = await idbGet<StoredInternalBackupRecord[]>(IDB_PRE_MIGRATION_BACKUPS_KEY);
  if (!Array.isArray(saved)) return [];
  return [...saved]
    .map((item) => ({
      ...item,
      origin: 'internal' as const,
      reason: 'pre-migration' as const,
      sizeBytes: item.sizeBytes || (item.base64 ? Math.floor((item.base64.length * 3) / 4) : 0),
      sizeText: item.sizeText || formatByteSize(item.sizeBytes || 0),
      vehicleKm: typeof item.vehicleKm === 'number' ? item.vehicleKm : null,
      kind: 'pre-migration' as const,
    }))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export function isPreMigrationBackupExpired(createdAtMs: number, nowMs = Date.now()): boolean {
  return nowMs - createdAtMs > PRE_MIGRATION_MAX_AGE_MS;
}

export async function pruneExpiredPreMigrationBackups(nowMs = Date.now()): Promise<number> {
  let removed = 0;

  if (isFilesystemPluginAvailable()) {
    try {
      const nativeEntries = await listLegacyDataPreMigrationBackups();
      for (const entry of nativeEntries) {
        if (isPreMigrationBackupExpired(entry.createdAtMs, nowMs)) {
          for (const target of [
            { dir: Directory.Documents, path: `${BACKUP_FOLDER_RELATIVE_PATH}/${entry.fileName}` },
            { dir: Directory.Data, path: `${LEGACY_DATA_BACKUP_DIR}/${entry.fileName}` },
          ]) {
            try {
              await Filesystem.deleteFile({ path: target.path, directory: target.dir });
              removed += 1;
            } catch {
              // Ignore if absent
            }
          }
        }
      }
    } catch {
      // Ignore cleanup error
    }
  }

  try {
    const webEntries = await listWebPreMigrationBackups();
    if (webEntries.length > 0) {
      const kept = webEntries.filter((e) => !isPreMigrationBackupExpired(e.createdAtMs, nowMs));
      if (kept.length !== webEntries.length) {
        removed += webEntries.length - kept.length;
        await idbPutStrictJson(IDB_PRE_MIGRATION_BACKUPS_KEY, kept).catch(() => {});
      }
    }
  } catch {
    // Ignore IDB errors
  }

  return removed;
}

export async function listUnifiedBackups(options?: {
  inspectBackup?: BackupInspectFn;
  requestPermissionIfFirstTime?: boolean;
}): Promise<AutoBackupEntry[]> {
  const [folderList, internalRecords] = await Promise.all([
    listFolderBackups(options),
    readInternalBackupRecords(),
  ]);

  const internalEntries: AutoBackupEntry[] = internalRecords.map((rec) => {
    const { base64: _b64, ...rest } = rec;
    void _b64;
    return {
      ...rest,
      origin: 'internal',
    };
  });

  const combined = [...folderList, ...internalEntries].sort((a, b) => {
    if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
    if (a.origin !== b.origin) return a.origin === 'folder' ? -1 : 1;
    return a.fileName.localeCompare(b.fileName);
  });

  if (combined.length > 0) {
    saveMetaSummary(combined);
  }
  return combined;
}

export async function listAutoBackups(): Promise<AutoBackupEntry[]> {
  return listUnifiedBackups();
}

export async function listPreMigrationBackups(nowMs = Date.now()): Promise<AutoBackupEntry[]> {
  await pruneExpiredPreMigrationBackups(nowMs);
  let list: AutoBackupEntry[] = isFilesystemPluginAvailable()
    ? await listLegacyDataPreMigrationBackups()
    : await listWebPreMigrationBackups();
  if (isFilesystemPluginAvailable() && list.length === 0) {
    list = await listWebPreMigrationBackups();
  }
  return list
    .filter((item) => !isPreMigrationBackupExpired(item.createdAtMs, nowMs))
    .map((item) => {
      const parsed = parsePreMigrationFilename(item.fileName);
      return {
        ...item,
        id: item.id,
        fileName: item.fileName,
        createdAtMs: item.createdAtMs,
        dateText: item.dateText,
        dateTimeText: item.dateTimeText,
        sizeBytes: item.sizeBytes || 0,
        sizeText: item.sizeText || formatByteSize(item.sizeBytes || 0),
        vehicleKm: typeof item.vehicleKm === 'number' ? item.vehicleKm : null,
        origin: item.origin || (isFilesystemPluginAvailable() ? 'folder' : 'internal'),
        reason: 'pre-migration' as const,
        kind: 'pre-migration' as const,
        migrationVersion: item.migrationVersion ?? parsed?.version,
      };
    });
}

async function rotateFolderBackups(): Promise<void> {
  if (!isFilesystemPluginAvailable()) return;
  try {
    const allFolder = await listFolderBackups();
    // Rotate only app-generated regular backup files beyond MAX_FOLDER_BACKUPS (keep manual non-carcontrol files untouched)
    const appGenerated = allFolder.filter(
      (b) => b.fileName.startsWith('carcontrol-') || b.fileName.startsWith('backup-')
    );
    const toDelete = appGenerated.slice(MAX_FOLDER_BACKUPS);
    for (const old of toDelete) {
      try {
        await Filesystem.deleteFile({
          path: `${BACKUP_FOLDER_RELATIVE_PATH}/${old.fileName}`,
          directory: Directory.Documents,
        });
      } catch {
        // Ignore cleanup failure
      }
    }
  } catch {
    // Ignore rotation error
  }
}

export async function saveManualOrAutoBackup(
  bytes: Uint8Array,
  context: BackupSnapshotContext = {}
): Promise<SaveBackupResult> {
  if (!bytes || !hasSqliteMagicHeader(bytes)) {
    recordBackupDiagnostic({
      atIso: new Date().toISOString(),
      status: 'error',
      stage: 'validate_export',
      error: 'Banco SQLite inválido para backup',
    });
    return {
      entry: null,
      folderEntry: null,
      internalEntry: null,
      savedToFolder: false,
      savedToInternal: false,
      savedLocationText: '',
      folderError: 'Dados SQLite inválidos',
    };
  }

  const nowMs = context.nowMs ?? getEffectiveNowMs();
  const reason: BackupReason = context.reason || 'manual';
  const sizeBytes = bytes.byteLength;
  const sizeText = formatByteSize(sizeBytes);
  const b64 = uint8ToBase64(bytes);

  const existingInternal = await readInternalBackupRecords();
  const existingNames = new Set<string>(existingInternal.map((r) => r.fileName));

  const fsAvailable = isFilesystemPluginAvailable();
  if (fsAvailable) {
    try {
      const folderExisting = await listFolderBackups({ requestPermissionIfFirstTime: reason === 'manual' });
      folderExisting.forEach((f) => existingNames.add(f.fileName));
    } catch {
      // Ignore folder pre-list failure
    }
  }

  const fileName = makeCarControlBackupFilename(nowMs, APP_VERSION_STR, existingNames);
  const dateText = formatDateDDMMYYYY(nowMs);
  const dateTimeText = formatDateTimeBR(nowMs);
  const vehicleKm = typeof context.vehicleKm === 'number' ? context.vehicleKm : null;

  const baseMeta = {
    fileName,
    createdAtMs: nowMs,
    dateText,
    dateTimeText,
    sizeBytes,
    sizeText,
    vehicleKm,
    vehicleName: context.vehicleName,
    partsCount: context.partsCount,
    reason,
    appVersion: APP_VERSION_STR,
    kind: 'auto' as const,
  };

  let internalEntry: AutoBackupEntry | null = null;
  let savedToInternal = false;
  let internalError: string | undefined;

  try {
    const internalRec: StoredInternalBackupRecord = {
      ...baseMeta,
      id: `internal:${fileName}`,
      origin: 'internal',
      base64: b64,
    };
    const nextInternal = [internalRec, ...existingInternal].slice(0, MAX_INTERNAL_BACKUPS);
    await writeInternalBackupRecords(nextInternal);
    const { base64: _drop, ...cleanMeta } = internalRec;
    void _drop;
    internalEntry = cleanMeta;
    savedToInternal = true;
  } catch (err) {
    internalError = getErrMsg(err);
  }

  let folderEntry: AutoBackupEntry | null = null;
  let savedToFolder = false;
  let folderError: string | undefined;

  if (fsAvailable) {
    try {
      await ensureBackupFolderExists(reason === 'manual');
      const relativeFile = `${BACKUP_FOLDER_RELATIVE_PATH}/${fileName}`;
      await Filesystem.writeFile({
        path: relativeFile,
        data: b64,
        directory: Directory.Documents,
      });

      writeInspectCacheEntry(fileName, {
        sizeBytes,
        mtimeMs: nowMs,
        vehicleKm,
        vehicleName: context.vehicleName,
        partsCount: context.partsCount,
      });

      folderEntry = {
        ...baseMeta,
        id: `folder:${fileName}`,
        origin: 'folder',
        filePath: `${BACKUP_FOLDER_DISPLAY_PATH}/${fileName}`,
      };
      savedToFolder = true;
      await rotateFolderBackups();
    } catch (err) {
      folderError = getErrMsg(err);
      console.warn('Falha ao gravar backup em Documents/CarControl/backups:', folderError);
    }
  }

  const primaryEntry = folderEntry || internalEntry;
  if (primaryEntry) {
    const summaryEntries = [primaryEntry];
    if (folderEntry && internalEntry) summaryEntries.push(internalEntry);
    saveMetaSummary(summaryEntries);
    markManualFactoryReset(false);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_LAST_DAILY_BACKUP_DAY_KEY, dateIsoFromMs(nowMs));
      }
    } catch {
      // Ignore
    }
  }

  const savedLocationText = savedToFolder
    ? `${BACKUP_FOLDER_DISPLAY_PATH}/${fileName}`
    : savedToInternal
    ? `Armazenamento interno do app (${fileName})`
    : '';

  if (savedToFolder || savedToInternal) {
    recordBackupDiagnostic({
      atIso: new Date().toISOString(),
      status: 'ok',
      stage: reason,
      detail: savedToFolder
        ? `Salvo na pasta e interno (${fileName}, ${sizeText})`
        : `Salvo no backup interno (${fileName}, ${sizeText})${folderError ? ` — pasta falhou: ${folderError}` : ''}`,
    });
  } else {
    recordBackupDiagnostic({
      atIso: new Date().toISOString(),
      status: 'error',
      stage: reason,
      error: folderError || internalError || 'Falha ao gravar backup',
    });
  }

  return {
    entry: primaryEntry,
    folderEntry,
    internalEntry,
    savedToFolder,
    savedToInternal,
    savedLocationText,
    folderError,
  };
}

function dateIsoFromMs(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export async function saveBinaryAutoBackup(
  bytes: Uint8Array,
  context: BackupSnapshotContext = {}
): Promise<AutoBackupEntry | null> {
  const res = await saveManualOrAutoBackup(bytes, {
    reason: 'daily',
    ...context,
  });
  return res.entry;
}

export async function savePreMigrationBackup(
  bytes: Uint8Array,
  targetVersion: number,
  nowMs = Date.now()
): Promise<AutoBackupEntry | null> {
  if (!bytes || !hasSqliteMagicHeader(bytes)) {
    return null;
  }

  await pruneExpiredPreMigrationBackups(nowMs);

  const existingNames = new Set<string>();
  if (isFilesystemPluginAvailable()) {
    for (const item of await listLegacyDataPreMigrationBackups()) {
      existingNames.add(item.fileName);
    }
  }
  for (const item of await listWebPreMigrationBackups()) {
    existingNames.add(item.fileName);
  }

  const fileName = makePreMigrationFilename(targetVersion, nowMs, existingNames);
  const sizeBytes = bytes.byteLength;
  const entry: AutoBackupEntry = {
    id: fileName,
    fileName,
    createdAtMs: nowMs,
    dateText: formatDateDDMMYYYY(nowMs),
    dateTimeText: formatDateTimeBR(nowMs),
    sizeBytes,
    sizeText: formatByteSize(sizeBytes),
    vehicleKm: null,
    origin: isFilesystemPluginAvailable() ? 'folder' : 'internal',
    reason: 'pre-migration',
    kind: 'pre-migration',
    migrationVersion: targetVersion,
  };

  const b64 = uint8ToBase64(bytes);
  let wroteFolder = false;

  if (isFilesystemPluginAvailable()) {
    try {
      await ensureBackupFolderExists(false);
      await Filesystem.writeFile({
        path: `${BACKUP_FOLDER_RELATIVE_PATH}/${fileName}`,
        data: b64,
        directory: Directory.Documents,
      });
      wroteFolder = true;
    } catch (fsErr) {
      console.warn('Falha ao gravar backup pré-migração em pasta, tentando IndexedDB:', fsErr);
    }
  }

  if (!wroteFolder) {
    const existing = await listWebPreMigrationBackups();
    const next: StoredInternalBackupRecord[] = [{ ...entry, origin: 'internal', base64: b64 }, ...existing];
    await idbPutStrictJson(IDB_PRE_MIGRATION_BACKUPS_KEY, next).catch(() => {});
  }

  markManualFactoryReset(false);
  return entry;
}

export async function deletePreMigrationBackup(backupId: string): Promise<boolean> {
  let deleted = false;

  if (isFilesystemPluginAvailable()) {
    try {
      const nativeEntries = await listLegacyDataPreMigrationBackups();
      const target = nativeEntries.find((e) => e.id === backupId || e.fileName === backupId);
      if (target) {
        for (const loc of [
          { dir: Directory.Documents, path: `${BACKUP_FOLDER_RELATIVE_PATH}/${target.fileName}` },
          { dir: Directory.Data, path: `${LEGACY_DATA_BACKUP_DIR}/${target.fileName}` },
        ]) {
          try {
            await Filesystem.deleteFile({ path: loc.path, directory: loc.dir });
            deleted = true;
          } catch {
            // Ignore absent
          }
        }
      }
    } catch {
      // Ignore native delete error
    }
  }

  try {
    const webEntries = await listWebPreMigrationBackups();
    const next = webEntries.filter((e) => e.id !== backupId && e.fileName !== backupId);
    if (next.length !== webEntries.length) {
      await idbPutStrictJson(IDB_PRE_MIGRATION_BACKUPS_KEY, next).catch(() => {});
      deleted = true;
    }
  } catch {
    // Ignore IDB delete error
  }

  return deleted;
}

async function gatherSnapshotContext(store: DataStore): Promise<BackupSnapshotContext> {
  try {
    const active = await store.getActiveVehicle();
    if (!active) {
      return { vehicleKm: null };
    }
    const parts = await store.getParts(active.id);
    return {
      vehicleKm: active.current_km,
      vehicleName: active.name,
      partsCount: parts.length,
    };
  } catch {
    return { vehicleKm: null };
  }
}

async function writeAutoBackupSnapshot(
  store: DataStore,
  reason: BackupReason = 'daily',
  nowMs?: number
): Promise<SaveBackupResult | null> {
  const vehicles = await store.getVehicles();
  if (vehicles.length === 0) {
    return null;
  }

  markFirstDataSeenAt(nowMs);

  let bytes: Uint8Array | null = await store.exportSqliteBinary();
  if (!bytes || !hasSqliteMagicHeader(bytes)) {
    bytes = null;
    return null;
  }

  try {
    const ctx = await gatherSnapshotContext(store);
    return await saveManualOrAutoBackup(bytes, { ...ctx, reason, nowMs });
  } finally {
    bytes = null;
  }
}

export async function maybeRunDailyAutoBackup(
  store: DataStore,
  nowMs = getEffectiveNowMs()
): Promise<AutoBackupEntry | null> {
  try {
    const vehicles = await store.getVehicles();
    if (vehicles.length === 0) return null;
    markFirstDataSeenAt(nowMs);

    const todayStr = dateIsoFromMs(nowMs);
    let lastDay = '';
    try {
      lastDay = localStorage.getItem(LS_LAST_DAILY_BACKUP_DAY_KEY) || '';
    } catch {
      lastDay = '';
    }

    if (lastDay === todayStr) {
      return null;
    }

    const res = await writeAutoBackupSnapshot(store, 'daily', nowMs);
    return res?.entry || null;
  } catch {
    return null;
  }
}

let debounceTimer: number | null = null;
let backupChain: Promise<void> = Promise.resolve();

function incrementMutationCounter(): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const prev = parseInt(localStorage.getItem(LS_MUTATION_COUNT_KEY) || '0', 10) || 0;
    const next = prev + 1;
    localStorage.setItem(LS_MUTATION_COUNT_KEY, String(next));
    return next;
  } catch {
    return 0;
  }
}

function resetMutationCounter(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LS_MUTATION_COUNT_KEY, '0');
  } catch {
    // Ignore
  }
}

export function scheduleAutoBackup(store: DataStore): void {
  if (typeof window === 'undefined') return;
  const count = incrementMutationCounter();
  if (count < MUTATIONS_PER_AUTO_BACKUP) {
    return;
  }

  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
  }

  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    backupChain = backupChain
      .then(async () => {
        const res = await writeAutoBackupSnapshot(store, 'changes');
        if (res && (res.savedToFolder || res.savedToInternal)) {
          resetMutationCounter();
        }
      })
      .catch((err) => {
        console.warn('Falha no backup automático:', err);
      });
  }, DEBOUNCE_MS);
}

export async function runImmediateAutoBackup(
  store: DataStore,
  reason: BackupReason = 'manual'
): Promise<SaveBackupResult | null> {
  if (typeof window !== 'undefined' && debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const res = await writeAutoBackupSnapshot(store, reason);
  if (res && (res.savedToFolder || res.savedToInternal)) {
    resetMutationCounter();
  }
  return res;
}

export async function readUnifiedBackupBytes(
  entryOrId?: AutoBackupEntry | string
): Promise<{ entry: AutoBackupEntry; bytes: Uint8Array } | null> {
  const id = typeof entryOrId === 'string' ? entryOrId : entryOrId?.id;
  const requestedOrigin = typeof entryOrId === 'object' ? entryOrId.origin : undefined;
  const isPreMigId = Boolean(id && id.startsWith(PRE_MIGRATION_PREFIX));

  if (isPreMigId && id) {
    if (isFilesystemPluginAvailable()) {
      const preList = await listLegacyDataPreMigrationBackups();
      const target = preList.find((e) => e.id === id || e.fileName === id);
      if (target) {
        for (const dir of [Directory.Documents, Directory.Data]) {
          try {
            const bytes = await readFolderFileBytes(target.fileName, dir);
            if (bytes && hasSqliteMagicHeader(bytes)) {
              return { entry: target, bytes };
            }
          } catch {
            // Try next location
          }
        }
      }
    }
    const preWebList = await listWebPreMigrationBackups();
    const target = preWebList.find((e) => e.id === id || e.fileName === id);
    if (target && target.base64) {
      const bytes = base64ToUint8(target.base64);
      if (hasSqliteMagicHeader(bytes)) {
        const { base64: _b64, ...clean } = target;
        void _b64;
        return { entry: clean, bytes };
      }
    }
    return null;
  }

  // Try folder when requested or default folder-first
  if (requestedOrigin !== 'internal' && isFilesystemPluginAvailable()) {
    const folderList = await listFolderBackups();
    const target = id
      ? folderList.find((e) => e.id === id || e.fileName === id)
      : folderList[0];
    if (target) {
      try {
        const bytes = await readFolderFileBytes(target.fileName, Directory.Documents);
        if (bytes) {
          return { entry: target, bytes };
        }
      } catch {
        // Fall through to internal if folder read fails
      }
    }
  }

  if (requestedOrigin !== 'folder') {
    const internalList = await readInternalBackupRecords();
    const target = id
      ? internalList.find((e) => e.id === id || e.fileName === id)
      : internalList[0];
    if (target && target.base64) {
      const bytes = base64ToUint8(target.base64);
      const { base64: _b64, ...clean } = target;
      void _b64;
      return { entry: clean, bytes };
    }
  }

  return null;
}

export async function readAutoBackupBytes(
  entryId?: string
): Promise<{ entry: AutoBackupEntry; bytes: Uint8Array } | null> {
  return readUnifiedBackupBytes(entryId);
}

export async function restoreFromAutoBackup(
  store: DataStore,
  backupId?: string
): Promise<{ restored: boolean; entry?: AutoBackupEntry; error?: string }> {
  const regularList = await listUnifiedBackups();
  const preMigList = await listPreMigrationBackups();
  const allCombined = [...regularList, ...preMigList];

  const candidates = backupId
    ? allCombined.filter((b) => b.id === backupId || b.fileName === backupId)
    : allCombined;

  let lastError: string | undefined;
  for (const candidate of candidates) {
    try {
      const payload = await readUnifiedBackupBytes(candidate);
      if (!payload) continue;
      await store.restoreSqliteBinary(payload.bytes);
      markManualFactoryReset(false);
      recordRestoreDiagnostic({
        atIso: new Date().toISOString(),
        status: 'ok',
        stage: 'auto-restore',
        detail: `Restaurado de ${candidate.fileName}`,
      });
      return { restored: true, entry: payload.entry };
    } catch (err) {
      lastError = getErrMsg(err);
    }
  }

  return { restored: false, error: lastError };
}

export async function tryAutoRestoreIfEmpty(
  store: DataStore
): Promise<{ restored: boolean; dateText?: string }> {
  try {
    if (isAutoRestoreSuppressed()) {
      return { restored: false };
    }

    const vehicles = await store.getVehicles();
    if (vehicles.length > 0) {
      return { restored: false };
    }

    const result = await restoreFromAutoBackup(store);
    if (result.restored && result.entry) {
      return {
        restored: true,
        dateText: result.entry.dateText,
      };
    }
  } catch (err) {
    console.warn('Auto-restauração não aplicada:', err);
  }

  return { restored: false };
}

export async function saveCsvReportToBackupFolder(
  fileName: string,
  csvContent: string
): Promise<{ saved: boolean; path?: string; error?: string }> {
  if (!isFilesystemPluginAvailable()) {
    return { saved: false };
  }
  try {
    await ensureBackupFolderExists(true);
    const relPath = `${BACKUP_FOLDER_RELATIVE_PATH}/${fileName}`;
    await Filesystem.writeFile({
      path: relPath,
      data: csvContent,
      directory: Directory.Documents,
      encoding: Encoding.UTF8,
    });
    return {
      saved: true,
      path: `${BACKUP_FOLDER_DISPLAY_PATH}/${fileName}`,
    };
  } catch (err) {
    return {
      saved: false,
      error: getErrMsg(err),
    };
  }
}

export { recordBackupDiagnostic, recordRestoreDiagnostic };
export type { Encoding };
