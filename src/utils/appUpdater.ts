import { prepareDatabaseForUpdate, updateSetting } from '../db/sqlite';
import { isNativeCapacitorPlatform } from '../db/sqlite';
import { resolvePublicAssetPath } from './diagnostics';

export const APP_VERSION = (import.meta.env.VITE_APP_VERSION as string | undefined) || '1.0.0';
export const APP_BUILD = (import.meta.env.VITE_APP_BUILD as string | undefined) || '1';

export const LS_UPDATE_TX_KEY = 'car_control_update_tx_v1';
export const LS_UPDATE_ROLLBACK_KEY = 'car_control_update_rollback_v1';
export const LS_PENDING_NEXT_OPEN_KEY = 'car_control_pending_update_v1';
export const LS_LAST_CHECK_KEY = 'car_control_last_update_check_v1';

export const CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
export const IDLE_APPLY_DELAY_MS = 60 * 1000; // 60 seconds without modal/edit
export const APPLYING_SPLASH_MS = 2400; // 2–3 seconds visual indicator
export const UPDATED_BANNER_MS = 5000; // 5 seconds confirmation banner

export interface VersionManifest {
  version: string;
  build?: string;
  notas?: string;
}

export interface UpdateTransaction {
  fromVersion: string;
  toVersion: string;
  phase: 'applying' | 'booting';
  crashCount: number;
  startedAtMs: number;
}

export interface RollbackRecord {
  fromVersion: string;
  failedVersion: string;
  atMs: number;
}

export type UpdatePhase =
  | 'idle'
  | 'available'
  | 'applying'
  | 'updated'
  | 'rolled_back';

export interface AppUpdateState {
  currentVersion: string;
  currentBuild: string;
  autoUpdateEnabled: boolean;
  lastCheckAt: string | null;
  checking: boolean;
  phase: UpdatePhase;
  availableVersion: string | null;
  availableBuild: string | null;
  availableNotes: string;
  updatedToVersion: string | null;
  rollbackInfo: RollbackRecord | null;
  swWaiting: boolean;
  upToDateJustChecked: boolean;
}

export function compareSemver(a: string, b: string): number {
  const pa = String(a || '0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

export function isManifestNewer(
  manifest: VersionManifest,
  currentVersion: string,
  currentBuild: string
): boolean {
  if (!manifest || !manifest.version) return false;
  const cmp = compareSemver(manifest.version, currentVersion);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  if (manifest.build !== undefined && manifest.build !== null) {
    const remoteBuildNum = parseInt(String(manifest.build), 10);
    const localBuildNum = parseInt(String(currentBuild || '0'), 10);
    if (Number.isFinite(remoteBuildNum) && Number.isFinite(localBuildNum)) {
      return remoteBuildNum > localBuildNum;
    }
    return String(manifest.build) !== String(currentBuild);
  }
  return false;
}

export interface UpdaterDeps {
  currentVersion?: string;
  currentBuild?: string;
  isOnline?: () => boolean;
  isNative?: () => boolean;
  fetchManifest?: () => Promise<VersionManifest | null>;
  prepareBeforeUpdate?: () => Promise<{ flushed: boolean; backupCreated: boolean }>;
  activateSw?: () => Promise<void>;
  checkSwRegistration?: () => Promise<void>;
  reloadApp?: () => void;
  persistSetting?: (key: 'autoUpdateEnabled' | 'lastUpdateCheckAt', val: string) => Promise<void>;
  nowMs?: () => number;
}

function readJsonLs<T>(key: string): T | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonLs(key: string, val: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Ignore quota errors
  }
}

function removeLs(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export class AppUpdater {
  private deps: Required<UpdaterDeps>;
  private state: AppUpdateState;
  private listeners: Array<(s: AppUpdateState) => void> = [];
  private swUpdateFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
  private swRegistration: ServiceWorkerRegistration | null = null;
  private started = false;
  private hasModalOrEdit = false;
  private lastUserActivityMs: number;
  private checkIntervalId: number | null = null;
  private idleCheckTimerId: number | null = null;
  private updatedDismissTimerId: number | null = null;
  private applyingPromise: Promise<boolean> | null = null;
  private lastVisibilityCheckMs = 0;

  constructor(deps: UpdaterDeps = {}) {
    const currentVersion = deps.currentVersion || APP_VERSION;
    const currentBuild = deps.currentBuild || APP_BUILD;
    const nowFn = deps.nowMs || (() => Date.now());
    this.lastUserActivityMs = nowFn();

    let savedLastCheck: string | null = null;
    try {
      if (typeof localStorage !== 'undefined') {
        savedLastCheck = localStorage.getItem(LS_LAST_CHECK_KEY);
      }
    } catch {
      savedLastCheck = null;
    }

    this.deps = {
      currentVersion,
      currentBuild,
      isOnline:
        deps.isOnline ||
        (() => (typeof navigator === 'undefined' ? false : navigator.onLine !== false)),
      isNative: deps.isNative || isNativeCapacitorPlatform,
      fetchManifest: deps.fetchManifest || (() => this.defaultFetchManifest()),
      prepareBeforeUpdate: deps.prepareBeforeUpdate || prepareDatabaseForUpdate,
      activateSw: deps.activateSw || (() => this.defaultActivateSw()),
      checkSwRegistration: deps.checkSwRegistration || (() => this.defaultCheckSw()),
      reloadApp:
        deps.reloadApp ||
        (() => {
          if (typeof window !== 'undefined') {
            window.location.reload();
          }
        }),
      persistSetting:
        deps.persistSetting ||
        ((key, val) => updateSetting(key, val).catch(() => {})),
      nowMs: nowFn,
    };

    this.state = {
      currentVersion,
      currentBuild,
      autoUpdateEnabled: true,
      lastCheckAt: savedLastCheck,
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
  }

  private async defaultFetchManifest(): Promise<VersionManifest | null> {
    if (typeof fetch !== 'function') return null;
    const url = `${resolvePublicAssetPath('version.json')}?t=${this.deps.nowMs()}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      typeof window !== 'undefined' && controller
        ? window.setTimeout(() => controller.abort(), 8000)
        : null;
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        signal: controller ? controller.signal : undefined,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as VersionManifest;
      if (!data || typeof data.version !== 'string') return null;
      return data;
    } catch {
      return null;
    } finally {
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
    }
  }

  private async defaultCheckSw(): Promise<void> {
    if (this.swRegistration && typeof this.swRegistration.update === 'function') {
      try {
        await this.swRegistration.update();
      } catch {
        // Ignore offline SW update check failure
      }
    }
    if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          this.swRegistration = reg;
          if (reg.waiting) {
            this.notifySwWaiting();
          }
          await reg.update().catch(() => {});
        }
      } catch {
        // Ignore
      }
    }
  }

  private async defaultActivateSw(): Promise<void> {
    if (this.swUpdateFn) {
      try {
        await this.swUpdateFn(false);
      } catch {
        // Fallback below
      }
    }
    if (this.swRegistration?.waiting) {
      try {
        this.swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
        await new Promise((resolve) => setTimeout(resolve, 250));
      } catch {
        // Ignore
      }
    }
    // Pre-warm offline critical SQL assets into cache if possible
    if (typeof caches !== 'undefined' && this.deps.isOnline()) {
      try {
        const cache = await caches.open('sql-engine-assets-cache');
        await Promise.all([
          cache.add(resolvePublicAssetPath('sql-wasm.wasm')).catch(() => {}),
          cache.add(resolvePublicAssetPath('sql-asm.js')).catch(() => {}),
        ]);
      } catch {
        // Ignore
      }
    }
  }

  private emit(): void {
    const snap = this.getState();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private setState(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  public getState(): AppUpdateState {
    return { ...this.state };
  }

  public subscribe(cb: (state: AppUpdateState) => void): () => void {
    this.listeners.push(cb);
    cb(this.getState());
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  public registerServiceWorkerBridge(
    updateSW: (reloadPage?: boolean) => Promise<void>,
    registration?: ServiceWorkerRegistration
  ): void {
    this.swUpdateFn = updateSW;
    if (registration) {
      this.swRegistration = registration;
      if (registration.waiting) {
        this.notifySwWaiting();
      }
    }
  }

  public notifySwWaiting(registration?: ServiceWorkerRegistration): void {
    if (registration) {
      this.swRegistration = registration;
    }
    const nextPatch: Partial<AppUpdateState> = { swWaiting: true };
    if (this.state.phase === 'idle' || this.state.phase === 'updated') {
      nextPatch.phase = 'available';
      if (!this.state.availableVersion) {
        nextPatch.availableVersion = this.deps.currentVersion;
      }
      if (!this.state.availableNotes) {
        nextPatch.availableNotes = 'Nova versão baixada em segundo plano.';
      }
    }
    this.setState(nextPatch);
    this.scheduleIdleCheck();
  }

  public setModalOrEditActive(active: boolean): void {
    this.hasModalOrEdit = active;
    if (!active) {
      this.lastUserActivityMs = this.deps.nowMs();
      this.scheduleIdleCheck();
    } else if (this.idleCheckTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleCheckTimerId);
      this.idleCheckTimerId = null;
    }
  }

  public recordUserActivity(): void {
    this.lastUserActivityMs = this.deps.nowMs();
    if (this.state.autoUpdateEnabled && this.hasPendingUpdate()) {
      this.scheduleIdleCheck();
    }
  }

  public hasPendingUpdate(): boolean {
    return this.state.phase === 'available' || this.state.swWaiting;
  }

  public async setAutoUpdateEnabled(enabled: boolean): Promise<void> {
    this.setState({ autoUpdateEnabled: enabled });
    await this.deps.persistSetting('autoUpdateEnabled', enabled ? '1' : '0');
    if (enabled && this.hasPendingUpdate()) {
      this.scheduleIdleCheck();
    }
  }

  public dismissRollbackNotice(): void {
    removeLs(LS_UPDATE_ROLLBACK_KEY);
    if (this.state.phase === 'rolled_back' || this.state.rollbackInfo) {
      this.setState({
        rollbackInfo: null,
        phase: this.state.availableVersion ? 'available' : 'idle',
      });
    }
  }

  public dismissUpdatedBanner(): void {
    if (this.updatedDismissTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.updatedDismissTimerId);
      this.updatedDismissTimerId = null;
    }
    if (this.state.phase === 'updated') {
      this.setState({
        phase: this.state.availableVersion ? 'available' : 'idle',
        updatedToVersion: null,
      });
    }
  }

  public confirmSuccessfulBoot(options?: {
    autoUpdateEnabled?: boolean;
    lastCheckAt?: string | null;
  }): void {
    const patch: Partial<AppUpdateState> = {};
    if (typeof options?.autoUpdateEnabled === 'boolean') {
      patch.autoUpdateEnabled = options.autoUpdateEnabled;
    }
    if (options?.lastCheckAt !== undefined) {
      patch.lastCheckAt = options.lastCheckAt || this.state.lastCheckAt;
    }

    // 1. Check rollback notice from index.html recovery
    const rollback = readJsonLs<RollbackRecord>(LS_UPDATE_ROLLBACK_KEY);
    if (rollback && rollback.failedVersion) {
      patch.rollbackInfo = rollback;
      patch.phase = 'rolled_back';
    }

    // 2. Check successful update transaction
    const tx = readJsonLs<UpdateTransaction>(LS_UPDATE_TX_KEY);
    if (tx) {
      removeLs(LS_UPDATE_TX_KEY);
      removeLs(LS_PENDING_NEXT_OPEN_KEY);
      if (!rollback) {
        patch.phase = 'updated';
        patch.updatedToVersion = tx.toVersion || this.deps.currentVersion;
        if (this.updatedDismissTimerId !== null && typeof window !== 'undefined') {
          window.clearTimeout(this.updatedDismissTimerId);
        }
        if (typeof window !== 'undefined') {
          this.updatedDismissTimerId = window.setTimeout(() => {
            this.dismissUpdatedBanner();
          }, UPDATED_BANNER_MS);
        }
      }
    }

    this.setState(patch);

    // 3. If an update was queued for next opening and autoUpdate is ON, apply right away
    const pendingNextOpen = readJsonLs<VersionManifest>(LS_PENDING_NEXT_OPEN_KEY);
    const autoOn = patch.autoUpdateEnabled ?? this.state.autoUpdateEnabled;
    if (!tx && !rollback && autoOn && pendingNextOpen && !this.deps.isNative()) {
      removeLs(LS_PENDING_NEXT_OPEN_KEY);
      this.setState({
        phase: 'available',
        availableVersion: pendingNextOpen.version,
        availableBuild: pendingNextOpen.build || null,
        availableNotes: pendingNextOpen.notas || '',
      });
      void this.applyUpdate({ background: false });
    }
  }

  public start(): () => void {
    if (this.deps.isNative()) {
      return () => {};
    }
    if (this.started) {
      return () => this.stop();
    }
    this.started = true;

    // Initial check on app open (never blocks startup)
    void this.checkNow(false);

    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        const now = this.deps.nowMs();
        if (now - this.lastVisibilityCheckMs > 3000) {
          this.lastVisibilityCheckMs = now;
          void this.checkNow(false);
        }
      } else if (document.visibilityState === 'hidden') {
        // Safe point: app moved to background -> auto-apply pending update if enabled
        if (this.state.autoUpdateEnabled && this.hasPendingUpdate()) {
          writeJsonLs(LS_PENDING_NEXT_OPEN_KEY, {
            version: this.state.availableVersion || this.deps.currentVersion,
            build: this.state.availableBuild || undefined,
            notas: this.state.availableNotes || undefined,
          });
          void this.applyUpdate({ background: true });
        }
      }
    };

    const onActivity = () => {
      this.recordUserActivity();
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', onActivity, { passive: true });
      window.addEventListener('keydown', onActivity, { passive: true });
      window.addEventListener('touchstart', onActivity, { passive: true });
      this.checkIntervalId = window.setInterval(() => {
        if (this.deps.isOnline()) {
          void this.checkNow(false);
        }
      }, CHECK_INTERVAL_MS);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerdown', onActivity);
        window.removeEventListener('keydown', onActivity);
        window.removeEventListener('touchstart', onActivity);
      }
      this.stop();
    };
  }

  public stop(): void {
    this.started = false;
    if (this.checkIntervalId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.checkIntervalId);
      this.checkIntervalId = null;
    }
    if (this.idleCheckTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.idleCheckTimerId);
      this.idleCheckTimerId = null;
    }
    if (this.updatedDismissTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.updatedDismissTimerId);
      this.updatedDismissTimerId = null;
    }
  }

  public async checkNow(manual = false): Promise<{
    checked: boolean;
    updateFound: boolean;
    offline?: boolean;
  }> {
    if (this.deps.isNative()) {
      return { checked: false, updateFound: false };
    }
    if (!this.deps.isOnline()) {
      // Offline: do nothing and show no error
      return { checked: false, updateFound: false, offline: true };
    }
    if (this.state.checking) {
      return { checked: false, updateFound: this.hasPendingUpdate() };
    }

    this.setState({ checking: true, upToDateJustChecked: false });
    try {
      await this.deps.checkSwRegistration();
      const manifest = await this.deps.fetchManifest();
      if (!manifest) {
        this.setState({ checking: false });
        return { checked: false, updateFound: this.hasPendingUpdate() };
      }

      const checkedIso = new Date(this.deps.nowMs()).toISOString();
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LS_LAST_CHECK_KEY, checkedIso);
        }
      } catch {
        // Ignore
      }
      void this.deps.persistSetting('lastUpdateCheckAt', checkedIso);

      const newer = isManifestNewer(
        manifest,
        this.deps.currentVersion,
        this.deps.currentBuild
      );

      if (newer || this.state.swWaiting) {
        const nextVersion = newer ? manifest.version : this.state.availableVersion || manifest.version;
        const nextNotes = (manifest.notas || this.state.availableNotes || '').trim();
        writeJsonLs(LS_PENDING_NEXT_OPEN_KEY, {
          version: nextVersion,
          build: manifest.build,
          notas: nextNotes,
        });
        this.setState({
          checking: false,
          lastCheckAt: checkedIso,
          phase: this.state.phase === 'applying' ? 'applying' : 'available',
          availableVersion: nextVersion,
          availableBuild: manifest.build || null,
          availableNotes: nextNotes,
          upToDateJustChecked: false,
        });
        this.scheduleIdleCheck();
        return { checked: true, updateFound: true };
      }

      this.setState({
        checking: false,
        lastCheckAt: checkedIso,
        upToDateJustChecked: manual,
      });
      return { checked: true, updateFound: false };
    } catch {
      this.setState({ checking: false });
      return { checked: false, updateFound: this.hasPendingUpdate() };
    }
  }

  private scheduleIdleCheck(): void {
    if (typeof window === 'undefined') return;
    if (this.idleCheckTimerId !== null) {
      window.clearTimeout(this.idleCheckTimerId);
      this.idleCheckTimerId = null;
    }
    if (!this.state.autoUpdateEnabled || !this.hasPendingUpdate() || this.state.phase === 'applying') {
      return;
    }
    if (this.hasModalOrEdit) {
      return;
    }
    const elapsed = this.deps.nowMs() - this.lastUserActivityMs;
    const waitMs = Math.max(50, IDLE_APPLY_DELAY_MS - elapsed);
    this.idleCheckTimerId = window.setTimeout(() => {
      this.idleCheckTimerId = null;
      void this.evaluateIdleAutoApply();
    }, waitMs);
  }

  public async evaluateIdleAutoApply(): Promise<boolean> {
    if (!this.state.autoUpdateEnabled || !this.hasPendingUpdate()) return false;
    if (this.hasModalOrEdit) return false;
    const elapsed = this.deps.nowMs() - this.lastUserActivityMs;
    if (elapsed < IDLE_APPLY_DELAY_MS) {
      this.scheduleIdleCheck();
      return false;
    }
    return this.applyUpdate({ background: false });
  }

  public async applyUpdateNow(): Promise<boolean> {
    return this.applyUpdate({ background: false });
  }

  public async applyUpdate(options: { background?: boolean } = {}): Promise<boolean> {
    if (this.applyingPromise) {
      return this.applyingPromise;
    }

    this.applyingPromise = (async () => {
      const targetVersion =
        this.state.availableVersion || this.deps.currentVersion;
      this.setState({ phase: 'applying' });

      // 1. Save DB (IndexedDB) + create pre-update automatic backup before swapping version
      try {
        await this.deps.prepareBeforeUpdate();
      } catch {
        // Best-effort flush; continue only if non-fatal
      }

      // 2. Persist update transaction for post-reload confirmation and 2-crash rollback protection
      const tx: UpdateTransaction = {
        fromVersion: this.deps.currentVersion,
        toVersion: targetVersion,
        phase: 'applying',
        crashCount: 0,
        startedAtMs: this.deps.nowMs(),
      };
      writeJsonLs(LS_UPDATE_TX_KEY, tx);
      removeLs(LS_PENDING_NEXT_OPEN_KEY);

      // 3. Show "Atualizando…" for 2–3 seconds before reloading when foreground
      if (!options.background) {
        await new Promise((resolve) => setTimeout(resolve, APPLYING_SPLASH_MS));
      }

      // 4. Activate waiting SW (or warm cache) and reload
      try {
        await this.deps.activateSw();
      } catch {
        // Proceed to reload anyway
      }

      this.deps.reloadApp();
      return true;
    })();

    try {
      return await this.applyingPromise;
    } finally {
      this.applyingPromise = null;
    }
  }
}

export const appUpdater = new AppUpdater();
