import { Capacitor, registerPlugin } from '@capacitor/core';
import { GpsPermissionState, GpsPoint, LocationProviderMode } from './types';

export interface LocationCallbacks {
  onPoint: (point: GpsPoint) => void;
  onStatusError: (state: GpsPermissionState, message: string) => void;
}

export interface LocationWatchOptions {
  enableHighAccuracy?: boolean;
  timeoutMs?: number;
  distanceFilterM?: number;
}

export interface LocationProvider {
  readonly mode: LocationProviderMode;
  start(callbacks: LocationCallbacks, options?: LocationWatchOptions): Promise<void>;
  stop(): Promise<void>;
  getSingleFix(timeoutMs?: number): Promise<GpsPoint>;
}

interface BackgroundGeolocationPluginLike {
  addWatcher(
    options: {
      backgroundMessage?: string;
      backgroundTitle?: string;
      requestPermissions?: boolean;
      stale?: boolean;
      distanceFilter?: number;
    },
    callback: (
      position?: {
        latitude: number;
        longitude: number;
        accuracy: number;
        speed?: number | null;
        time?: number | null;
      },
      error?: { code?: string; message?: string }
    ) => void
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
}

const BackgroundGeolocationPlugin = registerPlugin<BackgroundGeolocationPluginLike>('BackgroundGeolocation');

export function formatDeniedLocationMessage(): string {
  return (
    'Permissão de localização negada. Na central multimídia, abra Configurações > Apps > Car Control > ' +
    'Permissões > Localização e selecione "Permitir durante o uso do app".'
  );
}

function mapGeolocationError(err: { code?: number; message?: string }): {
  state: GpsPermissionState;
  message: string;
} {
  if (err && err.code === 1) {
    return {
      state: 'denied',
      message: formatDeniedLocationMessage(),
    };
  }
  if (err && err.code === 3) {
    return {
      state: 'timeout',
      message: 'Tempo esgotado aguardando sinal dos satélites GPS.',
    };
  }
  return {
    state: 'unavailable',
    message: (err && err.message) || 'Sinal de GPS indisponível no momento.',
  };
}

function toGpsPoint(pos: GeolocationPosition): GpsPoint {
  return {
    lat: pos.coords.latitude,
    lon: pos.coords.longitude,
    accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : 999,
    speed: typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null,
    timestamp: typeof pos.timestamp === 'number' && pos.timestamp > 0 ? pos.timestamp : Date.now(),
  };
}

export class WebLocationProvider implements LocationProvider {
  public readonly mode = 'web' as const;
  private watchId: number | null = null;

  public async start(callbacks: LocationCallbacks, options: LocationWatchOptions = {}): Promise<void> {
    await this.stop();

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      callbacks.onStatusError('unavailable', 'Geolocalização não suportada por este WebView.');
      throw new Error('Geolocalização não suportada neste dispositivo');
    }

    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      try {
        const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        if (status.state === 'denied') {
          callbacks.onStatusError('denied', formatDeniedLocationMessage());
        }
      } catch {
        // Older WebViews do not support Permissions API for geolocation
      }
    }

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        callbacks.onPoint(toGpsPoint(pos));
      },
      (err) => {
        const mapped = mapGeolocationError(err);
        callbacks.onStatusError(mapped.state, mapped.message);
      },
      {
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        maximumAge: 0,
        timeout: options.timeoutMs ?? 15000,
      }
    );
  }

  public async stop(): Promise<void> {
    if (
      this.watchId !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation &&
      typeof navigator.geolocation.clearWatch === 'function'
    ) {
      navigator.geolocation.clearWatch(this.watchId);
      this.watchId = null;
    }
  }

  public getSingleFix(timeoutMs = 12000): Promise<GpsPoint> {
    return new Promise((resolve, reject) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        reject(new Error('Geolocalização não suportada por este WebView.'));
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(toGpsPoint(pos)),
        (err) => {
          const mapped = mapGeolocationError(err);
          const error = new Error(mapped.message) as Error & { permissionState?: GpsPermissionState };
          error.permissionState = mapped.state;
          reject(error);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: timeoutMs,
        }
      );
    });
  }
}

export class NativeBackgroundLocationProvider implements LocationProvider {
  public readonly mode = 'native-background' as const;
  private watcherId: string | null = null;
  private fallbackWeb = new WebLocationProvider();

  public static isAvailable(): boolean {
    try {
      return Boolean(Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackgroundGeolocation'));
    } catch {
      return false;
    }
  }

  public async start(callbacks: LocationCallbacks, options: LocationWatchOptions = {}): Promise<void> {
    await this.stop();
    if (!NativeBackgroundLocationProvider.isAvailable()) {
      throw new Error('Plugin BackgroundGeolocation não registrado neste APK');
    }

    const id = await BackgroundGeolocationPlugin.addWatcher(
      {
        backgroundTitle: 'Car Control',
        backgroundMessage: 'Car Control: contando km',
        requestPermissions: true,
        stale: false,
        distanceFilter: options.distanceFilterM ?? 5,
      },
      (position, error) => {
        if (error) {
          if (error.code === 'NOT_AUTHORIZED') {
            callbacks.onStatusError('denied', formatDeniedLocationMessage());
          } else {
            callbacks.onStatusError('unavailable', error.message || 'Falha no GPS nativo em segundo plano');
          }
          return;
        }
        if (position) {
          callbacks.onPoint({
            lat: position.latitude,
            lon: position.longitude,
            accuracy: typeof position.accuracy === 'number' ? position.accuracy : 999,
            speed: typeof position.speed === 'number' && Number.isFinite(position.speed) ? position.speed : null,
            timestamp: typeof position.time === 'number' && position.time > 0 ? position.time : Date.now(),
          });
        }
      }
    );

    this.watcherId = id;
  }

  public async stop(): Promise<void> {
    if (this.watcherId) {
      const id = this.watcherId;
      this.watcherId = null;
      try {
        await BackgroundGeolocationPlugin.removeWatcher({ id });
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  public getSingleFix(timeoutMs = 12000): Promise<GpsPoint> {
    return this.fallbackWeb.getSingleFix(timeoutMs);
  }
}

export function createPreferredLocationProvider(): LocationProvider {
  if (NativeBackgroundLocationProvider.isAvailable()) {
    return new NativeBackgroundLocationProvider();
  }
  return new WebLocationProvider();
}
