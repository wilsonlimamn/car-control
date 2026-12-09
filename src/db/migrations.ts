import type { Database } from 'sql.js';
import { addToIsoDate, isValidIsoDate } from '../utils/calculations';
import { DB_SCHEMA_SQL } from './schema';

export interface ExpectedColumnSpec {
  name: string;
  addColumnSql: string;
}

export interface ExpectedTableSpec {
  name: string;
  createSql: string;
  columns: ExpectedColumnSpec[];
}

export interface MissingColumnInfo {
  table: string;
  column: string;
  addColumnSql: string;
}

export interface SchemaDriftReport {
  missingTables: string[];
  missingColumns: MissingColumnInfo[];
}

export const EXPECTED_SCHEMA: ExpectedTableSpec[] = [
  {
    name: 'vehicles',
    createSql: `
      CREATE TABLE IF NOT EXISTS vehicles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        plate TEXT DEFAULT '',
        current_km INTEGER NOT NULL DEFAULT 0,
        tank_capacity REAL NOT NULL DEFAULT 50,
        fuel_level REAL NOT NULL DEFAULT 35,
        avg_consumption REAL NOT NULL DEFAULT 10.5,
        is_active INTEGER NOT NULL DEFAULT 0
      );
    `,
    columns: [
      { name: 'id', addColumnSql: 'id INTEGER' },
      { name: 'name', addColumnSql: "name TEXT NOT NULL DEFAULT 'Meu Veículo'" },
      { name: 'plate', addColumnSql: "plate TEXT DEFAULT ''" },
      { name: 'current_km', addColumnSql: 'current_km INTEGER NOT NULL DEFAULT 0' },
      { name: 'tank_capacity', addColumnSql: 'tank_capacity REAL NOT NULL DEFAULT 50' },
      { name: 'fuel_level', addColumnSql: 'fuel_level REAL NOT NULL DEFAULT 35' },
      { name: 'avg_consumption', addColumnSql: 'avg_consumption REAL NOT NULL DEFAULT 10.5' },
      { name: 'is_active', addColumnSql: 'is_active INTEGER NOT NULL DEFAULT 0' },
    ],
  },
  {
    name: 'parts',
    createSql: `
      CREATE TABLE IF NOT EXISTS parts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vehicle_id INTEGER NOT NULL DEFAULT 1,
        name TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'motor',
        interval_km INTEGER NOT NULL DEFAULT 0,
        interval_months INTEGER NOT NULL DEFAULT 0,
        interval_days INTEGER NOT NULL DEFAULT 0,
        last_change_km INTEGER NOT NULL DEFAULT 0,
        last_change_date TEXT NOT NULL DEFAULT '2025-01-01',
        due_date TEXT NOT NULL DEFAULT '',
        next_change_km INTEGER DEFAULT NULL,
        next_change_date TEXT NOT NULL DEFAULT ''
      );
    `,
    columns: [
      { name: 'id', addColumnSql: 'id INTEGER' },
      { name: 'vehicle_id', addColumnSql: 'vehicle_id INTEGER NOT NULL DEFAULT 1' },
      { name: 'name', addColumnSql: "name TEXT NOT NULL DEFAULT ''" },
      { name: 'category', addColumnSql: "category TEXT NOT NULL DEFAULT 'motor'" },
      { name: 'interval_km', addColumnSql: 'interval_km INTEGER NOT NULL DEFAULT 10000' },
      { name: 'interval_months', addColumnSql: 'interval_months INTEGER NOT NULL DEFAULT 12' },
      { name: 'interval_days', addColumnSql: 'interval_days INTEGER NOT NULL DEFAULT 0' },
      { name: 'last_change_km', addColumnSql: 'last_change_km INTEGER NOT NULL DEFAULT 0' },
      { name: 'last_change_date', addColumnSql: "last_change_date TEXT NOT NULL DEFAULT '2025-01-01'" },
      { name: 'due_date', addColumnSql: "due_date TEXT NOT NULL DEFAULT ''" },
      { name: 'next_change_km', addColumnSql: 'next_change_km INTEGER DEFAULT NULL' },
      { name: 'next_change_date', addColumnSql: "next_change_date TEXT NOT NULL DEFAULT ''" },
    ],
  },
  {
    name: 'maintenance_history',
    createSql: `
      CREATE TABLE IF NOT EXISTS maintenance_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vehicle_id INTEGER NOT NULL DEFAULT 1,
        part_name TEXT NOT NULL DEFAULT '',
        change_km INTEGER NOT NULL DEFAULT 0,
        change_date TEXT NOT NULL DEFAULT '2025-01-01'
      );
    `,
    columns: [
      { name: 'id', addColumnSql: 'id INTEGER' },
      { name: 'vehicle_id', addColumnSql: 'vehicle_id INTEGER NOT NULL DEFAULT 1' },
      { name: 'part_name', addColumnSql: "part_name TEXT NOT NULL DEFAULT ''" },
      { name: 'change_km', addColumnSql: 'change_km INTEGER NOT NULL DEFAULT 0' },
      { name: 'change_date', addColumnSql: "change_date TEXT NOT NULL DEFAULT '2025-01-01'" },
    ],
  },
  {
    name: 'settings',
    createSql: `
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT ''
      );
    `,
    columns: [
      { name: 'key', addColumnSql: 'key TEXT' },
      { name: 'value', addColumnSql: "value TEXT NOT NULL DEFAULT ''" },
    ],
  },
  {
    name: 'viagens',
    createSql: `
      CREATE TABLE IF NOT EXISTS viagens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        veiculo_id INTEGER NOT NULL DEFAULT 0,
        inicio TEXT NOT NULL DEFAULT '',
        fim TEXT,
        distancia_m INTEGER NOT NULL DEFAULT 0,
        vel_max REAL NOT NULL DEFAULT 0,
        vel_media REAL NOT NULL DEFAULT 0,
        origem TEXT NOT NULL DEFAULT 'auto'
      );
      CREATE INDEX IF NOT EXISTS idx_viagens_veiculo_inicio
        ON viagens (veiculo_id, inicio);
    `,
    columns: [
      { name: 'id', addColumnSql: 'id INTEGER' },
      { name: 'veiculo_id', addColumnSql: 'veiculo_id INTEGER NOT NULL DEFAULT 0' },
      { name: 'inicio', addColumnSql: "inicio TEXT NOT NULL DEFAULT ''" },
      { name: 'fim', addColumnSql: 'fim TEXT' },
      { name: 'distancia_m', addColumnSql: 'distancia_m INTEGER NOT NULL DEFAULT 0' },
      { name: 'vel_max', addColumnSql: 'vel_max REAL NOT NULL DEFAULT 0' },
      { name: 'vel_media', addColumnSql: 'vel_media REAL NOT NULL DEFAULT 0' },
      { name: 'origem', addColumnSql: "origem TEXT NOT NULL DEFAULT 'auto'" },
    ],
  },
];

export interface SqliteMigration {
  version: number;
  name: string;
  sql: string | ((db: Database) => string);
  isEquivalent?: (db: Database, existingTables: Set<string>) => boolean;
  alwaysCheckDrift?: boolean;
}

const LEGACY_V1_TABLES = ['vehicles', 'parts', 'maintenance_history', 'settings'] as const;

export function getExistingTableNames(db: Database): Set<string> {
  const tables = new Set<string>();
  const stmt = db.prepare("SELECT name FROM sqlite_master WHERE type='table'");
  try {
    while (stmt.step()) {
      const row = stmt.getAsObject() as { name?: string };
      if (typeof row.name === 'string' && row.name.length > 0) {
        tables.add(row.name);
      }
    }
  } finally {
    stmt.free();
  }
  return tables;
}

export function getTableColumnNames(db: Database, tableName: string): Set<string> {
  const cols = new Set<string>();
  const isKnown = EXPECTED_SCHEMA.some((t) => t.name === tableName);
  if (!isKnown) return cols;
  const stmt = db.prepare(`PRAGMA table_info("${tableName}")`);
  try {
    while (stmt.step()) {
      const row = stmt.getAsObject() as { name?: string };
      if (typeof row.name === 'string' && row.name.length > 0) {
        cols.add(row.name.toLowerCase());
      }
    }
  } finally {
    stmt.free();
  }
  return cols;
}

export function inspectSchemaDrift(
  db: Database,
  existingTables?: Set<string>
): SchemaDriftReport {
  const tables = existingTables || getExistingTableNames(db);
  const missingTables: string[] = [];
  const missingColumns: MissingColumnInfo[] = [];

  for (const spec of EXPECTED_SCHEMA) {
    if (!tables.has(spec.name)) {
      missingTables.push(spec.name);
      continue;
    }
    const actualCols = getTableColumnNames(db, spec.name);
    for (const col of spec.columns) {
      if (!actualCols.has(col.name.toLowerCase())) {
        missingColumns.push({
          table: spec.name,
          column: col.name,
          addColumnSql: col.addColumnSql,
        });
      }
    }
  }

  return { missingTables, missingColumns };
}

export function buildAdditiveSchemaSql(db: Database): string {
  const existingTables = getExistingTableNames(db);
  const drift = inspectSchemaDrift(db, existingTables);
  const statements: string[] = [];

  for (const tblName of drift.missingTables) {
    const spec = EXPECTED_SCHEMA.find((t) => t.name === tblName);
    if (spec) {
      statements.push(spec.createSql);
    }
  }

  for (const col of drift.missingColumns) {
    statements.push(`ALTER TABLE "${col.table}" ADD COLUMN ${col.addColumnSql};`);
  }

  // Ensure settings defaults exist without altering user preferences
  statements.push(`
    INSERT OR IGNORE INTO settings (key, value) VALUES ('theme', 'navy');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('bgStyle', 'gradient');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('gpsEnabled', '0');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('gpsCalibrationFactor', '1.0');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('autoUpdateEnabled', '1');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('lastUpdateCheckAt', '');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('alertWarningKm', '500');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('alertWarningDays', '30');
  `);

  return statements.join('\n');
}

function migratePartsToNextChangeModel(db: Database): string {
  const cols = getTableColumnNames(db, 'parts');
  if (!cols.has('next_change_km')) {
    db.run('ALTER TABLE "parts" ADD COLUMN next_change_km INTEGER DEFAULT NULL;');
  }
  if (!cols.has('next_change_date')) {
    db.run('ALTER TABLE "parts" ADD COLUMN next_change_date TEXT NOT NULL DEFAULT \'\';');
  }

  const updatedCols = getTableColumnNames(db, 'parts');
  const hasIntervalKm = updatedCols.has('interval_km');
  const hasIntervalMonths = updatedCols.has('interval_months');
  const hasIntervalDays = updatedCols.has('interval_days');
  const hasDueDate = updatedCols.has('due_date');

  const selectCols = [
    'id',
    'last_change_km',
    'last_change_date',
    'next_change_km',
    'next_change_date',
    hasIntervalKm ? 'interval_km' : '0 AS interval_km',
    hasIntervalMonths ? 'interval_months' : '0 AS interval_months',
    hasIntervalDays ? 'interval_days' : '0 AS interval_days',
    hasDueDate ? 'due_date' : "'' AS due_date",
  ].join(', ');

  const rows: Array<{
    id: number;
    last_change_km: number;
    last_change_date: string;
    next_change_km: number | null;
    next_change_date: string;
    interval_km: number;
    interval_months: number;
    interval_days: number;
    due_date: string;
  }> = [];

  const stmt = db.prepare(`SELECT ${selectCols} FROM parts`);
  try {
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as (typeof rows)[number]);
    }
  } finally {
    stmt.free();
  }

  for (const row of rows) {
    const existingNextKm =
      typeof row.next_change_km === 'number' && Number.isFinite(row.next_change_km) && row.next_change_km > 0
        ? row.next_change_km
        : null;
    const existingNextDate =
      typeof row.next_change_date === 'string' && isValidIsoDate(row.next_change_date)
        ? row.next_change_date.trim()
        : '';

    let computedNextKm: number | null = existingNextKm;
    if (computedNextKm === null && Number(row.interval_km) > 0) {
      computedNextKm = Math.max(0, Number(row.last_change_km || 0)) + Math.round(Number(row.interval_km));
    }

    let computedNextDate = existingNextDate;
    if (!computedNextDate) {
      const legacyDue = typeof row.due_date === 'string' ? row.due_date.trim() : '';
      if (isValidIsoDate(legacyDue)) {
        computedNextDate = legacyDue;
      } else {
        const months = Math.max(0, Math.round(Number(row.interval_months) || 0));
        const days = Math.max(0, Math.round(Number(row.interval_days) || 0));
        if ((months > 0 || days > 0) && isValidIsoDate(row.last_change_date)) {
          computedNextDate = addToIsoDate(row.last_change_date, months, days);
        }
      }
    }

    if (computedNextKm !== row.next_change_km || computedNextDate !== (row.next_change_date || '')) {
      db.run('UPDATE parts SET next_change_km = ?, next_change_date = ? WHERE id = ?', [
        computedNextKm,
        computedNextDate,
        row.id,
      ]);
    }
  }

  return `
    INSERT OR IGNORE INTO settings (key, value) VALUES ('alertWarningKm', '500');
    INSERT OR IGNORE INTO settings (key, value) VALUES ('alertWarningDays', '30');
    INSERT OR REPLACE INTO settings (key, value) VALUES ('schema_version', '6');
    PRAGMA user_version = 6;
  `;
}

export const DB_MIGRATIONS: SqliteMigration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    sql: DB_SCHEMA_SQL,
    isEquivalent: (_db, existingTables) =>
      LEGACY_V1_TABLES.every((tbl) => existingTables.has(tbl)),
  },
  {
    version: 2,
    name: '002_create_viagens_and_gps_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS viagens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        veiculo_id INTEGER NOT NULL,
        inicio TEXT NOT NULL,
        fim TEXT,
        distancia_m INTEGER NOT NULL DEFAULT 0,
        vel_max REAL NOT NULL DEFAULT 0,
        vel_media REAL NOT NULL DEFAULT 0,
        origem TEXT NOT NULL DEFAULT 'auto'
      );

      CREATE INDEX IF NOT EXISTS idx_viagens_veiculo_inicio
        ON viagens (veiculo_id, inicio);

      INSERT OR IGNORE INTO settings (key, value) VALUES ('gpsEnabled', '0');
      INSERT OR IGNORE INTO settings (key, value) VALUES ('gpsCalibrationFactor', '1.0');
    `,
    isEquivalent: (_db, existingTables) => {
      if (!existingTables.has('viagens')) return false;
      const drift = inspectSchemaDrift(_db, existingTables);
      const viagensMissing = drift.missingColumns.some((c) => c.table === 'viagens');
      return !viagensMissing;
    },
  },
  {
    version: 3,
    name: '003_additive_columns_parity',
    sql: (db) => buildAdditiveSchemaSql(db),
    alwaysCheckDrift: true,
    isEquivalent: (db, existingTables) => {
      const drift = inspectSchemaDrift(db, existingTables);
      return drift.missingTables.length === 0 && drift.missingColumns.length === 0;
    },
  },
  {
    version: 4,
    name: '004_parts_date_parameters',
    sql: (db) => {
      const cols = getTableColumnNames(db, 'parts');
      const stmts: string[] = [];
      if (!cols.has('interval_days')) {
        stmts.push('ALTER TABLE "parts" ADD COLUMN interval_days INTEGER NOT NULL DEFAULT 0;');
      }
      if (!cols.has('due_date')) {
        stmts.push('ALTER TABLE "parts" ADD COLUMN due_date TEXT NOT NULL DEFAULT \'\';');
      }
      return stmts.join('\n');
    },
    isEquivalent: (db, existingTables) => {
      if (!existingTables.has('parts')) return false;
      const cols = getTableColumnNames(db, 'parts');
      return cols.has('interval_days') && cols.has('due_date');
    },
  },
  {
    version: 5,
    name: '005_auto_update_and_schema_version',
    sql: `
      INSERT OR IGNORE INTO settings (key, value) VALUES ('autoUpdateEnabled', '1');
      INSERT OR IGNORE INTO settings (key, value) VALUES ('lastUpdateCheckAt', '');
      INSERT OR REPLACE INTO settings (key, value) VALUES ('schema_version', '5');
      PRAGMA user_version = 5;
    `,
    isEquivalent: (db, existingTables) => {
      if (!existingTables.has('settings')) return false;
      const stmt = db.prepare(
        "SELECT value FROM settings WHERE key = 'schema_version' LIMIT 1"
      );
      try {
        if (!stmt.step()) return false;
        const row = stmt.getAsObject() as { value?: string };
        return Number(row.value) >= 5;
      } finally {
        stmt.free();
      }
    },
  },
  {
    version: 6,
    name: '006_parts_next_change_dates',
    sql: (db) => migratePartsToNextChangeModel(db),
    isEquivalent: (db, existingTables) => {
      if (!existingTables.has('parts') || !existingTables.has('settings')) return false;
      const cols = getTableColumnNames(db, 'parts');
      if (!cols.has('next_change_km') || !cols.has('next_change_date')) return false;
      const stmt = db.prepare(
        "SELECT value FROM settings WHERE key = 'schema_version' LIMIT 1"
      );
      try {
        if (!stmt.step()) return false;
        const row = stmt.getAsObject() as { value?: string };
        return Number(row.value) >= 6;
      } finally {
        stmt.free();
      }
    },
  },
];

export const LATEST_SCHEMA_VERSION = DB_MIGRATIONS.reduce(
  (max, m) => Math.max(max, m.version),
  1
);

export interface MigrationPlan {
  existingTables: Set<string>;
  alreadyApplied: Set<number>;
  equivalentToRegister: SqliteMigration[];
  pendingMigrations: SqliteMigration[];
  drift: SchemaDriftReport;
  hasUserData: boolean;
  targetVersion: number;
}

export interface RunMigrationsResult {
  changed: boolean;
  appliedVersions: number[];
  equivalentVersions: number[];
}

export interface RunMigrationsWithBackupResult extends RunMigrationsResult {
  db: Database;
  backupSaved: boolean;
  restoredFromBackup: boolean;
  targetVersion: number;
  error?: Error;
}

export interface RunMigrationsWithBackupOptions {
  migrations?: SqliteMigration[];
  saveBackup?: (bytes: Uint8Array, targetVersion: number) => Promise<unknown>;
  loadSavedBackupBytes?: () => Promise<Uint8Array | null>;
  reopenDatabaseFromBytes: (bytes: Uint8Array) => Database;
}

function tableHasAnyRows(db: Database, tableName: string): boolean {
  const stmt = db.prepare(`SELECT 1 AS hit FROM "${tableName}" LIMIT 1`);
  try {
    return stmt.step();
  } finally {
    stmt.free();
  }
}

export function databaseHasUserData(db: Database, existingTables?: Set<string>): boolean {
  const tables = existingTables || getExistingTableNames(db);
  for (const tbl of ['vehicles', 'parts', 'maintenance_history', 'viagens']) {
    if (tables.has(tbl) && tableHasAnyRows(db, tbl)) {
      return true;
    }
  }
  if (tables.has('settings')) {
    const cols = getTableColumnNames(db, 'settings');
    if (cols.has('key') && cols.has('value')) {
      const stmt = db.prepare(
        "SELECT 1 AS hit FROM settings WHERE key NOT IN ('theme', 'bgStyle') OR (key = 'theme' AND value != 'navy') OR (key = 'bgStyle' AND value != 'gradient') LIMIT 1"
      );
      try {
        if (stmt.step()) return true;
      } finally {
        stmt.free();
      }
    } else if (tableHasAnyRows(db, 'settings')) {
      return true;
    }
  }
  return false;
}

export function inspectMigrationPlan(
  db: Database,
  migrations: SqliteMigration[] = DB_MIGRATIONS
): MigrationPlan {
  const existingTables = getExistingTableNames(db);
  const alreadyApplied = new Set<number>();

  if (existingTables.has('schema_migrations')) {
    const stmt = db.prepare('SELECT version FROM schema_migrations');
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as { version?: number };
        if (typeof row.version === 'number') {
          alreadyApplied.add(row.version);
        }
      }
    } finally {
      stmt.free();
    }
  }

  const drift = inspectSchemaDrift(db, existingTables);
  const hasSchemaDrift = drift.missingTables.length > 0 || drift.missingColumns.length > 0;

  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  const equivalentToRegister: SqliteMigration[] = [];
  const pendingMigrations: SqliteMigration[] = [];

  for (const migration of ordered) {
    if (alreadyApplied.has(migration.version)) {
      if (migration.alwaysCheckDrift && hasSchemaDrift) {
        pendingMigrations.push(migration);
      }
      continue;
    }

    if (migration.isEquivalent && migration.isEquivalent(db, existingTables)) {
      equivalentToRegister.push(migration);
    } else {
      pendingMigrations.push(migration);
    }
  }

  const maxPending = pendingMigrations.reduce((max, m) => Math.max(max, m.version), 0);
  const maxAll = ordered.reduce((max, m) => Math.max(max, m.version), 1);

  return {
    existingTables,
    alreadyApplied,
    equivalentToRegister,
    pendingMigrations,
    drift,
    hasUserData: databaseHasUserData(db, existingTables),
    targetVersion: maxPending > 0 ? maxPending : maxAll,
  };
}

export function runMigrations(
  db: Database,
  options: { migrations?: SqliteMigration[] } = {}
): RunMigrationsResult {
  const migrations = options.migrations || DB_MIGRATIONS;
  const plan = inspectMigrationPlan(db, migrations);

  if (
    plan.existingTables.has('schema_migrations') &&
    plan.equivalentToRegister.length === 0 &&
    plan.pendingMigrations.length === 0
  ) {
    return {
      changed: false,
      appliedVersions: [],
      equivalentVersions: [],
    };
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const nowIso = new Date().toISOString();
  const equivalentVersions: number[] = [];
  const appliedVersions: number[] = [];
  let changed = !plan.existingTables.has('schema_migrations');

  if (plan.equivalentToRegister.length > 0) {
    db.run('BEGIN TRANSACTION');
    try {
      for (const eqMig of plan.equivalentToRegister) {
        db.run(
          'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
          [eqMig.version, eqMig.name, nowIso]
        );
        equivalentVersions.push(eqMig.version);
      }
      db.run('COMMIT');
      changed = true;
    } catch (err) {
      try {
        db.run('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  for (const migration of plan.pendingMigrations) {
    db.run('BEGIN TRANSACTION');
    try {
      const sqlToRun = typeof migration.sql === 'function' ? migration.sql(db) : migration.sql;
      if (sqlToRun && sqlToRun.trim().length > 0) {
        db.run(sqlToRun);
      }
      db.run(
        'INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [migration.version, migration.name, nowIso]
      );
      db.run('COMMIT');
      appliedVersions.push(migration.version);
      changed = true;
    } catch (err) {
      try {
        db.run('ROLLBACK');
      } catch {
        // Ignore rollback failure
      }
      throw err;
    }
  }

  const latestApplied = plan.targetVersion;
  db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
    'schema_version',
    String(latestApplied),
  ]);
  db.run(`PRAGMA user_version = ${Math.max(1, Math.floor(latestApplied))};`);

  return {
    changed,
    appliedVersions,
    equivalentVersions,
  };
}

export async function runMigrationsWithBackup(
  db: Database,
  options: RunMigrationsWithBackupOptions
): Promise<RunMigrationsWithBackupResult> {
  const migrations = options.migrations || DB_MIGRATIONS;
  const plan = inspectMigrationPlan(db, migrations);

  if (
    plan.existingTables.has('schema_migrations') &&
    plan.equivalentToRegister.length === 0 &&
    plan.pendingMigrations.length === 0
  ) {
    return {
      db,
      changed: false,
      appliedVersions: [],
      equivalentVersions: [],
      backupSaved: false,
      restoredFromBackup: false,
      targetVersion: plan.targetVersion,
    };
  }

  let preMigrationBytes: Uint8Array | null = null;
  let backupSaved = false;

  if (plan.pendingMigrations.length > 0 && plan.hasUserData) {
    preMigrationBytes = db.export();
    if (options.saveBackup) {
      await options.saveBackup(preMigrationBytes, plan.targetVersion);
      backupSaved = true;
    }
  }

  try {
    const res = runMigrations(db, { migrations });
    preMigrationBytes = null;
    return {
      db,
      ...res,
      backupSaved,
      restoredFromBackup: false,
      targetVersion: plan.targetVersion,
    };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    let restoreBytes: Uint8Array | null = preMigrationBytes;

    if (!restoreBytes && options.loadSavedBackupBytes) {
      try {
        restoreBytes = await options.loadSavedBackupBytes();
      } catch {
        restoreBytes = null;
      }
    }

    if (restoreBytes && restoreBytes.length > 0) {
      try {
        db.close();
      } catch {
        // Ignore close error on failed instance
      }
      const restoredDb = options.reopenDatabaseFromBytes(restoreBytes);
      return {
        db: restoredDb,
        changed: false,
        appliedVersions: [],
        equivalentVersions: [],
        backupSaved,
        restoredFromBackup: true,
        targetVersion: plan.targetVersion,
        error,
      };
    }

    throw error;
  }
}
