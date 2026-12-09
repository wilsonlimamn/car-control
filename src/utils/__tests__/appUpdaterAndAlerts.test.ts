import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppUpdater,
  isManifestNewer,
  LS_PENDING_NEXT_OPEN_KEY,
  LS_UPDATE_ROLLBACK_KEY,
  LS_UPDATE_TX_KEY,
  UPDATED_BANNER_MS,
  type AppUpdateState,
} from '../appUpdater';
import { buildOrderedStripAlerts, type BuildStripAlertsInput } from '../../components/AlertStrip';
import { formatShortDate } from '../calculations';
import type { PartWithStats } from '../../types';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => {
      map.clear();
    },
  };
}

function makePart(overrides: Partial<PartWithStats>): PartWithStats {
  return {
    id: 1,
    vehicle_id: 1,
    name: 'Óleo do Motor',
    category: 'motor',
    last_change_km: 40000,
    last_change_date: '2026-01-01',
    next_change_km: 50000,
    next_change_date: '2026-07-01',
    hasNextKm: true,
    hasNextDate: true,
    wearPercent: 50,
    lifeRemainingPercent: 50,
    status: 'ok',
    remainingKm: 5000,
    remainingDays: 90,
    primaryMetric: 'km',
    shortDueText: 'Faltam 5.000 km',
    targetDueDate: '2026-07-01',
    ...overrides,
  };
}

function makeBaseAlertInput(overrides: Partial<BuildStripAlertsInput> = {}): BuildStripAlertsInput {
  const idleState: AppUpdateState = {
    currentVersion: '1.0.0',
    currentBuild: '1',
    autoUpdateEnabled: true,
    lastCheckAt: null,
    checking: false,
    phase: 'idle',
    availableVersion: null,
    availableBuild: null,
    availableNotes: '',
    updatedToVersion: null,
    rollbackInfo: null,
    swWaiting: false,
    upToDateJustChecked: false,
  };

  return {
    parts: [],
    persistenceErrorMessage: null,
    retryingPersist: false,
    onRetryPersist: () => {},
    onDismissPersist: () => {},
    updateState: idleState,
    onApplyUpdateNow: () => {},
    onDismissRollback: () => {},
    showPrevCrashBanner: false,
    onDismissPrevCrash: () => {},
    clockSnapshot: {
      effectiveNowMs: Date.now(),
      systemNowMs: Date.now(),
      isSystemClockReset: false,
      areDateAlertsPaused: false,
      isRawSystemClockInvalid: false,
      dbAnchorDateIso: null,
      source: 'system',
      todayIso: '2026-12-06',
      dateText: '06/12/2026',
      timeText: '14:00',
      dateTimeShort: '06/12/26 14:00',
      systemDateText: '06/12/2026',
      timeZone: 'America/Sao_Paulo',
      autoTimeEnabled: true,
      lastSyncedAtMs: Date.now(),
    },
    dismissedClockBanner: false,
    onRefreshClock: () => {},
    onDismissClock: () => {},
    autoRestoredDate: null,
    onDismissAutoRestored: () => {},
    isSamplePreviewMode: false,
    onExitSampleMode: () => {},
    onRenewPart: () => {},
    onGoToParts: () => {},
    ...overrides,
  };
}

describe('formatShortDate', () => {
  it('formata YYYY-MM-DD como dd/mm/aa', () => {
    expect(formatShortDate('2026-08-12')).toBe('12/08/26');
    expect(formatShortDate('')).toBe('--/--/--');
  });

  it('formata timestamp ISO completo como dd/mm/aa local', () => {
    const out = formatShortDate('2026-08-12T15:30:00.000Z');
    expect(out).toMatch(/^\d{2}\/08\/26$/);
  });
});

describe('isManifestNewer', () => {
  it('compara versão semântica e número de build corretamente', () => {
    expect(isManifestNewer({ version: '1.0.1', build: '1' }, '1.0.0', '1')).toBe(true);
    expect(isManifestNewer({ version: '1.1.0', build: '1' }, '1.0.9', '5')).toBe(true);
    expect(isManifestNewer({ version: '1.0.0', build: '2' }, '1.0.0', '1')).toBe(true);
    expect(isManifestNewer({ version: '1.0.0', build: '1' }, '1.0.0', '1')).toBe(false);
    expect(isManifestNewer({ version: '0.9.9', build: '99' }, '1.0.0', '1')).toBe(false);
  });
});

describe('AppUpdater', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('silenciosamente ignora verificação quando está sem internet', async () => {
    const fetchMock = vi.fn();
    const updater = new AppUpdater({
      currentVersion: '1.0.0',
      currentBuild: '1',
      isNative: () => false,
      isOnline: () => false,
      fetchManifest: fetchMock,
      checkSwRegistration: async () => {},
      persistSetting: async () => {},
    });

    const res = await updater.checkNow(false);
    expect(res).toEqual({ checked: false, updateFound: false, offline: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updater.getState().phase).toBe('idle');
    expect(updater.getState().checking).toBe(false);
  });

  it('detecta nova versão, bloqueia aplicação automática com modal aberto e aplica após ociosidade ao fechar', async () => {
    let fakeNow = 1_000_000;
    const prepareBeforeUpdate = vi.fn(async () => ({ flushed: true, backupCreated: true }));
    const activateSw = vi.fn(async () => {});
    const reloadApp = vi.fn();
    const persisted: Record<string, string> = {};

    const updater = new AppUpdater({
      currentVersion: '1.0.0',
      currentBuild: '1',
      isNative: () => false,
      isOnline: () => true,
      nowMs: () => fakeNow,
      fetchManifest: async () => ({
        version: '1.2.0',
        build: '2',
        notas: 'Correções na autonomia e faixa de avisos.',
      }),
      checkSwRegistration: async () => {},
      prepareBeforeUpdate,
      activateSw,
      reloadApp,
      persistSetting: async (k, v) => {
        persisted[k] = v;
      },
    });

    const checkRes = await updater.checkNow(false);
    expect(checkRes).toEqual({ checked: true, updateFound: true });
    expect(updater.getState().phase).toBe('available');
    expect(updater.getState().availableVersion).toBe('1.2.0');
    expect(persisted.lastUpdateCheckAt).toBeTruthy();

    // Com modal aberto, não aplica atualização sozinho mesmo após 60s
    updater.setModalOrEditActive(true);
    fakeNow += 65_000;
    const blocked = await updater.evaluateIdleAutoApply();
    expect(blocked).toBe(false);
    expect(reloadApp).not.toHaveBeenCalled();

    // Fecha modal (reinicia contagem de ociosidade) -> antes de 60s não aplica
    updater.setModalOrEditActive(false);
    fakeNow += 15_000;
    const tooEarly = await updater.evaluateIdleAutoApply();
    expect(tooEarly).toBe(false);

    // Após 60s sem edição/modal, salva DB + backup pré-atualização, registra transação e recarrega
    fakeNow += 50_000;
    const applyPromise = updater.evaluateIdleAutoApply();
    await vi.advanceTimersByTimeAsync(3000);
    const applied = await applyPromise;

    expect(applied).toBe(true);
    expect(prepareBeforeUpdate).toHaveBeenCalledTimes(1);
    expect(activateSw).toHaveBeenCalledTimes(1);
    expect(reloadApp).toHaveBeenCalledTimes(1);

    const txRaw = localStorage.getItem(LS_UPDATE_TX_KEY);
    expect(txRaw).toBeTruthy();
    expect(JSON.parse(txRaw!).toVersion).toBe('1.2.0');
    expect(localStorage.getItem(LS_PENDING_NEXT_OPEN_KEY)).toBeNull();
  });

  it('mostra "Atualizado para a versão X ✔" por 5 segundos e reconhece rollback após falha', async () => {
    localStorage.setItem(
      LS_UPDATE_TX_KEY,
      JSON.stringify({
        fromVersion: '1.0.0',
        toVersion: '1.1.0',
        phase: 'booting',
        crashCount: 0,
        startedAtMs: 1000,
      })
    );

    const updater = new AppUpdater({
      currentVersion: '1.1.0',
      isNative: () => false,
    });
    updater.confirmSuccessfulBoot({ autoUpdateEnabled: true });

    expect(updater.getState().phase).toBe('updated');
    expect(updater.getState().updatedToVersion).toBe('1.1.0');
    expect(localStorage.getItem(LS_UPDATE_TX_KEY)).toBeNull();

    // Sem window real no ambiente Node puro, verificamos dismissUpdatedBanner + rollback
    updater.dismissUpdatedBanner();
    expect(updater.getState().phase).toBe('idle');
    expect(UPDATED_BANNER_MS).toBe(5000);

    localStorage.setItem(
      LS_UPDATE_ROLLBACK_KEY,
      JSON.stringify({ fromVersion: '1.0.0', failedVersion: '1.1.0', atMs: 5000 })
    );
    const rolledBackUpdater = new AppUpdater({
      currentVersion: '1.0.0',
      isNative: () => false,
    });
    rolledBackUpdater.confirmSuccessfulBoot({ autoUpdateEnabled: true });
    expect(rolledBackUpdater.getState().phase).toBe('rolled_back');
    expect(rolledBackUpdater.getState().rollbackInfo?.failedVersion).toBe('1.1.0');

    rolledBackUpdater.dismissRollbackNotice();
    expect(rolledBackUpdater.getState().rollbackInfo).toBeNull();
    expect(localStorage.getItem(LS_UPDATE_ROLLBACK_KEY)).toBeNull();
  });
});

describe('buildOrderedStripAlerts', () => {
  it('retorna lista vazia (Tudo em dia) quando não há avisos nem alertas de peça', () => {
    const alerts = buildOrderedStripAlerts(
      makeBaseAlertInput({
        parts: [makePart({ id: 1, status: 'ok', wearPercent: 45 })],
      })
    );
    expect(alerts).toEqual([]);
  });

  it('ordena estritamente: sistema > peças vencidas > peças para trocar em breve', () => {
    const alerts = buildOrderedStripAlerts(
      makeBaseAlertInput({
        persistenceErrorMessage: 'Quota excedida',
        updateState: {
          currentVersion: '1.0.0',
          currentBuild: '1',
          autoUpdateEnabled: true,
          lastCheckAt: null,
          checking: false,
          phase: 'available',
          availableVersion: '1.1.0',
          availableBuild: '2',
          availableNotes: 'Melhorias de desempenho',
          updatedToVersion: null,
          rollbackInfo: null,
          swWaiting: true,
          upToDateJustChecked: false,
        },
        parts: [
          makePart({ id: 10, name: 'Filtro de Ar', status: 'warning', wearPercent: 88 }),
          makePart({ id: 20, name: 'Óleo do Motor', status: 'expired', wearPercent: 112 }),
          makePart({ id: 30, name: 'Pneus (Rodízio & Balanceamento)', status: 'expired', wearPercent: 140 }),
        ],
      })
    );

    expect(alerts.map((a) => a.id)).toEqual([
      'sys-db-error',
      'sys-update-available',
      'part-exp-30',
      'part-exp-20',
      'part-warn-10',
    ]);
    expect(alerts[0].kind).toBe('system');
    expect(alerts[1].kind).toBe('system');
    expect(alerts[2].kind).toBe('expired_part');
    expect(alerts[4].kind).toBe('warning_part');
  });

  it('mostra "Backup restaurado ✔" após restauração e "Faça um backup" quando passa de 7 dias sem backup', () => {
    const alerts = buildOrderedStripAlerts(
      makeBaseAlertInput({
        restoreSuccessBanner: {
          text: 'Backup restaurado ✔',
          detail: 'Backup de 05/12/2026 · 78.450 km',
        },
        backupReminderDaysAgo: 9,
        parts: [makePart({ id: 20, name: 'Óleo do Motor', status: 'expired', wearPercent: 112 })],
      })
    );

    expect(alerts.map((a) => a.id)).toEqual([
      'sys-restore-success',
      'sys-backup-old',
      'part-exp-20',
    ]);
    expect(alerts[0].title).toBe('Backup restaurado ✔');
    expect(alerts[1].title).toBe('Faça um backup');
    expect(alerts[1].detail).toContain('9 dias');
  });

  it('mostra "Relógio do aparelho desajustado: alertas por data pausados", mantém alerta só por km e remove aviso ao normalizar', async () => {
    const { calculatePartStats } = await import('../calculations');

    const dateOnlyExpiredRaw = {
      id: 1,
      vehicle_id: 1,
      name: 'Bateria 12V',
      category: 'eletrica' as const,
      last_change_km: 50000,
      last_change_date: '2024-01-01',
      next_change_km: null,
      next_change_date: '2026-07-01',
    };
    const kmExpiredRaw = {
      id: 2,
      vehicle_id: 1,
      name: 'Óleo do Motor',
      category: 'motor' as const,
      last_change_km: 50000,
      last_change_date: '2026-08-01',
      next_change_km: 60000,
      next_change_date: '2027-08-01',
    };

    const refDec09 = new Date(2026, 11, 9, 12, 0, 0);
    const pausedParts = [
      calculatePartStats(dateOnlyExpiredRaw, 60500, refDec09, 500, 30, { pauseDateAlerts: true }),
      calculatePartStats(kmExpiredRaw, 60500, refDec09, 500, 30, { pauseDateAlerts: true }),
    ];

    const pausedAlerts = buildOrderedStripAlerts(
      makeBaseAlertInput({
        parts: pausedParts,
        clockSnapshot: {
          effectiveNowMs: refDec09.getTime(),
          systemNowMs: new Date(2018, 0, 1, 0, 0, 0).getTime(),
          isSystemClockReset: true,
          areDateAlertsPaused: true,
          isRawSystemClockInvalid: true,
          dbAnchorDateIso: '2026-12-09',
          source: 'saved-fallback',
          todayIso: '2026-12-09',
          dateText: '09/12/2026',
          timeText: '12:00',
          dateTimeShort: '09/12/26 · 12:00',
          systemDateText: '01/01/2018',
          timeZone: 'America/Sao_Paulo',
          autoTimeEnabled: true,
          lastSyncedAtMs: null,
        },
      })
    );

    expect(pausedAlerts.map((a) => a.id)).toEqual(['sys-clock-reset', 'part-exp-2']);
    expect(pausedAlerts[0].title).toBe('Relógio do aparelho desajustado: alertas por data pausados');

    // Retoma quando o relógio volta a ficar válido
    const resumedParts = [
      calculatePartStats(dateOnlyExpiredRaw, 60500, refDec09, 500, 30, { pauseDateAlerts: false }),
      calculatePartStats(kmExpiredRaw, 60500, refDec09, 500, 30, { pauseDateAlerts: false }),
    ];
    const resumedAlerts = buildOrderedStripAlerts(
      makeBaseAlertInput({
        parts: resumedParts,
      })
    );
    expect(resumedAlerts.map((a) => a.id)).toEqual(['part-exp-1', 'part-exp-2']);
  });
});
