import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SqlJsStatic } from 'sql.js';

const idbMemory = new Map<string, unknown>();
const lsMemory = new Map<string, string>();
const ssMemory = new Map<string, string>();
let failNextPersistSave = false;

vi.mock('../legacyIndexedDb', () => ({
  IDB_LEGACY_JSON_KEY: 'car_control_backup',
  LS_LEGACY_KEY: 'car_control_backup',
  idbGet: vi.fn(async (key: string) => idbMemory.get(key) ?? null),
  idbPut: vi.fn(async (key: string, value: unknown) => {
    idbMemory.set(key, value);
  }),
  idbPutStrictJson: vi.fn(async (key: string, value: unknown) => {
    idbMemory.set(key, value);
  }),
  idbDelete: vi.fn(async (key: string) => {
    idbMemory.delete(key);
  }),
  readSavedStorageMeta: vi.fn(() => null),
  loadSqliteBytesWithFallback: vi.fn(async () => ({ bytes: null, backend: 'none' })),
  saveSqliteBytesWithFallback: vi.fn(async (bytes: Uint8Array) => {
    if (failNextPersistSave) {
      failNextPersistSave = false;
      return { backend: 'none', savedAtMs: null, error: 'Erro simulado de gravação' };
    }
    idbMemory.set('__sqlite_db_bytes__', new Uint8Array(bytes));
    return { backend: 'indexeddb', savedAtMs: Date.now(), error: null };
  }),
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {},
}));

const require = createRequire(import.meta.url);
let SQL: SqlJsStatic;

beforeAll(async () => {
  const wasmDir = path.dirname(require.resolve('sql.js/dist/sql-wasm.wasm'));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const initSqlJs = require('sql.js/dist/sql-wasm.js') as (cfg?: {
    locateFile?: (file: string) => string;
  }) => Promise<SqlJsStatic>;
  SQL = await initSqlJs({
    locateFile: (file: string) => path.join(wasmDir, file),
  });
});

import { SqlJsStore } from '../sqlJsStore';
import {
  consumePendingRestoreSuccessBanner,
  listUnifiedBackups,
  readUnifiedBackupBytes,
  saveManualOrAutoBackup,
} from '../backupManager';
import { LATEST_SCHEMA_VERSION } from '../migrations';
import { getBackupDiagnosticState } from '../../utils/diagnostics';

describe('Fluxo real de validação e restauração segura (SqlJsStore)', () => {
  beforeEach(() => {
    idbMemory.clear();
    lsMemory.clear();
    ssMemory.clear();
    failNextPersistSave = false;

    const wasmBytes = fs.readFileSync(
      require.resolve('sql.js/dist/sql-wasm.wasm')
    );

    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength),
    }));

    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsMemory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        lsMemory.set(k, v);
      },
      removeItem: (k: string) => {
        lsMemory.delete(k);
      },
    });

    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => ssMemory.get(k) ?? null,
      setItem: (k: string, v: string) => {
        ssMemory.set(k, v);
      },
      removeItem: (k: string) => {
        ssMemory.delete(k);
      },
    });

    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Linux; Android 11; CarUnit) Chrome/83.0',
    });

    vi.stubGlobal('window', {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      Capacitor: {
        isNativePlatform: () => false,
        isPluginAvailable: () => false,
      },
    });
  });

  it('rejeita arquivo inválido, banco corrompido, sem tabelas esperadas e versão mais nova com mensagens exatas', async () => {
    const store = new SqlJsStore();
    await store.init();
    await store.createVehicle('Onix Turbo', 'ABC1D23', 40000, 44, 12.5);

    // 1. Não é SQLite
    const notSqlite = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
    const res1 = await store.validateBackupBinary(notSqlite);
    expect(res1.valid).toBe(false);
    expect(res1.error).toContain('arquivo não é um banco SQLite');

    // 2. Cabeçalho SQLite mas bytes corrompidos
    const corrupt = new Uint8Array(4096);
    const hdr = 'SQLite format 3\0';
    for (let i = 0; i < hdr.length; i++) corrupt[i] = hdr.charCodeAt(i);
    corrupt[16] = 255;
    corrupt[17] = 255;
    const res2 = await store.validateBackupBinary(corrupt);
    expect(res2.valid).toBe(false);
    expect(res2.error).toBeTruthy();

    // 3. SQLite válido, mas sem as tabelas de peças
    const dbMissingTables = new SQL.Database();
    dbMissingTables.run('CREATE TABLE vehicles (id INTEGER PRIMARY KEY); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);');
    const missingBytes = dbMissingTables.export();
    dbMissingTables.close();
    const res3 = await store.validateBackupBinary(missingBytes);
    expect(res3.valid).toBe(false);
    expect(res3.error).toContain('faltam as tabelas de peças');

    // 4. SQLite com schema_version mais nova que o app
    const dbFuture = new SQL.Database();
    dbFuture.run(`
      CREATE TABLE vehicles (id INTEGER PRIMARY KEY, name TEXT, plate TEXT, current_km INTEGER, tank_capacity REAL, fuel_level REAL, avg_consumption REAL, is_active INTEGER);
      CREATE TABLE parts (id INTEGER PRIMARY KEY, vehicle_id INTEGER, name TEXT);
      CREATE TABLE maintenance_history (id INTEGER PRIMARY KEY, vehicle_id INTEGER, part_name TEXT);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO settings (key, value) VALUES ('schema_version', '${LATEST_SCHEMA_VERSION + 5}');
    `);
    const futureBytes = dbFuture.export();
    dbFuture.close();
    const res4 = await store.validateBackupBinary(futureBytes);
    expect(res4.valid).toBe(false);
    expect(res4.error).toContain('versão mais nova que o app');

    // Veículo ativo não sofreu alteração alguma
    expect((await store.getActiveVehicle())?.current_km).toBe(40000);
  });

  it('valida resumo, migra versão antiga e restaura backup completo (criar -> alterar km -> restaurar)', async () => {
    const store = new SqlJsStore();
    await store.init();
    const v = await store.createVehicle('Corolla XEi', 'QEK5544', 50000, 50, 11.5);

    // Gera backup com km = 50.000
    const exported50k = await store.exportSqliteBinary();
    const validation = await store.validateBackupBinary(exported50k, '05/12/2026');
    expect(validation.valid).toBe(true);
    expect(validation.summary?.vehicleKm).toBe(50000);
    expect(validation.summary?.partsCount).toBeGreaterThanOrEqual(1);
    expect(validation.summary?.summaryText).toContain('Backup de 05/12/2026 · 50.000 km');

    const savedRes = await saveManualOrAutoBackup(exported50k, {
      vehicleKm: 50000,
      vehicleName: v.name,
      reason: 'manual',
    });
    expect(savedRes.savedToInternal).toBe(true);

    // Altera a quilometragem para 85.400 km
    await store.updateVehicleKm(v.id, 85400);
    expect((await store.getActiveVehicle())?.current_km).toBe(85400);

    // Lê da lista de backups e restaura sem seletor de arquivos
    const lista = await listUnifiedBackups();
    expect(lista.length).toBeGreaterThanOrEqual(1);
    const payload = await readUnifiedBackupBytes(lista[0]);
    expect(payload).not.toBeNull();

    // Reimporta via store + verifica se volta para 50.000 km
    const ok = await store.restoreSqliteBinary(payload!.bytes);
    expect(ok).toBe(true);
    expect((await store.getActiveVehicle())?.current_km).toBe(50000);

    // Diagnóstico registra tentativa de backup OK
    expect(getBackupDiagnosticState().lastBackupAttempt?.status).toBe('ok');
  });

  it('migra automaticamente banco com schema_version menor (v1) ao validar e restaurar', async () => {
    const dbV1 = new SQL.Database();
    dbV1.run(`
      CREATE TABLE vehicles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, plate TEXT, current_km INTEGER NOT NULL DEFAULT 0, tank_capacity REAL NOT NULL DEFAULT 50, fuel_level REAL NOT NULL DEFAULT 35, avg_consumption REAL NOT NULL DEFAULT 10.5, is_active INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE parts (id INTEGER PRIMARY KEY AUTOINCREMENT, vehicle_id INTEGER NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, interval_km INTEGER NOT NULL DEFAULT 10000, interval_months INTEGER NOT NULL DEFAULT 6, last_change_km INTEGER NOT NULL DEFAULT 0, last_change_date TEXT NOT NULL);
      CREATE TABLE maintenance_history (id INTEGER PRIMARY KEY AUTOINCREMENT, vehicle_id INTEGER NOT NULL, part_name TEXT NOT NULL, change_km INTEGER NOT NULL, change_date TEXT NOT NULL);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
      INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active) VALUES (1, 'Civic v1', 'CIV1010', 78450, 50, 30, 11, 1);
      INSERT INTO parts (vehicle_id, name, category, interval_km, interval_months, last_change_km, last_change_date) VALUES (1, 'Óleo do Motor', 'motor', 10000, 6, 70000, '2026-01-01');
      INSERT INTO settings (key, value) VALUES ('schema_version', '1');
    `);
    const v1Bytes = dbV1.export();
    dbV1.close();

    const store = new SqlJsStore();
    await store.init();

    const val = await store.validateBackupBinary(v1Bytes, '05/12/2026');
    expect(val.valid).toBe(true);
    expect(val.summary?.summaryText).toBe('Backup de 05/12/2026 · 78.450 km · 1 peça');

    const ok = await store.restoreSqliteBinary(v1Bytes);
    expect(ok).toBe(true);
    const active = await store.getActiveVehicle();
    expect(active?.current_km).toBe(78450);
    const parts = await store.getParts(active!.id);
    expect(parts[0].next_change_km).toBe(80000);
    expect(parts[0].next_change_date).toBe('2026-07-01');
  });

  it('executa rollback automático no restoreSqliteBinary de sqlite.ts se a gravação falhar e exibe banner ao dar certo', async () => {
    const sqliteApi = await import('../sqlite');
    await sqliteApi.initDatabase();
    const active = await sqliteApi.createVehicle('HB20', 'HBX1020', 32000, 50, 12);
    const validBytes = await sqliteApi.exportSqliteBinary();

    await sqliteApi.updateVehicleKm(active.id, 44000);
    expect((await sqliteApi.getActiveVehicle())?.current_km).toBe(44000);

    // Simula falha de persistência ao aplicar restore -> deve fazer rollback automático para 44.000 km
    failNextPersistSave = true;
    await expect(
      sqliteApi.restoreSqliteBinary(validBytes, { sourceLabel: 'Teste' })
    ).rejects.toThrow();

    expect((await sqliteApi.getActiveVehicle())?.current_km).toBe(44000);
    expect(getBackupDiagnosticState().lastRestoreAttempt?.status).toBe('error');
    expect(getBackupDiagnosticState().lastRestoreAttempt?.stage).toContain('rollback');

    // Agora restaura com persistência normal -> retorna para 32.000 km e cria aviso "Backup restaurado ✔"
    const ok = await sqliteApi.restoreSqliteBinary(validBytes, {
      sourceLabel: 'Backup interno',
      summaryText: 'Backup de 07/12/2026 · 32.000 km · 10 peças',
    });
    expect(ok).toBe(true);
    expect((await sqliteApi.getActiveVehicle())?.current_km).toBe(32000);
    expect(getBackupDiagnosticState().lastRestoreAttempt?.status).toBe('ok');

    const banner = consumePendingRestoreSuccessBanner();
    expect(banner?.text).toBe('Backup restaurado ✔');
  });
});
