import React from 'react';
import { Gauge, Wrench, Car, Sliders, LucideIcon } from 'lucide-react';
import { PanelStyleType, TabType } from '../types';
import type { ClockSnapshot } from '../utils/clockSync';
import { resolvePublicAssetPath } from '../utils/diagnostics';

import { formatShortDate } from '../utils/calculations';

interface NavigationProps {
  currentTab: TabType;
  onSelectTab: (tab: TabType) => void;
  alertCount: number;
  clockSnapshot?: ClockSnapshot;
  panelStyle?: PanelStyleType;
}

export const Navigation: React.FC<NavigationProps> = ({
  currentTab,
  onSelectTab,
  alertCount,
  clockSnapshot,
  panelStyle = 'default',
}) => {
  const navItems: { id: TabType; label: string; icon: LucideIcon }[] = [
    { id: 'home', label: 'Início', icon: Gauge },
    { id: 'parts', label: 'Peças', icon: Wrench },
    { id: 'vehicle', label: 'Veículo', icon: Car },
    { id: 'settings', label: 'Ajustes', icon: Sliders },
  ];

  const isRally = panelStyle === 'rally';

  return (
    <>
      {/* MULTIMÍDIA HORIZONTAL: 4 botões ~112px de largura distribuídos em toda a altura */}
      <aside
        aria-label="Menu principal multimídia"
        className="cockpit-sidebar cockpit-nav-bg fixed top-0 left-0 bottom-0 border-r z-30 select-none flex-col items-stretch shadow-2xl overflow-y-auto"
      >
        <nav className="flex flex-col space-y-1.5 w-full h-full items-center">
          {navItems.map((item, idx) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            const hasDivider = isRally && idx < navItems.length - 1;
            return (
              <div
                key={item.id}
                className={`w-[112px] flex-1 min-h-[48px] flex flex-col ${
                  hasDivider ? 'cockpit-nav-divider' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`cockpit-nav-btn relative w-full flex-1 min-h-[48px] px-2 py-1.5 flex flex-col items-center justify-center space-y-1 transition-all active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--accent)] ${
                    isActive ? 'cockpit-nav-active font-black' : 'cockpit-nav-idle'
                  }`}
                >
                  <div className="relative flex items-center justify-center">
                    <Icon size={26} strokeWidth={isActive ? 2.8 : 2.2} />
                    {item.id === 'parts' && alertCount > 0 && !isActive && (
                      <span
                        aria-label={`${alertCount} alertas`}
                        className="absolute -top-2 -right-3.5 min-w-[22px] h-[22px] px-1 rounded-full bg-red-600 text-white text-[14px] leading-none font-mono-numbers font-black flex items-center justify-center border-2 border-white/80"
                      >
                        {alertCount}
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[14px] sm:text-[15px] tracking-tight leading-none ${
                      isActive ? 'font-black' : 'font-bold'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              </div>
            );
          })}

          {clockSnapshot && (
            <div
              title={
                clockSnapshot.areDateAlertsPaused || clockSnapshot.isSystemClockReset
                  ? 'Relógio do aparelho desajustado: alertas por data pausados'
                  : clockSnapshot.source === 'gps-fallback'
                  ? 'Hora sincronizada via GPS'
                  : `Hora Android (${clockSnapshot.timeZone})`
              }
              className="w-[112px] shrink-0 px-1.5 py-1 cockpit-subcard text-center flex flex-col items-center justify-center leading-tight"
            >
              <div className="flex items-center space-x-1 font-mono-numbers text-[14px] font-black cockpit-text-primary">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    clockSnapshot.isSystemClockReset ? 'bg-amber-400' : 'bg-emerald-500'
                  }`}
                />
                <span>{clockSnapshot.timeText}</span>
              </div>
              <span className="font-mono-numbers text-[14px] font-bold cockpit-text-muted mt-0.5">
                {clockSnapshot.todayIso ? formatShortDate(clockSnapshot.todayIso) : clockSnapshot.dateText}
              </span>
            </div>
          )}

          <div className="w-[112px] shrink-0 flex items-center justify-center pt-0.5">
            <img
              src={resolvePublicAssetPath('assets/logo-3facil.png')}
              alt="3FACIL"
              title="3facil.com"
              className="w-full h-auto block"
            />
          </div>
        </nav>
      </aside>

      {/* CELULAR EM PÉ (PORTRAIT): Barra Inferior horizontal */}
      <nav
        aria-label="Menu inferior multimídia"
        className="cockpit-bottom-nav cockpit-nav-bg fixed bottom-0 left-0 right-0 z-40 border-t shadow-[0_-8px_30px_rgba(0,0,0,0.45)]"
      >
        <div className="cockpit-grid-4 max-w-xl mx-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={`cockpit-nav-btn min-h-[64px] py-2 px-1 flex flex-col items-center justify-center space-y-1 transition-all active:scale-95 focus-visible:outline-3 focus-visible:outline-[var(--accent)] ${
                  isActive ? 'cockpit-nav-active font-black' : 'cockpit-nav-idle'
                }`}
              >
                <div className="relative">
                  <Icon size={26} strokeWidth={isActive ? 2.8 : 2.2} />
                  {item.id === 'parts' && alertCount > 0 && !isActive && (
                    <span className="absolute -top-2 -right-3 min-w-[20px] h-[20px] px-1 rounded-full bg-red-600 text-white text-[14px] leading-none font-mono-numbers font-black flex items-center justify-center border border-white/80">
                      {alertCount}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[14px] leading-none ${
                    isActive ? 'font-black' : 'font-bold'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
