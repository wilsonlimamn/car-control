import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { base64ToUint8, hasSqliteMagicHeader, uint8ToBase64 } from './schema';
import { idbGet, idbPut } from './legacyIndexedDb';
import { DataStore } from './types';

const BACKUP_DIR = 'car-control-backups';
const MAX_BACKUPS = 3;
const DEBOUNCE_MS = 2000;
const IDB_WEB_BACKUPS_KEY = 'car_control_auto_backups_v1';
const IDB_PRE_MIGRATION_BACKUPS_KEY = 'car_control_pre_migration_backups_v1';
const LS_BACKUP_META_KEY = 'car_control_auto_backup_meta_v1';
const LS_SKIP_AUTORESTORE_KEY = 'car_control_skip_autorestore';

export const PRE_MIGRATION_PREFIX = 'pre-migracao-';
export const PRE_MIGRATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface AutoBackupEntry {
  id: string;
  fileName: string;
  createdAtMs: number;
  dateText: string;
  dateTimeText: string;
  kind?: 'auto' | 'pre-migration';
  migrationVersion?: number;
}

interface WebBackupRecord extends AutoBackupEntry {
  base64: string;
}

function isNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function getAutoBackupLocationLabel(): string {
  return isNativePlatform()
    ? `Arquivos internos do app (${BACKUP_DIR}/ via Filesystem)`
    : 'IndexedDB local deste navegador';
}

export function formatDateDDMMYYYY(ms: number): string {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeBR(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatDateDDMMYYYY(ms)} às ${hh}:${min}`;
}

function makeBackupFilename(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const mmm = String(d.getMilliseconds()).padStart(3, '0');
  return `backup-${yyyy}${mm}${dd}-${hh}${min}${ss}-${mmm}.sqlite`;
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

function parseTimestampFromFilename(name: string): number | null {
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

function saveMetaSummary(entries: AutoBackupEntry[]): void {
  try {
    const slim = entries.slice(0, MAX_BACKUPS).map((e) => ({
      id: e.id,
      fileName: e.fileName,
      createdAtMs: e.createdAtMs,
      dateText: e.dateText,
      dateTimeText: e.dateTimeText,
      kind: 'auto' as const,
    }));
    localStorage.setItem(LS_BACKUP_META_KEY, JSON.stringify(slim));
  } catch {
    // Ignore localStorage quota/availability errors
  }
}

export function getCachedLastBackupInfo(): AutoBackupEntry | null {
  try {
    const raw = localStorage.getItem(LS_BACKUP_META_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as AutoBackupEntry[];
    return Array.isArray(list) && list.length > 0 ? list[0] : null;
  } catch {
    return null;
  }
}

export function markManualFactoryReset(active: boolean): void {
  try {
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
    return localStorage.getItem(LS_SKIP_AUTORESTORE_KEY) === '1';
  } catch {
    return false;
  }
}

async function ensureNativeBackupDir(): Promise<void> {
  try {
    await Filesystem.mkdir({
      path: BACKUP_DIR,
      directory: Directory.Data,
      recursive: true,
    });
  } catch {
    // Directory may already exist
  }
}

async function listNativeBackups(): Promise<AutoBackupEntry[]> {
  try {
    await ensureNativeBackupDir();
    const res = await Filesystem.readdir({
      path: BACKUP_DIR,
      directory: Directory.Data,
    });

    const parsed: AutoBackupEntry[] = [];
    for (const f of res.files) {
      const name = typeof f === 'string' ? f : f.name;
      // Only include regular backup-* files so pre-migracao-* files stay outside the 3-copy rotation
      if (!name || !name.startsWith('backup-') || !name.endsWith('.sqlite')) continue;
      const fromName = parseTimestampFromFilename(name);
      const fromMtime = typeof f !== 'string' ? normalizeMtimeMs(f.mtime) : null;
      const createdAtMs = fromName || fromMtime || Date.now();
      parsed.push({
        id: name,
        fileName: name,
        createdAtMs,
        dateText: formatDateDDMMYYYY(createdAtMs),
        dateTimeText: formatDateTimeBR(createdAtMs),
        kind: 'auto',
      });
    }

    parsed.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return parsed;
  } catch {
    return [];
  }
}

async function listNativePreMigrationBackups(): Promise<AutoBackupEntry[]> {
  try {
    await ensureNativeBackupDir();
    const res = await Filesystem.readdir({
      path: BACKUP_DIR,
      directory: Directory.Data,
    });

    const parsed: AutoBackupEntry[] = [];
    for (const f of res.files) {
      const name = typeof f === 'string' ? f : f.name;
      if (!name || !name.startsWith(PRE_MIGRATION_PREFIX) || !name.endsWith('.sqlite')) continue;
      const fromName = parsePreMigrationFilename(name);
      const fromMtime = typeof f !== 'string' ? normalizeMtimeMs(f.mtime) : null;
      const createdAtMs = fromMtime || fromName?.createdAtMs || Date.now();
      parsed.push({
        id: name,
        fileName: name,
        createdAtMs,
        dateText: formatDateDDMMYYYY(createdAtMs),
        dateTimeText: formatDateTimeBR(createdAtMs),
        kind: 'pre-migration',
        migrationVersion: fromName?.version,
      });
    }

    parsed.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return parsed;
  } catch {
    return [];
  }
}

async function listWebBackups(): Promise<WebBackupRecord[]> {
  const saved = await idbGet<WebBackupRecord[]>(IDB_WEB_BACKUPS_KEY);
  if (!Array.isArray(saved)) return [];
  return [...saved]
    .filter((item) => !item.fileName?.startsWith(PRE_MIGRATION_PREFIX))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
}

async function listWebPreMigrationBackups(): Promise<WebBackupRecord[]> {
  const saved = await idbGet<WebBackupRecord[]>(IDB_PRE_MIGRATION_BACKUPS_KEY);
  if (!Array.isArray(saved)) return [];
  return [...saved].sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export function isPreMigrationBackupExpired(createdAtMs: number, nowMs = Date.now()): boolean {
  return nowMs - createdAtMs > PRE_MIGRATION_MAX_AGE_MS;
}

export async function pruneExpiredPreMigrationBackups(nowMs = Date.now()): Promise<number> {
  let removed = 0;

  if (isNativePlatform()) {
    try {
      const nativeEntries = await listNativePreMigrationBackups();
      for (const entry of nativeEntries) {
        if (isPreMigrationBackupExpired(entry.createdAtMs, nowMs)) {
          try {
            await Filesystem.deleteFile({
              path: `${BACKUP_DIR}/${entry.fileName}`,
              directory: Directory.Data,
            });
            removed += 1;
          } catch {
            // Ignore cleanup failure
          }
        }
      }
    } catch {
      // Ignore native listing errors
    }
  }

  try {
    const webEntries = await listWebPreMigrationBackups();
    if (webEntries.length > 0) {
      const kept = webEntries.filter((e) => !isPreMigrationBackupExpired(e.createdAtMs, nowMs));
      if (kept.length !== webEntries.length) {
        removed += webEntries.length - kept.length;
        await idbPut(IDB_PRE_MIGRATION_BACKUPS_KEY, kept);
      }
    }
  } catch {
    // Ignore IDB errors
  }

  return removed;
}

export async function listAutoBackups(): Promise<AutoBackupEntry[]> {
  let list: AutoBackupEntry[] = isNativePlatform()
    ? await listNativeBackups()
    : await listWebBackups();
  if (isNativePlatform() && list.length === 0) {
    list = await listWebBackups();
  }
  const normalized: AutoBackupEntry[] = list.map((item) => ({
    id: item.id,
    fileName: item.fileName,
    createdAtMs: item.createdAtMs,
    dateText: item.dateText,
    dateTimeText: item.dateTimeText,
    kind: 'auto',
  }));
  saveMetaSummary(normalized);
  return normalized.slice(0, MAX_BACKUPS);
}

export async function listPreMigrationBackups(nowMs = Date.now()): Promise<AutoBackupEntry[]> {
  await pruneExpiredPreMigrationBackups(nowMs);
  let list: AutoBackupEntry[] = isNativePlatform()
    ? await listNativePreMigrationBackups()
    : await listWebPreMigrationBackups();
  if (isNativePlatform() && list.length === 0) {
    list = await listWebPreMigrationBackups();
  }
  return list
    .filter((item) => !isPreMigrationBackupExpired(item.createdAtMs, nowMs))
    .map((item) => {
      const parsed = parsePreMigrationFilename(item.fileName);
      return {
        id: item.id,
        fileName: item.fileName,
        createdAtMs: item.createdAtMs,
        dateText: item.dateText,
        dateTimeText: item.dateTimeText,
        kind: 'pre-migration' as const,
        migrationVersion: item.migrationVersion ?? parsed?.version,
      };
    });
}

export async function saveBinaryAutoBackup(bytes: Uint8Array): Promise<AutoBackupEntry | null> {
  if (!bytes || !hasSqliteMagicHeader(bytes)) {
    return null;
  }

  const now = Date.now();
  const fileName = makeBackupFilename(now);
  const entry: AutoBackupEntry = {
    id: fileName,
    fileName,
    createdAtMs: now,
    dateText: formatDateDDMMYYYY(now),
    dateTimeText: formatDateTimeBR(now),
    kind: 'auto',
  };

  let b64 = uint8ToBase64(bytes);

  let wroteNative = false;
  if (isNativePlatform()) {
    try {
      await ensureNativeBackupDir();
      await Filesystem.writeFile({
        path: `${BACKUP_DIR}/${fileName}`,
        data: b64,
        directory: Directory.Data,
      });
      b64 = '';
      wroteNative = true;

      const all = await listNativeBackups();
      const toDelete = all.slice(MAX_BACKUPS);
      for (const old of toDelete) {
        try {
          await Filesystem.deleteFile({
            path: `${BACKUP_DIR}/${old.fileName}`,
            directory: Directory.Data,
          });
        } catch {
          // Ignore cleanup failure
        }
      }
      saveMetaSummary(all.slice(0, MAX_BACKUPS));
    } catch (fsErr) {
      console.warn('Falha ao gravar backup em arquivo nativo, tentando IndexedDB:', fsErr);
    }
  }

  if (!wroteNative) {
    const existing = await listWebBackups();
    const next: WebBackupRecord[] = [{ ...entry, base64: b64 }, ...existing].slice(0, MAX_BACKUPS);
    b64 = '';
    await idbPut(IDB_WEB_BACKUPS_KEY, next);
    saveMetaSummary(next);
  }

  markManualFactoryReset(false);
  return entry;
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
  if (isNativePlatform()) {
    for (const item of await listNativePreMigrationBackups()) {
      existingNames.add(item.fileName);
    }
  }
  for (const item of await listWebPreMigrationBackups()) {
    existingNames.add(item.fileName);
  }

  const fileName = makePreMigrationFilename(targetVersion, nowMs, existingNames);
  const entry: AutoBackupEntry = {
    id: fileName,
    fileName,
    createdAtMs: nowMs,
    dateText: formatDateDDMMYYYY(nowMs),
    dateTimeText: formatDateTimeBR(nowMs),
    kind: 'pre-migration',
    migrationVersion: targetVersion,
  };

  let b64 = uint8ToBase64(bytes);

  let wroteNative = false;
  if (isNativePlatform()) {
    try {
      await ensureNativeBackupDir();
      await Filesystem.writeFile({
        path: `${BACKUP_DIR}/${fileName}`,
        data: b64,
        directory: Directory.Data,
      });
      b64 = '';
      wroteNative = true;
    } catch (fsErr) {
      console.warn('Falha ao gravar backup pré-migração em arquivo nativo, tentando IndexedDB:', fsErr);
    }
  }

  if (!wroteNative) {
    const existing = await listWebPreMigrationBackups();
    const next: WebBackupRecord[] = [{ ...entry, base64: b64 }, ...existing];
    b64 = '';
    await idbPut(IDB_PRE_MIGRATION_BACKUPS_KEY, next);
  }

  markManualFactoryReset(false);
  return entry;
}

export async function deletePreMigrationBackup(backupId: string): Promise<boolean> {
  let deleted = false;

  if (isNativePlatform()) {
    try {
      const nativeEntries = await listNativePreMigrationBackups();
      const target = nativeEntries.find((e) => e.id === backupId || e.fileName === backupId);
      if (target) {
        await Filesystem.deleteFile({
          path: `${BACKUP_DIR}/${target.fileName}`,
          directory: Directory.Data,
        });
        deleted = true;
      }
    } catch {
      // Ignore native delete error
    }
  }

  try {
    const webEntries = await listWebPreMigrationBackups();
    const next = webEntries.filter((e) => e.id !== backupId && e.fileName !== backupId);
    if (next.length !== webEntries.length) {
      await idbPut(IDB_PRE_MIGRATION_BACKUPS_KEY, next);
      deleted = true;
    }
  } catch {
    // Ignore IDB delete error
  }

  return deleted;
}

async function writeAutoBackupSnapshot(store: DataStore): Promise<AutoBackupEntry | null> {
  const vehicles = await store.getVehicles();
  if (vehicles.length === 0) {
    return null;
  }

  let bytes: Uint8Array | null = await store.exportSqliteBinary();
  if (!bytes || !hasSqliteMagicHeader(bytes)) {
    bytes = null;
    return null;
  }

  try {
    return await saveBinaryAutoBackup(bytes);
  } finally {
    bytes = null;
  }
}

let debounceTimer: number | null = null;
let backupChain: Promise<void> = Promise.resolve();

export function scheduleAutoBackup(store: DataStore): void {
  if (typeof window === 'undefined') return;
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
  }

  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    backupChain = backupChain
      .then(async () => {
        await writeAutoBackupSnapshot(store);
      })
      .catch((err) => {
        console.warn('Falha no backup automático:', err);
      });
  }, DEBOUNCE_MS);
}

export async function runImmediateAutoBackup(store: DataStore): Promise<AutoBackupEntry | null> {
  if (typeof window !== 'undefined' && debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  return writeAutoBackupSnapshot(store);
}

async function readNativeBackupPayload(
  target: AutoBackupEntry
): Promise<{ entry: AutoBackupEntry; bytes: Uint8Array } | null> {
  const readRes = await Filesystem.readFile({
    path: `${BACKUP_DIR}/${target.fileName}`,
    directory: Directory.Data,
  });
  let bytes: Uint8Array | null = null;
  if (typeof readRes.data === 'string') {
    bytes = base64ToUint8(readRes.data);
  } else if (readRes.data instanceof Blob) {
    const buf = await readRes.data.arrayBuffer();
    bytes = new Uint8Array(buf);
  }
  if (bytes && hasSqliteMagicHeader(bytes)) {
    return { entry: target, bytes };
  }
  return null;
}

export async function readAutoBackupBytes(
  entryId?: string
): Promise<{ entry: AutoBackupEntry; bytes: Uint8Array } | null> {
  const isPreMigId = Boolean(entryId && entryId.startsWith(PRE_MIGRATION_PREFIX));

  if (isNativePlatform()) {
    if (isPreMigId) {
      const preList = await listNativePreMigrationBackups();
      const target = preList.find((e) => e.id === entryId || e.fileName === entryId);
      if (target) {
        const payload = await readNativeBackupPayload(target);
        if (payload) return payload;
      }
    } else {
      const list = await listNativeBackups();
      const target = entryId ? list.find((e) => e.id === entryId || e.fileName === entryId) : list[0];
      if (target) {
        const payload = await readNativeBackupPayload(target);
        if (payload) return payload;
      }
    }
  }

  if (isPreMigId) {
    const preWebList = await listWebPreMigrationBackups();
    const target = preWebList.find((e) => e.id === entryId || e.fileName === entryId);
    if (!target || !target.base64) return null;
    const bytes = base64ToUint8(target.base64);
    if (!hasSqliteMagicHeader(bytes)) return null;
    return { entry: target, bytes };
  }

  const list = await listWebBackups();
  const target = entryId ? list.find((e) => e.id === entryId || e.fileName === entryId) : list[0];
  if (target && target.base64) {
    const bytes = base64ToUint8(target.base64);
    if (hasSqliteMagicHeader(bytes)) {
      return { entry: target, bytes };
    }
  }

  if (!entryId) {
    const preWebList = await listWebPreMigrationBackups();
    const fallbackPre = preWebList[0];
    if (fallbackPre && fallbackPre.base64) {
      const bytes = base64ToUint8(fallbackPre.base64);
      if (hasSqliteMagicHeader(bytes)) {
        return { entry: fallbackPre, bytes };
      }
    }
  }

  return null;
}

export async function restoreFromAutoBackup(
  store: DataStore,
  backupId?: string
): Promise<{ restored: boolean; entry?: AutoBackupEntry }> {
  const regularList = await listAutoBackups();
  const preMigList = await listPreMigrationBackups();
  const allCombined = [...regularList, ...preMigList];

  const candidates = backupId
    ? allCombined.filter((b) => b.id === backupId || b.fileName === backupId)
    : allCombined;

  for (const candidate of candidates) {
    try {
      const payload = await readAutoBackupBytes(candidate.id);
      if (!payload) continue;
      await store.restoreSqliteBinary(payload.bytes);
      markManualFactoryReset(false);
      return { restored: true, entry: payload.entry };
    } catch {
      // Try next older backup if the newest one was somehow incomplete
    }
  }

  return { restored: false };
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

// Re-export Encoding unused suppression if needed by bundlers
export type { Encoding };
