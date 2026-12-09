import { Suspense, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  BgStyleType,
  CategoryType,
  MaintenanceRecord,
  PanelStyleType,
  Part,
  PartWithStats,
  StealthAccentType,
  TabType,
  ThemeType,
  Vehicle,
} from './types';
import type { GpsUiSnapshot } from './gps/types';
import {
  initDatabase,
  getActiveVehicle,
  getVehicles,
  getParts,
  getHistory,
  getSettings,
  updateSetting,
  updateVehicle,
  updateVehicleKm,
  addFuel,
  updateFuelLevel,
  updateAvgConsumption,
  renewPart,
  createVehicle,
  setActiveVehicle,
  createPart,
  updatePart,
  deletePart,
  loadSampleData,
  getAutoRestoredBackupDate,
  clearAutoRestoredBackupDate,
  getBackupAgeDays,
  requestStoragePersistence,
  isNativeCapacitorPlatform,
  getPersistenceStatus,
  subscribePersistenceStatus,
  retryPersistDatabaseNow,
  getDbClockAnchorDates,
  syncClockAndRepairIfNeeded,
} from './db/sqlite';
import { consumePendingRestoreSuccessBanner } from './db/backupManager';
import type { PersistenceStatus } from './db/types';
import { buildSampleDataset } from './db/schema';
import {
  calculatePartStats,
  DEFAULT_ALERT_WARNING_DAYS,
  DEFAULT_ALERT_WARNING_KM,
  formatNumber,
} from './utils/calculations';
import { clockSync, type ClockSnapshot } from './utils/clockSync';
import { appUpdater, type AppUpdateState } from './utils/appUpdater';
import {
  checkOutdatedWebView,
  detectAndApplyLowPerfMode,
  dismissPreviousBootFailure,
  hasPreviousBootFailure,
  hideBootSplash,
  markBootDone,
  recordBootError,
  recordBootStep,
  recordBootWarning,
  resetBootSplash,
  setBootFatalError,
} from './utils/diagnostics';
import { ChunkErrorBoundary, lazyWithRetry } from './utils/lazyWithRetry';
import {
  applyPanelStyleAttributesToDocument,
  clampHour,
  readPanelStyleBootCache,
  resolveEffectivePanelStyle,
  syncPanelStyleBootCache,
} from './utils/panelStyle';
import { syncStatusBarTheme } from './utils/statusBar';
import { Navigation } from './components/Navigation';
import { AlertStrip, buildOrderedStripAlerts } from './components/AlertStrip';
import { HomeView } from './views/HomeView';
import { AlertTriangle } from 'lucide-react';

// Code splitting com retry automático (até 3 tentativas) em WebView lento para abas secundárias e modais
const PartsView = lazyWithRetry(
  () => import('./views/PartsView').then((m) => ({ default: m.PartsView })),
  'Peças'
);
const VehicleView = lazyWithRetry(
  () => import('./views/VehicleView').then((m) => ({ default: m.VehicleView })),
  'Veículo'
);
const SettingsView = lazyWithRetry(
  () => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })),
  'Ajustes'
);
const OnboardingView = lazyWithRetry(
  () => import('./components/OnboardingView').then((m) => ({ default: m.OnboardingView })),
  'Cadastro Inicial'
);

const NumericModal = lazyWithRetry(
  () => import('./components/NumericModal').then((m) => ({ default: m.NumericModal })),
  'Teclado Numérico'
);
const ConfirmModal = lazyWithRetry(
  () => import('./components/ConfirmModal').then((m) => ({ default: m.ConfirmModal })),
  'Confirmação'
);
const VehicleModal = lazyWithRetry(
  () => import('./components/VehicleModal').then((m) => ({ default: m.VehicleModal })),
  'Dados do Veículo'
);
const PartConfigModal = lazyWithRetry(
  () => import('./components/PartConfigModal').then((m) => ({ default: m.PartConfigModal })),
  'Configurar Peça'
);
const RenewPartModal = lazyWithRetry(
  () => import('./components/RenewPartModal').then((m) => ({ default: m.RenewPartModal })),
  'Registrar Troca'
);

function buildSamplePreviewDataset(): {
  vehicle: Vehicle;
  rawParts: Part[];
  history: MaintenanceRecord[];
} {
  const sample = buildSampleDataset();
  const vehicle: Vehicle = {
    id: 1,
    name: sample.vehicle.name,
    plate: sample.vehicle.plate,
    current_km: sample.vehicle.current_km,
    tank_capacity: sample.vehicle.tank_capacity,
    fuel_level: sample.vehicle.fuel_level,
    avg_consumption: sample.vehicle.avg_consumption,
    is_active: 1,
  };
  const rawParts: Part[] = sample.parts.map((p, idx) => ({
    id: idx + 1,
    vehicle_id: 1,
    name: p.name,
    category: p.category,
    interval_km: 0,
    interval_months: 0,
    interval_days: 0,
    last_change_km: p.last_change_km,
    last_change_date: p.last_change_date,
    next_change_km: p.next_change_km,
    next_change_date: p.next_change_date,
    due_date: '',
  }));
  const history: MaintenanceRecord[] = sample.history.map((h, idx) => ({
    id: idx + 1,
    vehicle_id: 1,
    part_name: h[0],
    change_km: h[1],
    change_date: h[2],
  }));
  return { vehicle, rawParts, history };
}

function ViewFallback() {
  return (
    <div className="w-full min-h-[50vh] flex items-center justify-center p-6 text-slate-300 font-bold text-base">
      Carregando…
    </div>
  );
}

function App() {
  const [isReady, setIsReady] = useState(false);
  const [isSamplePreviewMode, setIsSamplePreviewMode] = useState(false);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [currentTab, setCurrentTab] = useState<TabType>('home');
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatus>(() => getPersistenceStatus());
  const [retryingPersist, setRetryingPersist] = useState(false);
  const [dismissedBannerMsg, setDismissedBannerMsg] = useState<string | null>(null);
  const [autoRestoredDate, setAutoRestoredDate] = useState<string | null>(null);
  const [restoreSuccessBanner, setRestoreSuccessBanner] = useState<{
    text: string;
    detail?: string;
  } | null>(null);
  const [backupReminderTick, setBackupReminderTick] = useState(0);
  const [showPrevCrashBanner, setShowPrevCrashBanner] = useState<boolean>(() => hasPreviousBootFailure());
  const [updateState, setUpdateState] = useState<AppUpdateState>(() => appUpdater.getState());
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [outdatedWebView] = useState(() => checkOutdatedWebView());
  const [bypassOldWebView, setBypassOldWebView] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('car_control_bypass_old_wv') === '1';
    } catch {
      return false;
    }
  });

  // State
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [activeVehicle, setActiveVehicleState] = useState<Vehicle | null>(null);
  const [rawParts, setRawParts] = useState<Part[]>([]);
  const [history, setHistory] = useState<MaintenanceRecord[]>([]);
  const [clockSnapshot, setClockSnapshot] = useState<ClockSnapshot>(() => clockSync.getSnapshot());
  const [dismissedClockBanner, setDismissedClockBanner] = useState(false);
  const [alertWarningKm, setAlertWarningKm] = useState<number>(DEFAULT_ALERT_WARNING_KM);
  const [alertWarningDays, setAlertWarningDays] = useState<number>(DEFAULT_ALERT_WARNING_DAYS);

  const partsWithStats = useMemo<PartWithStats[]>(() => {
    if (!activeVehicle) return [];
    return rawParts.map((p) =>
      calculatePartStats(
        p,
        activeVehicle.current_km,
        new Date(clockSnapshot.effectiveNowMs),
        alertWarningKm,
        alertWarningDays,
        { pauseDateAlerts: clockSnapshot.areDateAlertsPaused }
      )
    );
  }, [
    rawParts,
    activeVehicle,
    clockSnapshot.effectiveNowMs,
    clockSnapshot.areDateAlertsPaused,
    alertWarningKm,
    alertWarningDays,
  ]);

  // Theme, Panel Style & Appearance (hydrated immediately from boot cache to prevent flash)
  const initialStyleCache = useMemo(() => readPanelStyleBootCache(), []);
  const [theme, setTheme] = useState<ThemeType>(() => initialStyleCache?.theme || 'amber');
  const [bgStyle, setBgStyle] = useState<BgStyleType>(() => initialStyleCache?.bgStyle || 'gradient');
  const [panelStyle, setPanelStyle] = useState<PanelStyleType>(() => initialStyleCache?.panelStyle || 'default');
  const [stealthAccent, setStealthAccent] = useState<StealthAccentType>(
    () => initialStyleCache?.stealthAccent || 'phosphor'
  );
  const [autoStealthNight, setAutoStealthNight] = useState<boolean>(
    () => initialStyleCache?.autoStealthNight ?? false
  );
  const [autoStealthStartHour, setAutoStealthStartHour] = useState<number>(
    () => initialStyleCache?.autoStealthStartHour ?? 18
  );
  const [autoStealthEndHour, setAutoStealthEndHour] = useState<number>(
    () => initialStyleCache?.autoStealthEndHour ?? 6
  );

  const effectivePanelStyle = useMemo<PanelStyleType>(
    () =>
      resolveEffectivePanelStyle(
        panelStyle,
        autoStealthNight,
        autoStealthStartHour,
        autoStealthEndHour,
        clockSnapshot.effectiveNowMs
      ),
    [panelStyle, autoStealthNight, autoStealthStartHour, autoStealthEndHour, clockSnapshot.effectiveNowMs]
  );

  // Lazy GPS state (populated only after app is open when GPS is enabled, or on demand in Ajustes)
  const [gpsSettingsEnabled, setGpsSettingsEnabled] = useState(false);
  const [gpsSnapshot, setGpsSnapshot] = useState<GpsUiSnapshot>(() => {
    let cachedEnabled = false;
    try {
      cachedEnabled = localStorage.getItem('car_control_gps_enabled_v1') === '1';
    } catch {
      cachedEnabled = false;
    }
    return {
      enabled: cachedEnabled,
      signalStatus: cachedEnabled ? 'searching' : 'off',
      permissionState: 'unknown',
      providerMode: 'web',
      errorMessage: null,
      tripActive: false,
      tripOrigin: null,
      tripDistanceM: 0,
      tripStartedAtMs: null,
      currentSpeedKmh: 0,
      velMaxKmh: 0,
      calibrationFactor: 1,
      lastReading: null,
      lastKmUpdateAt: null,
      lastKmVehicleId: null,
      pendingKmM: 0,
    };
  });
  const gpsTrackerRef = useRef<typeof import('./gps/gpsTracker').gpsTracker | null>(null);
  const gpsSubscribedRef = useRef(false);

  // Modal states
  const [isFuelModalOpen, setIsFuelModalOpen] = useState(false);
  const [isKmModalOpen, setIsKmModalOpen] = useState(false);
  const [isFuelLevelModalOpen, setIsFuelLevelModalOpen] = useState(false);
  const [isConsumptionModalOpen, setIsConsumptionModalOpen] = useState(false);
  const [isVehicleModalOpen, setIsVehicleModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [isPartConfigOpen, setIsPartConfigOpen] = useState(false);
  const [editingPart, setEditingPart] = useState<PartWithStats | null>(null);
  const [renewingPart, setRenewingPart] = useState<PartWithStats | null>(null);

  // Confirmation modal for lower odometer
  const [confirmData, setConfirmData] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const enterSamplePreviewDev = useCallback(() => {
    if (!import.meta.env.DEV) return;
    const preview = buildSamplePreviewDataset();
    setVehicles([preview.vehicle]);
    setActiveVehicleState(preview.vehicle);
    setRawParts(preview.rawParts);
    setHistory(preview.history);
    setIsSamplePreviewMode(true);
    setIsReady(true);
    hideBootSplash();
    markBootDone();
  }, []);

  const exitSamplePreviewMode = useCallback(() => {
    setIsSamplePreviewMode(false);
    setIsReady(false);
    resetBootSplash('Carregando seus dados salvos…');
    setBootAttempt((n) => n + 1);
  }, []);

  // Load or reload all state from SQLite
  const reloadData = useCallback(async () => {
    const vList = await getVehicles();
    setVehicles(vList);

    const active = await getActiveVehicle();
    setActiveVehicleState(active);

    let loadedParts: Part[] = [];
    let loadedHistory: MaintenanceRecord[] = [];
    if (active) {
      loadedParts = await getParts(active.id);
      setRawParts(loadedParts);

      loadedHistory = await getHistory(active.id);
      setHistory(loadedHistory);
    } else {
      setRawParts([]);
      setHistory([]);
    }

    const st = await getSettings();
    setTheme(st.theme);
    setBgStyle(st.bgStyle);
    setPanelStyle(st.panelStyle);
    setStealthAccent(st.stealthAccent);
    setAutoStealthNight(st.autoStealthNight);
    setAutoStealthStartHour(st.autoStealthStartHour);
    setAutoStealthEndHour(st.autoStealthEndHour);
    setAlertWarningKm(st.alertWarningKm);
    setAlertWarningDays(st.alertWarningDays);
    setGpsSettingsEnabled(Boolean(st.gpsEnabled));
    setGpsSnapshot((prev) => ({
      ...prev,
      enabled: gpsTrackerRef.current ? prev.enabled : Boolean(st.gpsEnabled),
      calibrationFactor: gpsTrackerRef.current ? prev.calibrationFactor : st.gpsCalibrationFactor,
      lastKmUpdateAt: st.gpsLastKmAt || null,
      lastKmVehicleId: st.gpsLastKmVehicleId || null,
    }));

    const dbAnchorDates = await getDbClockAnchorDates();
    clockSync.setDbAnchorDates(dbAnchorDates);
    setBackupReminderTick((t) => t + 1);
    return st;
  }, []);

  useEffect(() => {
    return appUpdater.subscribe(setUpdateState);
  }, []);

  useEffect(() => {
    if (!isReady || isSamplePreviewMode) return;
    return appUpdater.start();
  }, [isReady, isSamplePreviewMode]);

  useEffect(() => {
    const checkFocused = () => {
      const el = document.activeElement;
      const tag = el?.tagName?.toUpperCase() || '';
      setIsInputFocused(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT');
    };
    document.addEventListener('focusin', checkFocused);
    document.addEventListener('focusout', checkFocused);
    return () => {
      document.removeEventListener('focusin', checkFocused);
      document.removeEventListener('focusout', checkFocused);
    };
  }, []);

  useEffect(() => {
    const anyModalOpen =
      isFuelModalOpen ||
      isKmModalOpen ||
      isFuelLevelModalOpen ||
      isConsumptionModalOpen ||
      isVehicleModalOpen ||
      isPartConfigOpen ||
      Boolean(renewingPart) ||
      confirmData.isOpen;
    appUpdater.setModalOrEditActive(anyModalOpen || isInputFocused);
  }, [
    isFuelModalOpen,
    isKmModalOpen,
    isFuelLevelModalOpen,
    isConsumptionModalOpen,
    isVehicleModalOpen,
    isPartConfigOpen,
    renewingPart,
    confirmData.isOpen,
    isInputFocused,
  ]);

  useEffect(() => {
    if (!autoRestoredDate) return;
    const id = window.setTimeout(() => {
      clearAutoRestoredBackupDate();
      setAutoRestoredDate(null);
    }, 8000);
    return () => window.clearTimeout(id);
  }, [autoRestoredDate]);

  useEffect(() => {
    if (!restoreSuccessBanner) return;
    const id = window.setTimeout(() => {
      setRestoreSuccessBanner(null);
    }, 10000);
    return () => window.clearTimeout(id);
  }, [restoreSuccessBanner]);

  useEffect(() => {
    return subscribePersistenceStatus((st) => {
      setPersistenceStatus(st);
      if (!st.allFailed) {
        setDismissedBannerMsg(null);
      }
    });
  }, []);

  const prevClockPausedRef = useRef<boolean>(clockSnapshot.areDateAlertsPaused);
  const prevRawClockInvalidRef = useRef<boolean>(clockSnapshot.isRawSystemClockInvalid);

  useEffect(() => {
    return clockSync.subscribe((snap) => {
      setClockSnapshot(snap);
      if (snap.areDateAlertsPaused !== prevClockPausedRef.current) {
        prevClockPausedRef.current = snap.areDateAlertsPaused;
        setDismissedClockBanner(false);
      }
    });
  }, []);

  useEffect(() => {
    const wasRawInvalid = prevRawClockInvalidRef.current;
    prevRawClockInvalidRef.current = clockSnapshot.isRawSystemClockInvalid;
    if (!isReady || isSamplePreviewMode) return;
    if (wasRawInvalid && !clockSnapshot.isRawSystemClockInvalid) {
      void syncClockAndRepairIfNeeded()
        .then((res) => {
          if (res.repaired) {
            return reloadData();
          }
          return undefined;
        })
        .catch(() => {});
    }
  }, [isReady, isSamplePreviewMode, clockSnapshot.isRawSystemClockInvalid, reloadData]);

  // Register clean retry handler for the single HTML boot splash
  useEffect(() => {
    const win = window as unknown as {
      __RETRY_APP_BOOT__?: () => void;
      __DEV_SAMPLE_PREVIEW__?: () => void;
    };
    win.__RETRY_APP_BOOT__ = () => {
      setIsSamplePreviewMode(false);
      setIsReady(false);
      resetBootSplash('Tentando novamente…');
      setBootAttempt((n) => n + 1);
    };
    if (import.meta.env.DEV) {
      win.__DEV_SAMPLE_PREVIEW__ = enterSamplePreviewDev;
    }
    return () => {
      delete win.__RETRY_APP_BOOT__;
      delete win.__DEV_SAMPLE_PREVIEW__;
    };
  }, [enterSamplePreviewDev]);

  // Hide the single splash while showing the outdated-WebView notice
  useEffect(() => {
    if (outdatedWebView.outdated && !bypassOldWebView) {
      hideBootSplash();
    }
  }, [outdatedWebView.outdated, bypassOldWebView]);

  // Non-blocking lazy database initialization after React shell mounts;
  // never substitutes user data with sample data on slow loads.
  useEffect(() => {
    if (outdatedWebView.outdated && !bypassOldWebView) {
      return;
    }

    let active = true;
    const startTimerId = window.setTimeout(() => {
      if (!active) return;
      recordBootStep('Casca visível; iniciando banco local');

      initDatabase()
        .then(async () => {
          if (!active) return;
          const loadedSettings = await reloadData();
          if (!active) return;
          const bootStart =
            (window as unknown as { __BOOT_DIAG__?: { startTime?: number } }).__BOOT_DIAG__?.startTime ||
            Date.now();
          detectAndApplyLowPerfMode(Date.now() - bootStart);
          recordBootStep('Painel pronto');
          setIsSamplePreviewMode(false);
          const restoredDate = getAutoRestoredBackupDate();
          if (restoredDate) {
            setAutoRestoredDate(restoredDate);
          }
          const pendingRestoreBanner = consumePendingRestoreSuccessBanner();
          if (pendingRestoreBanner) {
            setRestoreSuccessBanner(pendingRestoreBanner);
          }
          if (!isNativeCapacitorPlatform()) {
            void requestStoragePersistence().catch(() => {});
          }
          setDismissedBannerMsg(null);
          appUpdater.confirmSuccessfulBoot({
            autoUpdateEnabled: loadedSettings.autoUpdateEnabled,
            lastCheckAt: loadedSettings.lastUpdateCheckAt,
          });
          markBootDone();
          hideBootSplash();
          setIsReady(true);
        })
        .catch((err) => {
          console.error('Failed to initialize SQLite database:', err);
          const msg = (err as Error)?.message || 'Falha ao iniciar o banco de dados local.';
          recordBootError(msg);
          if (active) {
            setBootFatalError(
              `Não foi possível abrir o banco local: ${msg}`
            );
          }
        });
    }, 32);

    return () => {
      active = false;
      window.clearTimeout(startTimerId);
    };
  }, [bootAttempt, reloadData, outdatedWebView.outdated, bypassOldWebView]);

  // Sync panel style, stealth accent, theme, bg-style, boot cache, and Capacitor Android StatusBar
  useEffect(() => {
    applyPanelStyleAttributesToDocument({
      effectivePanelStyle,
      stealthAccent,
      theme,
      bgStyle,
    });
    syncPanelStyleBootCache({
      panelStyle,
      stealthAccent,
      autoStealthNight,
      autoStealthStartHour,
      autoStealthEndHour,
      theme,
      bgStyle,
    });
    void syncStatusBarTheme(theme, bgStyle, effectivePanelStyle, stealthAccent);
  }, [
    panelStyle,
    effectivePanelStyle,
    stealthAccent,
    autoStealthNight,
    autoStealthStartHour,
    autoStealthEndHour,
    theme,
    bgStyle,
  ]);

  const ensureGpsTracker = useCallback(async (vehicleId: number | null) => {
    try {
      let tracker = gpsTrackerRef.current;
      if (!tracker) {
        const mod = await import('./gps/gpsTracker');
        tracker = mod.gpsTracker;
        gpsTrackerRef.current = tracker;
      }
      if (!gpsSubscribedRef.current) {
        gpsSubscribedRef.current = true;
        tracker.subscribe((snap) => {
          setGpsSnapshot(snap);
        });
        tracker.onKmUpdated(() => {
          void reloadData();
        });
      }
      await tracker.init(vehicleId);
      if (vehicleId !== null) {
        await tracker.setActiveVehicleId(vehicleId);
      }
      return tracker;
    } catch (err) {
      recordBootWarning(`GPS indisponível no momento: ${(err as Error)?.message || err}`);
      return null;
    }
  }, [reloadData]);

  // Carrega o módulo GPS sob demanda APÓS o app estar aberto (nunca no boot)
  useEffect(() => {
    if (!isReady || isSamplePreviewMode || !activeVehicle) {
      return;
    }
    let hasSavedTrip = false;
    try {
      hasSavedTrip = Boolean(localStorage.getItem('car_control_gps_active_trip_v1'));
    } catch {
      hasSavedTrip = false;
    }
    if (!gpsSettingsEnabled && !hasSavedTrip && !gpsTrackerRef.current) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void ensureGpsTracker(activeVehicle.id);
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isReady, isSamplePreviewMode, activeVehicle, gpsSettingsEnabled, ensureGpsTracker]);

  const handleThemeChange = async (newTheme: ThemeType) => {
    setTheme(newTheme);
    if (isSamplePreviewMode) return;
    await updateSetting('theme', newTheme);
  };

  const handleBgStyleChange = async (newBg: BgStyleType) => {
    setBgStyle(newBg);
    if (isSamplePreviewMode) return;
    await updateSetting('bgStyle', newBg);
  };

  const handlePanelStyleChange = async (newStyle: PanelStyleType) => {
    setPanelStyle(newStyle);
    if (isSamplePreviewMode) return;
    await updateSetting('panelStyle', newStyle);
  };

  const handleStealthAccentChange = async (newAccent: StealthAccentType) => {
    setStealthAccent(newAccent);
    if (isSamplePreviewMode) return;
    await updateSetting('stealthAccent', newAccent);
  };

  const handleAutoStealthNightChange = async (enabled: boolean) => {
    setAutoStealthNight(enabled);
    if (isSamplePreviewMode) return;
    await updateSetting('autoStealthNight', enabled ? '1' : '0');
  };

  const handleAutoStealthHoursChange = async (startHour: number, endHour: number) => {
    const cleanStart = clampHour(startHour, 18);
    const cleanEnd = clampHour(endHour, 6);
    setAutoStealthStartHour(cleanStart);
    setAutoStealthEndHour(cleanEnd);
    if (isSamplePreviewMode) return;
    await updateSetting('autoStealthStartHour', String(cleanStart));
    await updateSetting('autoStealthEndHour', String(cleanEnd));
  };

  // Open "Troquei" modal for a part
  const handleOpenRenewPart = useCallback(
    (partId: number) => {
      const target = partsWithStats.find((p) => p.id === partId) || null;
      if (target) {
        setRenewingPart(target);
      }
    },
    [partsWithStats]
  );

  // Confirm "Troquei" modal save
  const handleSaveRenewPart = async (data: {
    partId: number;
    changeKm: number;
    changeDateIso: string;
    nextChangeKm: number | null;
    nextChangeDateIso: string;
  }) => {
    if (!activeVehicle) return;
    if (isSamplePreviewMode) {
      const matched = rawParts.find((p) => p.id === data.partId);
      setRawParts((prev) =>
        prev.map((p) =>
          p.id === data.partId
            ? {
                ...p,
                last_change_km: data.changeKm,
                last_change_date: data.changeDateIso,
                next_change_km: data.nextChangeKm,
                next_change_date: data.nextChangeDateIso,
              }
            : p
        )
      );
      if (matched) {
        setHistory((prev) => [
          {
            id: Date.now(),
            vehicle_id: activeVehicle.id,
            part_name: matched.name,
            change_km: data.changeKm,
            change_date: data.changeDateIso,
          },
          ...prev,
        ]);
      }
      setRenewingPart(null);
      return;
    }
    await renewPart(
      data.partId,
      data.changeKm,
      data.changeDateIso,
      data.nextChangeKm,
      data.nextChangeDateIso
    );
    setRenewingPart(null);
    await reloadData();
  };

  // Add fuel confirmation
  const handleConfirmFuel = async (litros: number) => {
    if (!activeVehicle || litros <= 0) {
      setIsFuelModalOpen(false);
      return;
    }
    if (isSamplePreviewMode) {
      const nextFuel = Math.min(activeVehicle.tank_capacity, activeVehicle.fuel_level + litros);
      setActiveVehicleState({ ...activeVehicle, fuel_level: nextFuel });
      setIsFuelModalOpen(false);
      return;
    }
    await addFuel(activeVehicle.id, litros);
    setIsFuelModalOpen(false);
    await reloadData();
  };

  // Update odometer confirmation (with check for smaller km)
  const handleConfirmKm = async (newKm: number, deductFuel = false) => {
    if (!activeVehicle) {
      setIsKmModalOpen(false);
      return;
    }

    const applyKm = async () => {
      if (isSamplePreviewMode) {
        let nextFuel = activeVehicle.fuel_level;
        if (deductFuel && newKm > activeVehicle.current_km && activeVehicle.avg_consumption > 0) {
          const consumedL = (newKm - activeVehicle.current_km) / activeVehicle.avg_consumption;
          nextFuel = Math.max(0, Math.round((activeVehicle.fuel_level - consumedL) * 10000) / 10000);
        }
        setActiveVehicleState({ ...activeVehicle, current_km: newKm, fuel_level: nextFuel });
        return;
      }
      await updateVehicleKm(activeVehicle.id, newKm, deductFuel);
      await reloadData();
    };

    if (newKm < activeVehicle.current_km) {
      setConfirmData({
        isOpen: true,
        title: 'Odômetro menor que o atual',
        message: `O novo valor (${formatNumber(newKm)} km) é menor que o odômetro atual (${formatNumber(activeVehicle.current_km)} km). Deseja realmente confirmar esta redução?`,
        onConfirm: async () => {
          await applyKm();
          setConfirmData((prev) => ({ ...prev, isOpen: false }));
          setIsKmModalOpen(false);
        },
      });
      return;
    }

    await applyKm();
    setIsKmModalOpen(false);
  };

  // Fuel level update
  const handleConfirmFuelLevel = async (litros: number) => {
    if (!activeVehicle) return;
    const clamped = Math.min(activeVehicle.tank_capacity, Math.max(0, litros));
    if (isSamplePreviewMode) {
      setActiveVehicleState({ ...activeVehicle, fuel_level: clamped });
      setIsFuelLevelModalOpen(false);
      return;
    }
    await updateFuelLevel(activeVehicle.id, clamped);
    setIsFuelLevelModalOpen(false);
    await reloadData();
  };

  // Direct fuel level slide/drag update from TankBar (no modal)
  const handleDirectFuelLevelChange = async (litros: number) => {
    if (!activeVehicle) return;
    const clamped = Math.min(activeVehicle.tank_capacity, Math.max(0, Math.round(litros * 10) / 10));
    setActiveVehicleState((prev) => (prev ? { ...prev, fuel_level: clamped } : prev));
    setVehicles((prev) =>
      prev.map((v) => (v.id === activeVehicle.id ? { ...v, fuel_level: clamped } : v))
    );
    if (isSamplePreviewMode) return;
    await updateFuelLevel(activeVehicle.id, clamped);
    await reloadData();
  };

  // Consumption update
  const handleConfirmConsumption = async (consumption: number) => {
    if (!activeVehicle) return;
    const clamped = Math.max(1, consumption);
    if (isSamplePreviewMode) {
      setActiveVehicleState({ ...activeVehicle, avg_consumption: clamped });
      setIsConsumptionModalOpen(false);
      return;
    }
    await updateAvgConsumption(activeVehicle.id, clamped);
    setIsConsumptionModalOpen(false);
    await reloadData();
  };

  // Add or update vehicle
  const handleSaveVehicle = async (
    name: string,
    plate: string,
    km: number,
    tank: number,
    consumption: number,
    vehicleId?: number
  ) => {
    if (isSamplePreviewMode) {
      if (vehicleId && activeVehicle && vehicleId === activeVehicle.id) {
        const updated = {
          ...activeVehicle,
          name,
          plate,
          current_km: km,
          tank_capacity: tank,
          fuel_level: Math.min(activeVehicle.fuel_level, tank),
          avg_consumption: consumption,
        };
        setActiveVehicleState(updated);
        setVehicles((prev) => prev.map((v) => (v.id === vehicleId ? updated : v)));
      }
      setEditingVehicle(null);
      return;
    }
    if (vehicleId) {
      await updateVehicle(vehicleId, name, plate, km, tank, consumption);
    } else {
      await createVehicle(name, plate, km, tank, consumption);
    }
    setEditingVehicle(null);
    await reloadData();
  };

  // Part config handlers
  const handleSavePartConfig = async (data: {
    name: string;
    category: CategoryType;
    last_change_km: number;
    last_change_date: string;
    next_change_km: number | null;
    next_change_date: string;
    partId?: number;
  }) => {
    if (!activeVehicle) return;
    if (isSamplePreviewMode) {
      if (data.partId) {
        setRawParts((prev) =>
          prev.map((p) =>
            p.id === data.partId
              ? {
                  ...p,
                  name: data.name,
                  category: data.category,
                  last_change_km: data.last_change_km,
                  last_change_date: data.last_change_date,
                  next_change_km: data.next_change_km,
                  next_change_date: data.next_change_date,
                }
              : p
          )
        );
      } else {
        setRawParts((prev) => [
          ...prev,
          {
            id: Date.now(),
            vehicle_id: activeVehicle.id,
            name: data.name,
            category: data.category,
            interval_km: 0,
            interval_months: 0,
            interval_days: 0,
            last_change_km: data.last_change_km,
            last_change_date: data.last_change_date,
            next_change_km: data.next_change_km,
            next_change_date: data.next_change_date,
            due_date: '',
          },
        ]);
      }
      setEditingPart(null);
      setIsPartConfigOpen(false);
      return;
    }
    if (data.partId) {
      await updatePart(
        data.partId,
        data.name,
        data.category,
        data.last_change_km,
        data.last_change_date,
        data.next_change_km,
        data.next_change_date
      );
    } else {
      await createPart(
        activeVehicle.id,
        data.name,
        data.category,
        data.last_change_km,
        data.last_change_date,
        data.next_change_km,
        data.next_change_date
      );
    }
    setEditingPart(null);
    setIsPartConfigOpen(false);
    await reloadData();
  };

  const handleDeletePart = async (partId: number) => {
    if (isSamplePreviewMode) {
      setRawParts((prev) => prev.filter((p) => p.id !== partId));
      setEditingPart(null);
      setIsPartConfigOpen(false);
      return;
    }
    await deletePart(partId);
    setEditingPart(null);
    setIsPartConfigOpen(false);
    await reloadData();
  };

  // Select active vehicle
  const handleSelectVehicle = async (id: number) => {
    if (isSamplePreviewMode) return;
    await setActiveVehicle(id);
    await reloadData();
  };

  const handleRetryPersistNow = async () => {
    if (isSamplePreviewMode) return;
    setRetryingPersist(true);
    try {
      const ok = await retryPersistDatabaseNow();
      if (ok) {
        setDismissedBannerMsg(null);
      }
    } finally {
      setRetryingPersist(false);
    }
  };

  const handleDismissPrevCrash = useCallback(() => {
    dismissPreviousBootFailure();
    setShowPrevCrashBanner(false);
  }, []);

  const handleApplyUpdateNow = useCallback(() => {
    void appUpdater.applyUpdateNow();
  }, []);

  const handleDismissRollback = useCallback(() => {
    appUpdater.dismissRollbackNotice();
  }, []);

  const handleDismissAutoRestored = useCallback(() => {
    clearAutoRestoredBackupDate();
    setAutoRestoredDate(null);
  }, []);

  const persistenceErrorMessage =
    !isSamplePreviewMode &&
    persistenceStatus.allFailed &&
    dismissedBannerMsg !== (persistenceStatus.lastError || 'Falha ao gravar no IndexedDB e no localStorage.')
      ? persistenceStatus.lastError || 'Falha ao gravar no IndexedDB e no localStorage.'
      : null;

  const backupReminderDaysAgo = useMemo(() => {
    void backupReminderTick;
    void currentTab;
    if (!activeVehicle || isSamplePreviewMode) return null;
    const age = getBackupAgeDays(clockSnapshot.effectiveNowMs);
    return age !== null && age > 7 ? age : null;
  }, [activeVehicle, isSamplePreviewMode, clockSnapshot.effectiveNowMs, backupReminderTick, currentTab]);

  const handleGoToBackups = useCallback(() => {
    setCurrentTab('settings');
    window.setTimeout(() => {
      const el = document.getElementById('settings-backups-section');
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
  }, []);

  const stripAlerts = useMemo(
    () =>
      buildOrderedStripAlerts({
        parts: partsWithStats,
        persistenceErrorMessage,
        retryingPersist,
        onRetryPersist: () => {
          void handleRetryPersistNow();
        },
        onDismissPersist: () => setDismissedBannerMsg(persistenceErrorMessage),
        updateState,
        onApplyUpdateNow: handleApplyUpdateNow,
        onDismissRollback: handleDismissRollback,
        showPrevCrashBanner,
        onDismissPrevCrash: handleDismissPrevCrash,
        clockSnapshot,
        dismissedClockBanner,
        onRefreshClock: () => clockSync.refreshNow(),
        onDismissClock: () => setDismissedClockBanner(true),
        autoRestoredDate,
        onDismissAutoRestored: handleDismissAutoRestored,
        restoreSuccessBanner,
        onDismissRestoreSuccess: () => setRestoreSuccessBanner(null),
        backupReminderDaysAgo,
        onGoToBackups: handleGoToBackups,
        isSamplePreviewMode,
        onExitSampleMode: exitSamplePreviewMode,
        onRenewPart: (partId) => {
          handleOpenRenewPart(partId);
        },
        onGoToParts: () => setCurrentTab('parts'),
      }),
    [
      partsWithStats,
      persistenceErrorMessage,
      retryingPersist,
      updateState,
      handleApplyUpdateNow,
      handleDismissRollback,
      showPrevCrashBanner,
      handleDismissPrevCrash,
      clockSnapshot,
      dismissedClockBanner,
      autoRestoredDate,
      handleDismissAutoRestored,
      restoreSuccessBanner,
      backupReminderDaysAgo,
      handleGoToBackups,
      isSamplePreviewMode,
      exitSamplePreviewMode,
      handleOpenRenewPart,
    ]
  );

  const systemAlertsOnly = useMemo(
    () => stripAlerts.filter((item) => item.kind === 'system'),
    [stripAlerts]
  );

  if (outdatedWebView.outdated && !bypassOldWebView) {
    return (
      <div
        className="min-h-screen flex flex-col items-center justify-center p-5 text-left"
        style={{
          backgroundColor: '#080c15',
          color: '#f8fafc',
          minHeight: '100vh',
          paddingTop: 'calc(20px + env(safe-area-inset-top, 0px))',
        }}
      >
        <div className="max-w-2xl w-full rounded-3xl p-6 sm:p-8 bg-slate-900 border-2 border-amber-500/60 flex flex-col space-y-5">
          <div className="flex items-center space-x-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/50 text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle size={30} />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-white uppercase leading-tight">
                Navegador interno (WebView) muito antigo
              </h1>
              <p className="text-sm sm:text-base text-amber-200 font-bold mt-1">
                Versão detectada: Chromium {outdatedWebView.detectedMajor} (mínimo recomendado:{' '}
                {outdatedWebView.minTested})
              </p>
            </div>
          </div>

          <p className="text-sm sm:text-base text-slate-200 font-semibold leading-relaxed">
            O sistema desta central usa um componente antigo para abrir o app, o que pode causar lentidão ou tela preta. Veja como resolver rapidamente:
          </p>

          <ol className="flex flex-col space-y-2.5 text-sm sm:text-base text-slate-200 font-semibold bg-slate-950/70 p-4 rounded-2xl border border-slate-700">
            <li>
              1. Abra a <strong className="text-white">Google Play Store</strong> na central, busque por{' '}
              <strong className="text-white">Android System WebView</strong> e toque em{' '}
              <strong className="text-white">Atualizar</strong>.
            </li>
            <li>
              2. Se não atualizar pela loja: vá em <strong className="text-white">Configurações &gt; Sobre</strong>, toque 7 vezes em{' '}
              <strong className="text-white">Número da versão/compilação</strong> para liberar as{' '}
              <strong className="text-white">Opções do desenvolvedor</strong>.
            </li>
            <li>
              3. Entre em <strong className="text-white">Opções do desenvolvedor &gt; Implementação do WebView</strong> e escolha{' '}
              <strong className="text-white">Google Chrome</strong> (se disponível).
            </li>
          </ol>

          <div className="flex flex-wrap items-center cockpit-wrap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                try {
                  sessionStorage.setItem('car_control_bypass_old_wv', '1');
                } catch {
                  // Ignore
                }
                resetBootSplash('Carregando…');
                setBypassOldWebView(true);
              }}
              className="min-h-[56px] px-6 rounded-2xl bg-amber-500 text-black font-black text-base"
            >
              Continuar mesmo assim
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Single boot screen lives in index.html (#app-boot-splash); do not render a second loading screen here
  if (!isReady) {
    return null;
  }

  if (!activeVehicle) {
    return (
      <div
        className="cockpit-screen-min-h w-full cockpit-text-primary font-sans"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        {systemAlertsOnly.length > 0 && (
          <div className="max-w-4xl mx-auto px-4 pt-4">
            <AlertStrip
              alerts={systemAlertsOnly}
              panelStyle={effectivePanelStyle}
              onGoToParts={() => {}}
            />
          </div>
        )}
        <ChunkErrorBoundary fallbackLabel="Não foi possível abrir o cadastro inicial">
          <Suspense fallback={<ViewFallback />}>
            <OnboardingView
              onCreateVehicle={async (name, plate, km, tank, consumption, fuelLiters) => {
                if (isSamplePreviewMode) return;
                await createVehicle(name, plate, km, tank, consumption, fuelLiters);
                await reloadData();
              }}
              onUseSampleData={async () => {
                if (isSamplePreviewMode) return;
                await loadSampleData();
                await reloadData();
              }}
              onRestoredBackup={async () => {
                if (isSamplePreviewMode) return;
                await reloadData();
              }}
            />
          </Suspense>
        </ChunkErrorBoundary>
      </div>
    );
  }

  // Contagem de peças vencidas ou próximas do vencimento
  const alertCount = partsWithStats.filter(
    (p) => p.status === 'expired' || p.status === 'warning'
  ).length;

  return (
    <div className="cockpit-screen-min-h w-full flex flex-col cockpit-text-primary font-sans">
      {/* Menu LATERAL ESQUERDO fixo em horizontal / BARRA INFERIOR em retrato */}
      <Navigation
        currentTab={currentTab}
        onSelectTab={(tab) => setCurrentTab(tab)}
        alertCount={alertCount}
        clockSnapshot={clockSnapshot}
        panelStyle={effectivePanelStyle}
      />

      {/* Main Content Area */}
      <main
        className={`cockpit-main flex-1 flex flex-col justify-start min-h-0 ${
          currentTab === 'home' ? 'cockpit-main-home' : 'cockpit-main-scroll'
        }`}
      >
        {currentTab !== 'home' && systemAlertsOnly.length > 0 && (
          <div className="mb-3 max-w-5xl mx-auto w-full shrink-0">
            <AlertStrip
              alerts={systemAlertsOnly}
              panelStyle={effectivePanelStyle}
              onGoToParts={() => setCurrentTab('parts')}
            />
          </div>
        )}
        <ChunkErrorBoundary fallbackLabel="Não foi possível abrir esta aba agora">
          <Suspense fallback={<ViewFallback />}>
            {currentTab === 'home' && (
              <HomeView
                vehicle={activeVehicle}
                parts={partsWithStats}
                stripAlerts={stripAlerts}
                gpsSnapshot={isSamplePreviewMode ? null : gpsSnapshot}
                panelStyle={effectivePanelStyle}
                stealthAccent={stealthAccent}
                onOpenFuelModal={() => setIsFuelModalOpen(true)}
                onOpenFuelLevelModal={() => setIsFuelLevelModalOpen(true)}
                onChangeFuelLevel={handleDirectFuelLevelChange}
                onOpenConsumptionModal={() => setIsConsumptionModalOpen(true)}
                onOpenKmModal={() => setIsKmModalOpen(true)}
                onGoToParts={() => setCurrentTab('parts')}
              />
            )}

            {currentTab === 'parts' && (
              <PartsView
                parts={partsWithStats}
                clockSnapshot={clockSnapshot}
                onRenewPart={handleOpenRenewPart}
                onOpenConfigPart={(part) => {
                  setEditingPart(part);
                  setIsPartConfigOpen(true);
                }}
                onOpenNewPart={() => {
                  setEditingPart(null);
                  setIsPartConfigOpen(true);
                }}
              />
            )}

            {currentTab === 'vehicle' && (
              <VehicleView
                vehicles={vehicles}
                activeVehicle={activeVehicle}
                history={history}
                onSelectVehicle={handleSelectVehicle}
                onOpenAddVehicle={() => {
                  setEditingVehicle(null);
                  setIsVehicleModalOpen(true);
                }}
                onEditVehicle={(v) => {
                  setEditingVehicle(v);
                  setIsVehicleModalOpen(true);
                }}
                onOpenKmModal={() => setIsKmModalOpen(true)}
                onOpenFuelLevelModal={() => setIsFuelLevelModalOpen(true)}
                onOpenConsumptionModal={() => setIsConsumptionModalOpen(true)}
              />
            )}

            {currentTab === 'settings' && (
              <SettingsView
                currentTheme={theme}
                currentBgStyle={bgStyle}
                currentPanelStyle={panelStyle}
                effectivePanelStyle={effectivePanelStyle}
                currentStealthAccent={stealthAccent}
                autoStealthNight={autoStealthNight}
                autoStealthStartHour={autoStealthStartHour}
                autoStealthEndHour={autoStealthEndHour}
                activeVehicle={activeVehicle}
                gpsSnapshot={isSamplePreviewMode ? null : gpsSnapshot}
                clockSnapshot={clockSnapshot}
                updateState={updateState}
                onEnsureGpsTracker={() => ensureGpsTracker(activeVehicle.id)}
                onThemeChange={handleThemeChange}
                onBgStyleChange={handleBgStyleChange}
                onPanelStyleChange={handlePanelStyleChange}
                onStealthAccentChange={handleStealthAccentChange}
                onAutoStealthNightChange={handleAutoStealthNightChange}
                onAutoStealthHoursChange={handleAutoStealthHoursChange}
                onReloadData={reloadData}
              />
            )}
          </Suspense>
        </ChunkErrorBoundary>
      </main>

      {/* Modais carregados sob demanda com retry automático */}
      <ChunkErrorBoundary
        overlay
        fallbackLabel="Não foi possível abrir esta janela"
        onDismiss={() => {
          setIsFuelModalOpen(false);
          setIsKmModalOpen(false);
          setIsFuelLevelModalOpen(false);
          setIsConsumptionModalOpen(false);
          setIsVehicleModalOpen(false);
          setIsPartConfigOpen(false);
          setRenewingPart(null);
          setConfirmData((prev) => ({ ...prev, isOpen: false }));
        }}
      >
        <Suspense fallback={null}>
          {isFuelModalOpen && (
            <NumericModal
              isOpen={isFuelModalOpen}
              title="Abastecimento"
              subtitle={`Adicione os litros colocados no tanque (${formatNumber(activeVehicle.fuel_level)} / ${activeVehicle.tank_capacity} L)`}
              initialValue={20}
              unit="Litros"
              allowDecimals={true}
              onConfirm={handleConfirmFuel}
              onClose={() => setIsFuelModalOpen(false)}
            />
          )}

          {isKmModalOpen && (
            <NumericModal
              isOpen={isKmModalOpen}
              title="Atualizar Odômetro"
              subtitle={`Odômetro atual registrado: ${formatNumber(activeVehicle.current_km)} km`}
              initialValue={activeVehicle.current_km}
              mode="km"
              unit="km"
              allowDecimals={false}
              deductFuelOption={{
                currentKm: activeVehicle.current_km,
                fuelLevel: activeVehicle.fuel_level,
                avgConsumption: activeVehicle.avg_consumption,
              }}
              onConfirm={handleConfirmKm}
              onClose={() => setIsKmModalOpen(false)}
            />
          )}

          {isFuelLevelModalOpen && (
            <NumericModal
              isOpen={isFuelLevelModalOpen}
              title="Nível Atual do Tanque"
              subtitle={`Capacidade total do veículo: ${activeVehicle.tank_capacity} Litros`}
              initialValue={activeVehicle.fuel_level}
              unit="Litros"
              allowDecimals={true}
              onConfirm={handleConfirmFuelLevel}
              onClose={() => setIsFuelLevelModalOpen(false)}
            />
          )}

          {isConsumptionModalOpen && (
            <NumericModal
              isOpen={isConsumptionModalOpen}
              title="Consumo Médio"
              subtitle="Média ponderada para cálculo de autonomia"
              initialValue={activeVehicle.avg_consumption}
              unit="km/L"
              allowDecimals={true}
              onConfirm={handleConfirmConsumption}
              onClose={() => setIsConsumptionModalOpen(false)}
            />
          )}

          {isVehicleModalOpen && (
            <VehicleModal
              isOpen={isVehicleModalOpen}
              vehicleToEdit={editingVehicle}
              onClose={() => {
                setIsVehicleModalOpen(false);
                setEditingVehicle(null);
              }}
              onSave={handleSaveVehicle}
            />
          )}

          {isPartConfigOpen && (
            <PartConfigModal
              isOpen={isPartConfigOpen}
              partToEdit={editingPart}
              currentVehicleKm={activeVehicle.current_km}
              onClose={() => {
                setIsPartConfigOpen(false);
                setEditingPart(null);
              }}
              onSave={handleSavePartConfig}
              onDelete={handleDeletePart}
            />
          )}

          {renewingPart && (
            <RenewPartModal
              isOpen={Boolean(renewingPart)}
              part={renewingPart}
              currentVehicleKm={activeVehicle.current_km}
              onClose={() => setRenewingPart(null)}
              onSave={handleSaveRenewPart}
            />
          )}

          {confirmData.isOpen && (
            <ConfirmModal
              isOpen={confirmData.isOpen}
              title={confirmData.title}
              message={confirmData.message}
              onConfirm={confirmData.onConfirm}
              onCancel={() => setConfirmData((prev) => ({ ...prev, isOpen: false }))}
            />
          )}
        </Suspense>
      </ChunkErrorBoundary>
    </div>
  );
}

export default App;
