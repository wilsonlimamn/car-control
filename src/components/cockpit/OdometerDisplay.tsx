import React from 'react';
import { PanelStyleType } from '../../types';
import { formatNumber } from '../../utils/calculations';

interface OdometerDisplayProps {
  panelStyle: PanelStyleType;
  km: number;
  children?: React.ReactNode;
}

export const OdometerDisplay: React.FC<OdometerDisplayProps> = ({
  panelStyle,
  km,
  children,
}) => {
  const formatted = formatNumber(km);

  if (panelStyle === 'rally') {
    const chars = formatted.split('');
    return (
      <div className="cockpit-display cockpit-display-odo flex-1 min-h-0 px-2.5 py-1 text-center flex flex-col items-center justify-center overflow-hidden min-w-0">
        <div
          aria-label={`${formatted} quilômetros`}
          className="flex items-center justify-center font-condensed-numbers cockpit-odo-num leading-none font-extrabold tracking-tight whitespace-nowrap"
        >
          {chars.map((ch, idx) =>
            ch === '.' || ch === ',' ? (
              <span
                key={`sep-${idx}`}
                className="mx-0.5 text-slate-300 font-black select-none"
                aria-hidden="true"
              >
                {ch}
              </span>
            ) : (
              <span
                key={`dig-${idx}`}
                className="cockpit-rally-odo-tile mx-[1.5px]"
              >
                <span>{ch}</span>
                <span className="cockpit-rally-odo-split" aria-hidden="true" />
              </span>
            )
          )}
          <span className="cockpit-odo-unit text-slate-300 font-bold ml-1.5 font-sans">
            km
          </span>
        </div>
        {children}
      </div>
    );
  }

  if (panelStyle === 'scandi') {
    return (
      <div className="cockpit-display-odo flex-1 min-h-0 px-2 py-1 text-center flex flex-col items-center justify-center overflow-hidden min-w-0">
        <div className="font-sans cockpit-odo-num leading-none font-light text-[var(--text-primary)] tracking-tight whitespace-nowrap tabular-nums">
          {formatted}
          <span className="cockpit-odo-unit cockpit-text-muted font-normal ml-1.5">
            km
          </span>
        </div>
        {children}
      </div>
    );
  }

  if (panelStyle === 'stealth') {
    return (
      <div className="cockpit-display cockpit-display-odo flex-1 min-h-0 px-2.5 py-1 text-center flex flex-col items-center justify-center overflow-hidden min-w-0">
        <div className="flex items-baseline justify-center whitespace-nowrap">
          <span
            aria-hidden="true"
            className="cockpit-odo-num font-mono-numbers font-normal text-[var(--accent-text)] opacity-60 mr-1.5 select-none"
          >
            [
          </span>
          <span className="font-mono-numbers cockpit-odo-num leading-none font-bold text-[var(--accent-text)] tracking-tight">
            {formatted}
          </span>
          <span className="cockpit-odo-unit cockpit-text-secondary font-bold ml-1.5">
            km
          </span>
          <span
            aria-hidden="true"
            className="cockpit-odo-num font-mono-numbers font-normal text-[var(--accent-text)] opacity-60 ml-1.5 select-none"
          >
            ]
          </span>
        </div>
        {children}
      </div>
    );
  }

  // Default
  return (
    <div className="cockpit-display cockpit-display-odo flex-1 min-h-0 px-3 py-1 text-center flex flex-col items-center justify-center shadow-inner overflow-hidden min-w-0">
      <div className="font-mono-numbers cockpit-odo-num leading-none font-black text-[var(--accent-text)] tracking-tight whitespace-nowrap">
        {formatted}
        <span className="cockpit-odo-unit cockpit-text-muted font-bold ml-1.5">km</span>
      </div>
      {children}
    </div>
  );
};
