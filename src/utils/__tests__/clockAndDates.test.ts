import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Part } from '../../types';
import { addToIsoDate, calculatePartStats } from '../calculations';
import { clockSync, type ClockSnapshot } from '../clockSync';

function makePart(overrides: Partial<Part> = {}): Part {
  return {
    id: 1,
    vehicle_id: 1,
    name: 'Filtro de Cabine',
    category: 'motor',
    interval_km: 0,
    interval_months: 0,
    interval_days: 0,
    last_change_km: 50000,
    last_change_date: '2026-11-01',
    due_date: '',
    ...overrides,
  };
}

function setupMockBrowserEnv(initialLs: Record<string, string> = {}) {
  const lsStore = new Map<string, string>(Object.entries(initialLs));
  const listeners = new Map<string, Array<() => void>>();

  const mockLocalStorage = {
    getItem: (k: string) => lsStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      lsStore.set(k, v);
    },
    removeItem: (k: string) => {
      lsStore.delete(k);
    },
  };

  const mockWindow = {
    addEventListener: (ev: string, fn: () => void) => {
      const arr = listeners.get(ev) || [];
      arr.push(fn);
      listeners.set(ev, arr);
    },
    setInterval: () => 1,
    clearInterval: () => {},
    dispatchTestEvent: (ev: string) => {
      for (const fn of listeners.get(ev) || []) {
        fn();
      }
    },
  };

  vi.stubGlobal('localStorage', mockLocalStorage);
  vi.stubGlobal('window', mockWindow);

  return { mockWindow, lsStore };
}

describe('calculatePartStats — parâmetros em dias, data fixa e combinados', () => {
  it('calcula desgaste e previsão de vencimento por intervalo em dias (interval_days)', () => {
    const part = makePart({
      interval_days: 30,
      last_change_date: '2026-11-01',
    });

    const day15 = calculatePartStats(part, 50000, new Date(2026, 10, 16, 12, 0));
    expect(day15.wearPercent).toBe(50);
    expect(day15.remainingDays).toBe(15);
    expect(day15.targetDueDate).toBe('2026-12-01');
    expect(day15.status).toBe('ok');
    expect(day15.shortDueText).toBe('Faltam 15 dias');

    const dueDay = calculatePartStats(part, 50000, new Date(2026, 11, 1, 12, 0));
    expect(dueDay.wearPercent).toBe(100);
    expect(dueDay.status).toBe('expired');
    expect(dueDay.shortDueText).toBe('Vence hoje');

    const overdue3 = calculatePartStats(part, 50000, new Date(2026, 11, 4, 12, 0));
    expect(overdue3.status).toBe('expired');
    expect(overdue3.shortDueText).toBe('Vencida há 3 dias');
  });

  it('calcula desgaste e alerta por data fixa de vencimento (due_date)', () => {
    const part = makePart({
      name: 'Extintor / Revisão IPVA',
      last_change_date: '2026-11-01',
      due_date: '2026-12-11', // 40 dias após 01/11
    });

    const dec05 = calculatePartStats(part, 50000, new Date(2026, 11, 5, 12, 0)); // faltam 6 dias (34/40 = 85%)
    expect(dec05.wearPercent).toBe(85);
    expect(dec05.status).toBe('warning');
    expect(dec05.remainingDays).toBe(6);
    expect(dec05.targetDueDate).toBe('2026-12-11');
    expect(dec05.shortDueText).toBe('Faltam 6 dias');
  });

  it('vence pelo critério mais crítico entre km, meses, dias e data fixa', () => {
    const part = makePart({
      interval_km: 10000,
      interval_months: 12,
      interval_days: 90,
      last_change_km: 50000,
      last_change_date: '2026-11-01',
      due_date: '2026-12-15',
    });

    // Rodou apenas 500 km (5% por km), mas data fixa está a 5 dias de vencer (39/44 = 89%)
    const stats = calculatePartStats(part, 50500, new Date(2026, 11, 10, 12, 0));
    expect(stats.primaryMetric).toBe('time');
    expect(stats.targetDueDate).toBe('2026-12-15');
    expect(stats.status).toBe('warning');
    expect(stats.shortDueText).toBe('Faltam 5 dias');
  });

  it('addToIsoDate soma meses e dias corretamente sem deslocamento de fuso', () => {
    expect(addToIsoDate('2026-11-15', 0, 30)).toBe('2026-12-15');
    expect(addToIsoDate('2026-11-15', 6, 0)).toBe('2027-05-15');
  });
});

describe('clockSync — central multimídia que zera hora ao desligar e sincroniza com internet/GPS', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clockSync.resetForTests(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('detecta relógio zerado (2015), usa âncora salva/GPS e atualiza automaticamente ao conectar internet', () => {
    const { mockWindow } = setupMockBrowserEnv();

    // 1) Primeiro uso com hora válida -> salva âncora confiável
    vi.setSystemTime(new Date(2026, 11, 2, 10, 0, 0));
    clockSync.resetForTests(null);
    const syncedSnap = clockSync.getSnapshot();
    expect(syncedSnap.isSystemClockReset).toBe(false);
    expect(syncedSnap.todayIso).toBe('2026-12-02');

    // 2) Simula reboot da central após desligar ACC: sistema volta para 2015-01-01
    vi.setSystemTime(new Date(2015, 0, 1, 0, 5, 0));
    clockSync.resetForTests(Date.UTC(2026, 11, 2, 10, 0, 0));

    const updates: ClockSnapshot[] = [];
    const unsub = clockSync.subscribe((snap) => updates.push(snap));

    const resetSnap = updates[updates.length - 1];
    expect(resetSnap.isSystemClockReset).toBe(true);
    expect(resetSnap.source).toBe('saved-fallback');
    expect(resetSnap.todayIso).toBe('2026-12-02');

    // 3) Mesmo com sistema em 2015, um fix GPS válido de 03/12/2026 assume como fallback GPS
    clockSync.notifyGpsClockSample(new Date(2026, 11, 3, 14, 20, 0).getTime());
    const gpsSnap = updates[updates.length - 1];
    expect(gpsSnap.isSystemClockReset).toBe(true);
    expect(gpsSnap.source).toBe('gps-fallback');
    expect(gpsSnap.todayIso).toBe('2026-12-03');

    // 4) Central recebe internet e Android atualiza relógio via NTP + evento 'online'
    vi.setSystemTime(new Date(2026, 11, 4, 9, 15, 0));
    mockWindow.dispatchTestEvent('online');

    const restoredSnap = updates[updates.length - 1];
    expect(restoredSnap.isSystemClockReset).toBe(false);
    expect(restoredSnap.source).toBe('system');
    expect(restoredSnap.todayIso).toBe('2026-12-04');
    expect(restoredSnap.timeText).toBe('09:15');

    unsub();
  });

  it('lê ponte nativa __ANDROID_CLOCK__ e reage ao broadcast android-clock-changed', () => {
    const { mockWindow } = setupMockBrowserEnv();

    let nativeNowMs = new Date(2026, 11, 2, 16, 40, 0).getTime();
    (mockWindow as unknown as { __ANDROID_CLOCK__?: unknown }).__ANDROID_CLOCK__ = {
      getSystemTimeInfo: () =>
        JSON.stringify({
          nowMs: nativeNowMs,
          timeZone: 'America/Sao_Paulo',
          autoTime: true,
        }),
    };

    clockSync.resetForTests(null);
    const updates: ClockSnapshot[] = [];
    const unsub = clockSync.subscribe((snap) => updates.push(snap));

    expect(updates[updates.length - 1].source).toBe('android-native');
    expect(updates[updates.length - 1].autoTimeEnabled).toBe(true);
    expect(updates[updates.length - 1].timeZone).toBe('America/Sao_Paulo');
    expect(updates[updates.length - 1].todayIso).toBe('2026-12-02');

    // Simula broadcast ACTION_TIME_CHANGED do Android para o dia seguinte
    nativeNowMs = new Date(2026, 11, 3, 8, 5, 0).getTime();
    mockWindow.dispatchTestEvent('android-clock-changed');

    const afterBroadcast = updates[updates.length - 1];
    expect(afterBroadcast.todayIso).toBe('2026-12-03');
    expect(afterBroadcast.timeText).toBe('08:05');

    unsub();
  });
});
