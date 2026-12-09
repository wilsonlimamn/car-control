import { BgStyleType, PanelStyleType, StealthAccentType, ThemeType } from '../types';

export const LS_PANEL_STYLE_CACHE_KEY = 'car_control_panel_style_cache_v1';

export interface PanelStyleCachePayload {
  panelStyle: PanelStyleType;
  stealthAccent: StealthAccentType;
  autoStealthNight: boolean;
  autoStealthStartHour: number;
  autoStealthEndHour: number;
  theme: ThemeType;
  bgStyle: BgStyleType;
}

export function normalizePanelStyle(raw: unknown): PanelStyleType {
  if (raw === 'rally' || raw === 'scandi' || raw === 'stealth' || raw === 'default') {
    return raw;
  }
  return 'default';
}

export function normalizeStealthAccent(raw: unknown): StealthAccentType {
  if (raw === 'phosphor' || raw === 'amber' || raw === 'crimson') {
    return raw;
  }
  return 'phosphor';
}

export function clampHour(raw: unknown, fallback: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  if (rounded < 0) return 0;
  if (rounded > 23) return 23;
  return rounded;
}

export function isWithinNightWindow(hour: number, startHour: number, endHour: number): boolean {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const start = clampHour(startHour, 18);
  const end = clampHour(endHour, 6);
  if (start === end) return false;
  if (start > end) {
    // Overnight window, e.g. 18h -> 6h
    return h >= start || h < end;
  }
  // Same-day window, e.g. 20h -> 23h
  return h >= start && h < end;
}

export function resolveEffectivePanelStyle(
  panelStyle: PanelStyleType,
  autoStealthNight: boolean,
  startHour: number,
  endHour: number,
  nowMs?: number
): PanelStyleType {
  const base = normalizePanelStyle(panelStyle);
  if (!autoStealthNight) return base;
  const dt = typeof nowMs === 'number' && Number.isFinite(nowMs) ? new Date(nowMs) : new Date();
  if (Number.isNaN(dt.getTime())) return base;
  return isWithinNightWindow(dt.getHours(), startHour, endHour) ? 'stealth' : base;
}

export function readPanelStyleBootCache(): PanelStyleCachePayload | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LS_PANEL_STYLE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PanelStyleCachePayload>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      panelStyle: normalizePanelStyle(parsed.panelStyle),
      stealthAccent: normalizeStealthAccent(parsed.stealthAccent),
      autoStealthNight: Boolean(parsed.autoStealthNight),
      autoStealthStartHour: clampHour(parsed.autoStealthStartHour, 18),
      autoStealthEndHour: clampHour(parsed.autoStealthEndHour, 6),
      theme: (parsed.theme || 'amber') as ThemeType,
      bgStyle: (parsed.bgStyle || 'gradient') as BgStyleType,
    };
  } catch {
    return null;
  }
}

export function syncPanelStyleBootCache(payload: PanelStyleCachePayload): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_PANEL_STYLE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function applyPanelStyleAttributesToDocument(params: {
  effectivePanelStyle: PanelStyleType;
  stealthAccent: StealthAccentType;
  theme: ThemeType;
  bgStyle: BgStyleType;
}): void {
  if (typeof document === 'undefined') return;
  const targets = [document.documentElement, document.body].filter(Boolean) as HTMLElement[];
  for (const el of targets) {
    el.setAttribute('data-panel-style', params.effectivePanelStyle);
    el.setAttribute('data-stealth-accent', params.stealthAccent);
    el.setAttribute('data-color-theme', params.theme);
    el.setAttribute('data-bg-style', params.bgStyle);
  }
}
