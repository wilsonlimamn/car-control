import fs from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampHour,
  isWithinNightWindow,
  normalizePanelStyle,
  normalizeStealthAccent,
  readPanelStyleBootCache,
  resolveEffectivePanelStyle,
  syncPanelStyleBootCache,
} from '../panelStyle';

const idbMemory = new Map<string, unknown>();
const lsMemory = new Map<string, string>();
const ssMemory = new Map<string, string>();

vi.mock('../../db/legacyIndexedDb', () => ({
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

function stubBrowserGlobals() {
  const wasmBytes = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () =>
      wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength),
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
}

describe('panelStyle utilities, night auto-Stealth, boot cache, and DB persistence', () => {
  beforeEach(() => {
    idbMemory.clear();
    lsMemory.clear();
    ssMemory.clear();
    stubBrowserGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normaliza estilos, sub-cores Stealth e horas válidas', () => {
    expect(normalizePanelStyle('rally')).toBe('rally');
    expect(normalizePanelStyle('scandi')).toBe('scandi');
    expect(normalizePanelStyle('stealth')).toBe('stealth');
    expect(normalizePanelStyle('desconhecido')).toBe('default');

    expect(normalizeStealthAccent('amber')).toBe('amber');
    expect(normalizeStealthAccent('crimson')).toBe('crimson');
    expect(normalizeStealthAccent('outro')).toBe('phosphor');

    expect(clampHour(-4, 18)).toBe(0);
    expect(clampHour(29, 6)).toBe(23);
    expect(clampHour(Number.NaN, 18)).toBe(18);
  });

  it('calcula janela noturna corretamente (18h às 6h, mesmo dia e horários iguais)', () => {
    // Janela padrão 18h -> 6h
    expect(isWithinNightWindow(18, 18, 6)).toBe(true);
    expect(isWithinNightWindow(23, 18, 6)).toBe(true);
    expect(isWithinNightWindow(0, 18, 6)).toBe(true);
    expect(isWithinNightWindow(5, 18, 6)).toBe(true);
    expect(isWithinNightWindow(6, 18, 6)).toBe(false);
    expect(isWithinNightWindow(12, 18, 6)).toBe(false);
    expect(isWithinNightWindow(17, 18, 6)).toBe(false);

    // Janela no mesmo dia (20h -> 23h)
    expect(isWithinNightWindow(21, 20, 23)).toBe(true);
    expect(isWithinNightWindow(23, 20, 23)).toBe(false);

    // Início == fim nunca ativa
    expect(isWithinNightWindow(22, 18, 18)).toBe(false);
  });

  it('resolveEffectivePanelStyle respeita autoStealthNight apenas no horário definido', () => {
    const dayMs = new Date(2026, 11, 9, 14, 0, 0).getTime();
    const nightMs = new Date(2026, 11, 9, 21, 30, 0).getTime();

    expect(resolveEffectivePanelStyle('rally', false, 18, 6, nightMs)).toBe('rally');
    expect(resolveEffectivePanelStyle('rally', true, 18, 6, dayMs)).toBe('rally');
    expect(resolveEffectivePanelStyle('rally', true, 18, 6, nightMs)).toBe('stealth');
    expect(resolveEffectivePanelStyle('scandi', true, 18, 6, nightMs)).toBe('stealth');
  });

  it('salva e restaura cache pré-pintura no localStorage sem perder configuração', () => {
    syncPanelStyleBootCache({
      panelStyle: 'scandi',
      stealthAccent: 'amber',
      autoStealthNight: true,
      autoStealthStartHour: 19,
      autoStealthEndHour: 5,
      theme: 'cobalt',
      bgStyle: 'oled',
    });

    const loaded = readPanelStyleBootCache();
    expect(loaded).toEqual({
      panelStyle: 'scandi',
      stealthAccent: 'amber',
      autoStealthNight: true,
      autoStealthStartHour: 19,
      autoStealthEndHour: 5,
      theme: 'cobalt',
      bgStyle: 'oled',
    });
  });

  it('persiste estilo do painel e Stealth noturno no banco SQLite e preserva em backup/restore', async () => {
    const { SqlJsStore } = await import('../../db/sqlJsStore');
    const store = new SqlJsStore();
    await store.init();
    await store.createVehicle('Gol 1.6', 'GOL1234', 100000, 50, 11.5);

    await store.updateSetting('panelStyle', 'rally');
    await store.updateSetting('stealthAccent', 'crimson');
    await store.updateSetting('autoStealthNight', '1');
    await store.updateSetting('autoStealthStartHour', '19');
    await store.updateSetting('autoStealthEndHour', '5');

    const beforeBackup = await store.getSettings();
    expect(beforeBackup.panelStyle).toBe('rally');
    expect(beforeBackup.stealthAccent).toBe('crimson');
    expect(beforeBackup.autoStealthNight).toBe(true);
    expect(beforeBackup.autoStealthStartHour).toBe(19);
    expect(beforeBackup.autoStealthEndHour).toBe(5);

    const backupBytes = await store.exportSqliteBinary();

    // Sobrescreve configurações no banco ativo
    await store.updateSetting('panelStyle', 'default');
    await store.updateSetting('autoStealthNight', '0');

    // Restaura backup e garante que o estilo voltou intacto
    const ok = await store.restoreSqliteBinary(backupBytes);
    expect(ok).toBe(true);
    const afterRestore = await store.getSettings();
    expect(afterRestore.panelStyle).toBe('rally');
    expect(afterRestore.stealthAccent).toBe('crimson');
    expect(afterRestore.autoStealthNight).toBe(true);
    expect(afterRestore.autoStealthStartHour).toBe(19);
    expect(afterRestore.autoStealthEndHour).toBe(5);
  });
});
