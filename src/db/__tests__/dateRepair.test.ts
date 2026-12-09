import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SqlJsStatic } from 'sql.js';
import { collectDbClockAnchorDates, repairCorruptedFutureDates } from '../dateRepair';
import { runMigrations } from '../migrations';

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

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dateRepair — correção automática de datas futuras afetadas e backup prévio', () => {
  it('faz backup automático ANTES de reparar datas futuras e recalcula trocas a partir das datas reais sem alterar vencimentos legítimos', async () => {
    const lsStore = new Map<string, string>([
      ['car_control_trusted_clock_v1', JSON.stringify({ trustedMs: new Date(2029, 10, 30).getTime() })],
      ['car_control_last_daily_backup_day_v1', '2029-11-30'],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => lsStore.get(k) ?? null,
      setItem: (k: string, v: string) => lsStore.set(k, v),
      removeItem: (k: string) => lsStore.delete(k),
    });

    const db = new SQL.Database();
    runMigrations(db);

    db.run(
      `INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
       VALUES (1, 'Civic', 'BRA-2E19', 78450, 56, 38, 11.8, 1)`
    );

    // Histórico real anterior para Bateria 12V (2025-11-30) + um registro futuro corrompido (2029-11-30)
    db.run(
      `INSERT INTO maintenance_history (vehicle_id, part_name, change_km, change_date) VALUES
       (1, 'Bateria 12V', 45000, '2025-11-30'),
       (1, 'Bateria 12V', 78000, '2029-11-30')`
    );

    // 1) Peça com last_change_date corrompido (2029-11-30), tendo histórico real em 2025-11-30 (intervalo 30 meses -> 2028-05-30)
    db.run(
      `INSERT INTO parts (vehicle_id, name, category, last_change_km, last_change_date, next_change_km, next_change_date) VALUES
       (1, 'Bateria 12V', 'eletrica', 78000, '2029-11-30', NULL, '2032-05-30'),
       (1, 'Alinhamento', 'pneus', 78450, '2029-11-30', 88450, '2030-05-30'),
       (1, 'Óleo do Motor', 'motor', 71000, '2026-06-01', 81000, '2027-06-01')`
    );

    // Configurações e viagens afetadas pelo relógio futuro
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gpsLastKmAt', '2029-11-30T14:00:00.000Z')");
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('lastUpdateCheckAt', '2029-11-30T14:00:00.000Z')");
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('lastAppUseAt', '2029-11-30T14:00:00.000Z')");
    db.run(
      `INSERT INTO viagens (veiculo_id, inicio, fim, distancia_m, vel_max, vel_media, origem)
       VALUES (1, '2029-11-30T13:00:00.000Z', '2029-11-30T13:45:00.000Z', 12000, 80, 45, 'auto')`
    );

    const savedBackups: Array<{ bytes: Uint8Array; hasCorruptedDateInBackup: boolean }> = [];
    const realNowMs = new Date(2026, 11, 9, 10, 0, 0).getTime();

    const result = await repairCorruptedFutureDates(db, {
      rawNowMs: realNowMs,
      saveBackup: async (bytes) => {
        const snapshotDb = new SQL.Database(bytes);
        const stmt = snapshotDb.prepare("SELECT last_change_date FROM parts WHERE name = 'Alinhamento'");
        stmt.step();
        const row = stmt.getAsObject() as { last_change_date?: string };
        stmt.free();
        snapshotDb.close();
        savedBackups.push({
          bytes,
          hasCorruptedDateInBackup: row.last_change_date === '2029-11-30',
        });
      },
    });

    expect(result.repaired).toBe(true);
    expect(result.backupSaved).toBe(true);
    expect(result.repairedPartsCount).toBe(2);
    expect(result.repairedHistoryCount).toBe(1);
    expect(result.repairedSettingsCount).toBe(3);
    expect(result.repairedTripsCount).toBe(1);
    expect(result.cleanedLocalStorage).toBe(true);

    // Backup foi salvo ANTES de corrigir o banco (ainda continha 2029-11-30)
    expect(savedBackups).toHaveLength(1);
    expect(savedBackups[0].hasCorruptedDateInBackup).toBe(true);

    // Bateria recalculada para a data real do histórico (2025-11-30) + 30 meses = 2028-05-30
    const partsMap = new Map<string, { last: string; next: string }>();
    const pStmt = db.prepare('SELECT name, last_change_date, next_change_date FROM parts');
    while (pStmt.step()) {
      const r = pStmt.getAsObject() as { name: string; last_change_date: string; next_change_date: string };
      partsMap.set(r.name, { last: r.last_change_date, next: r.next_change_date });
    }
    pStmt.free();

    expect(partsMap.get('Bateria 12V')).toEqual({ last: '2025-11-30', next: '2028-05-30' });
    // Alinhamento sem histórico válido anterior -> hoje (2026-12-09) + 6 meses = 2027-06-09
    expect(partsMap.get('Alinhamento')).toEqual({ last: '2026-12-09', next: '2027-06-09' });
    // Óleo do Motor já estava válido -> intocado
    expect(partsMap.get('Óleo do Motor')).toEqual({ last: '2026-06-01', next: '2027-06-01' });

    // localStorage futuro removido
    expect(lsStore.get('car_control_trusted_clock_v1')).toBeUndefined();
    expect(lsStore.get('car_control_last_daily_backup_day_v1')).toBeUndefined();

    // Segunda execução é idempotente e não gera outro backup
    const secondRun = await repairCorruptedFutureDates(db, {
      rawNowMs: realNowMs,
      saveBackup: async () => {
        throw new Error('Não deve salvar backup quando não há corrupção');
      },
    });
    expect(secondRun.repaired).toBe(false);
    expect(secondRun.backupSaved).toBe(false);

    db.close();
  });

  it('não repara enquanto o relógio do aparelho for < 2024 e coleta apenas datas reais de atividade (sem next_change_date)', async () => {
    const db = new SQL.Database();
    runMigrations(db);

    db.run(
      `INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
       VALUES (1, 'Civic', 'BRA-2E19', 78450, 56, 38, 11.8, 1)`
    );
    db.run(
      `INSERT INTO parts (vehicle_id, name, category, last_change_km, last_change_date, next_change_km, next_change_date)
       VALUES (1, 'Óleo', 'motor', 70000, '2026-10-01', 80000, '2029-11-30')`
    );
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('lastFuelAt', '2026-12-05T12:00:00.000Z')");
    db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('lastKmAdjustedAt', '2026-12-07T08:30:00.000Z')");

    const res2018 = await repairCorruptedFutureDates(db, {
      rawNowMs: new Date(2018, 0, 1, 0, 0, 0).getTime(),
      saveBackup: async () => {},
    });
    expect(res2018.repaired).toBe(false);

    const anchors = collectDbClockAnchorDates(db);
    expect(anchors).toContain('2026-10-01');
    expect(anchors).toContain('2026-12-05T12:00:00.000Z');
    expect(anchors).toContain('2026-12-07T08:30:00.000Z');
    // Jamais incluir next_change_date nas datas âncora!
    expect(anchors).not.toContain('2029-11-30');

    db.close();
  });
});
