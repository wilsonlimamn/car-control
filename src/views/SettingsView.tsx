import React, { useRef, useState, useEffect } from 'react';
import {
  Palette,
  Download,
  Upload,
  FileSpreadsheet,
  HardDrive,
  Check,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
  Smartphone,
  GitBranch,
  ExternalLink,
  Gauge,
  Copy,
  FileText,
  MapPin,
  Play,
  Square,
  Sliders,
  Activity,
  Clock,
  FolderOpen,
  AlertTriangle,
  RotateCcw,
  Layers,
  Moon,
  Minus,
  Plus,
} from 'lucide-react';
import type { GpsTestResult } from '../gps/gpsTracker';
import type { GpsUiSnapshot } from '../gps/types';
import { BgStyleType, PanelStyleType, StealthAccentType, ThemeType, TripRecord, Vehicle } from '../types';
import {
  deletePreMigrationBackupEntry,
  exportCsvReport,
  exportSqliteBinary,
  getAutoBackupStatus,
  getHistory,
  getParts,
  getPersistenceStatus,
  getSettings,
  getTrips,
  isNativeCapacitorPlatform,
  readBackupEntryBytes,
  requestBackupFolderStoragePermission,
  requestStoragePersistence,
  restoreSqliteBinary,
  retryPersistDatabaseNow,
  resetToDefaults,
  saveCsvReportToDeviceFolder,
  subscribePersistenceStatus,
  triggerManualBackupNow,
  updateSetting,
  validateBackupBinary,
} from '../db/sqlite';
import { base64ToUint8, uint8ToBase64 } from '../db/schema';
import {
  BACKUP_FOLDER_DISPLAY_PATH,
  getAutoBackupLocationLabel,
  type AutoBackupEntry,
  type BackupFolderStatus,
} from '../db/backupManager';
import type { BackupValidationSummary, PersistenceStatus } from '../db/types';
import {
  DEFAULT_ALERT_WARNING_DAYS,
  DEFAULT_ALERT_WARNING_KM,
  formatDecimal,
  formatNumber,
  formatShortDate,
} from '../utils/calculations';
import { copyTextWithFallback, getDiagnosticText } from '../utils/diagnostics';
import {
  getLowPerfAutoCache,
  getLowPerfPreference,
  isLowPerfActive,
  LowPerfPreference,
  resolvePublicAssetPath,
  setLowPerfPreference,
} from '../utils/diagnostics';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useModalFocusAndScrollLock } from '../hooks/useModalFocusAndScrollLock';
import { clockSync, type ClockSnapshot } from '../utils/clockSync';
import { appUpdater, APP_VERSION, type AppUpdateState } from '../utils/appUpdater';
import { ExpandableText } from '../components/ExpandableText';
import { TouchScrollContainer } from '../components/TouchScrollContainer';
import { NumericModal } from '../components/NumericModal';
import { PanelStylePreview } from '../components/cockpit/PanelStylePreview';

function formatLastUpdateCheck(iso: string | null): string {
  if (!iso) return 'Ainda não verificada';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Ainda não verificada';
  const dateStr = formatShortDate(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dateStr} às ${hh}:${mm}`;
}

function normalizeRepoPath(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function formatLastSavedTime(ms: number | null): string {
  if (!ms) return 'Ainda não gravado';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return `${hh}:${min}:${ss}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm} às ${hh}:${min}:${ss}`;
}

function getStorageBackendLabel(status: PersistenceStatus): string {
  if (status.backend === 'indexeddb') return 'IndexedDB';
  if (status.backend === 'localstorage') return 'localStorage';
  if (status.allFailed) return 'Indisponível';
  return 'Aguardando gravação';
}

interface SettingsViewProps {
  currentTheme: ThemeType;
  currentBgStyle: BgStyleType;
  currentPanelStyle?: PanelStyleType;
  effectivePanelStyle?: PanelStyleType;
  currentStealthAccent?: StealthAccentType;
  autoStealthNight?: boolean;
  autoStealthStartHour?: number;
  autoStealthEndHour?: number;
  activeVehicle: Vehicle;
  gpsSnapshot?: GpsUiSnapshot | null;
  clockSnapshot?: ClockSnapshot;
  updateState?: AppUpdateState;
  onEnsureGpsTracker?: () => Promise<typeof import('../gps/gpsTracker').gpsTracker | null>;
  onThemeChange: (theme: ThemeType) => void;
  onBgStyleChange: (bg: BgStyleType) => void;
  onPanelStyleChange?: (style: PanelStyleType) => void;
  onStealthAccentChange?: (accent: StealthAccentType) => void;
  onAutoStealthNightChange?: (enabled: boolean) => void;
  onAutoStealthHoursChange?: (startHour: number, endHour: number) => void;
  onReloadData: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentTheme,
  currentBgStyle,
  currentPanelStyle = 'default',
  effectivePanelStyle = currentPanelStyle,
  currentStealthAccent = 'phosphor',
  autoStealthNight = false,
  autoStealthStartHour = 18,
  autoStealthEndHour = 6,
  activeVehicle,
  gpsSnapshot,
  clockSnapshot,
  updateState: propUpdateState,
  onEnsureGpsTracker,
  onThemeChange,
  onBgStyleChange,
  onPanelStyleChange,
  onStealthAccentChange,
  onAutoStealthNightChange,
  onAutoStealthHoursChange,
  onReloadData,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [persistStatus, setPersistStatus] = useState<string>('Verificando...');
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  // Web / PWA automatic updater state (fallback subscription when prop isn't supplied)
  const [localUpdateState, setLocalUpdateState] = useState<AppUpdateState>(() => appUpdater.getState());
  const activeUpdateState = propUpdateState || localUpdateState;
  const [manualUpdateFeedback, setManualUpdateFeedback] = useState<string | null>(null);
  const [showGithubApkBox, setShowGithubApkBox] = useState<boolean>(() => isNativeCapacitorPlatform());

  // GitHub APK update state
  const [githubRepo, setGithubRepo] = useState<string>('wilsonlimamn/car-control');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    status: 'idle' | 'available' | 'latest' | 'error';
    latestVersion?: string;
    downloadUrl?: string;
    releasePageUrl?: string;
    message?: string;
  }>({ status: 'idle' });

  const [lastAutoBackup, setLastAutoBackup] = useState<AutoBackupEntry | null>(null);
  const [autoBackups, setAutoBackups] = useState<AutoBackupEntry[]>([]);
  const [preMigrationBackups, setPreMigrationBackups] = useState<AutoBackupEntry[]>([]);
  const [folderStatus, setFolderStatus] = useState<BackupFolderStatus | null>(null);
  const [savingBackupNow, setSavingBackupNow] = useState(false);
  const [scanningFolder, setScanningFolder] = useState(false);
  const [deletingPreMigId, setDeletingPreMigId] = useState<string | null>(null);
  const [dbStatus, setDbStatus] = useState<PersistenceStatus>(() => getPersistenceStatus());
  const [retryingSave, setRetryingSave] = useState(false);
  const [textBackupMode, setTextBackupMode] = useState<'none' | 'export' | 'import'>('none');
  const [textBackupValue, setTextBackupValue] = useState<string>('');
  const [validatingRestore, setValidatingRestore] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    bytes: Uint8Array;
    sourceLabel: string;
    summary: BackupValidationSummary;
  } | null>(null);
  const [applyingRestore, setApplyingRestore] = useState(false);
  const [backupBanner, setBackupBanner] = useState<{ text: string; isError?: boolean } | null>(null);
  const [showBackupDetails, setShowBackupDetails] = useState(false);
  const [backupDetailsText, setBackupDetailsText] = useState('');
  const [lowPerfPref, setLowPerfPref] = useState<LowPerfPreference>(() => getLowPerfPreference());
  const [lowPerfActiveNow, setLowPerfActiveNow] = useState<boolean>(() => isLowPerfActive());
  const [lowPerfDetail, setLowPerfDetail] = useState<string>(
    () => getLowPerfAutoCache()?.reason || 'Avaliado automaticamente no boot'
  );

  // GPS state & controls (loaded lazily on demand)
  const [gpsBusy, setGpsBusy] = useState(false);
  const [testingGps, setTestingGps] = useState(false);
  const [gpsTestResult, setGpsTestResult] = useState<GpsTestResult | null>(null);
  const [recentTrips, setRecentTrips] = useState<TripRecord[]>([]);
  const [odoStartInput, setOdoStartInput] = useState<string>('');
  const [odoEndInput, setOdoEndInput] = useState<string>('');
  const [gpsKmInput, setGpsKmInput] = useState<string>('');
  const [stretchAnchorM, setStretchAnchorM] = useState<number | null>(null);

  // Limites editáveis para alerta "Trocar em breve"
  const [alertWarningKm, setAlertWarningKm] = useState<number>(DEFAULT_ALERT_WARNING_KM);
  const [alertWarningDays, setAlertWarningDays] = useState<number>(DEFAULT_ALERT_WARNING_DAYS);
  const [editingAlertField, setEditingAlertField] = useState<'km' | 'days' | null>(null);

  const pendingRestoreDialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusAndScrollLock(Boolean(pendingRestore), pendingRestoreDialogRef);

  const refreshAutoBackups = async (options?: {
    scanFolder?: boolean;
    requestPermissionIfFirstTime?: boolean;
  }) => {
    try {
      const res = await getAutoBackupStatus(options);
      setLastAutoBackup(res.lastBackup);
      setAutoBackups(res.backups);
      setPreMigrationBackups(res.preMigrationBackups);
      setFolderStatus(res.folderStatus);
      return res;
    } catch {
      return null;
    }
  };

  const refreshTrips = (vehicleId: number) => {
    getTrips(vehicleId, 5)
      .then((list) => setRecentTrips(list))
      .catch(() => {});
  };

  useEffect(() => {
    const unsubUpdate = propUpdateState
      ? () => {}
      : appUpdater.subscribe((st) => setLocalUpdateState(st));
    const unsubPersist = subscribePersistenceStatus((st) => {
      setDbStatus(st);
    });
    checkStorage();
    void refreshAutoBackups({ scanFolder: true });
    refreshTrips(activeVehicle.id);
    getSettings()
      .then((st) => {
        if (st.githubRepo) setGithubRepo(st.githubRepo);
        setAlertWarningKm(st.alertWarningKm);
        setAlertWarningDays(st.alertWarningDays);
      })
      .catch(() => {});
    return () => {
      unsubUpdate();
      unsubPersist();
    };
  }, [activeVehicle.id, propUpdateState]);

  const checkStorage = async () => {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persisted) {
      const persisted = await navigator.storage.persisted();
      setPersistStatus(persisted ? 'Persistente Ativo (Protegido)' : 'Padrão do Navegador (Pode ser limpo se o disco encher)');
    } else {
      setPersistStatus('Armazenamento local padrão disponível');
    }
  };

  const handleRequestPersistence = async () => {
    const res = await requestStoragePersistence();
    if (res.persisted) {
      setPersistStatus('Persistente Ativo (Protegido)');
      setStatusMsg({ text: 'Armazenamento permanente concedido com sucesso!' });
    } else {
      setPersistStatus('Armazenamento padrão mantido');
      setStatusMsg({ text: 'Armazenamento padrão mantido pelo navegador.' });
    }
  };

  const panelStyles: { id: PanelStyleType; name: string; desc: string }[] = [
    {
      id: 'default',
      name: 'Padrão',
      desc: 'Visual clássico do Car Control com temas livres',
    },
    {
      id: 'rally',
      name: 'Rally Clássico',
      desc: 'Mostradores com ponteiro e odômetro mecânico',
    },
    {
      id: 'scandi',
      name: 'Escandinavo Clean',
      desc: 'Traços finos, leitura leve e menos poluição visual',
    },
    {
      id: 'stealth',
      name: 'Stealth Noturno',
      desc: 'Baixa luminosidade noturna com grade HUD e LEDs',
    },
  ];

  const stealthAccents: {
    id: StealthAccentType;
    name: string;
    desc: string;
    swatchStyle: React.CSSProperties;
  }[] = [
    {
      id: 'phosphor',
      name: 'Verde-fósforo',
      desc: 'Padrão noturno',
      swatchStyle: {
        background: 'linear-gradient(135deg, #14b8a6 0%, #4ade80 100%)',
      },
    },
    {
      id: 'amber',
      name: 'Âmbar suave',
      desc: 'Leitura quente',
      swatchStyle: {
        background: 'linear-gradient(135deg, #d97706 0%, #fbbf24 100%)',
      },
    },
    {
      id: 'crimson',
      name: 'Vermelho-escuro',
      desc: 'Máxima visão noturna',
      swatchStyle: {
        background: 'linear-gradient(135deg, #991b1b 0%, #f87171 100%)',
      },
    },
  ];

  const themes: { id: ThemeType; name: string; gradient: string }[] = [
    { id: 'amber', name: 'Âmbar Rally', gradient: 'from-amber-500 via-amber-400 to-yellow-500' },
    { id: 'emerald', name: 'Verde Piloto', gradient: 'from-emerald-500 via-emerald-400 to-teal-400' },
    { id: 'crimson', name: 'Carmesim GT', gradient: 'from-red-600 via-red-500 to-rose-400' },
    { id: 'cobalt', name: 'Azul Hi-Tech', gradient: 'from-cyan-500 via-cyan-400 to-blue-500' },
    { id: 'violet', name: 'Roxo F1', gradient: 'from-purple-500 via-purple-400 to-fuchsia-400' },
    { id: 'navy', name: 'Azul Escuro', gradient: 'from-blue-800 via-blue-700 to-indigo-800' },
  ];

  const bgStyles: { id: BgStyleType; label: string; desc: string; swatchClass: string }[] = [
    {
      id: 'white',
      label: 'Branco Dia',
      desc: 'Fundo claro fosco com letras escuras para sol forte',
      swatchClass: 'bg-gradient-to-br from-white via-slate-100 to-slate-300 border-slate-400',
    },
    {
      id: 'gray',
      label: 'Cinza Titânio',
      desc: 'Cinza automotivo neutro sem reflexo para dia e noite',
      swatchClass: 'bg-gradient-to-br from-slate-600 via-slate-700 to-slate-800 border-slate-400',
    },
    {
      id: 'gradient',
      label: 'Degradê Cockpit',
      desc: 'Degradê suave elegante acompanhando a cor do tema',
      swatchClass: 'bg-gradient-to-br from-slate-900 via-blue-950 to-black border-white/30',
    },
    {
      id: 'oled',
      label: 'Preto OLED',
      desc: 'Preto absoluto para dirigir à noite sem ofuscar',
      swatchClass: 'bg-black border-white/30',
    },
  ];

  const showBackupStatus = (text: string, isError = false) => {
    setBackupBanner({ text, isError });
    setStatusMsg({ text, isError });
    if (showBackupDetails) {
      setBackupDetailsText(getDiagnosticText());
    }
  };

  const prepareSafeRestoreFromBytes = async (
    bytes: Uint8Array,
    sourceLabel: string,
    overrideDateText?: string
  ) => {
    setValidatingRestore(true);
    try {
      const validation = await validateBackupBinary(bytes, overrideDateText);
      if (!validation.valid || !validation.summary) {
        showBackupStatus(validation.error || 'Arquivo de backup inválido.', true);
        return;
      }
      setPendingRestore({
        bytes,
        sourceLabel,
        summary: validation.summary,
      });
    } catch (err) {
      showBackupStatus('Falha ao validar backup: ' + ((err as Error)?.message || String(err)), true);
    } finally {
      setValidatingRestore(false);
    }
  };

  const handleConfirmSafeRestore = async () => {
    if (!pendingRestore || applyingRestore) return;
    setApplyingRestore(true);
    try {
      await restoreSqliteBinary(pendingRestore.bytes, {
        sourceLabel: pendingRestore.sourceLabel,
        summaryText: pendingRestore.summary.summaryText,
      });
      setPendingRestore(null);
      setTextBackupMode('none');
      setTextBackupValue('');
      await onReloadData();
      showBackupStatus('Backup restaurado ✔');
      if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
        window.location.reload();
      }
    } catch (err) {
      setPendingRestore(null);
      showBackupStatus(
        'Não foi possível restaurar o backup (seus dados anteriores foram mantidos): ' +
          ((err as Error)?.message || String(err)),
        true
      );
    } finally {
      setApplyingRestore(false);
    }
  };

  // Copy SQLite backup code (Base64) for devices without folder/download access
  const handleCopyTextBackup = async () => {
    try {
      const bytes = await exportSqliteBinary();
      const b64 = uint8ToBase64(bytes);
      setTextBackupValue(b64);
      setTextBackupMode('export');
      const copied = await copyTextWithFallback(b64);
      if (copied) {
        showBackupStatus('Código de backup copiado! Guarde em local seguro ou envie para outro aparelho.');
      } else {
        showBackupStatus(
          'Código de backup exibido abaixo. Selecione e copie manualmente caso o navegador bloqueie a cópia.'
        );
      }
    } catch (err) {
      showBackupStatus('Erro ao gerar código de backup: ' + (err as Error).message, true);
    }
  };

  const handleRestoreTextBackup = async () => {
    const raw = textBackupValue.trim();
    if (!raw) {
      showBackupStatus('Cole o código de backup antes de restaurar.', true);
      return;
    }
    try {
      const bytes = base64ToUint8(raw);
      await prepareSafeRestoreFromBytes(bytes, 'Código de backup');
    } catch {
      showBackupStatus('Código de backup inválido: o texto não está em Base64 válido.', true);
    }
  };

  const handleRetrySaveNow = async () => {
    setRetryingSave(true);
    try {
      const ok = await retryPersistDatabaseNow();
      if (ok) {
        showBackupStatus('Dados gravados com sucesso neste aparelho!');
      } else {
        const latest = getPersistenceStatus();
        showBackupStatus(
          'Falha ao gravar: ' + (latest.lastError || 'IndexedDB e localStorage indisponíveis.'),
          true
        );
      }
    } finally {
      setRetryingSave(false);
    }
  };

  // Secondary file picker restore
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      await prepareSafeRestoreFromBytes(bytes, `Arquivo: ${file.name}`);
    } catch (err) {
      showBackupStatus('Falha ao ler o arquivo selecionado: ' + (err as Error).message, true);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Export CSV Report (BOM UTF-8, separator ;) + write to folder if available
  const handleDownloadCsv = async () => {
    try {
      const parts = await getParts(activeVehicle.id);
      const history = await getHistory(activeVehicle.id);
      const st = await getSettings();
      const csvContent = exportCsvReport(
        activeVehicle,
        parts,
        history,
        st.alertWarningKm,
        st.alertWarningDays
      );
      const dateStr = new Date().toISOString().slice(0, 10);
      const cleanVehicle = activeVehicle.name.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'veiculo';
      const fileName = `relatorio_manutencao_${cleanVehicle}_${dateStr}.csv`;

      const folderRes = await saveCsvReportToDeviceFolder(fileName, csvContent);

      let downloaded = false;
      try {
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        downloaded = true;
      } catch {
        downloaded = false;
      }

      if (folderRes.saved && folderRes.path) {
        showBackupStatus(`Relatório CSV salvo em: ${folderRes.path}`);
      } else if (downloaded) {
        showBackupStatus(
          isNativeCapacitorPlatform()
            ? 'Exportação CSV acionada. Se o WebView não baixar arquivos, use "Copiar código de backup".'
            : 'Relatório CSV exportado com sucesso!'
        );
      } else {
        const copied = await copyTextWithFallback(csvContent);
        if (copied) {
          showBackupStatus('Download bloqueado no navegador; relatório CSV copiado para a área de transferência!');
        } else {
          throw new Error('Navegador bloqueou o download do CSV.');
        }
      }
    } catch (err) {
      showBackupStatus('Erro ao exportar CSV: ' + (err as Error).message, true);
    }
  };

  const handleResetData = async () => {
    await resetToDefaults();
    setConfirmReset(false);
    await onReloadData();
    setStatusMsg({ text: 'Dados restaurados para os padrões originais com sucesso!' });
  };

  const handleRestoreFromEntry = async (entry: AutoBackupEntry) => {
    setValidatingRestore(true);
    try {
      const payload = await readBackupEntryBytes(entry);
      if (!payload) {
        showBackupStatus(`Não foi possível ler o backup "${entry.fileName}".`, true);
        return;
      }
      const originLabel = entry.origin === 'folder' ? 'Pasta do aparelho' : 'Backup interno';
      await prepareSafeRestoreFromBytes(payload.bytes, originLabel, entry.dateText);
    } catch (err) {
      showBackupStatus(
        'Falha ao preparar restauração: ' + ((err as Error)?.message || String(err)),
        true
      );
    } finally {
      setValidatingRestore(false);
    }
  };

  const handleBackupNow = async () => {
    setSavingBackupNow(true);
    try {
      const res = await triggerManualBackupNow();
      await refreshAutoBackups({ scanFolder: true });
      if (res && res.entry) {
        showBackupStatus(`Backup salvo em: ${res.savedLocationText} (${res.entry.dateTimeText})`);
      } else {
        showBackupStatus('Não foi possível gravar o backup agora.', true);
      }
    } catch (err) {
      showBackupStatus('Erro ao gravar backup: ' + ((err as Error)?.message || String(err)), true);
    } finally {
      setSavingBackupNow(false);
    }
  };

  const handleScanFolder = async () => {
    setScanningFolder(true);
    try {
      const res = await refreshAutoBackups({
        scanFolder: true,
        requestPermissionIfFirstTime: true,
      });
      if (!res) {
        showBackupStatus('Não foi possível consultar a pasta de backups.', true);
        return;
      }
      const folderCount = res.backups.filter((b) => b.origin === 'folder').length;
      if (!res.folderStatus.available) {
        showBackupStatus(
          res.folderStatus.unavailableMessage || 'Pasta do aparelho indisponível; usando backup interno.'
        );
      } else {
        showBackupStatus(
          folderCount > 0
            ? `${folderCount} backup(s) encontrado(s) em ${res.folderStatus.displayPath}.`
            : `Pasta lida (${res.folderStatus.displayPath}): nenhum arquivo .sqlite encontrado ainda.`
        );
      }
    } finally {
      setScanningFolder(false);
    }
  };

  const handleRequestFolderPermission = async () => {
    const res = await requestBackupFolderStoragePermission();
    await refreshAutoBackups({ scanFolder: true });
    showBackupStatus(res.message, !res.granted);
  };

  const handleDeletePreMigrationBackup = async (backupId: string) => {
    setDeletingPreMigId(backupId);
    try {
      const removed = await deletePreMigrationBackupEntry(backupId);
      await refreshAutoBackups();
      if (removed) {
        showBackupStatus(`Backup pré-migração "${backupId}" apagado.`);
      } else {
        showBackupStatus('Backup pré-migração não encontrado.', true);
      }
    } catch (err) {
      showBackupStatus('Erro ao apagar backup pré-migração: ' + (err as Error).message, true);
    } finally {
      setDeletingPreMigId(null);
    }
  };

  const handleChangeLowPerf = (next: LowPerfPreference) => {
    const active = setLowPerfPreference(next);
    setLowPerfPref(next);
    setLowPerfActiveNow(active);
    const cache = getLowPerfAutoCache();
    setLowPerfDetail(cache?.reason || 'Avaliado automaticamente');
    const labels: Record<LowPerfPreference, string> = {
      auto: 'Automático',
      on: 'Ligado',
      off: 'Desligado',
    };
    setStatusMsg({
      text: `Modo leve alterado para "${labels[next]}" (${active ? 'efeitos reduzidos ativos' : 'efeitos visuais completos'}).`,
    });
  };

  const getTrackerLazy = async () => {
    if (onEnsureGpsTracker) {
      const t = await onEnsureGpsTracker();
      if (t) return t;
    }
    const mod = await import('../gps/gpsTracker');
    await mod.gpsTracker.init(activeVehicle.id);
    return mod.gpsTracker;
  };

  const handleToggleGpsEnabled = async () => {
    setGpsBusy(true);
    try {
      const tracker = await getTrackerLazy();
      const next = !(gpsSnapshot?.enabled ?? false);
      await tracker.setGpsEnabled(next);
      await onReloadData();
      refreshTrips(activeVehicle.id);
      setStatusMsg({
        text: next
          ? 'Contagem automática de km por GPS ativada.'
          : 'Contagem automática de km por GPS desligada.',
      });
    } catch (err) {
      setStatusMsg({
        text: 'Erro ao alterar GPS: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setGpsBusy(false);
    }
  };

  const handleToggleManualTrip = async () => {
    setGpsBusy(true);
    try {
      const tracker = await getTrackerLazy();
      if (gpsSnapshot?.tripActive) {
        await tracker.stopManualTrip();
        await onReloadData();
        refreshTrips(activeVehicle.id);
        setStatusMsg({ text: 'Viagem encerrada e quilometragem salva.' });
      } else {
        await tracker.startManualTrip();
        await onReloadData();
        refreshTrips(activeVehicle.id);
        setStatusMsg({ text: 'Viagem manual iniciada via GPS.' });
      }
    } catch (err) {
      setStatusMsg({
        text: 'Erro ao controlar viagem GPS: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setGpsBusy(false);
    }
  };

  const handleTestGps = async () => {
    setTestingGps(true);
    try {
      const tracker = await getTrackerLazy();
      const res = await tracker.testGpsSignal();
      setGpsTestResult(res);
    } catch (err) {
      setGpsTestResult({
        ok: false,
        hasSignal: false,
        message: 'Falha ao testar GPS: ' + ((err as Error)?.message || String(err)),
      });
    } finally {
      setTestingGps(false);
    }
  };

  const handleMarkStretch = () => {
    const currentM = gpsSnapshot?.tripDistanceM || 0;
    if (stretchAnchorM === null) {
      setStretchAnchorM(currentM);
      setOdoStartInput(String(activeVehicle.current_km));
      setStatusMsg({
        text: 'Início do trecho marcado. Dirija normalmente e depois toque em "Capturar distância GPS".',
      });
    } else {
      const deltaKm = Math.max(0, (currentM - stretchAnchorM) / 1000);
      setGpsKmInput(deltaKm.toFixed(2));
      setStretchAnchorM(null);
      setStatusMsg({
        text: `Trecho GPS capturado: ${formatDecimal(deltaKm, 2)} km. Informe o odômetro final do painel para calcular.`,
      });
    }
  };

  const handleApplyCalibration = async () => {
    const startKm = Number(odoStartInput.replace(',', '.'));
    const endKm = Number(odoEndInput.replace(',', '.'));
    const gpsKm = Number(gpsKmInput.replace(',', '.'));
    if (!Number.isFinite(startKm) || !Number.isFinite(endKm) || !Number.isFinite(gpsKm)) {
      setStatusMsg({
        text: 'Preencha odômetro inicial, odômetro final e distância medida pelo GPS.',
        isError: true,
      });
      return;
    }
    setGpsBusy(true);
    try {
      const tracker = await getTrackerLazy();
      const res = await tracker.applyCalibrationFromStretch(startKm, endKm, gpsKm);
      if (!res.valid) {
        setStatusMsg({ text: res.reason || 'Valores inválidos para calibração.', isError: true });
        return;
      }
      await onReloadData();
      setStatusMsg({
        text: `Fator de calibração atualizado para ${formatDecimal(res.factor, 3)}${
          res.clamped ? ' (limitado ao intervalo seguro 0,95 a 1,10)' : ''
        }.`,
      });
    } catch (err) {
      setStatusMsg({
        text: 'Falha ao aplicar calibração: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setGpsBusy(false);
    }
  };

  const handleResetCalibration = async () => {
    setGpsBusy(true);
    try {
      const tracker = await getTrackerLazy();
      await tracker.setCalibrationFactor(1.0);
      await onReloadData();
      setOdoStartInput('');
      setOdoEndInput('');
      setGpsKmInput('');
      setStretchAnchorM(null);
      setStatusMsg({ text: 'Fator de calibração restaurado para o padrão (1,00).' });
    } catch (err) {
      setStatusMsg({
        text: 'Falha ao restaurar calibração: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setGpsBusy(false);
    }
  };

  const handleSaveGithubRepo = (value: string) => {
    setGithubRepo(value);
    void updateSetting('githubRepo', normalizeRepoPath(value));
  };

  const handleCheckGithubUpdate = async () => {
    const cleanRepo = normalizeRepoPath(githubRepo);
    if (!cleanRepo || !cleanRepo.includes('/')) {
      setUpdateInfo({
        status: 'error',
        message: 'Informe o repositório no formato usuario/repositorio (ex: joao/car-control).',
      });
      return;
    }

    await updateSetting('githubRepo', cleanRepo);
    setGithubRepo(cleanRepo);
    setCheckingUpdate(true);
    setUpdateInfo({ status: 'idle' });

    try {
      const response = await fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });

      if (response.status === 404) {
        setUpdateInfo({
          status: 'error',
          message: 'Nenhuma versão (Release) publicada encontrada neste repositório.',
        });
        return;
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        tag_name?: string;
        html_url?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };

      const latestTag = (data.tag_name || '').replace(/^v/i, '');
      const apkAssets = (data.assets || []).filter((a) => a.name?.toLowerCase().endsWith('.apk'));
      const apkAsset =
        apkAssets.find((a) => !a.name?.toLowerCase().includes('latest')) || apkAssets[0];
      const downloadUrl = apkAsset?.browser_download_url;

      if (!latestTag) {
        setUpdateInfo({
          status: 'error',
          message: 'Release sem número de versão válido.',
        });
        return;
      }

      if (compareVersions(latestTag, APP_VERSION) > 0) {
        setUpdateInfo({
          status: 'available',
          latestVersion: latestTag,
          downloadUrl,
          releasePageUrl: data.html_url,
        });
      } else {
        setUpdateInfo({
          status: 'latest',
          latestVersion: latestTag,
        });
      }
    } catch {
      setUpdateInfo({
        status: 'error',
        message: 'Sem conexão ou não foi possível consultar o GitHub agora.',
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleCheckAppUpdate = async () => {
    setManualUpdateFeedback(null);
    const res = await appUpdater.checkNow(true);
    if (res.offline) {
      setManualUpdateFeedback('Sem conexão com a internet no momento. A verificação continua silenciosa em segundo plano.');
    }
  };

  const isUpdateReady =
    activeUpdateState.phase === 'available' || activeUpdateState.swWaiting;

  const handleSaveAlertThreshold = async (field: 'km' | 'days', value: number) => {
    const clean = Math.max(0, Math.round(value));
    if (field === 'km') {
      setAlertWarningKm(clean);
      await updateSetting('alertWarningKm', String(clean));
    } else {
      setAlertWarningDays(clean);
      await updateSetting('alertWarningDays', String(clean));
    }
    setEditingAlertField(null);
    await onReloadData();
    setStatusMsg({
      text:
        field === 'km'
          ? `Aviso "Trocar em breve" ajustado para ${formatNumber(clean)} km antes.`
          : `Aviso "Trocar em breve" ajustado para ${clean} dias antes.`,
    });
  };

  const handleResetAlertThresholds = async () => {
    setAlertWarningKm(DEFAULT_ALERT_WARNING_KM);
    setAlertWarningDays(DEFAULT_ALERT_WARNING_DAYS);
    await updateSetting('alertWarningKm', String(DEFAULT_ALERT_WARNING_KM));
    await updateSetting('alertWarningDays', String(DEFAULT_ALERT_WARNING_DAYS));
    await onReloadData();
    setStatusMsg({
      text: `Limites restaurados para o padrão (${DEFAULT_ALERT_WARNING_KM} km e ${DEFAULT_ALERT_WARNING_DAYS} dias).`,
    });
  };

  return (
    <TouchScrollContainer
      className="flex-1 min-h-0 w-full max-w-5xl mx-auto animate-in fade-in duration-200"
      contentClassName="flex flex-col space-y-6 pb-12 pr-1"
      ariaLabel="Ajustes do sistema"
    >
      <div className="min-w-0">
        <h2 className="cockpit-text-fluid-title font-black cockpit-text-primary tracking-tight uppercase">
          Ajustes do Cockpit
        </h2>
      </div>

      {statusMsg && (
        <div
          className={`p-4 sm:p-5 rounded-2xl flex items-center justify-between space-x-3 border-2 min-w-0 overflow-hidden ${
            statusMsg.isError ? 'cockpit-alert-exp' : 'cockpit-alert-ok'
          }`}
        >
          <div className="flex items-center space-x-3 min-w-0 flex-1">
            {statusMsg.isError ? <AlertCircle size={24} className="shrink-0" /> : <Check size={24} className="shrink-0" />}
            <span className="font-black text-[15px] sm:text-lg min-w-0 break-words">{statusMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMsg(null)}
            className="text-[14px] uppercase font-black opacity-85 hover:opacity-100 shrink-0 px-2 py-1"
          >
            Fechar
          </button>
        </div>
      )}

      {/* SEÇÃO 0: Atualização Automática do App */}
      <div className="cockpit-card p-5 sm:p-8 flex flex-col space-y-5 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)] shrink-0">
              <RefreshCw size={24} className={activeUpdateState.checking ? 'animate-spin' : ''} />
            </div>
            <div className="min-w-0">
              <h3 className="text-xl sm:text-2xl font-black cockpit-text-primary tracking-tight uppercase">
                Atualização do App
              </h3>
              <p className="text-[14px] sm:text-base cockpit-text-secondary font-bold mt-0.5 break-words">
                Versão atual:{' '}
                <span className="font-mono-numbers cockpit-text-primary">
                  v{activeUpdateState.currentVersion}
                </span>{' '}
                (build {activeUpdateState.currentBuild}) · Última verificação:{' '}
                <span className="font-mono-numbers cockpit-text-primary">
                  {formatLastUpdateCheck(activeUpdateState.lastCheckAt)}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={activeUpdateState.checking || activeUpdateState.phase === 'applying'}
            onClick={() => void handleCheckAppUpdate()}
            className="cockpit-btn-secondary min-h-[52px] px-5 rounded-2xl font-black text-[15px] flex items-center justify-center space-x-2 shrink-0 transition-all active:scale-95 disabled:opacity-60"
          >
            <RefreshCw size={18} className={activeUpdateState.checking ? 'animate-spin shrink-0' : 'shrink-0'} />
            <span>{activeUpdateState.checking ? 'Verificando…' : 'Verificar atualização'}</span>
          </button>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={activeUpdateState.autoUpdateEnabled}
          onClick={() => void appUpdater.setAutoUpdateEnabled(!activeUpdateState.autoUpdateEnabled)}
          className={`min-h-[68px] p-4 rounded-2xl border-2 text-left flex items-center justify-between space-x-3 transition-all min-w-0 ${
            activeUpdateState.autoUpdateEnabled
              ? 'bg-accent/15 border-[var(--accent)]'
              : 'cockpit-subcard hover:opacity-95'
          }`}
        >
          <div className="min-w-0">
            <div className="text-[16px] sm:text-lg font-black cockpit-text-primary">
              Atualizar automaticamente
            </div>
            <div className="text-[14px] cockpit-text-secondary font-semibold mt-0.5 leading-snug">
              Ligada por padrão. Aplica em segundo plano ou após 60s sem edição em andamento, preservando seus dados.
            </div>
          </div>
          <span
            className={`px-3.5 py-1.5 rounded-xl text-[14px] font-black shrink-0 ${
              activeUpdateState.autoUpdateEnabled
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'bg-black/25 cockpit-text-secondary'
            }`}
          >
            {activeUpdateState.autoUpdateEnabled ? 'LIGADO' : 'DESLIGADO'}
          </span>
        </button>

        {isUpdateReady && (
          <div className="cockpit-alert-info p-4 rounded-2xl flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] sm:text-base font-black">
                Nova atualização disponível (versão {activeUpdateState.availableVersion || activeUpdateState.currentVersion})
              </div>
              {activeUpdateState.availableNotes && (
                <ExpandableText
                  text={activeUpdateState.availableNotes}
                  lines={2}
                  className="text-[14px] font-bold opacity-95 mt-0.5"
                />
              )}
            </div>
            <button
              type="button"
              onClick={() => void appUpdater.applyUpdateNow()}
              className="cockpit-btn-primary min-h-[48px] px-5 font-black text-[15px] shrink-0 transition-all active:scale-95"
            >
              Atualizar agora
            </button>
          </div>
        )}

        {!isUpdateReady && activeUpdateState.upToDateJustChecked && (
          <div className="cockpit-alert-ok p-4 rounded-2xl flex items-center space-x-2.5 text-[15px] font-black">
            <Check size={20} strokeWidth={3} className="shrink-0" />
            <span>Você já está na versão mais recente (v{activeUpdateState.currentVersion}).</span>
          </div>
        )}

        {manualUpdateFeedback && (
          <div className="cockpit-subcard p-4 rounded-2xl text-[14px] cockpit-text-secondary font-bold">
            {manualUpdateFeedback}
          </div>
        )}
      </div>

      {/* SEÇÃO 0.5: Limites do Alerta "Trocar em breve" */}
      <div className="cockpit-card p-5 sm:p-8 flex flex-col space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="cockpit-subcard w-12 h-12 flex items-center justify-center cockpit-status-warn shrink-0">
              <AlertTriangle size={24} />
            </div>
            <div className="min-w-0">
              <h3 className="text-xl sm:text-2xl font-black cockpit-text-primary tracking-tight uppercase">
                Alerta &quot;Trocar em breve&quot;
              </h3>
              <p className="text-[14px] sm:text-base cockpit-text-secondary font-bold mt-0.5">
                Define quantos quilômetros ou dias antes da próxima troca a peça entra em aviso amarelo.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleResetAlertThresholds()}
            className="cockpit-btn-secondary min-h-[52px] px-4 rounded-2xl font-black text-[14px] flex items-center space-x-2 shrink-0"
          >
            <RotateCcw size={16} />
            <span>Restaurar padrão</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            onClick={() => setEditingAlertField('km')}
            className="cockpit-subcard min-h-[82px] p-4 rounded-2xl border-2 border-transparent hover:border-[var(--accent-border)] text-left flex items-center justify-between space-x-3 transition-all active:scale-98"
          >
            <div className="min-w-0">
              <div className="text-[14px] uppercase font-black cockpit-text-secondary">
                Antecedência por km
              </div>
              <div className="text-2xl font-black font-mono-numbers text-[var(--accent-text)] mt-0.5">
                {formatNumber(alertWarningKm)} km
              </div>
            </div>
            <span className="cockpit-btn-secondary px-4 py-2.5 rounded-xl font-black text-[14px] shrink-0">
              Alterar
            </span>
          </button>

          <button
            type="button"
            onClick={() => setEditingAlertField('days')}
            className="cockpit-subcard min-h-[82px] p-4 rounded-2xl border-2 border-transparent hover:border-[var(--accent-border)] text-left flex items-center justify-between space-x-3 transition-all active:scale-98"
          >
            <div className="min-w-0">
              <div className="text-[14px] uppercase font-black cockpit-text-secondary">
                Antecedência por dias
              </div>
              <div className="text-2xl font-black font-mono-numbers text-[var(--accent-text)] mt-0.5">
                {alertWarningDays} {alertWarningDays === 1 ? 'dia' : 'dias'}
              </div>
            </div>
            <span className="cockpit-btn-secondary px-4 py-2.5 rounded-xl font-black text-[14px] shrink-0">
              Alterar
            </span>
          </button>
        </div>
      </div>

      {/* SEÇÃO 1: Estilo do painel (acima das cores) */}
      <div
        id="settings-panel-style-section"
        className="cockpit-card p-6 sm:p-8 flex flex-col space-y-5 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)] shrink-0">
              <Layers size={26} />
            </div>
            <div className="min-w-0">
              <h3 className="text-2xl font-black cockpit-text-primary tracking-tight uppercase">
                Estilo do painel
              </h3>
              <p className="text-[14px] sm:text-base cockpit-text-secondary font-bold mt-0.5">
                {autoStealthNight && effectivePanelStyle === 'stealth' && currentPanelStyle !== 'stealth'
                  ? 'Stealth Noturno ativo automaticamente pelo horário noturno.'
                  : 'Escolha o visual dos mostradores, odômetro, barra do tanque e cartões.'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {panelStyles.map((ps) => {
            const isSelected = currentPanelStyle === ps.id;
            return (
              <button
                key={ps.id}
                type="button"
                data-panel-option={ps.id}
                aria-pressed={isSelected}
                onClick={() => onPanelStyleChange?.(ps.id)}
                className={`min-h-[146px] p-3.5 border-2 text-left flex flex-col justify-between space-y-3 transition-all active:scale-98 min-w-0 ${
                  isSelected
                    ? 'cockpit-btn-secondary border-[var(--accent)]'
                    : 'cockpit-subcard hover:opacity-95'
                }`}
              >
                <PanelStylePreview styleId={ps.id} stealthAccent={currentStealthAccent} />

                <div className="flex items-start justify-between space-x-2 min-w-0">
                  <div className="min-w-0 flex-1">
                    <div className="text-base sm:text-lg font-black cockpit-text-primary leading-tight">
                      {ps.name}
                    </div>
                    <div className="text-[14px] cockpit-text-secondary font-semibold mt-0.5 leading-snug">
                      {ps.desc}
                    </div>
                  </div>
                  {isSelected && (
                    <div className="w-8 h-8 rounded-lg bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center shrink-0">
                      <Check size={18} strokeWidth={3.5} />
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Troca automática para Stealth Noturno */}
        <div className="cockpit-subcard p-4 flex flex-col space-y-3.5 min-w-0">
          <button
            type="button"
            role="switch"
            aria-checked={autoStealthNight}
            onClick={() => onAutoStealthNightChange?.(!autoStealthNight)}
            className={`min-h-[64px] p-3.5 rounded-xl border-2 text-left flex items-center justify-between space-x-3 transition-all min-w-0 ${
              autoStealthNight
                ? 'bg-accent/15 border-[var(--accent)]'
                : 'cockpit-display hover:opacity-95'
            }`}
          >
            <div className="flex items-center space-x-3 min-w-0">
              <Moon size={22} className="text-[var(--accent-text)] shrink-0" />
              <div className="min-w-0">
                <div className="text-[16px] sm:text-lg font-black cockpit-text-primary">
                  Alternar para Stealth automaticamente à noite
                </div>
                <div className="text-[14px] cockpit-text-secondary font-semibold mt-0.5 leading-snug">
                  Aplica o estilo Stealth Noturno durante a faixa de horário definida (padrão 18h às 6h).
                </div>
              </div>
            </div>
            <span
              className={`px-3.5 py-1.5 rounded-xl text-[14px] font-black shrink-0 ${
                autoStealthNight
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'bg-black/25 cockpit-text-secondary'
              }`}
            >
              {autoStealthNight ? 'LIGADO' : 'DESLIGADO'}
            </span>
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="cockpit-display p-3 flex items-center justify-between space-x-2 min-w-0">
              <div className="min-w-0">
                <div className="text-[14px] font-black uppercase cockpit-text-secondary">
                  Início noturno
                </div>
                <div className="text-xl font-black font-mono-numbers text-[var(--accent-text)]">
                  {String(autoStealthStartHour).padStart(2, '0')}h00
                </div>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                <button
                  type="button"
                  aria-label="Diminuir hora inicial"
                  onClick={() =>
                    onAutoStealthHoursChange?.((autoStealthStartHour + 23) % 24, autoStealthEndHour)
                  }
                  className="cockpit-btn-secondary w-12 h-12 min-w-[48px] min-h-[48px] flex items-center justify-center"
                >
                  <Minus size={18} />
                </button>
                <button
                  type="button"
                  aria-label="Aumentar hora inicial"
                  onClick={() =>
                    onAutoStealthHoursChange?.((autoStealthStartHour + 1) % 24, autoStealthEndHour)
                  }
                  className="cockpit-btn-secondary w-12 h-12 min-w-[48px] min-h-[48px] flex items-center justify-center"
                >
                  <Plus size={18} />
                </button>
              </div>
            </div>

            <div className="cockpit-display p-3 flex items-center justify-between space-x-2 min-w-0">
              <div className="min-w-0">
                <div className="text-[14px] font-black uppercase cockpit-text-secondary">
                  Fim noturno
                </div>
                <div className="text-xl font-black font-mono-numbers text-[var(--accent-text)]">
                  {String(autoStealthEndHour).padStart(2, '0')}h00
                </div>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                <button
                  type="button"
                  aria-label="Diminuir hora final"
                  onClick={() =>
                    onAutoStealthHoursChange?.(autoStealthStartHour, (autoStealthEndHour + 23) % 24)
                  }
                  className="cockpit-btn-secondary w-12 h-12 min-w-[48px] min-h-[48px] flex items-center justify-center"
                >
                  <Minus size={18} />
                </button>
                <button
                  type="button"
                  aria-label="Aumentar hora final"
                  onClick={() =>
                    onAutoStealthHoursChange?.(autoStealthStartHour, (autoStealthEndHour + 1) % 24)
                  }
                  className="cockpit-btn-secondary w-12 h-12 min-w-[48px] min-h-[48px] flex items-center justify-center"
                >
                  <Plus size={18} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SEÇÃO 1.5: Cores (3 sub-cores no Stealth Noturno; paleta fixa no Rally; 6 temas no Padrão/Escandinavo) */}
      <div className="cockpit-card p-6 sm:p-8 flex flex-col space-y-5">
        <div className="flex items-center space-x-3">
          <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)]">
            <Palette size={26} />
          </div>
          <div>
            <h3 className="text-2xl font-black cockpit-text-primary tracking-tight uppercase">
              {effectivePanelStyle === 'stealth'
                ? 'Cores do Stealth Noturno (3 Variações)'
                : effectivePanelStyle === 'scandi'
                ? 'Cor de Destaque (Escandinavo Clean)'
                : effectivePanelStyle === 'rally'
                ? 'Cores do Rally Clássico'
                : 'Cores do Cockpit (6 Temas)'}
            </h3>
            {effectivePanelStyle === 'rally' && (
              <p className="text-[14px] cockpit-text-secondary font-bold mt-0.5">
                O estilo Rally Clássico utiliza paleta fixa laranja e vermelha para preservar os mostradores analógicos.
              </p>
            )}
            {effectivePanelStyle === 'scandi' && (
              <p className="text-[14px] cockpit-text-secondary font-bold mt-0.5">
                A cor selecionada é aplicada como destaque dos botões e anéis no Escandinavo Clean.
              </p>
            )}
          </div>
        </div>

        {effectivePanelStyle === 'stealth' ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            {stealthAccents.map((sa) => {
              const isSelected = currentStealthAccent === sa.id;
              return (
                <button
                  key={sa.id}
                  type="button"
                  data-stealth-option={sa.id}
                  onClick={() => onStealthAccentChange?.(sa.id)}
                  className={`flex items-center space-x-4 p-4 border-2 transition-all active:scale-95 text-left ${
                    isSelected
                      ? 'cockpit-btn-secondary border-[var(--accent)]'
                      : 'cockpit-subcard hover:opacity-95'
                  }`}
                >
                  <div
                    className="w-16 h-16 rounded-xl flex items-center justify-center shrink-0 border border-white/15"
                    style={sa.swatchStyle}
                  >
                    {isSelected && (
                      <div className="w-8 h-8 rounded-full bg-black/75 flex items-center justify-center text-white">
                        <Check size={20} strokeWidth={3.5} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-base sm:text-lg font-black cockpit-text-primary leading-tight">
                      {sa.name}
                    </div>
                    <div className="text-[14px] cockpit-text-secondary font-semibold mt-0.5">
                      {sa.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div
            className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-4 pt-2 ${
              effectivePanelStyle === 'rally' ? 'opacity-45 pointer-events-none' : ''
            }`}
            aria-disabled={effectivePanelStyle === 'rally'}
          >
            {themes.map((t) => {
              const isSelected = currentTheme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={effectivePanelStyle === 'rally'}
                  onClick={() => onThemeChange(t.id)}
                  className={`flex flex-col items-center space-y-2.5 p-3.5 border-2 transition-all active:scale-95 ${
                    isSelected
                      ? 'cockpit-btn-secondary border-[var(--accent)]'
                      : 'cockpit-subcard hover:opacity-95'
                  }`}
                >
                  <div
                    className={`w-20 h-20 rounded-2xl bg-gradient-to-br ${t.gradient} flex items-center justify-center shadow-lg transition-transform ${
                      isSelected ? 'scale-105 ring-4 ring-white/30' : 'opacity-90'
                    }`}
                  >
                    {isSelected && (
                      <div className="w-9 h-9 rounded-full bg-black/75 flex items-center justify-center text-white shadow">
                        <Check size={22} strokeWidth={3.5} />
                      </div>
                    )}
                  </div>
                  <span className="text-base font-black text-center leading-tight cockpit-text-primary">
                    {t.name}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* SEÇÃO 2: Os 4 Estilos de Fundo */}
      <div className="cockpit-card p-6 sm:p-8 flex flex-col space-y-5">
        <div className="min-w-0">
          <h3 className="text-2xl font-black cockpit-text-primary tracking-tight uppercase">
            Estilo do Fundo (4 Modos)
          </h3>
          {effectivePanelStyle !== 'default' && (
            <p className="text-[14px] cockpit-text-secondary font-bold mt-1">
              No estilo de painel ativo, o fundo próprio do painel tem prioridade automática.
            </p>
          )}
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${
            effectivePanelStyle !== 'default' ? 'opacity-50 pointer-events-none' : ''
          }`}
          aria-disabled={effectivePanelStyle !== 'default'}
        >
          {bgStyles.map((b) => {
            const isSelected = currentBgStyle === b.id;
            return (
              <button
                key={b.id}
                type="button"
                disabled={effectivePanelStyle !== 'default'}
                onClick={() => onBgStyleChange(b.id)}
                className={`min-h-[84px] p-5 border-2 text-left flex items-center justify-between space-x-4 transition-all active:scale-98 ${
                  isSelected
                    ? 'bg-accent/15 border-[var(--accent)]'
                    : 'cockpit-subcard hover:opacity-95'
                }`}
              >
                <div className="flex items-center space-x-4 min-w-0">
                  <div className={`w-12 h-12 rounded-xl border-2 shrink-0 shadow-sm ${b.swatchClass}`} />
                  <div className="min-w-0">
                    <h4 className="text-xl font-black cockpit-text-primary leading-tight">{b.label}</h4>
                    <p className="text-[14px] cockpit-text-secondary font-semibold mt-0.5 leading-snug">{b.desc}</p>
                  </div>
                </div>
                {isSelected && (
                  <div className="w-9 h-9 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center shrink-0">
                    <Check size={22} strokeWidth={3.5} />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* SEÇÃO 2.5: Modo Leve (Desempenho para Centrais com 1 GB RAM) */}
      <div className="cockpit-card p-6 sm:p-8 flex flex-col space-y-5">
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3">
          <div className="flex items-center space-x-3">
            <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)]">
              <Gauge size={26} />
            </div>
            <div>
              <h3 className="text-2xl font-black cockpit-text-primary tracking-tight uppercase">
                Modo Leve (Desempenho)
              </h3>
              <p className="text-sm sm:text-base cockpit-text-secondary font-bold mt-0.5">
                Reduz sombras, brilhos, texturas e animações pesadas. Status atual:{' '}
                <span className="cockpit-text-primary">{lowPerfActiveNow ? 'Ativado' : 'Desativado'}</span>
                {lowPerfPref === 'auto' ? ` (${lowPerfDetail})` : ''}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {(
            [
              { id: 'auto', label: 'Automático', desc: 'Detecta RAM, CPU e tempo de boot' },
              { id: 'on', label: 'Ligado', desc: 'Sempre sem sombras e animações' },
              { id: 'off', label: 'Desligado', desc: 'Visual completo com efeitos' },
            ] as const
          ).map((opt) => {
            const isSelected = lowPerfPref === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleChangeLowPerf(opt.id)}
                className={`min-h-[72px] p-4 rounded-2xl border-2 text-left flex items-center justify-between space-x-3 transition-all ${
                  isSelected
                    ? 'bg-accent/15 border-[var(--accent)]'
                    : 'cockpit-subcard hover:opacity-95'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-lg font-black cockpit-text-primary">{opt.label}</div>
                  <div className="text-[14px] cockpit-text-secondary font-semibold mt-0.5">
                    {opt.desc}
                  </div>
                </div>
                {isSelected && (
                  <div className="w-8 h-8 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] flex items-center justify-center shrink-0">
                    <Check size={18} strokeWidth={3.5} />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* SEÇÃO 2.8: Odômetro Automático via GPS */}
      <div className="cockpit-card p-6 sm:p-8 flex flex-col space-y-5 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)] shrink-0">
              <MapPin size={26} />
            </div>
            <div className="min-w-0">
              <h3 className="text-xl sm:text-2xl font-black cockpit-text-primary tracking-tight uppercase">
                Odômetro Automático via GPS
              </h3>
              <p className="text-[14px] sm:text-base cockpit-text-secondary font-bold mt-0.5">
                Desligado por padrão. Soma km automaticamente em segundo plano leve enquanto o app está aberto.
              </p>
            </div>
          </div>

          {(() => {
            const isOff = !gpsSnapshot || !gpsSnapshot.enabled || gpsSnapshot.signalStatus === 'off';
            const isActive = !isOff && gpsSnapshot.signalStatus === 'active';
            const statusText = isOff ? 'GPS desligado' : isActive ? 'GPS ativo' : 'Sem sinal';
            const statusCls = isOff
              ? 'cockpit-subcard cockpit-text-secondary'
              : isActive
              ? 'cockpit-alert-ok'
              : 'cockpit-alert-warn';
            return (
              <span className={`px-4 py-2 rounded-2xl text-[14px] font-black shrink-0 ${statusCls}`}>
                {statusText}
              </span>
            );
          })()}
        </div>

        {/* Toggle + Iniciar/Parar viagem */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            type="button"
            disabled={gpsBusy}
            onClick={handleToggleGpsEnabled}
            className={`min-h-[72px] p-4 rounded-2xl border-2 text-left flex items-center justify-between space-x-3 transition-all disabled:opacity-60 min-w-0 ${
              gpsSnapshot?.enabled
                ? 'bg-accent/15 border-[var(--accent)]'
                : 'cockpit-subcard hover:opacity-95'
            }`}
          >
            <div className="min-w-0">
              <div className="text-lg font-black cockpit-text-primary">Contar km por GPS</div>
              <div className="text-[14px] cockpit-text-secondary font-semibold mt-0.5">
                {gpsSnapshot?.enabled
                  ? 'Ativo: inicia viagem acima de 10 km/h e encerra após 5 min parado'
                  : 'Desligado: contagem manual pelo botão Atualizar km'}
              </div>
            </div>
            <span
              className={`px-3.5 py-1.5 rounded-xl text-[14px] font-black shrink-0 ${
                gpsSnapshot?.enabled
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'bg-black/25 cockpit-text-secondary'
              }`}
            >
              {gpsSnapshot?.enabled ? 'LIGADO' : 'DESLIGADO'}
            </span>
          </button>

          <button
            type="button"
            disabled={gpsBusy}
            onClick={handleToggleManualTrip}
            className="cockpit-btn-secondary min-h-[72px] p-4 rounded-2xl active:scale-98 font-black text-base sm:text-lg flex items-center justify-between space-x-3 transition-all disabled:opacity-60 min-w-0"
          >
            <div className="flex items-center space-x-3 text-left min-w-0">
              {gpsSnapshot?.tripActive ? (
                <Square size={22} className="text-red-500 shrink-0" />
              ) : (
                <Play size={22} className="text-emerald-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div>{gpsSnapshot?.tripActive ? 'Parar viagem' : 'Iniciar viagem'}</div>
                <div className="text-[14px] cockpit-text-secondary font-semibold">
                  {gpsSnapshot?.tripActive
                    ? `Viagem em andamento: ${formatDecimal((gpsSnapshot.tripDistanceM || 0) / 1000, 2)} km`
                    : 'Controle manual imediato da viagem atual'}
                </div>
              </div>
            </div>
            {gpsSnapshot?.tripActive && (
              <span className="font-mono-numbers text-[14px] font-black text-[var(--accent-text)] shrink-0">
                {formatDecimal((gpsSnapshot.tripDistanceM || 0) / 1000, 2)} km
              </span>
            )}
          </button>
        </div>

        {/* Instruções amigáveis se permissão negada */}
        {(gpsSnapshot?.permissionState === 'denied' || gpsSnapshot?.permissionState === 'unavailable') && (
          <div className="cockpit-alert-warn p-4 rounded-2xl flex flex-col space-y-1.5 text-[14px] sm:text-base">
            <div className="font-black uppercase">
              {gpsSnapshot.permissionState === 'denied'
                ? 'Permissão de localização negada'
                : 'GPS indisponível no momento'}
            </div>
            <p className="font-bold">
              {gpsSnapshot.errorMessage ||
                'Para contar km por GPS, abra Configurações > Apps > Car Control > Permissões > Localização na central Android e libere o acesso.'}
            </p>
          </div>
        )}

        {/* Calibração do GPS */}
        <div className="cockpit-subcard p-5 rounded-2xl flex flex-col space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between cockpit-wrap-2 min-w-0">
            <div className="flex items-center space-x-2.5 min-w-0">
              <Sliders size={20} className="text-[var(--accent-text)] shrink-0" />
              <div className="min-w-0">
                <h4 className="text-lg font-black cockpit-text-primary">
                  Calibração do Odômetro (Fator atual:{' '}
                  <span className="font-mono-numbers text-[var(--accent-text)]">
                    {formatDecimal(gpsSnapshot?.calibrationFactor ?? 1, 3)}
                  </span>
                  )
                </h4>
                <p className="text-[14px] cockpit-text-secondary font-semibold">
                  Compare um trecho no painel do carro com a distância medida pelo GPS (faixa segura: 0,95 a 1,10).
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={gpsBusy}
              onClick={handleMarkStretch}
              className="cockpit-btn-secondary min-h-[46px] px-4 rounded-xl font-black text-[14px] shrink-0"
            >
              {stretchAnchorM === null ? 'Marcar início de trecho' : 'Capturar distância GPS'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="flex flex-col space-y-1">
              <label htmlFor="gps-odo-start" className="text-[14px] font-black uppercase cockpit-text-secondary">
                Odômetro início (km)
              </label>
              <input
                id="gps-odo-start"
                type="number"
                inputMode="decimal"
                placeholder="Ex: 78400"
                value={odoStartInput}
                onChange={(e) => setOdoStartInput(e.target.value)}
                className="cockpit-input h-12 px-3 rounded-xl font-mono-numbers font-bold text-base focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-col space-y-1">
              <label htmlFor="gps-odo-end" className="text-[14px] font-black uppercase cockpit-text-secondary">
                Odômetro fim (km)
              </label>
              <input
                id="gps-odo-end"
                type="number"
                inputMode="decimal"
                placeholder="Ex: 78450"
                value={odoEndInput}
                onChange={(e) => setOdoEndInput(e.target.value)}
                className="cockpit-input h-12 px-3 rounded-xl font-mono-numbers font-bold text-base focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="flex flex-col space-y-1">
              <label htmlFor="gps-dist-km" className="text-[14px] font-black uppercase cockpit-text-secondary">
                Distância GPS (km)
              </label>
              <input
                id="gps-dist-km"
                type="number"
                inputMode="decimal"
                step="0.01"
                placeholder="Ex: 49.2"
                value={gpsKmInput}
                onChange={(e) => setGpsKmInput(e.target.value)}
                className="cockpit-input h-12 px-3 rounded-xl font-mono-numbers font-bold text-base focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center cockpit-wrap-2">
            <button
              type="button"
              disabled={gpsBusy}
              onClick={handleApplyCalibration}
              className="cockpit-btn-primary min-h-[48px] px-5 font-black text-sm disabled:opacity-60"
            >
              Calcular e aplicar fator
            </button>
            <button
              type="button"
              disabled={gpsBusy}
              onClick={handleResetCalibration}
              className="cockpit-btn-secondary min-h-[48px] px-5 rounded-xl font-black text-sm disabled:opacity-60"
            >
              Restaurar padrão (1,00)
            </button>
          </div>
        </div>

        {/* Diagnóstico: Testar GPS */}
        <div className="cockpit-subcard p-5 rounded-2xl flex flex-col space-y-3 min-w-0">
          <div className="flex flex-wrap items-center justify-between cockpit-wrap-2 min-w-0">
            <div className="flex items-center space-x-2.5 min-w-0">
              <Activity size={20} className="text-[var(--accent-text)] shrink-0" />
              <div className="min-w-0">
                <h4 className="text-lg font-black cockpit-text-primary">Diagnóstico do GPS</h4>
                <p className="text-[14px] cockpit-text-secondary font-semibold">
                  Verifica coordenadas, precisão atual (máx. 30 m), velocidade e sinal na central.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={testingGps}
              onClick={handleTestGps}
              className="cockpit-btn-secondary min-h-[48px] px-5 rounded-xl font-black text-[14px] shrink-0 disabled:opacity-60"
            >
              {testingGps ? 'Testando GPS…' : 'Testar GPS'}
            </button>
          </div>

          {gpsTestResult && (
            <div
              className={`p-4 rounded-xl text-[14px] font-bold flex flex-col space-y-1 min-w-0 ${
                gpsTestResult.ok && gpsTestResult.hasSignal
                  ? 'cockpit-alert-ok'
                  : gpsTestResult.ok
                  ? 'cockpit-alert-warn'
                  : 'cockpit-alert-exp'
              }`}
            >
              <div className="font-black">
                {gpsTestResult.hasSignal ? 'Sinal disponível' : 'Sem sinal adequado'} — {gpsTestResult.message}
              </div>
              {gpsTestResult.ok && gpsTestResult.lat !== undefined && gpsTestResult.lon !== undefined && (
                <div className="font-mono-numbers text-[14px] opacity-95 break-words">
                  Lat/Lon: {gpsTestResult.lat.toFixed(5)}, {gpsTestResult.lon.toFixed(5)} • Precisão:{' '}
                  {gpsTestResult.accuracyM ?? '--'} m • Vel.: {gpsTestResult.speedKmh ?? 0} km/h • Leitura há{' '}
                  {gpsTestResult.ageSeconds ?? 0}s
                </div>
              )}
            </div>
          )}

          {recentTrips.length > 0 && (
            <div className="pt-2 border-t cockpit-divider flex flex-col space-y-1.5 min-w-0">
              <div className="text-[14px] font-black uppercase cockpit-text-secondary">
                Últimas viagens registradas (somente distância e resumo)
              </div>
              {recentTrips.map((trip) => (
                <div
                  key={trip.id}
                  className="flex flex-wrap items-center justify-between cockpit-wrap-2 text-[14px] cockpit-text-secondary font-bold"
                >
                  <span className="font-mono-numbers cockpit-text-primary">
                    {formatShortDate(trip.inicio)}{' '}
                    {new Date(trip.inicio).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    ({trip.origem === 'manual' ? 'Manual' : 'Auto'})
                  </span>
                  <span className="font-mono-numbers">
                    {formatDecimal(trip.distancia_m / 1000, 2)} km • Méd. {formatDecimal(trip.vel_media, 1)} km/h • Máx.{' '}
                    {formatDecimal(trip.vel_max, 1)} km/h
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* SEÇÃO 3: Backups & Dados Locais */}
      <div
        id="settings-backups-section"
        className="cockpit-card p-6 sm:p-8 flex flex-col space-y-6 min-w-0"
      >
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)] shrink-0">
              <HardDrive size={26} />
            </div>
            <div className="min-w-0">
              <h3 className="text-2xl font-black cockpit-text-primary tracking-tight uppercase">
                Backups
              </h3>
              <p className="text-[14px] sm:text-base cockpit-text-secondary font-bold mt-0.5 break-words">
                {folderStatus?.available
                  ? `Salvo em: ${folderStatus.displayPath}`
                  : folderStatus
                  ? folderStatus.unavailableMessage || 'Pasta do aparelho indisponível; usando backup interno'
                  : getAutoBackupLocationLabel()}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = !showBackupDetails;
              if (next) {
                setBackupDetailsText(getDiagnosticText());
              }
              setShowBackupDetails(next);
            }}
            className="cockpit-btn-secondary min-h-[48px] px-4 rounded-2xl font-black text-[14px] shrink-0"
          >
            {showBackupDetails ? 'Ocultar detalhes' : 'Ver detalhes'}
          </button>
        </div>

        {/* Status de gravação local */}
        <div
          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between space-y-2.5 sm:space-y-0 sm:space-x-4 ${
            dbStatus.allFailed ? 'cockpit-alert-warn' : 'cockpit-subcard'
          }`}
        >
          <div className="flex items-center space-x-3 min-w-0">
            <ShieldCheck
              size={22}
              className={dbStatus.allFailed ? 'shrink-0' : 'text-emerald-400 shrink-0'}
            />
            <div className="min-w-0 text-[14px] sm:text-base font-bold cockpit-text-primary leading-snug">
              <span className="font-black">Dados salvos neste aparelho</span>
              <span className="cockpit-text-secondary">
                {' — '}
                {dbStatus.saving
                  ? 'Salvando alterações…'
                  : dbStatus.allFailed
                  ? `Falha ao gravar: ${dbStatus.lastError || 'IndexedDB e localStorage falharam'}`
                  : `Última gravação: ${formatLastSavedTime(dbStatus.lastSavedAtMs)} • Armazenamento: ${getStorageBackendLabel(dbStatus)}`}
              </span>
            </div>
          </div>
          {dbStatus.allFailed && (
            <button
              type="button"
              disabled={retryingSave}
              onClick={handleRetrySaveNow}
              className="cockpit-btn-primary min-h-[48px] px-4 font-black text-[14px] shrink-0 disabled:opacity-60"
            >
              {retryingSave ? 'Tentando…' : 'Tentar novamente'}
            </button>
          )}
        </div>

        {/* Permissão para Android 9 ou inferior */}
        {folderStatus?.available && folderStatus.needsPermission && (
          <div className="cockpit-alert-warn cockpit-alert-strip-box p-4 flex flex-col sm:flex-row sm:items-center justify-between space-y-3 sm:space-y-0 sm:space-x-4 min-w-0">
            <p className="text-[14px] sm:text-base font-bold leading-snug min-w-0">
              {folderStatus.permissionExplanation ||
                `No Android 9 ou inferior, o Car Control precisa da permissão de armazenamento para salvar e ler backups em ${BACKUP_FOLDER_DISPLAY_PATH}.`}
            </p>
            <button
              type="button"
              onClick={() => void handleRequestFolderPermission()}
              className="cockpit-btn-primary min-h-[52px] px-5 font-black text-[15px] shrink-0"
            >
              Liberar permissão
            </button>
          </div>
        )}

        {/* Retorno imediato dentro da seção de Backups */}
        {backupBanner && (
          <div
            role="status"
            className={`p-4 rounded-2xl border-2 flex items-center justify-between space-x-3 min-w-0 ${
              backupBanner.isError ? 'cockpit-alert-exp' : 'cockpit-alert-ok'
            }`}
          >
            <div className="flex items-center space-x-3 min-w-0">
              {backupBanner.isError ? (
                <AlertCircle size={22} className="shrink-0" />
              ) : (
                <Check size={22} className="shrink-0" />
              )}
              <span className="text-[14px] sm:text-base font-black break-words min-w-0">
                {backupBanner.text}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setBackupBanner(null)}
              className="text-[14px] font-black uppercase px-2 py-1 shrink-0"
            >
              Fechar
            </button>
          </div>
        )}

        {/* Ações principais de Backup */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <button
            type="button"
            disabled={savingBackupNow}
            onClick={() => void handleBackupNow()}
            className="cockpit-btn-primary min-h-[60px] px-5 py-3 hover:brightness-110 active:scale-95 font-black text-base flex items-center justify-center space-x-2.5 transition-all disabled:opacity-60"
          >
            <Download size={20} className="shrink-0" />
            <span>{savingBackupNow ? 'Salvando backup…' : 'Fazer backup agora'}</span>
          </button>

          <button
            type="button"
            disabled={scanningFolder}
            onClick={() => void handleScanFolder()}
            className="cockpit-btn-secondary min-h-[60px] px-5 py-3 active:scale-95 font-black text-base flex items-center justify-center space-x-2.5 transition-all disabled:opacity-60"
          >
            <FolderOpen size={20} className="text-cyan-400 shrink-0" />
            <span>{scanningFolder ? 'Lendo pasta…' : 'Ler pasta'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadCsv()}
            className="cockpit-btn-secondary min-h-[60px] px-5 py-3 active:scale-95 font-black text-base flex items-center justify-center space-x-2.5 transition-all"
          >
            <FileSpreadsheet size={20} className="text-emerald-500 shrink-0" />
            <span>Exportar relatório CSV</span>
          </button>
        </div>

        {/* Lista de Backups Disponíveis (sem seletor de arquivos) */}
        <div className="cockpit-subcard p-5 rounded-2xl flex flex-col space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between cockpit-wrap-2 min-w-0">
            <div className="min-w-0">
              <h4 className="text-lg font-black cockpit-text-primary">
                Cópias disponíveis (mais recente primeiro)
              </h4>
              <p className="text-[14px] cockpit-text-secondary font-semibold mt-0.5">
                Automático 1x ao dia, a cada 20 alterações, antes de atualizar e antes de restaurar (10 internas e até 20 na pasta).
              </p>
            </div>
            {lastAutoBackup && (
              <span className="text-[14px] font-mono-numbers font-bold cockpit-text-primary shrink-0">
                Último: {lastAutoBackup.dateTimeText}
              </span>
            )}
          </div>

          {autoBackups.length === 0 ? (
            <div className="cockpit-display p-4 rounded-2xl text-[14px] sm:text-base cockpit-text-secondary font-bold">
              Nenhum backup salvo ainda. Toque em &quot;Fazer backup agora&quot; para criar a primeira cópia.
            </div>
          ) : (
            <TouchScrollContainer
              className="max-h-[340px]"
              contentClassName="flex flex-col space-y-2.5 pr-1"
              ariaLabel="Lista de cópias de backup"
            >
              {autoBackups.map((entry) => {
                const originLabel = entry.origin === 'folder' ? 'Pasta' : 'Interno';
                const kmLabel =
                  typeof entry.vehicleKm === 'number'
                    ? `${formatNumber(entry.vehicleKm)} km`
                    : 'Sem km registrado';
                const reasonLabel =
                  entry.reason === 'pre-restore'
                    ? 'Antes da restauração'
                    : entry.reason === 'pre-update'
                    ? 'Antes da atualização'
                    : entry.reason === 'pre-repair'
                    ? 'Antes da correção de datas'
                    : entry.reason === 'external'
                    ? 'Arquivo externo'
                    : null;

                return (
                  <div
                    key={entry.id}
                    className="cockpit-display p-3.5 sm:p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between space-y-3 sm:space-y-0 sm:space-x-4 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center cockpit-wrap-2 min-w-0">
                        <span className="text-base font-black font-mono-numbers cockpit-text-primary">
                          {entry.dateTimeText}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-lg text-[14px] font-black ${
                            entry.origin === 'folder'
                              ? 'cockpit-alert-info'
                              : 'bg-black/30 cockpit-text-secondary'
                          }`}
                        >
                          {originLabel}
                        </span>
                        {reasonLabel && (
                          <span className="px-2.5 py-0.5 rounded-lg text-[14px] font-bold bg-black/25 cockpit-text-secondary">
                            {reasonLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-[14px] cockpit-text-secondary font-bold mt-1 break-words">
                        <span className="font-mono-numbers cockpit-text-primary">{entry.sizeText}</span>
                        {' · '}
                        <span className="font-mono-numbers cockpit-text-primary">{kmLabel}</span>
                        {entry.vehicleName ? ` · ${entry.vehicleName}` : ''}
                      </div>
                      <div className="text-[14px] cockpit-text-muted font-mono truncate mt-0.5">
                        {entry.fileName}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={validatingRestore || applyingRestore}
                      onClick={() => void handleRestoreFromEntry(entry)}
                      className="cockpit-btn-primary min-h-[56px] px-6 hover:brightness-110 active:scale-95 font-black text-base transition-all shrink-0 disabled:opacity-50"
                    >
                      {validatingRestore ? 'Validando…' : 'Restaurar'}
                    </button>
                  </div>
                );
              })}
            </TouchScrollContainer>
          )}

          {preMigrationBackups.length > 0 && (
            <div className="pt-4 border-t cockpit-divider flex flex-col space-y-3 min-w-0">
              <div className="min-w-0">
                <h4 className="text-base sm:text-lg font-black cockpit-text-primary">
                  Backups Pré-Migração (mantidos por 30 dias)
                </h4>
                <p className="text-[14px] cockpit-text-muted font-semibold mt-0.5">
                  Gravados automaticamente antes de atualizar a estrutura do banco.
                </p>
              </div>
              <div className="flex flex-col space-y-2.5">
                {preMigrationBackups.map((entry) => (
                  <div
                    key={entry.id}
                    className="cockpit-display p-3.5 sm:p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between space-y-3 sm:space-y-0 sm:space-x-3 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <ExpandableText
                        text={entry.fileName}
                        lines={1}
                        className="text-[14px] sm:text-base font-black cockpit-text-primary font-mono"
                      />
                      <div className="text-[14px] cockpit-text-secondary font-bold mt-0.5">
                        {entry.migrationVersion ? `Antes da migração v${entry.migrationVersion} • ` : ''}
                        {entry.dateTimeText}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center cockpit-wrap-2 shrink-0">
                      <button
                        type="button"
                        disabled={validatingRestore || applyingRestore || deletingPreMigId === entry.id}
                        onClick={() => void handleRestoreFromEntry(entry)}
                        className="cockpit-btn-primary min-h-[56px] px-5 font-black text-[15px] transition-all active:scale-95 disabled:opacity-50"
                      >
                        Restaurar
                      </button>
                      <button
                        type="button"
                        disabled={validatingRestore || applyingRestore || deletingPreMigId === entry.id}
                        onClick={() => void handleDeletePreMigrationBackup(entry.id)}
                        className="cockpit-btn-secondary min-h-[56px] px-4 font-black text-[14px] transition-all active:scale-95 disabled:opacity-50"
                      >
                        {deletingPreMigId === entry.id ? 'Apagando…' : 'Apagar'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Alternativas sem pasta ou sem seletor de arquivos */}
        <div className="cockpit-subcard p-5 rounded-2xl flex flex-col space-y-4 min-w-0">
          <div className="min-w-0">
            <h4 className="text-lg font-black cockpit-text-primary">
              Alternativas sem pasta ou seletor de arquivos
            </h4>
            <p className="text-[14px] cockpit-text-secondary font-semibold mt-0.5">
              Use o código de backup em texto para copiar ou restaurar mesmo se a central bloquear o seletor de arquivos.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <button
              type="button"
              onClick={() => void handleCopyTextBackup()}
              className="cockpit-btn-secondary min-h-[60px] p-4 rounded-2xl active:scale-95 font-black text-base flex items-center justify-center space-x-2.5 transition-all"
            >
              <Copy size={20} className="text-blue-400 shrink-0" />
              <span>Copiar código de backup</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (textBackupMode === 'import') {
                  setTextBackupMode('none');
                } else {
                  setTextBackupValue('');
                  setTextBackupMode('import');
                }
              }}
              className="cockpit-btn-secondary min-h-[60px] p-4 rounded-2xl active:scale-95 font-black text-base flex items-center justify-center space-x-2.5 transition-all"
            >
              <FileText size={20} className="text-amber-400 shrink-0" />
              <span>{textBackupMode === 'import' ? 'Fechar código de backup' : 'Colar código de backup'}</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="cockpit-btn-secondary min-h-[60px] p-4 rounded-2xl active:scale-95 font-black text-base flex items-center justify-center space-x-2.5 transition-all"
            >
              <Upload size={20} className="text-cyan-400 shrink-0" />
              <span>Escolher arquivo</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".sqlite,.db"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          <p className="text-[14px] cockpit-text-muted font-bold">
            Se não abrir, use a lista acima ou o código de backup.
          </p>

          {textBackupMode !== 'none' && (
            <div className="cockpit-display p-4 sm:p-5 rounded-2xl flex flex-col space-y-3 border border-[var(--accent-border)] min-w-0">
              <div className="flex flex-wrap items-center justify-between cockpit-wrap-2">
                <h5 className="text-base font-black cockpit-text-primary">
                  {textBackupMode === 'export'
                    ? 'Código de backup (copie e guarde em local seguro)'
                    : 'Colar código de backup para validar e restaurar'}
                </h5>
                <button
                  type="button"
                  onClick={() => setTextBackupMode('none')}
                  className="text-[14px] uppercase font-black px-3 py-1.5 rounded-xl bg-black/25 hover:bg-black/40 cockpit-text-primary shrink-0"
                >
                  Fechar
                </button>
              </div>
              <textarea
                value={textBackupValue}
                onChange={(e) => {
                  if (textBackupMode === 'import') setTextBackupValue(e.target.value);
                }}
                readOnly={textBackupMode === 'export'}
                rows={5}
                placeholder={
                  textBackupMode === 'import'
                    ? 'Cole aqui o código gerado anteriormente por "Copiar código de backup"...'
                    : ''
                }
                className="cockpit-input w-full p-3.5 rounded-xl text-[14px] font-mono break-all focus:border-[var(--accent)] focus:outline-none"
              />
              {textBackupMode === 'import' && (
                <div className="flex flex-wrap items-center cockpit-wrap-2">
                  <button
                    type="button"
                    disabled={validatingRestore || applyingRestore}
                    onClick={() => void handleRestoreTextBackup()}
                    className="cockpit-btn-primary min-h-[56px] px-6 font-black text-base disabled:opacity-60"
                  >
                    {validatingRestore ? 'Validando…' : 'Validar e restaurar'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Detalhes técnicos / histórico de tentativas de backup e restauração */}
          {showBackupDetails && (
            <div className="cockpit-display p-4 rounded-2xl flex flex-col space-y-3 border border-white/10 min-w-0">
              <div className="flex flex-wrap items-center justify-between cockpit-wrap-2">
                <span className="text-[14px] font-black uppercase cockpit-text-primary">
                  Detalhes de Backup e Restauração
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const text = getDiagnosticText();
                    setBackupDetailsText(text);
                    const ok = await copyTextWithFallback(text);
                    showBackupStatus(ok ? 'Detalhes copiados!' : 'Não foi possível copiar automaticamente.');
                  }}
                  className="cockpit-btn-secondary min-h-[44px] px-4 rounded-xl text-[14px] font-black"
                >
                  Copiar detalhes
                </button>
              </div>
              <pre className="text-[14px] font-mono cockpit-text-secondary whitespace-pre-wrap break-words leading-relaxed overflow-x-auto">
                {backupDetailsText}
              </pre>
            </div>
          )}

          <div className="pt-4 border-t cockpit-divider flex flex-col md:flex-row md:items-center justify-between space-y-4 md:space-y-0 md:space-x-5 min-w-0">
            <div className="flex items-start space-x-4 min-w-0">
              <div className="cockpit-display w-12 h-12 rounded-xl flex items-center justify-center cockpit-text-primary shrink-0">
                <ShieldCheck size={26} />
              </div>
              <div className="min-w-0">
                <h4 className="text-lg font-black cockpit-text-primary">Armazenamento no Navegador</h4>
                <p className="text-[15px] sm:text-base cockpit-text-secondary font-bold mt-0.5 break-words">{persistStatus}</p>
              </div>
            </div>

            {persistStatus.startsWith('Persistente Ativo') ? (
              <span className="cockpit-alert-ok px-4 py-2 rounded-xl text-[14px] font-black shrink-0 self-start md:self-center">
                Protegido
              </span>
            ) : (
              <button
                type="button"
                onClick={handleRequestPersistence}
                className="cockpit-btn-secondary min-h-[54px] px-6 rounded-2xl font-black text-[15px] sm:text-base shrink-0 transition-all active:scale-95"
              >
                Solicitar Persistência
              </button>
            )}
          </div>
        </div>

        {/* Instalar App na Central / Tela Inicial (PWA) */}
        {!isInstalled && (isInstallable || isIOS) && (
          <div className="p-6 rounded-2xl bg-accent/10 border-2 border-accent/40 flex flex-col md:flex-row md:items-center justify-between space-y-4 md:space-y-0 md:space-x-4">
            <div className="flex items-start space-x-4">
              <div className="w-12 h-12 rounded-xl bg-accent/20 flex items-center justify-center text-[var(--accent-text)] shrink-0">
                <Smartphone size={26} />
              </div>
              <div>
                <h4 className="text-lg font-black cockpit-text-primary">Instalar na Central Multimídia</h4>
                <p className="text-base cockpit-text-secondary font-bold mt-0.5">
                  Abre em tela cheia horizontal e funciona 100% offline sem barra do navegador.
                </p>
              </div>
            </div>

            {isInstallable ? (
              <button
                type="button"
                onClick={install}
                className="cockpit-btn-primary min-h-[60px] px-7 hover:brightness-110 active:scale-95 font-black text-base shrink-0 transition-all flex items-center justify-center space-x-2.5"
              >
                <Download size={22} strokeWidth={2.8} />
                <span>Instalar Aplicativo</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowIOSGuide((v) => !v)}
                className="cockpit-btn-primary min-h-[60px] px-7 hover:brightness-110 active:scale-95 font-black text-base shrink-0 transition-all"
              >
                Como Instalar no iOS
              </button>
            )}
          </div>
        )}

        {showIOSGuide && !isInstalled && (
          <div className="cockpit-subcard p-5 rounded-2xl text-base cockpit-text-secondary font-semibold leading-relaxed">
            1. Toque no botão <strong className="cockpit-text-primary">Compartilhar</strong> do Safari.{' '}
            2. Role e escolha <strong className="cockpit-text-primary">Adicionar à Tela de Início</strong>.
          </div>
        )}

        {/* Data e Hora do Sistema Android */}
        {(() => {
          const snap = clockSnapshot ?? clockSync.getSnapshot();
          const sourceLabel =
            snap.source === 'android-native'
              ? 'Relógio nativo Android'
              : snap.source === 'gps-fallback'
              ? 'GPS (relógio do aparelho corrigido via satélite)'
              : snap.source === 'saved-fallback'
              ? 'Última data salva no banco (relógio desajustado)'
              : 'Relógio do sistema';
          const autoTimeLabel =
            snap.autoTimeEnabled === true
              ? 'Automática (Internet/Rede)'
              : snap.autoTimeEnabled === false
              ? 'Manual no Android'
              : 'Gerenciada pelo Android';

          return (
            <div className="cockpit-subcard p-5 sm:p-6 rounded-2xl flex flex-col space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
                <div className="flex items-center space-x-3 min-w-0">
                  <div className="cockpit-display w-12 h-12 rounded-xl flex items-center justify-center text-[var(--accent-text)] shrink-0">
                    <Clock size={24} />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-lg font-black cockpit-text-primary">
                      Data e Hora do Sistema Android
                    </h4>
                    <p className="text-[14px] cockpit-text-secondary font-bold">
                      Usada automaticamente no vencimento por meses, dias e data fixa das peças.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center cockpit-wrap-2 shrink-0">
                  <span
                    className={`px-3.5 py-1.5 rounded-xl text-[14px] font-black ${
                      snap.isSystemClockReset ? 'cockpit-alert-warn' : 'cockpit-alert-ok'
                    }`}
                  >
                    {snap.isSystemClockReset
                      ? 'Alertas por data pausados'
                      : snap.source === 'gps-fallback'
                      ? 'Sincronizado via GPS'
                      : 'Sincronizado'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const updated = clockSync.refreshNow();
                      setStatusMsg({
                        text: updated.isSystemClockReset
                          ? `Relógio do aparelho desajustado (${updated.systemDateText}). Alertas por data pausados; usando referência ${updated.dateText}.`
                          : `Hora sincronizada: ${updated.dateText} às ${updated.timeText}.`,
                      });
                    }}
                    className="cockpit-btn-secondary min-h-[44px] px-4 rounded-xl font-black text-[14px] flex items-center space-x-2"
                  >
                    <RefreshCw size={16} />
                    <span>Verificar hora</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[14px]">
                <div className="cockpit-display p-3.5 rounded-xl min-w-0">
                  <div className="text-[14px] font-black uppercase cockpit-text-muted">
                    Data e hora em uso
                  </div>
                  <div className="text-base sm:text-lg font-black font-mono-numbers cockpit-text-primary mt-0.5">
                    {snap.dateText} · {snap.timeText}
                  </div>
                </div>
                <div className="cockpit-display p-3.5 rounded-xl min-w-0">
                  <div className="text-[14px] font-black uppercase cockpit-text-muted">
                    Origem da hora
                  </div>
                  <div className="text-[14px] sm:text-base font-black cockpit-text-primary mt-0.5 break-words">
                    {sourceLabel}
                  </div>
                </div>
                <div className="cockpit-display p-3.5 rounded-xl min-w-0">
                  <div className="text-[14px] font-black uppercase cockpit-text-muted">
                    Fuso / Hora automática
                  </div>
                  <div className="text-[14px] font-black cockpit-text-primary mt-0.5 break-words">
                    {snap.timeZone} • {autoTimeLabel}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Atualização manual pelo GitHub (APK) — compacta fora do app nativo para evitar duplicidade */}
        <div className="cockpit-subcard p-5 sm:p-6 rounded-2xl flex flex-col space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
            <div className="flex items-center space-x-3 min-w-0">
              <div className="cockpit-display w-12 h-12 rounded-xl flex items-center justify-center text-[var(--accent-text)] shrink-0">
                <GitBranch size={24} />
              </div>
              <div className="min-w-0">
                <h4 className="text-lg font-black cockpit-text-primary">
                  Atualização manual via GitHub (APK)
                </h4>
                <p className="text-[14px] cockpit-text-secondary font-bold">
                  Pacote Android APK:{' '}
                  <span className="font-mono-numbers cockpit-text-primary">v{APP_VERSION}</span>
                </p>
              </div>
            </div>

            {showGithubApkBox ? (
              <div className="flex flex-wrap items-center cockpit-wrap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCheckGithubUpdate}
                  disabled={checkingUpdate}
                  className="cockpit-btn-secondary min-h-[52px] px-5 rounded-2xl font-black text-[15px] flex items-center justify-center space-x-2 transition-all active:scale-95 disabled:opacity-60"
                >
                  <RefreshCw size={18} className={checkingUpdate ? 'animate-spin shrink-0' : 'shrink-0'} />
                  <span>{checkingUpdate ? 'Consultando GitHub…' : 'Buscar APK no GitHub'}</span>
                </button>
                {!isNativeCapacitorPlatform() && (
                  <button
                    type="button"
                    onClick={() => setShowGithubApkBox(false)}
                    className="cockpit-btn-secondary min-h-[52px] px-4 rounded-2xl font-black text-[14px]"
                  >
                    Ocultar
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowGithubApkBox(true)}
                className="cockpit-btn-secondary min-h-[48px] px-4 rounded-2xl font-black text-[14px] shrink-0"
              >
                Configurar APK GitHub
              </button>
            )}
          </div>

          {showGithubApkBox && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center space-y-2 sm:space-y-0 sm:space-x-2 min-w-0">
                <label htmlFor="github-repo-input" className="text-[14px] font-bold cockpit-text-secondary shrink-0">
                  Repositório GitHub:
                </label>
                <input
                  id="github-repo-input"
                  type="text"
                  placeholder="usuario/car-control"
                  value={githubRepo}
                  onChange={(e) => handleSaveGithubRepo(e.target.value)}
                  className="cockpit-input flex-1 min-w-0 h-14 px-4 rounded-xl focus:border-[var(--accent)] focus:outline-none text-base font-mono-numbers font-bold"
                />
              </div>

              {updateInfo.status === 'available' && (
                <div className="cockpit-alert-warn p-4 rounded-2xl flex flex-col space-y-3 min-w-0">
                  <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 min-w-0">
                    <div className="min-w-0">
                      <p className="text-base font-black">
                        Nova versão APK disponível: v{updateInfo.latestVersion}
                      </p>
                      <p className="text-[14px] font-bold opacity-90">
                        Baixe no navegador e instale o novo APK por cima do atual sem perder seus dados.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center cockpit-wrap-2 shrink-0">
                      {updateInfo.downloadUrl ? (
                        <a
                          href={updateInfo.downloadUrl}
                          target={isNativeCapacitorPlatform() ? undefined : '_blank'}
                          rel={isNativeCapacitorPlatform() ? undefined : 'noopener noreferrer'}
                          onClick={() => {
                            setStatusMsg({
                              text: 'Abrindo download do APK no navegador do sistema… Após baixar, toque no arquivo para instalar.',
                            });
                          }}
                          className="cockpit-btn-primary min-h-[54px] px-5 hover:brightness-110 active:scale-95 font-black text-[15px] flex items-center justify-center space-x-2"
                        >
                          <Download size={20} strokeWidth={2.8} />
                          <span>Baixar APK v{updateInfo.latestVersion}</span>
                        </a>
                      ) : null}

                      {(updateInfo.downloadUrl || updateInfo.releasePageUrl) && (
                        <button
                          type="button"
                          onClick={async () => {
                            const targetUrl = updateInfo.downloadUrl || updateInfo.releasePageUrl || '';
                            const copied = await copyTextWithFallback(targetUrl);
                            setStatusMsg({
                              text: copied
                                ? 'Link do APK copiado! Cole no navegador da central se o download não abrir.'
                                : targetUrl,
                            });
                          }}
                          className="cockpit-btn-secondary min-h-[54px] px-4 font-black text-[14px] flex items-center justify-center space-x-2"
                        >
                          <Copy size={18} />
                          <span>Copiar link</span>
                        </button>
                      )}

                      {!updateInfo.downloadUrl && updateInfo.releasePageUrl ? (
                        <a
                          href={updateInfo.releasePageUrl}
                          target={isNativeCapacitorPlatform() ? undefined : '_blank'}
                          rel={isNativeCapacitorPlatform() ? undefined : 'noopener noreferrer'}
                          className="cockpit-btn-primary min-h-[54px] px-5 hover:brightness-110 active:scale-95 font-black text-[15px] flex items-center justify-center space-x-2"
                        >
                          <ExternalLink size={20} />
                          <span>Abrir Release</span>
                        </a>
                      ) : null}
                    </div>
                  </div>
                  <p className="text-[14px] font-bold opacity-85">
                    Dica: se aparecer erro de &quot;App não instalado&quot; porque o APK atual foi compilado localmente no PC (assinatura diferente do GitHub), faça um backup acima, desinstale o antigo uma única vez e instale o do GitHub.
                  </p>
                </div>
              )}

              {updateInfo.status === 'latest' && (
                <div className="cockpit-alert-ok p-4 rounded-2xl flex items-center space-x-2.5 text-[15px] font-black">
                  <Check size={22} strokeWidth={3} className="shrink-0" />
                  <span>APK já está na versão mais recente (v{updateInfo.latestVersion}).</span>
                </div>
              )}

              {updateInfo.status === 'error' && (
                <div className="cockpit-alert-exp p-4 rounded-2xl flex items-center space-x-2.5 text-[14px] sm:text-base font-bold">
                  <AlertCircle size={22} className="shrink-0" />
                  <span>{updateInfo.message}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Reset de Fábrica */}
        <div className="pt-3 border-t cockpit-divider flex flex-wrap items-center justify-between cockpit-wrap-3 text-base cockpit-text-secondary font-bold">
          <span>Restaurar dados originais de fábrica?</span>
          {confirmReset ? (
            <div className="flex items-center space-x-2.5">
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="cockpit-btn-secondary min-h-[56px] px-5 rounded-2xl font-black text-base"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleResetData}
                className="min-h-[56px] px-5 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-black text-base"
              >
                Confirmar Reset
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="min-h-[56px] px-5 rounded-2xl text-red-500 hover:text-red-400 font-black hover:bg-red-500/10 transition-colors flex items-center space-x-2 text-base"
            >
              <RefreshCw size={20} />
              <span>Redefinir Padrões</span>
            </button>
          )}
        </div>

        {/* Créditos do Desenvolvedor */}
        <div className="pt-3 border-t cockpit-divider flex flex-wrap items-center justify-between cockpit-wrap-3 text-[14px] cockpit-text-secondary font-bold">
          <div className="flex items-center space-x-3 min-w-0">
            <img
              src={resolvePublicAssetPath('assets/logo-3facil.png')}
              alt="3FACIL"
              className="w-28 h-auto block shrink-0"
            />
            <span>
              Desenvolvido por <strong className="cockpit-text-primary">3facil.com</strong>
            </span>
          </div>
          <span className="text-[14px] font-mono-numbers cockpit-text-muted">
            Car Control v{activeUpdateState.currentVersion}
          </span>
        </div>
      </div>

      {/* Modal de Confirmação Segura de Restauração */}
      {pendingRestore && (
        <div
          ref={pendingRestoreDialogRef}
          role="alertdialog"
          aria-modal="true"
          tabIndex={-1}
          className="fixed top-0 right-0 bottom-0 left-0 z-[60] bg-black/80 flex items-center justify-center p-4"
        >
          <div className="cockpit-card w-full max-w-lg p-6 sm:p-7 flex flex-col space-y-5 border-2 border-[var(--accent)]">
            <div className="flex items-start space-x-3">
              <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)] shrink-0">
                <ShieldCheck size={26} />
              </div>
              <div className="min-w-0">
                <h4 className="text-xl font-black cockpit-text-primary uppercase">
                  Confirmar Restauração
                </h4>
                <p className="text-[14px] cockpit-text-secondary font-bold mt-0.5">
                  Origem: {pendingRestore.sourceLabel}
                </p>
              </div>
            </div>

            <div className="cockpit-display p-4 flex flex-col space-y-1.5">
              <div className="text-base sm:text-lg font-black cockpit-text-primary">
                {pendingRestore.summary.summaryText}
              </div>
              {pendingRestore.summary.vehicleName && (
                <div className="text-[14px] cockpit-text-secondary font-bold">
                  Veículo: {pendingRestore.summary.vehicleName}
                </div>
              )}
              <div className="text-[14px] cockpit-text-muted font-semibold mt-1">
                Antes de aplicar, o Car Control salvará automaticamente uma cópia de segurança dos dados atuais (&quot;Antes da restauração&quot;).
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end space-y-2.5 sm:space-y-0 sm:space-x-3">
              <button
                type="button"
                disabled={applyingRestore}
                onClick={() => setPendingRestore(null)}
                className="cockpit-btn-secondary min-h-[56px] px-6 font-black text-base disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={applyingRestore}
                onClick={() => void handleConfirmSafeRestore()}
                className="cockpit-btn-primary min-h-[56px] px-6 hover:brightness-110 active:scale-95 font-black text-base disabled:opacity-50"
              >
                {applyingRestore ? 'Restaurando…' : 'Restaurar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingAlertField && (
        <NumericModal
          isOpen={true}
          zIndexClass="z-[60]"
          title={
            editingAlertField === 'km'
              ? 'Alerta Antes do Vencimento (km)'
              : 'Alerta Antes do Vencimento (dias)'
          }
          subtitle={
            editingAlertField === 'km'
              ? `Padrão: ${DEFAULT_ALERT_WARNING_KM} km antes da próxima troca`
              : `Padrão: ${DEFAULT_ALERT_WARNING_DAYS} dias antes da próxima troca`
          }
          mode={editingAlertField === 'km' ? 'km' : 'number'}
          unit={editingAlertField === 'km' ? 'km' : 'dias'}
          initialValue={editingAlertField === 'km' ? alertWarningKm : alertWarningDays}
          onConfirm={(val) => {
            void handleSaveAlertThreshold(editingAlertField, val);
          }}
          onClose={() => setEditingAlertField(null)}
        />
      )}
    </TouchScrollContainer>
  );
};
