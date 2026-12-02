import { beforeEach, describe, expect, it, vi } from 'vitest';

const idbMemory = new Map<string, unknown>();
const nativeFiles = new Map<string, { data: string; mtime: number }>();
const lsMemory = new Map<string, string>();
let mockNativeMode = false;

vi.mock('../legacyIndexedDb', () => ({
  idbGet: vi.fn(async (key: string) => idbMemory.get(key) ?? null),
  idbPut: vi.fn(async (key: string, value: unknown) => {
    idbMemory.set(key, value);
  }),
  idbDelete: vi.fn(async (key: string) => {
    idbMemory.delete(key);
  }),
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    mkdir: vi.fn(async () => undefined),
    writeFile: vi.fn(async ({ path, data }: { path: string; data: string }) => {
      nativeFiles.set(path, { data, mtime: Date.now() });
    }),
    readFile: vi.fn(async ({ path }: { path: string }) => {
      const found = nativeFiles.get(path);
      if (!found) throw new Error(`File not found: ${path}`);
      return { data: found.data };
    }),
    deleteFile: vi.fn(async ({ path }: { path: string }) => {
      nativeFiles.delete(path);
    }),
    readdir: vi.fn(async ({ path }: { path: string }) => {
      const prefix = `${path}/`;
      const files = [];
      for (const [fullPath, entry] of nativeFiles.entries()) {
        if (fullPath.startsWith(prefix)) {
          files.push({
            name: fullPath.slice(prefix.length),
            mtime: entry.mtime,
          });
        }
      }
      return { files };
    }),
  },
}));

import {
  deletePreMigrationBackup,
  listAutoBackups,
  listPreMigrationBackups,
  makePreMigrationFilename,
  PRE_MIGRATION_MAX_AGE_MS,
  readAutoBackupBytes,
  restoreFromAutoBackup,
  saveBinaryAutoBackup,
  savePreMigrationBackup,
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

describe('backupManager — backup pré-migração isolado da rotação de 3 cópias', () => {
  beforeEach(() => {
    idbMemory.clear();
    nativeFiles.clear();
    lsMemory.clear();
    mockNativeMode = false;

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMemory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMemory.set(k, v);
      },
      removeItem: (k: string) => {
        lsMemory.delete(k);
      },
    });

    vi.stubGlobal('window', {
      Capacitor: {
        isNativePlatform: () => mockNativeMode,
      },
    });
  });

  it('gera nome pre-migracao-vN-AAAA-MM-DD.sqlite e evita colisão no mesmo dia', () => {
    const dayMs = new Date(2026, 10, 30, 14, 15, 0).getTime();
    const first = makePreMigrationFilename(3, dayMs);
    expect(first).toBe('pre-migracao-v3-2026-11-30.sqlite');

    const second = makePreMigrationFilename(3, dayMs, new Set([first]));
    expect(second).toBe('pre-migracao-v3-2026-11-30-2.sqlite');
  });

  it('Web (IndexedDB): mantém backup pré-migração fora da rotação de 3 cópias e apaga somente após 30 dias ou ação do usuário', async () => {
    const t0 = new Date(2026, 10, 1, 10, 0, 0).getTime();
    const preEntry = await savePreMigrationBackup(makeFakeSqliteBytes(99), 3, t0);
    expect(preEntry).not.toBeNull();
    expect(preEntry!.fileName).toBe('pre-migracao-v3-2026-11-01.sqlite');
    expect(preEntry!.kind).toBe('pre-migration');
    expect(preEntry!.migrationVersion).toBe(3);

    // Salva 5 backups automáticos normais — rotação deve manter 3 normais e preservar o pré-migração
    for (let i = 1; i <= 5; i++) {
      await saveBinaryAutoBackup(makeFakeSqliteBytes(i));
    }

    const regularBackups = await listAutoBackups();
    expect(regularBackups).toHaveLength(3);
    expect(regularBackups.every((b) => b.fileName.startsWith('backup-'))).toBe(true);

    // Após 29 dias, o backup pré-migração continua preservado
    const day29 = t0 + 29 * 24 * 60 * 60 * 1000;
    const preBefore30d = await listPreMigrationBackups(day29);
    expect(preBefore30d).toHaveLength(1);
    expect(preBefore30d[0].id).toBe('pre-migracao-v3-2026-11-01.sqlite');

    // Restauração lê os bytes originais pré-migração (marker 99) mesmo independente da data do relógio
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

    // Após 30 dias (+1ms), o backup expirado é limpo automaticamente
    const after30d = t0 + PRE_MIGRATION_MAX_AGE_MS + 1;
    const preAfter30d = await listPreMigrationBackups(after30d);
    expect(preAfter30d).toHaveLength(0);

    // Backups normais continuam intactos
    expect(await listAutoBackups()).toHaveLength(3);
  });

  it('Nativo (@capacitor/filesystem): rotação de 3 cópias não remove pre-migracao-* e usuário pode apagar manualmente', async () => {
    mockNativeMode = true;
    const t0 = new Date(2026, 10, 15, 9, 30, 0).getTime();

    const preEntry = await savePreMigrationBackup(makeFakeSqliteBytes(77), 3, t0);
    expect(preEntry).not.toBeNull();
    expect(preEntry!.fileName).toBe('pre-migracao-v3-2026-11-15.sqlite');

    // Ajusta mtime simulado para t0
    const nativeEntry = nativeFiles.get(`car-control-backups/${preEntry!.fileName}`);
    expect(nativeEntry).toBeDefined();
    nativeEntry!.mtime = t0;

    // Grava 5 backups normais em arquivo nativo (com pequeno espaçamento no timestamp)
    for (let i = 1; i <= 5; i++) {
      vi.spyOn(Date, 'now').mockReturnValueOnce(t0 + i * 1000);
      await saveBinaryAutoBackup(makeFakeSqliteBytes(i));
    }
    vi.restoreAllMocks();

    const regularList = await listAutoBackups();
    expect(regularList).toHaveLength(3);

    // Pré-migração continua salvo no Filesystem fora da rotação
    const preList = await listPreMigrationBackups(t0 + 5 * 24 * 60 * 60 * 1000);
    expect(preList).toHaveLength(1);
    expect(preList[0].fileName).toBe('pre-migracao-v3-2026-11-15.sqlite');

    const payload = await readAutoBackupBytes(preEntry!.id);
    expect(payload).not.toBeNull();
    expect(payload!.bytes[16]).toBe(77);

    // Ação explícita do usuário apaga o backup pré-migração sem tocar nos 3 normais
    const deleted = await deletePreMigrationBackup(preEntry!.id);
    expect(deleted).toBe(true);
    expect(await listPreMigrationBackups(t0 + 5 * 24 * 60 * 60 * 1000)).toHaveLength(0);
    expect(await listAutoBackups()).toHaveLength(3);
  });
});
