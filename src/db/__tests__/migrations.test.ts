import path from 'node:path';
import { createRequire } from 'node:module';
import type { Database, SqlJsStatic } from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DB_MIGRATIONS,
  EXPECTED_SCHEMA,
  getExistingTableNames,
  getTableColumnNames,
  inspectMigrationPlan,
  inspectSchemaDrift,
  runMigrations,
  runMigrationsWithBackup,
  SqliteMigration,
} from '../migrations';
import { normalizeSettingsMap } from '../schema';
import type { Part, Vehicle } from '../../types';
import { calculatePartStats } from '../../utils/calculations';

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

function queryAll<T = Record<string, unknown>>(db: Database, sql: string): T[] {
  const stmt = db.prepare(sql);
  const rows: T[] = [];
  try {
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as T);
    }
  } finally {
    stmt.free();
  }
  return rows;
}

function createLegacyV1DatabaseWithRealData(): Database {
  const db = new SQL.Database();
  // Esquema v1 sem schema_migrations e sem tabela viagens
  db.run(`
    CREATE TABLE vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      plate TEXT,
      current_km INTEGER NOT NULL DEFAULT 0,
      tank_capacity REAL NOT NULL DEFAULT 50,
      fuel_level REAL NOT NULL DEFAULT 35,
      avg_consumption REAL NOT NULL DEFAULT 10.5,
      is_active INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE parts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      interval_km INTEGER NOT NULL DEFAULT 10000,
      interval_months INTEGER NOT NULL DEFAULT 12,
      last_change_km INTEGER NOT NULL DEFAULT 0,
      last_change_date TEXT NOT NULL
    );
    CREATE TABLE maintenance_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      change_km INTEGER NOT NULL,
      change_date TEXT NOT NULL
    );
    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  db.run(
    `INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
     VALUES (1, 'Corolla XEi 2.0', 'ABC-1D23', 92450, 50, 28.5, 11.2, 1)`
  );
  db.run(
    `INSERT INTO parts (id, vehicle_id, name, category, interval_km, interval_months, last_change_km, last_change_date)
     VALUES (1, 1, 'Óleo do Motor', 'motor', 10000, 6, 88000, '2026-01-15')`
  );
  db.run(
    `INSERT INTO maintenance_history (id, vehicle_id, part_name, change_km, change_date)
     VALUES (1, 1, 'Óleo do Motor', 88000, '2026-01-15')`
  );
  db.run(`INSERT INTO settings (key, value) VALUES ('theme', 'crimson')`);
  db.run(`INSERT INTO settings (key, value) VALUES ('bgStyle', 'oled')`);
  return db;
}

function createAncientMinimalLegacyDatabase(): Database {
  const db = new SQL.Database();
  // Banco legado muito antigo: apenas colunas mínimas em vehicles/parts,
  // sem colunas de tanque/combustível/consumo/categoria/meses e sem tabelas recentes
  db.run(`
    CREATE TABLE vehicles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      current_km INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE parts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vehicle_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      interval_km INTEGER NOT NULL DEFAULT 10000,
      last_change_km INTEGER NOT NULL DEFAULT 0,
      last_change_date TEXT NOT NULL
    );
  `);

  db.run(`INSERT INTO vehicles (id, name, current_km) VALUES (1, 'Fusca 1300', 64200)`);
  db.run(
    `INSERT INTO parts (id, vehicle_id, name, interval_km, last_change_km, last_change_date)
     VALUES (1, 1, 'Óleo do Motor', 5000, 61500, '2026-05-10')`
  );
  return db;
}

describe('migrations — migrações seguras SQLite e paridade de esquema', () => {
  it('banco novo vazio: cria todas as tabelas e registra versões 1, 2, 3, 4, 5 e 6', async () => {
    const db = new SQL.Database();
    let backupCalls = 0;

    const result = await runMigrationsWithBackup(db, {
      saveBackup: async () => {
        backupCalls += 1;
      },
      reopenDatabaseFromBytes: (bytes) => new SQL.Database(bytes),
    });

    expect(result.changed).toBe(true);
    expect(result.appliedVersions).toEqual([1, 2, 3, 4, 5, 6]);
    expect(result.equivalentVersions).toEqual([]);
    expect(result.backupSaved).toBe(false);
    expect(backupCalls).toBe(0);

    const tables = getExistingTableNames(result.db);
    for (const spec of EXPECTED_SCHEMA) {
      expect(tables.has(spec.name)).toBe(true);
    }
    expect(tables.has('schema_migrations')).toBe(true);

    const applied = queryAll<{ version: number; name: string }>(
      result.db,
      'SELECT version, name FROM schema_migrations ORDER BY version ASC'
    );
    expect(applied.map((r) => r.version)).toEqual([1, 2, 3, 4, 5, 6]);

    const drift = inspectSchemaDrift(result.db);
    expect(drift.missingTables).toEqual([]);
    expect(drift.missingColumns).toEqual([]);

    result.db.close();
  });

  it('banco antigo v1 com dados reais sem schema_migrations: marca 001 aplicada, grava backup v6, roda 002..006 e mantém dados intactos', async () => {
    const legacyDb = createLegacyV1DatabaseWithRealData();
    const backups: Array<{ bytes: Uint8Array; targetVersion: number }> = [];

    const prePlan = inspectMigrationPlan(legacyDb);
    expect(prePlan.equivalentToRegister.map((m) => m.version)).toEqual([1]);
    expect(prePlan.pendingMigrations.map((m) => m.version)).toEqual([2, 3, 4, 5, 6]);
    expect(prePlan.hasUserData).toBe(true);
    expect(prePlan.targetVersion).toBe(6);

    const result = await runMigrationsWithBackup(legacyDb, {
      saveBackup: async (bytes, targetVersion) => {
        backups.push({ bytes, targetVersion });
      },
      reopenDatabaseFromBytes: (bytes) => new SQL.Database(bytes),
    });

    expect(result.changed).toBe(true);
    expect(result.equivalentVersions).toEqual([1]);
    expect(result.appliedVersions).toEqual([2, 3, 4, 5, 6]);
    expect(result.backupSaved).toBe(true);
    expect(result.restoredFromBackup).toBe(false);
    expect(result.targetVersion).toBe(6);
    expect(backups).toHaveLength(1);
    expect(backups[0].targetVersion).toBe(6);
    expect(backups[0].bytes.length).toBeGreaterThan(0);

    const tables = getExistingTableNames(result.db);
    expect(tables.has('viagens')).toBe(true);
    expect(tables.has('schema_migrations')).toBe(true);

    const vehicles = queryAll<{ id: number; name: string; current_km: number }>(
      result.db,
      'SELECT id, name, current_km FROM vehicles'
    );
    expect(vehicles).toEqual([{ id: 1, name: 'Corolla XEi 2.0', current_km: 92450 }]);

    const parts = queryAll<{
      id: number;
      name: string;
      last_change_km: number;
      next_change_km: number | null;
      next_change_date: string;
    }>(
      result.db,
      'SELECT id, name, last_change_km, next_change_km, next_change_date FROM parts'
    );
    expect(parts).toEqual([
      {
        id: 1,
        name: 'Óleo do Motor',
        last_change_km: 88000,
        next_change_km: 98000,
        next_change_date: '2026-07-15',
      },
    ]);

    const history = queryAll<{ id: number; part_name: string; change_km: number }>(
      result.db,
      'SELECT id, part_name, change_km FROM maintenance_history'
    );
    expect(history).toEqual([{ id: 1, part_name: 'Óleo do Motor', change_km: 88000 }]);

    const settingsRows = queryAll<{ key: string; value: string }>(
      result.db,
      'SELECT key, value FROM settings'
    );
    const settingsMap = Object.fromEntries(settingsRows.map((s) => [s.key, s.value]));
    expect(settingsMap.theme).toBe('crimson');
    expect(settingsMap.bgStyle).toBe('oled');
    expect(settingsMap.gpsEnabled).toBe('0');
    expect(settingsMap.gpsCalibrationFactor).toBe('1.0');
    expect(settingsMap.autoUpdateEnabled).toBe('1');
    expect(settingsMap.alertWarningKm).toBe('500');
    expect(settingsMap.alertWarningDays).toBe('30');
    expect(settingsMap.schema_version).toBe('6');

    result.db.close();
  });

  it('banco "legado antigo" com colunas ausentes: adiciona tabelas/colunas via PRAGMA table_info com defaults seguros e todos os recursos funcionam', async () => {
    const ancientDb = createAncientMinimalLegacyDatabase();
    const backups: Array<{ bytes: Uint8Array; targetVersion: number }> = [];

    const prePlan = inspectMigrationPlan(ancientDb);
    expect(prePlan.hasUserData).toBe(true);
    expect(prePlan.drift.missingTables).toEqual(['maintenance_history', 'settings', 'viagens']);
    expect(prePlan.drift.missingColumns.map((c) => `${c.table}.${c.column}`)).toEqual([
      'vehicles.plate',
      'vehicles.tank_capacity',
      'vehicles.fuel_level',
      'vehicles.avg_consumption',
      'vehicles.is_active',
      'parts.category',
      'parts.interval_months',
      'parts.interval_days',
      'parts.due_date',
      'parts.next_change_km',
      'parts.next_change_date',
    ]);

    const result = await runMigrationsWithBackup(ancientDb, {
      saveBackup: async (bytes, targetVersion) => {
        backups.push({ bytes, targetVersion });
      },
      reopenDatabaseFromBytes: (bytes) => new SQL.Database(bytes),
    });

    expect(result.changed).toBe(true);
    expect(result.backupSaved).toBe(true);
    expect(result.restoredFromBackup).toBe(false);
    expect(backups).toHaveLength(1);

    // Após migrações, nenhum drift de tabela/coluna permanece
    const postDrift = inspectSchemaDrift(result.db);
    expect(postDrift.missingTables).toEqual([]);
    expect(postDrift.missingColumns).toEqual([]);

    for (const spec of EXPECTED_SCHEMA) {
      const cols = getTableColumnNames(result.db, spec.name);
      for (const expectedCol of spec.columns) {
        expect(cols.has(expectedCol.name.toLowerCase())).toBe(true);
      }
    }

    // Veículo antigo intacto e com valores padrão seguros para tanque/combustível/consumo
    const vehicles = queryAll<Vehicle>(result.db, 'SELECT * FROM vehicles');
    expect(vehicles).toHaveLength(1);
    expect(vehicles[0]).toEqual({
      id: 1,
      name: 'Fusca 1300',
      plate: '',
      current_km: 64200,
      tank_capacity: 50,
      fuel_level: 35,
      avg_consumption: 10.5,
      is_active: 0,
    });

    // Peça antiga intacta e com próximas trocas calculadas a partir dos defaults migrados
    const parts = queryAll<Part>(result.db, 'SELECT * FROM parts');
    expect(parts).toHaveLength(1);
    expect(parts[0]).toEqual({
      id: 1,
      vehicle_id: 1,
      name: 'Óleo do Motor',
      category: 'motor',
      interval_km: 5000,
      interval_months: 12,
      interval_days: 0,
      last_change_km: 61500,
      last_change_date: '2026-05-10',
      due_date: '',
      next_change_km: 66500,
      next_change_date: '2027-05-10',
    });

    // Todos os recursos atuais operam normalmente sobre o banco migrado:
    // 1) Abastecimento, nível de combustível, reserva e autonomia
    result.db.run(
      'UPDATE vehicles SET fuel_level = MIN(tank_capacity, fuel_level + ?) WHERE id = ?',
      [10, 1]
    );
    result.db.run('UPDATE vehicles SET avg_consumption = ?, is_active = 1 WHERE id = ?', [9.2, 1]);
    const updatedVehicle = queryAll<Vehicle>(result.db, 'SELECT * FROM vehicles WHERE id = 1')[0];
    expect(updatedVehicle.fuel_level).toBe(45);
    const autonomyKm = updatedVehicle.fuel_level * updatedVehicle.avg_consumption;
    const reserveThresholdLiters = updatedVehicle.tank_capacity * 0.2;
    expect(autonomyKm).toBeCloseTo(414, 1);
    expect(reserveThresholdLiters).toBe(10);

    // 2) Cálculo de desgaste de peça com os defaults migrados
    const stats = calculatePartStats(parts[0], updatedVehicle.current_km);
    expect(stats.wearPercent).toBeGreaterThanOrEqual(54);
    expect(stats.remainingKm).toBe(2300);

    // 3) Histórico de manutenção
    result.db.run(
      `INSERT INTO maintenance_history (vehicle_id, part_name, change_km, change_date)
       VALUES (1, 'Óleo do Motor', 64200, '2026-11-30')`
    );
    const history = queryAll<{ part_name: string; change_km: number }>(
      result.db,
      'SELECT part_name, change_km FROM maintenance_history'
    );
    expect(history).toEqual([{ part_name: 'Óleo do Motor', change_km: 64200 }]);

    // 4) Settings padrão + leitura normalizada
    const settingsRows = queryAll<{ key: string; value: string }>(
      result.db,
      'SELECT key, value FROM settings'
    );
    const normalized = normalizeSettingsMap(
      Object.fromEntries(settingsRows.map((r) => [r.key, r.value]))
    );
    expect(normalized.theme).toBe('navy');
    expect(normalized.bgStyle).toBe('gradient');
    expect(normalized.gpsEnabled).toBe(false);
    expect(normalized.gpsCalibrationFactor).toBe(1.0);
    expect(normalized.alertWarningKm).toBe(500);
    expect(normalized.alertWarningDays).toBe(30);

    // 5) Viagens GPS
    result.db.run(
      `INSERT INTO viagens (veiculo_id, inicio, fim, distancia_m, vel_max, vel_media, origem)
       VALUES (1, '2026-11-30T10:00:00.000Z', '2026-11-30T10:20:00.000Z', 8450, 72.5, 25.3, 'auto')`
    );
    const trips = queryAll<{ distancia_m: number; origem: string }>(
      result.db,
      'SELECT distancia_m, origem FROM viagens'
    );
    expect(trips).toEqual([{ distancia_m: 8450, origem: 'auto' }]);

    result.db.close();
  });

  it('importação de arquivo .sqlite antigo: migra com backup prévio sem perder linhas', async () => {
    const oldDb = createLegacyV1DatabaseWithRealData();
    const exportedOldBytes = oldDb.export();
    oldDb.close();

    const importedDb = new SQL.Database(exportedOldBytes);
    let savedBackupBytes: Uint8Array | null = null;
    let savedTargetVer = 0;

    const result = await runMigrationsWithBackup(importedDb, {
      saveBackup: async (bytes, targetVersion) => {
        savedBackupBytes = bytes;
        savedTargetVer = targetVersion;
      },
      reopenDatabaseFromBytes: (bytes) => new SQL.Database(bytes),
    });

    expect(result.backupSaved).toBe(true);
    expect(savedBackupBytes).not.toBeNull();
    expect(savedTargetVer).toBe(6);
    expect(result.equivalentVersions).toEqual([1]);
    expect(result.appliedVersions).toEqual([2, 3, 4, 5, 6]);
    expect(getExistingTableNames(result.db).has('viagens')).toBe(true);

    const vehicles = queryAll<{ name: string; current_km: number }>(
      result.db,
      'SELECT name, current_km FROM vehicles'
    );
    expect(vehicles).toEqual([{ name: 'Corolla XEi 2.0', current_km: 92450 }]);

    result.db.close();
  });

  it('banco já na versão atual (sem drift): não repete migrações nem altera dados existentes', async () => {
    const db = new SQL.Database();
    runMigrations(db);

    db.run(
      `INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
       VALUES (1, 'Uno Mille', 'XYZ-9999', 150320, 47, 30, 12.5, 1)`
    );
    db.run(
      `INSERT INTO viagens (veiculo_id, inicio, fim, distancia_m, vel_max, vel_media, origem)
       VALUES (1, '2026-02-01T10:00:00.000Z', '2026-02-01T10:30:00.000Z', 12400, 78, 24.8, 'auto')`
    );

    let backupCalled = false;
    const secondRun = await runMigrationsWithBackup(db, {
      saveBackup: async () => {
        backupCalled = true;
      },
      reopenDatabaseFromBytes: (bytes) => new SQL.Database(bytes),
    });

    expect(secondRun.changed).toBe(false);
    expect(secondRun.appliedVersions).toEqual([]);
    expect(secondRun.equivalentVersions).toEqual([]);
    expect(secondRun.backupSaved).toBe(false);
    expect(backupCalled).toBe(false);

    const trips = queryAll<{ distancia_m: number; origem: string }>(
      secondRun.db,
      'SELECT distancia_m, origem FROM viagens'
    );
    expect(trips).toEqual([{ distancia_m: 12400, origem: 'auto' }]);

    secondRun.db.close();
  });

  it('falha em migração pendente: faz rollback da transação e restaura o backup pré-migração', async () => {
    const legacyDb = createLegacyV1DatabaseWithRealData();
    const savedBackups: Uint8Array[] = [];

    const brokenMigrations: SqliteMigration[] = [
      ...DB_MIGRATIONS,
      {
        version: 7,
        name: '007_broken_migration',
        sql: `
          UPDATE vehicles SET current_km = 1;
          CREATE TABLE broken_table (
            id INTEGER PRIMARY KEY,
            invalid_syntax_here ???
          );
        `,
      },
    ];

    const result = await runMigrationsWithBackup(legacyDb, {
      migrations: brokenMigrations,
      saveBackup: async (bytes) => {
        savedBackups.push(bytes);
      },
      reopenDatabaseFromBytes: (bytes) => new SQL.Database(bytes),
    });

    expect(result.backupSaved).toBe(true);
    expect(savedBackups).toHaveLength(1);
    expect(result.restoredFromBackup).toBe(true);
    expect(result.error).toBeDefined();

    const tables = getExistingTableNames(result.db);
    expect(tables.has('broken_table')).toBe(false);
    expect(tables.has('viagens')).toBe(false);
    expect(tables.has('schema_migrations')).toBe(false);

    const vehicles = queryAll<{ id: number; name: string; current_km: number }>(
      result.db,
      'SELECT id, name, current_km FROM vehicles'
    );
    expect(vehicles).toEqual([{ id: 1, name: 'Corolla XEi 2.0', current_km: 92450 }]);

    const settings = queryAll<{ key: string; value: string }>(
      result.db,
      'SELECT key, value FROM settings'
    );
    expect(Object.fromEntries(settings.map((s) => [s.key, s.value]))).toEqual({
      theme: 'crimson',
      bgStyle: 'oled',
    });

    result.db.close();
  });
});
