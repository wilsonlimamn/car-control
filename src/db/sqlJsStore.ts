import type { Database, SqlJsStatic } from 'sql.js';
import { AppSettings, CategoryType, MaintenanceRecord, Part, TripOrigin, TripRecord, Vehicle } from '../types';
import {
  getCachedSqlEngine,
  hasWebAssemblySupport,
  prewarmAsmJsScript,
  recordBootError,
  recordBootStep,
  recordBootWarning,
  resolvePublicAssetPath,
  setBootAsmMode,
  setCachedSqlEngine,
} from '../utils/diagnostics';
import { formatDateDDMMYYYY, readAutoBackupBytes, savePreMigrationBackup } from './backupManager';
import { getTodayIso } from '../utils/calculations';
import {
  idbDelete,
  idbGet,
  IDB_LEGACY_JSON_KEY,
  LegacyJsonPayload,
  loadSqliteBytesWithFallback,
  LS_LEGACY_KEY,
  readSavedStorageMeta,
  saveSqliteBytesWithFallback,
} from './legacyIndexedDb';
import {
  getExistingTableNames,
  LATEST_SCHEMA_VERSION,
  runMigrations,
  runMigrationsWithBackup,
} from './migrations';
import {
  buildSampleDataset,
  DEFAULT_PARTS_TEMPLATE,
  hasSqliteMagicHeader,
  normalizeSettingsMap,
} from './schema';
import { AppSettingKey, BackupValidationResult, DataStore, PersistenceStatus } from './types';

export class SqlJsStore implements DataStore {
  public readonly engineName = 'sql.js' as const;
  private sqlEngine: SqlJsStatic | null = null;
  private dbInstance: Database | null = null;
  private initPromise: Promise<void> | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private persistTimer: number | null = null;
  private dirty = false;
  private lifecycleBound = false;

  private status: PersistenceStatus = {
    backend: readSavedStorageMeta()?.backend || 'none',
    lastSavedAtMs: readSavedStorageMeta()?.savedAtMs || null,
    lastError: null,
    saving: false,
    allFailed: false,
    engineDetail: 'sql.js',
  };
  private statusListeners: Array<(status: PersistenceStatus) => void> = [];

  private updateStatus(patch: Partial<PersistenceStatus>): void {
    this.status = { ...this.status, ...patch };
    const snapshot = { ...this.status };
    for (const cb of this.statusListeners) {
      try {
        cb(snapshot);
      } catch {
        // Ignore listener errors
      }
    }
  }

  public getPersistenceStatus(): PersistenceStatus {
    return { ...this.status };
  }

  public subscribePersistenceStatus(cb: (status: PersistenceStatus) => void): () => void {
    this.statusListeners.push(cb);
    return () => {
      this.statusListeners = this.statusListeners.filter((fn) => fn !== cb);
    };
  }

  private bindLifecycleFlush(): void {
    if (this.lifecycleBound || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    this.lifecycleBound = true;

    const handleFlush = () => {
      if (this.dirty || this.persistTimer !== null) {
        void this.flushPersist();
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        handleFlush();
      }
    });
    window.addEventListener('pagehide', handleFlush);
  }

  private schedulePersist(): void {
    if (!this.dbInstance) return;
    this.dirty = true;
    if (this.persistTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.persistTimer);
    }
    if (typeof window !== 'undefined') {
      this.persistTimer = window.setTimeout(() => {
        this.persistTimer = null;
        void this.flushPersist();
      }, 500);
    } else {
      void this.flushPersist();
    }
  }

  public async flushPersist(): Promise<boolean> {
    if (this.persistTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.dbInstance) {
      return false;
    }
    if (!this.dirty) {
      await this.persistChain;
      return !this.status.allFailed;
    }

    this.dirty = false;
    this.updateStatus({ saving: true });

    let savedOk = false;
    this.persistChain = this.persistChain.then(async () => {
      if (!this.dbInstance) return;
      let exported: Uint8Array | null = null;
      try {
        exported = this.dbInstance.export();
        const res = await saveSqliteBytesWithFallback(exported);
        if (res.backend !== 'none') {
          savedOk = true;
          this.updateStatus({
            backend: res.backend,
            lastSavedAtMs: res.savedAtMs || Date.now(),
            lastError: null,
            saving: false,
            allFailed: false,
          });
        } else {
          this.dirty = true;
          const errMsg = res.error || 'Falha ao gravar no IndexedDB e no localStorage';
          recordBootError(`Falha ao salvar banco: ${errMsg}`);
          this.updateStatus({
            backend: 'none',
            lastError: errMsg,
            saving: false,
            allFailed: true,
          });
        }
      } catch (err) {
        this.dirty = true;
        const msg = (err as Error)?.message || String(err);
        recordBootError(`Erro ao exportar/salvar banco: ${msg}`);
        this.updateStatus({
          lastError: msg,
          saving: false,
          allFailed: true,
        });
      } finally {
        exported = null;
      }
    });

    await this.persistChain;
    return savedOk;
  }

  public async retryPersistNow(): Promise<boolean> {
    if (!this.dbInstance) return false;
    this.dirty = true;
    return this.flushPersist();
  }

  private loadAsmJsScript(): Promise<SqlJsStatic> {
    return new Promise((resolve, reject) => {
      const win = window as unknown as {
        initSqlJs?: (config?: { locateFile?: (file: string) => string }) => Promise<SqlJsStatic>;
      };

      if (typeof win.initSqlJs === 'function') {
        win.initSqlJs().then(resolve).catch(reject);
        return;
      }

      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Timeout ao carregar sql-asm.js'));
        }
      }, 60000);

      const finishOk = () => {
        if (settled) return;
        if (typeof win.initSqlJs === 'function') {
          win.initSqlJs()
            .then((engine) => {
              if (!settled) {
                settled = true;
                window.clearTimeout(timer);
                resolve(engine);
              }
            })
            .catch((err) => {
              if (!settled) {
                settled = true;
                window.clearTimeout(timer);
                reject(err);
              }
            });
        } else {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error('initSqlJs indisponível após carregar sql-asm.js'));
        }
      };

      const finishErr = (msg: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error(msg));
      };

      let existing = document.querySelector('script[data-sql-asm="true"]') as HTMLScriptElement | null;
      if (existing) {
        const scriptState = existing.getAttribute('data-sql-asm-status');
        if (scriptState === 'loaded') {
          finishOk();
          return;
        }
        if (scriptState === 'error') {
          existing.parentNode?.removeChild(existing);
          existing = null;
        } else {
          existing.addEventListener('load', finishOk);
          existing.addEventListener('error', () => finishErr('Falha ao carregar sql-asm.js'));
          return;
        }
      }

      prewarmAsmJsScript();
      const prewarmed = document.querySelector('script[data-sql-asm="true"]') as HTMLScriptElement | null;
      if (prewarmed) {
        if (prewarmed.getAttribute('data-sql-asm-status') === 'loaded' || typeof win.initSqlJs === 'function') {
          finishOk();
          return;
        }
        prewarmed.addEventListener('load', finishOk);
        prewarmed.addEventListener('error', () => finishErr('Não foi possível carregar sql-asm.js'));
        return;
      }

      const script = document.createElement('script');
      script.src = resolvePublicAssetPath('sql-asm.js');
      script.async = true;
      script.setAttribute('data-sql-asm', 'true');
      script.setAttribute('data-sql-asm-status', 'loading');
      script.onload = () => {
        script.setAttribute('data-sql-asm-status', 'loaded');
        finishOk();
      };
      script.onerror = () => {
        script.setAttribute('data-sql-asm-status', 'error');
        finishErr('Não foi possível carregar sql-asm.js');
      };
      document.head.appendChild(script);
    });
  }

  private async loadEngine(): Promise<SqlJsStatic> {
    if (this.sqlEngine) return this.sqlEngine;

    const cachedEngine = getCachedSqlEngine();
    const wasmSupported = hasWebAssemblySupport();
    const wasmRuntimeReady =
      wasmSupported &&
      typeof BigInt === 'function' &&
      typeof BigInt64Array === 'function';

    if (cachedEngine !== 'asmjs' && wasmRuntimeReady) {
      let wasmBuffer: ArrayBuffer | null = null;
      try {
        recordBootStep('Importando sql.js (lazy)');
        const sqlModule = await import('sql.js');
        const initSqlJsFn =
          sqlModule.default ||
          (sqlModule as unknown as SqlJsStatic & ((cfg?: unknown) => Promise<SqlJsStatic>));

        recordBootStep('Carregando sql-wasm.wasm local');
        const res = await fetch(resolvePublicAssetPath('sql-wasm.wasm'));
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ao buscar sql-wasm.wasm`);
        }

        wasmBuffer = await res.arrayBuffer();
        recordBootStep('Iniciando… (SQLite WASM)');
        const binaryToPass = wasmBuffer;
        wasmBuffer = null;

        this.sqlEngine = await initSqlJsFn({ wasmBinary: binaryToPass });
        setCachedSqlEngine('wasm');
        setBootAsmMode(false);
        this.updateStatus({ engineDetail: 'sql.js (WebAssembly)' });
        recordBootStep('SQLite WASM pronto');
        return this.sqlEngine;
      } catch (wasmErr) {
        const msg = (wasmErr as Error)?.message || String(wasmErr);
        console.warn('Falha ao iniciar SQLite via WebAssembly, ativando fallback asm.js:', msg);
        recordBootWarning(`WASM indisponível; usando fallback asm.js: ${msg}`);
        setCachedSqlEngine('asmjs');
      } finally {
        wasmBuffer = null;
      }
    } else if (!wasmRuntimeReady) {
      setCachedSqlEngine('asmjs');
      recordBootStep('WebAssembly/BigInt ausente; usando modo compatível (asm.js)');
    } else {
      recordBootStep('Usando motor asm.js em cache');
    }

    setBootAsmMode(true);
    recordBootStep('Carregando banco em modo compatível (asm.js)…');
    this.sqlEngine = await this.loadAsmJsScript();
    setCachedSqlEngine('asmjs');
    this.updateStatus({ engineDetail: 'sql-asm.js (asm.js puro)' });
    recordBootStep('SQLite asm.js pronto');
    return this.sqlEngine;
  }

  private queryRows<T>(db: Database, sql: string, params: (string | number | null)[] = []): T[] {
    const stmt = db.prepare(sql);
    const rows: T[] = [];
    try {
      if (params.length > 0) {
        stmt.bind(params);
      }
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as unknown as T);
      }
    } finally {
      stmt.free();
    }
    return rows;
  }

  private async ensureTablesWithBackup(
    engine: SqlJsStatic,
    db: Database
  ): Promise<{ db: Database; changed: boolean; restoredFromBackup: boolean; error?: Error }> {
    let savedPreMigId: string | undefined;
    const res = await runMigrationsWithBackup(db, {
      saveBackup: async (bytes, targetVersion) => {
        const entry = await savePreMigrationBackup(bytes, targetVersion);
        savedPreMigId = entry?.id;
      },
      loadSavedBackupBytes: async () => {
        const latest = await readAutoBackupBytes(savedPreMigId);
        return latest ? latest.bytes : null;
      },
      reopenDatabaseFromBytes: (bytes) => new engine.Database(bytes),
    });
    if (res.restoredFromBackup && res.error) {
      recordBootWarning(`Migração falhou e banco foi restaurado do backup: ${res.error.message}`);
    }
    return {
      db: res.db,
      changed: res.changed,
      restoredFromBackup: res.restoredFromBackup,
      error: res.error,
    };
  }

  private ensureAlinhamentoPart(db: Database): boolean {
    let changed = false;
    const todayStr = new Date().toISOString().split('T')[0];
    const vehicles = this.queryRows<Vehicle>(db, 'SELECT id, current_km FROM vehicles');
    for (const v of vehicles) {
      const existing = this.queryRows<{ id: number }>(
        db,
        "SELECT id FROM parts WHERE vehicle_id = ? AND lower(name) = 'alinhamento' LIMIT 1",
        [v.id]
      );
      if (existing.length === 0) {
        db.run(
          `INSERT INTO parts (vehicle_id, name, category, interval_km, interval_months, last_change_km, last_change_date)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [v.id, 'Alinhamento', 'pneus', 10000, 6, v.current_km || 0, todayStr]
        );
        changed = true;
      }
    }
    return changed;
  }

  private importLegacyJsonIntoDb(db: Database, rawJson: string): boolean {
    try {
      const parsed = JSON.parse(rawJson) as LegacyJsonPayload;
      if (!parsed || !Array.isArray(parsed.vehicles)) return false;

      db.run('BEGIN TRANSACTION');
      try {
        for (const v of parsed.vehicles) {
          db.run(
            `INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              v.id,
              v.name,
              v.plate || '',
              v.current_km,
              v.tank_capacity,
              v.fuel_level,
              v.avg_consumption,
              v.is_active,
            ]
          );
        }

        if (Array.isArray(parsed.parts)) {
          for (const p of parsed.parts) {
            db.run(
              `INSERT INTO parts (id, vehicle_id, name, category, interval_km, interval_months, last_change_km, last_change_date)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                p.id,
                p.vehicle_id,
                p.name,
                p.category,
                p.interval_km,
                p.interval_months,
                p.last_change_km,
                p.last_change_date,
              ]
            );
          }
        }

        if (Array.isArray(parsed.history)) {
          for (const h of parsed.history) {
            db.run(
              `INSERT INTO maintenance_history (id, vehicle_id, part_name, change_km, change_date)
               VALUES (?, ?, ?, ?, ?)`,
              [h.id, h.vehicle_id, h.part_name, h.change_km, h.change_date]
            );
          }
        }

        if (parsed.settings && typeof parsed.settings === 'object') {
          for (const [k, val] of Object.entries(parsed.settings)) {
            db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, String(val)]);
          }
        }
        db.run('COMMIT');
        return true;
      } catch (innerErr) {
        db.run('ROLLBACK');
        throw innerErr;
      }
    } catch (err) {
      console.warn('Falha ao migrar JSON legado para SQLite:', err);
      return false;
    }
  }

  private getDb(): Database {
    if (!this.dbInstance) {
      throw new Error('Banco de dados não inicializado');
    }
    return this.dbInstance;
  }

  public async init(): Promise<void> {
    if (this.dbInstance) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      this.bindLifecycleFlush();
      const engine = await this.loadEngine();

      recordBootStep('Carregando banco salvo (IndexedDB / localStorage)');
      const loaded = await loadSqliteBytesWithFallback();
      let savedBytes: Uint8Array | null = loaded.bytes;
      let shouldPersistNow = false;

      let db: Database;
      if (savedBytes && savedBytes.length > 0) {
        recordBootStep(`Abrindo banco SQLite salvo (${loaded.source})`);
        try {
          db = new engine.Database(savedBytes);
          this.updateStatus({
            backend: loaded.source,
            lastSavedAtMs: loaded.savedAtMs || this.status.lastSavedAtMs,
            lastError: null,
            allFailed: false,
          });
        } catch (corruptErr) {
          console.warn('Banco SQLite salvo corrompido, criando novo banco:', corruptErr);
          recordBootError('Banco salvo inválido, recriando estrutura');
          db = new engine.Database();
          shouldPersistNow = true;
        } finally {
          savedBytes = null;
        }
      } else {
        savedBytes = null;
        recordBootStep('Nenhum banco salvo encontrado; iniciando estrutura');
        db = new engine.Database();
      }

      const migRes = await this.ensureTablesWithBackup(engine, db);
      db = migRes.db;
      if (migRes.changed || migRes.restoredFromBackup) {
        shouldPersistNow = true;
      }

      const vehicleCountRows = this.queryRows<{ cnt: number }>(db, 'SELECT COUNT(*) AS cnt FROM vehicles');
      const vehicleCount = vehicleCountRows[0]?.cnt || 0;

      if (vehicleCount === 0) {
        let legacyJson: string | null = null;
        try {
          legacyJson = localStorage.getItem(LS_LEGACY_KEY);
        } catch {
          legacyJson = null;
        }
        if (!legacyJson) {
          legacyJson = await idbGet<string>(IDB_LEGACY_JSON_KEY);
        }

        if (legacyJson && legacyJson.length > 0) {
          recordBootStep('Migrando dados locais para SQLite');
          const migrated = this.importLegacyJsonIntoDb(db, legacyJson);
          legacyJson = null;
          if (migrated) {
            shouldPersistNow = true;
            try {
              localStorage.removeItem(LS_LEGACY_KEY);
            } catch {
              // Ignore
            }
            void idbDelete(IDB_LEGACY_JSON_KEY);
          }
        }
      }

      const addedAlinhamento = this.ensureAlinhamentoPart(db);
      if (addedAlinhamento) {
        shouldPersistNow = true;
      }

      this.dbInstance = db;

      if (shouldPersistNow) {
        this.dirty = true;
        await this.flushPersist();
      }
      recordBootStep('Banco SQLite pronto');
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  public async getVehicles(): Promise<Vehicle[]> {
    if (!this.dbInstance) return [];
    return this.queryRows<Vehicle>(this.dbInstance, 'SELECT * FROM vehicles ORDER BY id ASC');
  }

  public async getActiveVehicle(): Promise<Vehicle | null> {
    const list = await this.getVehicles();
    return list.find((v) => v.is_active === 1) || list[0] || null;
  }

  public async setActiveVehicle(vehicleId: number): Promise<void> {
    const db = this.getDb();
    db.run('UPDATE vehicles SET is_active = CASE WHEN id = ? THEN 1 ELSE 0 END', [vehicleId]);
    this.schedulePersist();
  }

  public async createVehicle(
    name: string,
    plate: string,
    km: number,
    tank: number,
    consumption: number,
    initialFuelLiters?: number
  ): Promise<Vehicle> {
    const db = this.getDb();
    const fuelLevel =
      initialFuelLiters !== undefined
        ? Math.min(tank, Math.max(0, initialFuelLiters))
        : Math.round(tank * 0.7);

    let newId = 1;
    const todayStr = getTodayIso();

    db.run('BEGIN TRANSACTION');
    try {
      db.run('UPDATE vehicles SET is_active = 0');
      db.run(
        `INSERT INTO vehicles (name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [name, plate, km, tank, fuelLevel, consumption]
      );

      const idRows = this.queryRows<{ id: number }>(db, 'SELECT last_insert_rowid() AS id');
      newId = idRows[0]?.id || 1;

      for (const tp of DEFAULT_PARTS_TEMPLATE) {
        db.run(
          `INSERT INTO parts (vehicle_id, name, category, interval_km, interval_months, last_change_km, last_change_date)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [newId, tp[0], tp[1], tp[2], tp[3], km, todayStr]
        );
      }

      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }

    this.schedulePersist();
    return this.queryRows<Vehicle>(db, 'SELECT * FROM vehicles WHERE id = ? LIMIT 1', [newId])[0];
  }

  public async updateVehicle(
    vehicleId: number,
    name: string,
    plate: string,
    km?: number,
    tankCapacity?: number,
    avgConsumption?: number
  ): Promise<void> {
    const db = this.getDb();
    if (km !== undefined && tankCapacity !== undefined && avgConsumption !== undefined) {
      db.run(
        `UPDATE vehicles
         SET name = ?, plate = ?, current_km = ?, tank_capacity = ?, fuel_level = MIN(fuel_level, ?), avg_consumption = ?
         WHERE id = ?`,
        [name, plate, km, tankCapacity, tankCapacity, avgConsumption, vehicleId]
      );
    } else {
      db.run('UPDATE vehicles SET name = ?, plate = ? WHERE id = ?', [name, plate, vehicleId]);
    }
    this.schedulePersist();
  }

  public async updateVehicleKm(
    vehicleId: number,
    newKm: number,
    deductFuel = false
  ): Promise<void> {
    const db = this.getDb();
    if (deductFuel) {
      const rows = this.queryRows<{ current_km: number; fuel_level: number; avg_consumption: number }>(
        db,
        'SELECT current_km, fuel_level, avg_consumption FROM vehicles WHERE id = ? LIMIT 1',
        [vehicleId]
      );
      const row = rows[0];
      const deltaKm = row ? Math.max(0, newKm - (row.current_km ?? 0)) : 0;
      const avgConsumption = row?.avg_consumption ?? 0;
      if (row && deltaKm > 0 && avgConsumption > 0) {
        const consumedLiters = deltaKm / avgConsumption;
        const nextFuelLevel = Math.max(
          0,
          Math.round((Math.max(0, row.fuel_level ?? 0) - consumedLiters) * 10000) / 10000
        );
        db.run('UPDATE vehicles SET current_km = ?, fuel_level = ? WHERE id = ?', [
          newKm,
          nextFuelLevel,
          vehicleId,
        ]);
        this.schedulePersist();
        return;
      }
    }
    db.run('UPDATE vehicles SET current_km = ? WHERE id = ?', [newKm, vehicleId]);
    this.schedulePersist();
  }

  public async applyGpsKmIncrement(
    vehicleId: number,
    kmToAdd: number,
    updatedAtIso: string
  ): Promise<number> {
    const db = this.getDb();
    const rows = this.queryRows<{ current_km: number; fuel_level: number; avg_consumption: number }>(
      db,
      'SELECT current_km, fuel_level, avg_consumption FROM vehicles WHERE id = ? LIMIT 1',
      [vehicleId]
    );
    const row = rows[0];
    const currentKm = row?.current_km ?? 0;
    const safeAdd = Math.max(0, Math.round(kmToAdd));
    if (safeAdd <= 0) {
      return currentKm;
    }

    const nextKm = Math.max(currentKm, currentKm + safeAdd);
    const currentFuel = Math.max(0, row?.fuel_level ?? 0);
    const avgConsumption = row?.avg_consumption ?? 0;
    const consumedLiters = avgConsumption > 0 ? safeAdd / avgConsumption : 0;
    const nextFuelLevel = Math.max(
      0,
      Math.round((currentFuel - consumedLiters) * 10000) / 10000
    );

    db.run('BEGIN TRANSACTION');
    try {
      db.run('UPDATE vehicles SET current_km = ?, fuel_level = ? WHERE id = ?', [
        nextKm,
        nextFuelLevel,
        vehicleId,
      ]);
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gpsLastKmAt', ?)", [updatedAtIso]);
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gpsLastKmVehicleId', ?)", [
        String(vehicleId),
      ]);
      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }
    this.schedulePersist();
    return nextKm;
  }

  public async updateFuelLevel(vehicleId: number, fuelLevel: number): Promise<void> {
    const db = this.getDb();
    db.run('UPDATE vehicles SET fuel_level = ? WHERE id = ?', [fuelLevel, vehicleId]);
    this.schedulePersist();
  }

  public async addFuel(vehicleId: number, addedLitros: number): Promise<void> {
    const db = this.getDb();
    db.run(
      'UPDATE vehicles SET fuel_level = MIN(tank_capacity, fuel_level + ?) WHERE id = ?',
      [addedLitros, vehicleId]
    );
    this.schedulePersist();
  }

  public async updateAvgConsumption(vehicleId: number, avgConsumption: number): Promise<void> {
    const db = this.getDb();
    db.run('UPDATE vehicles SET avg_consumption = ? WHERE id = ?', [avgConsumption, vehicleId]);
    this.schedulePersist();
  }

  public async getParts(vehicleId: number): Promise<Part[]> {
    if (!this.dbInstance) return [];
    const rows = this.queryRows<Partial<Part> & Pick<Part, 'id' | 'vehicle_id' | 'name' | 'category' | 'interval_km' | 'interval_months' | 'last_change_km' | 'last_change_date'>>(
      this.dbInstance,
      'SELECT * FROM parts WHERE vehicle_id = ? ORDER BY id ASC',
      [vehicleId]
    );
    return rows.map((r) => ({
      ...r,
      interval_days: typeof r.interval_days === 'number' ? r.interval_days : 0,
      due_date: typeof r.due_date === 'string' ? r.due_date : '',
    }));
  }

  private computeNextDueDateOnRenew(part: Part, currentDate: string): string {
    if (!part.due_date || !/^\d{4}-\d{2}-\d{2}$/.test(part.due_date)) {
      return '';
    }
    const baseParts = currentDate.split('-').map((n) => parseInt(n, 10));
    if (baseParts.length !== 3 || baseParts.some((n) => isNaN(n))) {
      return '';
    }
    const base = new Date(baseParts[0], baseParts[1] - 1, baseParts[2]);
    const months = Math.max(0, part.interval_months || 0);
    const days = Math.max(0, part.interval_days || 0);

    if (months > 0 || days > 0) {
      const next = new Date(base.getFullYear(), base.getMonth() + months, base.getDate() + days);
      return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
    }

    // Peça com data fixa sem intervalo configurado: avança pelo mesmo intervalo anterior em dias
    const prevStart = part.last_change_date?.split('-').map((n) => parseInt(n, 10));
    const prevDue = part.due_date.split('-').map((n) => parseInt(n, 10));
    if (
      prevStart?.length === 3 &&
      prevDue?.length === 3 &&
      !prevStart.some((n) => isNaN(n)) &&
      !prevDue.some((n) => isNaN(n))
    ) {
      const d1 = new Date(prevStart[0], prevStart[1] - 1, prevStart[2]);
      const d2 = new Date(prevDue[0], prevDue[1] - 1, prevDue[2]);
      const spanDays = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
      if (spanDays > 0) {
        const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + spanDays);
        return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
      }
    }
    return '';
  }

  public async renewPart(partId: number, currentKm: number, currentDate: string): Promise<void> {
    const db = this.getDb();
    const part = this.queryRows<Part>(db, 'SELECT * FROM parts WHERE id = ? LIMIT 1', [partId])[0];
    if (!part) return;
    const nextDueDate = this.computeNextDueDateOnRenew(part, currentDate);

    db.run('BEGIN TRANSACTION');
    try {
      db.run('UPDATE parts SET last_change_km = ?, last_change_date = ?, due_date = ? WHERE id = ?', [
        currentKm,
        currentDate,
        nextDueDate,
        partId,
      ]);
      db.run(
        'INSERT INTO maintenance_history (vehicle_id, part_name, change_km, change_date) VALUES (?, ?, ?, ?)',
        [part.vehicle_id, part.name, currentKm, currentDate]
      );
      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }

    this.schedulePersist();
  }

  public async updatePart(
    partId: number,
    name: string,
    category: CategoryType,
    interval_km: number,
    interval_months: number,
    last_change_km: number,
    last_change_date: string,
    interval_days = 0,
    due_date = ''
  ): Promise<void> {
    const db = this.getDb();
    db.run(
      `UPDATE parts
       SET name = ?, category = ?, interval_km = ?, interval_months = ?, interval_days = ?, last_change_km = ?, last_change_date = ?, due_date = ?
       WHERE id = ?`,
      [
        name,
        category,
        interval_km,
        interval_months,
        Math.max(0, interval_days || 0),
        last_change_km,
        last_change_date,
        due_date || '',
        partId,
      ]
    );
    this.schedulePersist();
  }

  public async createPart(
    vehicleId: number,
    name: string,
    category: CategoryType,
    interval_km: number,
    interval_months: number,
    last_change_km: number,
    last_change_date: string,
    interval_days = 0,
    due_date = ''
  ): Promise<void> {
    const db = this.getDb();
    db.run(
      `INSERT INTO parts (vehicle_id, name, category, interval_km, interval_months, interval_days, last_change_km, last_change_date, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        vehicleId,
        name,
        category,
        interval_km,
        interval_months,
        Math.max(0, interval_days || 0),
        last_change_km,
        last_change_date,
        due_date || '',
      ]
    );
    this.schedulePersist();
  }

  public async deletePart(partId: number): Promise<void> {
    const db = this.getDb();
    db.run('DELETE FROM parts WHERE id = ?', [partId]);
    this.schedulePersist();
  }

  public async getHistory(vehicleId: number): Promise<MaintenanceRecord[]> {
    if (!this.dbInstance) return [];
    return this.queryRows<MaintenanceRecord>(
      this.dbInstance,
      'SELECT * FROM maintenance_history WHERE vehicle_id = ? ORDER BY id DESC LIMIT 50',
      [vehicleId]
    );
  }

  public async getSettings(): Promise<AppSettings> {
    if (!this.dbInstance) {
      return normalizeSettingsMap({});
    }
    const rows = this.queryRows<{ key: string; value: string }>(
      this.dbInstance,
      'SELECT key, value FROM settings'
    );
    const map: Record<string, string> = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }
    return normalizeSettingsMap(map);
  }

  public async updateSetting(key: AppSettingKey, val: string): Promise<void> {
    const db = this.getDb();
    db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, val]);
    this.schedulePersist();
  }

  public async createTrip(veiculoId: number, inicio: string, origem: TripOrigin): Promise<number> {
    const db = this.getDb();
    db.run(
      `INSERT INTO viagens (veiculo_id, inicio, fim, distancia_m, vel_max, vel_media, origem)
       VALUES (?, ?, NULL, 0, 0, 0, ?)`,
      [veiculoId, inicio, origem]
    );
    const rows = this.queryRows<{ id: number }>(db, 'SELECT last_insert_rowid() AS id');
    this.schedulePersist();
    return rows[0]?.id || 0;
  }

  public async updateTripProgress(
    tripId: number,
    distanciaM: number,
    velMaxKmh: number,
    velMediaKmh: number,
    fim: string | null = null
  ): Promise<void> {
    if (!this.dbInstance || tripId <= 0) return;
    this.dbInstance.run(
      `UPDATE viagens
       SET distancia_m = ?, vel_max = ?, vel_media = ?, fim = ?
       WHERE id = ?`,
      [
        Math.max(0, Math.round(distanciaM)),
        Math.round(velMaxKmh * 10) / 10,
        Math.round(velMediaKmh * 10) / 10,
        fim,
        tripId,
      ]
    );
    this.schedulePersist();
  }

  public async finishTrip(
    tripId: number,
    fim: string,
    distanciaM: number,
    velMaxKmh: number,
    velMediaKmh: number
  ): Promise<void> {
    if (!this.dbInstance || tripId <= 0) return;
    this.dbInstance.run(
      `UPDATE viagens
       SET fim = ?, distancia_m = ?, vel_max = ?, vel_media = ?
       WHERE id = ?`,
      [
        fim,
        Math.max(0, Math.round(distanciaM)),
        Math.round(velMaxKmh * 10) / 10,
        Math.round(velMediaKmh * 10) / 10,
        tripId,
      ]
    );
    this.schedulePersist();
  }

  public async getTrips(veiculoId: number, limit = 20): Promise<TripRecord[]> {
    if (!this.dbInstance) return [];
    return this.queryRows<TripRecord>(
      this.dbInstance,
      'SELECT * FROM viagens WHERE veiculo_id = ? ORDER BY id DESC LIMIT ?',
      [veiculoId, limit]
    );
  }

  public async loadSampleData(): Promise<Vehicle> {
    const db = this.getDb();
    const settings = await this.getSettings();
    const sample = buildSampleDataset();

    db.run('BEGIN TRANSACTION');
    try {
      db.run('DELETE FROM maintenance_history');
      db.run('DELETE FROM parts');
      db.run('DELETE FROM vehicles');

      db.run(
        `INSERT INTO vehicles (id, name, plate, current_km, tank_capacity, fuel_level, avg_consumption, is_active)
         VALUES (1, ?, ?, ?, ?, ?, ?, 1)`,
        [
          sample.vehicle.name,
          sample.vehicle.plate,
          sample.vehicle.current_km,
          sample.vehicle.tank_capacity,
          sample.vehicle.fuel_level,
          sample.vehicle.avg_consumption,
        ]
      );

      for (const p of sample.parts) {
        db.run(
          `INSERT INTO parts (vehicle_id, name, category, interval_km, interval_months, last_change_km, last_change_date)
           VALUES (1, ?, ?, ?, ?, ?, ?)`,
          [p[0], p[1], p[2], p[3], p[4], p[5]]
        );
      }

      for (const h of sample.history) {
        db.run(
          'INSERT INTO maintenance_history (vehicle_id, part_name, change_km, change_date) VALUES (1, ?, ?, ?)',
          [h[0], h[1], h[2]]
        );
      }

      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['theme', settings.theme]);
      db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['bgStyle', settings.bgStyle]);
      if (settings.githubRepo) {
        db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [
          'githubRepo',
          settings.githubRepo,
        ]);
      }
      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }

    this.schedulePersist();
    const created = await this.getActiveVehicle();
    if (!created) throw new Error('Falha ao criar veículo de exemplo');
    return created;
  }

  public async resetToDefaults(): Promise<void> {
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      db.run('DELETE FROM viagens');
      db.run('DELETE FROM maintenance_history');
      db.run('DELETE FROM parts');
      db.run('DELETE FROM vehicles');
      db.run('DELETE FROM settings');
      db.run("INSERT INTO settings (key, value) VALUES ('theme', 'navy')");
      db.run("INSERT INTO settings (key, value) VALUES ('bgStyle', 'gradient')");
      db.run("INSERT INTO settings (key, value) VALUES ('gpsEnabled', '0')");
      db.run("INSERT INTO settings (key, value) VALUES ('gpsCalibrationFactor', '1.0')");
      db.run("INSERT INTO settings (key, value) VALUES ('autoUpdateEnabled', '1')");
      db.run("INSERT INTO settings (key, value) VALUES ('lastUpdateCheckAt', '')");
      db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('schema_version', ?)", [
        String(LATEST_SCHEMA_VERSION),
      ]);
      db.run('COMMIT');
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }
    this.schedulePersist();
  }

  public async exportSqliteBinary(): Promise<Uint8Array> {
    await this.init();
    return this.getDb().export();
  }

  private validateAndInspectOpenedDb(
    testDb: Database,
    overrideDateText?: string
  ): BackupValidationResult {
    // 1. PRAGMA integrity_check
    try {
      const checkRows = this.queryRows<{ integrity_check?: string }>(testDb, 'PRAGMA integrity_check;');
      const firstResult = String(checkRows[0]?.integrity_check || '').trim().toLowerCase();
      if (checkRows.length !== 1 || firstResult !== 'ok') {
        const detail = checkRows.map((r) => r.integrity_check).filter(Boolean).join('; ') || 'falha';
        return {
          valid: false,
          error: `Banco de dados corrompido: verificação de integridade falhou (${detail}).`,
        };
      }
    } catch (err) {
      return {
        valid: false,
        error: `Banco de dados corrompido: não foi possível verificar a integridade (${(err as Error)?.message || err}).`,
      };
    }

    // 2. Verificar existência das tabelas esperadas
    const existingTables = getExistingTableNames(testDb);
    const requiredTables: Array<{ name: string; label: string }> = [
      { name: 'vehicles', label: 'veículos' },
      { name: 'parts', label: 'peças' },
      { name: 'maintenance_history', label: 'histórico' },
      { name: 'settings', label: 'configurações' },
    ];
    const missing = requiredTables.filter((t) => !existingTables.has(t.name));
    if (missing.length > 0) {
      if (missing.length === 1 && missing[0].name === 'parts') {
        return {
          valid: false,
          error: 'Arquivo incompatível: faltam as tabelas de peças.',
        };
      }
      if (missing.length === requiredTables.length) {
        return {
          valid: false,
          error: 'Arquivo incompatível: este banco não contém as tabelas do Car Control.',
        };
      }
      return {
        valid: false,
        error: `Arquivo incompatível: faltam as tabelas de ${missing.map((m) => m.label).join(', ')}.`,
      };
    }

    // 3. Verificar schema_version <= LATEST_SCHEMA_VERSION
    let settingsVer = 0;
    let pragmaVer = 0;
    try {
      const verRows = this.queryRows<{ value?: string }>(
        testDb,
        "SELECT value FROM settings WHERE key = 'schema_version' LIMIT 1"
      );
      if (verRows[0]?.value !== undefined) {
        const parsed = parseInt(String(verRows[0].value), 10);
        if (Number.isFinite(parsed) && parsed > 0) settingsVer = parsed;
      }
    } catch {
      settingsVer = 0;
    }
    try {
      const pRows = this.queryRows<{ user_version?: number }>(testDb, 'PRAGMA user_version;');
      if (typeof pRows[0]?.user_version === 'number' && pRows[0].user_version > 0) {
        pragmaVer = pRows[0].user_version;
      }
    } catch {
      pragmaVer = 0;
    }

    const detectedSchemaVersion = Math.max(settingsVer, pragmaVer) || 1;
    if (detectedSchemaVersion > LATEST_SCHEMA_VERSION) {
      return {
        valid: false,
        error: `Backup incompatível: versão mais nova que o app (v${detectedSchemaVersion} > v${LATEST_SCHEMA_VERSION}). Atualize o app antes de restaurar.`,
      };
    }

    // 4. Testar migração se o esquema do backup for menor
    if (detectedSchemaVersion < LATEST_SCHEMA_VERSION) {
      try {
        runMigrations(testDb);
      } catch (migErr) {
        return {
          valid: false,
          error: `Falha ao migrar backup antigo (v${detectedSchemaVersion}): ${(migErr as Error)?.message || migErr}`,
        };
      }
    }

    // 5. Ler resumo para confirmação
    const activeVeh = this.queryRows<Vehicle>(
      testDb,
      'SELECT * FROM vehicles ORDER BY is_active DESC, id ASC LIMIT 1'
    )[0];

    let partsCount = 0;
    if (activeVeh) {
      const pCountRows = this.queryRows<{ cnt: number }>(
        testDb,
        'SELECT COUNT(*) AS cnt FROM parts WHERE vehicle_id = ?',
        [activeVeh.id]
      );
      partsCount = pCountRows[0]?.cnt || 0;
    } else {
      const pCountRows = this.queryRows<{ cnt: number }>(testDb, 'SELECT COUNT(*) AS cnt FROM parts');
      partsCount = pCountRows[0]?.cnt || 0;
    }

    let inferredDateText = overrideDateText || '';
    if (!inferredDateText) {
      const dateCandidates: string[] = [];
      try {
        const histRows = this.queryRows<{ d?: string }>(
          testDb,
          'SELECT change_date AS d FROM maintenance_history ORDER BY id DESC LIMIT 1'
        );
        if (histRows[0]?.d) dateCandidates.push(histRows[0].d);
      } catch {
        // Ignore
      }
      try {
        const partRows = this.queryRows<{ d?: string }>(
          testDb,
          'SELECT last_change_date AS d FROM parts ORDER BY id DESC LIMIT 1'
        );
        if (partRows[0]?.d) dateCandidates.push(partRows[0].d);
      } catch {
        // Ignore
      }
      for (const rawDate of dateCandidates) {
        const m = String(rawDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) {
          inferredDateText = `${m[3]}/${m[2]}/${m[1]}`;
          break;
        }
      }
      if (!inferredDateText) {
        inferredDateText = formatDateDDMMYYYY(Date.now());
      }
    }

    const vehicleKm = activeVeh && typeof activeVeh.current_km === 'number' ? activeVeh.current_km : null;
    const vehicleName = activeVeh?.name || 'Sem veículo cadastrado';
    const kmLabel =
      vehicleKm !== null ? `${Math.round(vehicleKm).toLocaleString('pt-BR')} km` : 'Sem veículo';
    const partsLabel = `${partsCount} ${partsCount === 1 ? 'peça' : 'peças'}`;
    const summaryText = `Backup de ${inferredDateText} · ${kmLabel} · ${partsLabel}`;

    return {
      valid: true,
      summary: {
        dateText: inferredDateText,
        vehicleKm,
        vehicleName,
        partsCount,
        schemaVersion: detectedSchemaVersion,
        summaryText,
      },
    };
  }

  public async validateBackupBinary(
    bytes: Uint8Array,
    overrideDateText?: string
  ): Promise<BackupValidationResult> {
    if (!bytes || bytes.length < 16 || !hasSqliteMagicHeader(bytes)) {
      return {
        valid: false,
        error: 'Arquivo inválido: arquivo não é um banco SQLite.',
      };
    }

    const engine = await this.loadEngine();
    let testDb: Database | null = null;
    try {
      testDb = new engine.Database(bytes);
      return this.validateAndInspectOpenedDb(testDb, overrideDateText);
    } catch {
      return {
        valid: false,
        error: 'Arquivo corrompido: não foi possível abrir o banco SQLite.',
      };
    } finally {
      if (testDb) {
        try {
          testDb.close();
        } catch {
          // Ignore close error
        }
      }
    }
  }

  public async inspectBackupMetadata(bytes: Uint8Array): Promise<{
    vehicleKm: number | null;
    vehicleName?: string;
    partsCount?: number;
  } | null> {
    const res = await this.validateBackupBinary(bytes);
    if (!res.valid || !res.summary) return null;
    return {
      vehicleKm: res.summary.vehicleKm,
      vehicleName: res.summary.vehicleName,
      partsCount: res.summary.partsCount,
    };
  }

  public async restoreSqliteBinary(bytes: Uint8Array): Promise<boolean> {
    if (!hasSqliteMagicHeader(bytes)) {
      throw new Error('Arquivo inválido: arquivo não é um banco SQLite.');
    }

    const engine = await this.loadEngine();
    let incomingBytes: Uint8Array | null = bytes;
    let testDb: Database | null = null;
    try {
      try {
        testDb = new engine.Database(incomingBytes);
      } catch {
        throw new Error('Arquivo corrompido: não foi possível abrir o banco SQLite.');
      } finally {
        incomingBytes = null;
      }

      const validation = this.validateAndInspectOpenedDb(testDb);
      if (!validation.valid) {
        throw new Error(validation.error || 'Arquivo de backup inválido.');
      }

      const migRes = await this.ensureTablesWithBackup(engine, testDb);
      testDb = migRes.db;
      if (migRes.restoredFromBackup) {
        throw (
          migRes.error ||
          new Error('Falha ao migrar o arquivo .sqlite importado; backup anterior restaurado.')
        );
      }
      this.ensureAlinhamentoPart(testDb);

      if (this.dbInstance) {
        this.dbInstance.close();
      }
      this.dbInstance = testDb;
      testDb = null;
      this.dirty = true;
      const savedOk = await this.flushPersist();
      if (!savedOk) {
        throw new Error(
          this.status.lastError || 'Falha ao gravar o banco restaurado no IndexedDB.'
        );
      }
      return true;
    } catch (err) {
      if (testDb) {
        try {
          testDb.close();
        } catch {
          // Ignore
        }
      }
      throw err;
    } finally {
      incomingBytes = null;
    }
  }
}
