import { BgStyleType, PanelStyleType, StealthAccentType, ThemeType } from '../types';
import { isNativeCapacitorPlatform } from '../db/sqlite';

interface StatusBarSpec {
  color: string;
  isLightBackground: boolean;
}

export function getStatusBarSpec(
  bgStyle: BgStyleType,
  _theme?: ThemeType,
  panelStyle: PanelStyleType = 'default',
  stealthAccent: StealthAccentType = 'phosphor'
): StatusBarSpec {
  if (panelStyle === 'rally') {
    return { color: '#0c0d10', isLightBackground: false };
  }
  if (panelStyle === 'scandi') {
    return { color: '#141a24', isLightBackground: false };
  }
  if (panelStyle === 'stealth') {
    if (stealthAccent === 'amber') {
      return { color: '#070604', isLightBackground: false };
    }
    if (stealthAccent === 'crimson') {
      return { color: '#080404', isLightBackground: false };
    }
    return { color: '#030806', isLightBackground: false };
  }

  switch (bgStyle) {
    case 'white':
      return { color: '#e8edf4', isLightBackground: true };
    case 'gray':
      return { color: '#1f252e', isLightBackground: false };
    case 'oled':
      return { color: '#000000', isLightBackground: false };
    case 'gradient':
    default:
      return { color: '#080c15', isLightBackground: false };
  }
}

export async function syncStatusBarTheme(
  theme: ThemeType,
  bgStyle: BgStyleType,
  panelStyle: PanelStyleType = 'default',
  stealthAccent: StealthAccentType = 'phosphor'
): Promise<void> {
  const spec = getStatusBarSpec(bgStyle, theme, panelStyle, stealthAccent);

  if (typeof document !== 'undefined') {
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', spec.color);
    }
  }

  if (!isNativeCapacitorPlatform()) {
    return;
  }

  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
    await StatusBar.setBackgroundColor({ color: spec.color }).catch(() => {});
    await StatusBar.setStyle({
      style: spec.isLightBackground ? Style.Light : Style.Dark,
    }).catch(() => {});
  } catch {
    // Some custom Android head unit ROMs do not implement all StatusBar methods
  }
}
