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
    last_change_km: 50000,
    last_change_date: '2026-11-01',
    next_change_km: null,
    next_change_date: '',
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

describe('calculatePartStats — modelo de 4 campos e pausa de alertas por data', () => {
  it('calcula avanço e vencimento por data da próxima troca (next_change_date)', () => {
    const part = makePart({
      last_change_date: '2026-11-01',
      next_change_date: '2026-12-01', // 30 dias após 01/11
    });

    const day15 = calculatePartStats(part, 50000, new Date(2026, 10, 16, 12, 0), 500, 10);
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

  it('entra em "Trocar em breve" quando faltarem <= 30 dias ou <= 500 km (padrão ou editável)', () => {
    const part = makePart({
      name: 'Extintor / Revisão IPVA',
      last_change_date: '2026-11-01',
      next_change_date: '2026-12-11', // 40 dias após 01/11
    });

    const dec05 = calculatePartStats(part, 50000, new Date(2026, 11, 5, 12, 0)); // faltam 6 dias (34/40 = 85%)
    expect(dec05.wearPercent).toBe(85);
    expect(dec05.status).toBe('warning');
    expect(dec05.remainingDays).toBe(6);
    expect(dec05.targetDueDate).toBe('2026-12-11');
    expect(dec05.shortDueText).toBe('Faltam 6 dias');
  });

  it('vence e alerta pelo critério que ocorrer primeiro (km ou data), sem números negativos', () => {
    const part = makePart({
      last_change_km: 50000,
      last_change_date: '2026-11-01',
      next_change_km: 60000,
      next_change_date: '2026-12-15',
    });

    const stats = calculatePartStats(part, 50500, new Date(2026, 11, 10, 12, 0));
    expect(stats.primaryMetric).toBe('time');
    expect(stats.targetDueDate).toBe('2026-12-15');
    expect(stats.status).toBe('warning');
    expect(stats.shortDueText).toBe('Faltam 5 dias');

    const kmExpired = calculatePartStats(part, 60300, new Date(2026, 10, 20, 12, 0));
    expect(kmExpired.status).toBe('expired');
    expect(kmExpired.primaryMetric).toBe('km');
    expect(kmExpired.remainingKm).toBe(0);
    expect(kmExpired.shortDueText).toBe('Vencida há 300 km');
  });

  it('pausa alertas por data quando pauseDateAlerts=true e mantém apenas alertas por km', () => {
    const dateOnlyExpired = makePart({
      id: 10,
      name: 'Bateria 12V',
      last_change_km: 50000,
      last_change_date: '2024-01-01',
      next_change_km: null,
      next_change_date: '2026-07-01',
    });

    const pausedDateOnly = calculatePartStats(
      dateOnlyExpired,
      55000,
      new Date(2026, 11, 9, 12, 0),
      500,
      30,
      { pauseDateAlerts: true }
    );
    expect(pausedDateOnly.status).toBe('ok');
    expect(pausedDateOnly.dateAlertsPaused).toBe(true);
    expect(pausedDateOnly.shortDueText).toBe('Alertas por data pausados');

    const mixedPartDateExpiredKmOk = makePart({
      id: 11,
      name: 'Óleo do Motor',
      last_change_km: 50000,
      last_change_date: '2024-01-01',
      next_change_km: 60000,
      next_change_date: '2026-07-01',
    });

    const pausedMixed = calculatePartStats(
      mixedPartDateExpiredKmOk,
      54000,
      new Date(2026, 11, 9, 12, 0),
      500,
      30,
      { pauseDateAlerts: true }
    );
    expect(pausedMixed.status).toBe('ok');
    expect(pausedMixed.primaryMetric).toBe('km');
    expect(pausedMixed.shortDueText).toBe('Faltam 6.000 km');

    const kmExpiredWhilePaused = calculatePartStats(
      mixedPartDateExpiredKmOk,
      60450,
      new Date(2026, 11, 9, 12, 0),
      500,
      30,
      { pauseDateAlerts: true }
    );
    expect(kmExpiredWhilePaused.status).toBe('expired');
    expect(kmExpiredWhilePaused.primaryMetric).toBe('km');
    expect(kmExpiredWhilePaused.shortDueText).toBe('Vencida há 450 km');
  });

  it('addToIsoDate soma meses e dias corretamente sem deslocamento de fuso', () => {
    expect(addToIsoDate('2026-11-15', 0, 30)).toBe('2026-12-15');
    expect(addToIsoDate('2026-11-15', 6, 0)).toBe('2027-05-15');
  });
});

describe('clockSync — validação (>= 2024 e >= última data do banco), pausa e recuperação', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    clockSync.resetForTests(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('relógio correto (09/12/2026): usa sempre a data do aparelho mesmo após lixo antigo 30/11/2029 no cache ou next_change_date futuro', () => {
    const { lsStore } = setupMockBrowserEnv({
      car_control_trusted_clock_v1: JSON.stringify({
        trustedMs: new Date(2029, 10, 30, 12, 0, 0).getTime(),
        savedAtIso: '2029-11-30T15:00:00.000Z',
      }),
    });

    vi.setSystemTime(new Date(2026, 11, 9, 10, 30, 0));
    clockSync.resetForTests(null);

    // Âncoras reais do banco (último uso/troca/abastecimento até ontem) — cache 2029-11-30 descartado
    clockSync.setDbAnchorDates(['2026-11-20', '2026-12-08']);

    const snap = clockSync.getSnapshot();
    expect(snap.isSystemClockReset).toBe(false);
    expect(snap.areDateAlertsPaused).toBe(false);
    expect(snap.source).toBe('system');
    expect(snap.todayIso).toBe('2026-12-09');
    expect(snap.dateText).toBe('09/12/2026');
    expect(lsStore.get('car_control_trusted_clock_v1')).toBeUndefined();
  });

  it('relógio de 2018 ou anterior (< 2024): considera inválido, usa última data do banco (sem somar anos/fixo) e pausa alertas por data', () => {
    setupMockBrowserEnv();

    // Relógio zerado para 2018-01-01 com último registro do banco em 2026-12-08
    vi.setSystemTime(new Date(2018, 0, 1, 0, 15, 0));
    clockSync.resetForTests(new Date(2026, 11, 8, 18, 0, 0).getTime());

    const snap = clockSync.getSnapshot();
    expect(snap.isSystemClockReset).toBe(true);
    expect(snap.areDateAlertsPaused).toBe(true);
    expect(snap.source).toBe('saved-fallback');
    expect(snap.todayIso).toBe('2026-12-08');
    expect(snap.dateText).toBe('08/12/2026');
    expect(clockSync.getValidTimestampIso()).toBeNull();

    // Relógio 2023 (< 2024) sem nenhuma data salva no banco: não inventa 2025 nem soma anos
    vi.setSystemTime(new Date(2023, 5, 10, 9, 0, 0));
    clockSync.resetForTests(null);
    const noDbSnap = clockSync.getSnapshot();
    expect(noDbSnap.isSystemClockReset).toBe(true);
    expect(noDbSnap.areDateAlertsPaused).toBe(true);
    expect(noDbSnap.todayIso).toBe('2023-06-10');
  });

  it('relógio >= 2024 porém anterior à última data gravada no banco: considera inválido, usa última data do banco e pausa alertas por data', () => {
    setupMockBrowserEnv();

    // Banco tem último abastecimento/uso/troca/ajuste km em 2026-12-08, mas aparelho está em 2026-11-15
    vi.setSystemTime(new Date(2026, 10, 15, 11, 0, 0));
    clockSync.resetForTests(null);
    clockSync.setDbAnchorDates(['2026-11-20', '2026-12-08T14:30:00.000Z']);

    const snap = clockSync.getSnapshot();
    expect(snap.isSystemClockReset).toBe(true);
    expect(snap.areDateAlertsPaused).toBe(true);
    expect(snap.source).toBe('saved-fallback');
    expect(snap.todayIso).toBe('2026-12-08');

    // No mesmo dia (2026-12-08) mais cedo, é considerado válido (>= última data)
    vi.setSystemTime(new Date(2026, 11, 8, 9, 0, 0));
    const sameDaySnap = clockSync.refreshNow();
    expect(sameDaySnap.isSystemClockReset).toBe(false);
    expect(sameDaySnap.areDateAlertsPaused).toBe(false);
    expect(sameDaySnap.todayIso).toBe('2026-12-08');
  });

  it('retorno do relógio ao normal via GPS ou internet retoma alertas por data e remove aviso automaticamente', () => {
    const { mockWindow } = setupMockBrowserEnv();

    // 1) Inicia com relógio zerado em 2018-01-01 e âncora do banco em 2026-12-07
    vi.setSystemTime(new Date(2018, 0, 1, 0, 5, 0));
    clockSync.resetForTests(new Date(2026, 11, 7, 10, 0, 0).getTime());

    const updates: ClockSnapshot[] = [];
    const unsub = clockSync.subscribe((snap) => updates.push(snap));

    const resetSnap = updates[updates.length - 1];
    expect(resetSnap.isSystemClockReset).toBe(true);
    expect(resetSnap.areDateAlertsPaused).toBe(true);
    expect(resetSnap.source).toBe('saved-fallback');
    expect(resetSnap.todayIso).toBe('2026-12-07');

    // 2) GPS recebe sinal válido de 08/12/2026 -> retoma alertas por data e remove aviso sozinho
    clockSync.notifyGpsClockSample(new Date(2026, 11, 8, 14, 20, 0).getTime());
    const gpsSnap = updates[updates.length - 1];
    expect(gpsSnap.isSystemClockReset).toBe(false);
    expect(gpsSnap.areDateAlertsPaused).toBe(false);
    expect(gpsSnap.source).toBe('gps-fallback');
    expect(gpsSnap.todayIso).toBe('2026-12-08');

    // 3) Se internet atualiza o relógio do Android/sistema para 09/12/2026 ('online'), volta a usar system
    vi.setSystemTime(new Date(2026, 11, 9, 9, 15, 0));
    mockWindow.dispatchTestEvent('online');

    const restoredSnap = updates[updates.length - 1];
    expect(restoredSnap.isSystemClockReset).toBe(false);
    expect(restoredSnap.areDateAlertsPaused).toBe(false);
    expect(restoredSnap.source).toBe('system');
    expect(restoredSnap.todayIso).toBe('2026-12-09');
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
