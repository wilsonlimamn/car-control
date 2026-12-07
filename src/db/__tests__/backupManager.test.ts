import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  idbMemory,
  nativeFiles,
  lsMemory,
  state,
  requestPermissionsSpy,
} = vi.hoisted(() => ({
  idbMemory: new Map<string, unknown>(),
  nativeFiles: new Map<string, { data: string; mtime: number }>(),
  lsMemory: new Map<string, string>(),
  state: {
    mockNativeMode: false,
    mockFilesystemAvailable: true,
    failIdbWrites: false,
    mockPublicStoragePerm: 'granted' as 'granted' | 'prompt' | 'denied',
  },
  requestPermissionsSpy: vi.fn(async () => ({ publicStorage: 'granted' })),
}));

vi.mock('../legacyIndexedDb', () => ({
  idbGet: vi.fn(async (key: string) => idbMemory.get(key) ?? null),
  idbPut: vi.fn(async (key: string, value: unknown) => {
    idbMemory.set(key, value);
  }),
  idbPutStrictJson: vi.fn(async (key: string, value: unknown) => {
    if (state.failIdbWrites) {
      throw new Error('QuotaExceededError');
    }
    idbMemory.set(key, value);
  }),
  idbDelete: vi.fn(async (key: string) => {
    idbMemory.delete(key);
  }),
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    checkPermissions: vi.fn(async () => ({ publicStorage: state.mockPublicStoragePerm })),
    requestPermissions: async () => {
      state.mockPublicStoragePerm = 'granted';
      return requestPermissionsSpy();
    },
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async ({ directory, path, data }: { directory?: string; path: string; data: string }) => {
      nativeFiles.set(`${directory || 'DOCUMENTS'}:${path}`, { data, mtime: Date.now() });
    }),
    readFile: vi.fn(async ({ directory, path }: { directory?: string; path: string }) => {
      const found = nativeFiles.get(`${directory || 'DOCUMENTS'}:${path}`);
      if (!found) throw new Error(`File not found: ${path}`);
      return { data: found.data };
    }),
    deleteFile: vi.fn(async ({ directory, path }: { directory?: string; path: string }) => {
      nativeFiles.delete(`${directory || 'DOCUMENTS'}:${path}`);
    }),
    readdir: vi.fn(async ({ directory, path }: { directory?: string; path: string }) => {
      const prefix = `${directory || 'DOCUMENTS'}:${path}/`;
      const files = [];
      for (const [fullPath, entry] of nativeFiles.entries()) {
        if (fullPath.startsWith(prefix)) {
          files.push({
            name: fullPath.slice(prefix.length),
            mtime: entry.mtime,
            size: entry.data.length,
          });
        }
      }
      return { files };
    }),
  },
}));

import {
  BACKUP_FOLDER_DISPLAY_PATH,
  BACKUP_FOLDER_RELATIVE_PATH,
  deletePreMigrationBackup,
  getAutoBackupLocationLabel,
  getBackupAgeDays,
  getBackupFolderStatus,
  isAndroid9OrOlder,
  isFilesystemPluginAvailable,
  listAutoBackups,
  listFolderBackups,
  listPreMigrationBackups,
  makeCarControlBackupFilename,
  makePreMigrationFilename,
  MAX_FOLDER_BACKUPS,
  MAX_INTERNAL_BACKUPS,
  maybeRunDailyAutoBackup,
  MUTATIONS_PER_AUTO_BACKUP,
  PRE_MIGRATION_MAX_AGE_MS,
  readAutoBackupBytes,
  restoreFromAutoBackup,
  saveBinaryAutoBackup,
  saveCsvReportToBackupFolder,
  saveManualOrAutoBackup,
  savePreMigrationBackup,
  scheduleAutoBackup,
} from '../backupManager';
import type { DataStore } from '../types';

function makeFakeSqliteBytes(marker: number): Uint8Array {
  const header = 'SQLite format 3\0';
  const bytes = new Uint8Array(64);
  for (let i = 0; i < header.length; i++) {
    bytes[i] = header.charCodeAt(i);
  }
  bytes[16] = marker;
  return bytes;
}

describe('backupManager — camadas de backup, pasta Documents e fallback interno', () => {
  beforeEach(() => {
    idbMemory.clear();
    nativeFiles.clear();
    lsMemory.clear();
    state.mockNativeMode = false;
    state.mockFilesystemAvailable = true;
    state.failIdbWrites = false;
    state.mockPublicStoragePerm = 'granted';
    requestPermissionsSpy.mockClear();

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMemory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMemory.set(k, v);
      },
      removeItem: (k: string) => {
        lsMemory.delete(k);
      },
    });

    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 11; HeadUnit) Chrome/83.0',
    });

    vi.stubGlobal('window', {
      setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
      clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
      Capacitor: {
        isNativePlatform: () => state.mockNativeMode,
        isPluginAvailable: (name: string) => (name === 'Filesystem' ? state.mockFilesystemAvailable : false),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('gera nomes carcontrol-AAAA-MM-DD_HHMM-vX.Y.Z.sqlite e pre-migracao-* sem colisão', () => {
    const dayMs = new Date(2026, 10, 30, 14, 15, 0).getTime();
    const first = makeCarControlBackupFilename(dayMs, '1.0.0');
    expect(first).toBe('carcontrol-2026-11-30_1415-v1.0.0.sqlite');

    const second = makeCarControlBackupFilename(dayMs, '1.0.0', new Set([first]));
    expect(second).toBe('carcontrol-2026-11-30_1415-v1.0.0-2.sqlite');

    const pre1 = makePreMigrationFilename(3, dayMs);
    expect(pre1).toBe('pre-migracao-v3-2026-11-30.sqlite');
    const pre2 = makePreMigrationFilename(3, dayMs, new Set([pre1]));
    expect(pre2).toBe('pre-migracao-v3-2026-11-30-2.sqlite');
  });

  it('Web / plugin indisponível: detecta indisponibilidade sem erro e mantém até 10 backups internos (com pré-migração isolado)', async () => {
    state.mockNativeMode = false;
    expect(isFilesystemPluginAvailable()).toBe(false);
    expect(getAutoBackupLocationLabel()).toBe('Pasta do aparelho indisponível; usando backup interno');

    const folderStatus = await getBackupFolderStatus();
    expect(folderStatus.available).toBe(false);
    expect(folderStatus.unavailableMessage).toBe('Pasta do aparelho indisponível; usando backup interno');

    const t0 = new Date(2026, 10, 1, 10, 0, 0).getTime();
    const preEntry = await savePreMigrationBackup(makeFakeSqliteBytes(99), 3, t0);
    expect(preEntry).not.toBeNull();
    expect(preEntry!.fileName).toBe('pre-migracao-v3-2026-11-01.sqlite');

    // Salva 13 backups normais — interno deve manter as 10 últimas cópias e preservar o pré-migração
    for (let i = 1; i <= 13; i++) {
      await saveManualOrAutoBackup(makeFakeSqliteBytes(i), {
        nowMs: t0 + i * 60_000,
        vehicleKm: 10000 + i * 100,
        vehicleName: 'Corolla',
        partsCount: 11,
        reason: 'daily',
      });
    }

    const regularBackups = await listAutoBackups();
    expect(regularBackups).toHaveLength(MAX_INTERNAL_BACKUPS);
    expect(regularBackups[0].origin).toBe('internal');
    expect(regularBackups[0].vehicleKm).toBe(11300);
    expect(regularBackups[0].fileName.startsWith('carcontrol-')).toBe(true);

    // Após 29 dias, pré-migração continua preservado
    const day29 = t0 + 29 * 24 * 60 * 60 * 1000;
    const preBefore30d = await listPreMigrationBackups(day29);
    expect(preBefore30d).toHaveLength(1);
    expect(preBefore30d[0].id).toBe('pre-migracao-v3-2026-11-01.sqlite');

    let restoredMarker = 0;
    const mockStore = {
      restoreSqliteBinary: async (bytes: Uint8Array) => {
        restoredMarker = bytes[16];
        return true;
      },
    } as unknown as DataStore;

    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(day29);
    const restored = await restoreFromAutoBackup(mockStore, preEntry!.id);
    nowSpy.mockRestore();
    expect(restored.restored).toBe(true);
    expect(restoredMarker).toBe(99);

    // Após 30 dias (+1ms), o pré-migração expirado é removido, mas os 10 internos permanecem
    const after30d = t0 + PRE_MIGRATION_MAX_AGE_MS + 1;
    expect(await listPreMigrationBackups(after30d)).toHaveLength(0);
    expect(await listAutoBackups()).toHaveLength(MAX_INTERNAL_BACKUPS);
  });

  it('usa localStorage em base64 como reserva quando IndexedDB falha ao gravar backup interno', async () => {
    state.failIdbWrites = true;
    const res = await saveManualOrAutoBackup(makeFakeSqliteBytes(55), {
      nowMs: new Date(2026, 11, 5, 8, 30, 0).getTime(),
      vehicleKm: 78450,
      vehicleName: 'Civic',
      partsCount: 9,
      reason: 'manual',
    });

    expect(res.savedToInternal).toBe(true);
    expect(lsMemory.has('car_control_internal_backups_ls_v1')).toBe(true);

    const list = await listAutoBackups();
    expect(list).toHaveLength(1);
    expect(list[0].vehicleKm).toBe(78450);

    const readBack = await readAutoBackupBytes(list[0].id);
    expect(readBack).not.toBeNull();
    expect(readBack!.bytes[16]).toBe(55);
  });

  it('Nativo (@capacitor/filesystem): grava em Documents/CarControl/backups, mantém 20 na pasta + 10 internos, e preserva pré-migração', async () => {
    state.mockNativeMode = true;
    expect(isFilesystemPluginAvailable()).toBe(true);
    expect(getAutoBackupLocationLabel()).toBe(`Salvo em: ${BACKUP_FOLDER_DISPLAY_PATH}`);

    const t0 = new Date(2026, 10, 15, 9, 30, 0).getTime();

    const preEntry = await savePreMigrationBackup(makeFakeSqliteBytes(77), 3, t0);
    expect(preEntry).not.toBeNull();
    const nativePreKey = `DOCUMENTS:${BACKUP_FOLDER_RELATIVE_PATH}/${preEntry!.fileName}`;
    expect(nativeFiles.has(nativePreKey)).toBe(true);
    nativeFiles.get(nativePreKey)!.mtime = t0;

    // Grava 23 backups normais -> pasta mantém 20, interno mantém 10
    for (let i = 1; i <= 23; i++) {
      await saveBinaryAutoBackup(makeFakeSqliteBytes(i), {
        nowMs: t0 + i * 60_000,
        vehicleKm: 50000 + i,
      });
    }

    const folderList = await listFolderBackups();
    expect(folderList).toHaveLength(MAX_FOLDER_BACKUPS);

    const unified = await listAutoBackups();
    const internalCount = unified.filter((b) => b.origin === 'internal').length;
    const folderCount = unified.filter((b) => b.origin === 'folder').length;
    expect(folderCount).toBe(MAX_FOLDER_BACKUPS);
    expect(internalCount).toBe(MAX_INTERNAL_BACKUPS);

    // Também grava CSV na pasta Documents/CarControl/backups
    const csvRes = await saveCsvReportToBackupFolder('relatorio_teste.csv', 'Col1;Col2\n');
    expect(csvRes.saved).toBe(true);
    expect(csvRes.path).toBe(`${BACKUP_FOLDER_DISPLAY_PATH}/relatorio_teste.csv`);

    // Pré-migração continua preservado e usuário pode apagar manualmente
    const preList = await listPreMigrationBackups(t0 + 5 * 24 * 60 * 60 * 1000);
    expect(preList).toHaveLength(1);
    const payload = await readAutoBackupBytes(preEntry!.id);
    expect(payload!.bytes[16]).toBe(77);

    expect(await deletePreMigrationBackup(preEntry!.id)).toBe(true);
    expect(await listPreMigrationBackups(t0 + 5 * 24 * 60 * 60 * 1000)).toHaveLength(0);
    expect(await listFolderBackups()).toHaveLength(MAX_FOLDER_BACKUPS);
  });

  it('Android 9 ou inferior: solicita permissão na primeira vez com explicação em uma frase', async () => {
    state.mockNativeMode = true;
    state.mockPublicStoragePerm = 'prompt';
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 9; HeadUnit) Chrome/74.0',
    });

    expect(isAndroid9OrOlder()).toBe(true);
    const status = await getBackupFolderStatus();
    expect(status.needsPermission).toBe(true);
    expect(status.permissionExplanation).toContain('Android 9 ou inferior');

    await saveManualOrAutoBackup(makeFakeSqliteBytes(12), { reason: 'manual' });
    expect(requestPermissionsSpy).toHaveBeenCalledTimes(1);
  });

  it('dispara backup automático 1x ao dia na abertura e a cada 20 alterações', async () => {
    vi.useFakeTimers();
    const bytes = makeFakeSqliteBytes(33);
    const mockStore = {
      getVehicles: async () => [{ id: 1, name: 'Gol', plate: 'ABC1234', current_km: 65000 }],
      getActiveVehicle: async () => ({ id: 1, name: 'Gol', plate: 'ABC1234', current_km: 65000 }),
      getParts: async () => [],
      exportSqliteBinary: async () => bytes,
    } as unknown as DataStore;

    const day1 = new Date(2026, 11, 10, 8, 0, 0).getTime();
    vi.setSystemTime(day1);
    const firstDaily = await maybeRunDailyAutoBackup(mockStore, day1);
    expect(firstDaily).not.toBeNull();

    // No mesmo dia não duplica
    const secondSameDay = await maybeRunDailyAutoBackup(mockStore, day1 + 3600_000);
    expect(secondSameDay).toBeNull();

    // 19 mutações ainda não criam backup
    for (let i = 1; i < MUTATIONS_PER_AUTO_BACKUP; i++) {
      scheduleAutoBackup(mockStore);
    }
    await vi.advanceTimersByTimeAsync(2500);
    expect(await listAutoBackups()).toHaveLength(1);

    // 20ª mutação dispara o backup automático após debounce
    scheduleAutoBackup(mockStore);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await listAutoBackups()).toHaveLength(2);

    // Idade de backup
    expect(getBackupAgeDays(day1 + 5000 + 8 * 24 * 60 * 60 * 1000)).toBe(8);
  });
});

