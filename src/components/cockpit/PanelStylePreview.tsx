import React from 'react';
import { PanelStyleType, StealthAccentType } from '../../types';

interface PanelStylePreviewProps {
  styleId: PanelStyleType;
  stealthAccent?: StealthAccentType;
}

export const PanelStylePreview: React.FC<PanelStylePreviewProps> = ({
  styleId,
  stealthAccent = 'phosphor',
}) => {
  if (styleId === 'rally') {
    return (
      <div
        aria-hidden="true"
        className="w-full h-[72px] rounded-[10px] border border-[#525b68] bg-[#101216] px-2.5 py-2 flex items-center justify-between space-x-2 relative overflow-hidden"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-gray-400 absolute top-1 left-1" />
        <span className="w-1.5 h-1.5 rounded-full bg-gray-400 absolute top-1 right-1" />
        <span className="w-1.5 h-1.5 rounded-full bg-gray-400 absolute bottom-1 left-1" />
        <span className="w-1.5 h-1.5 rounded-full bg-gray-400 absolute bottom-1 right-1" />

        <svg width="46" height="46" viewBox="0 0 46 46" className="shrink-0">
          <circle cx="23" cy="23" r="20" fill="#090b0e" stroke="#6b7280" strokeWidth="2.5" />
          <path d="M 10 33 A 15 15 0 0 1 12 14" fill="none" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="23" cy="23" r="10" fill="#101216" />
          <polygon points="21.5,12 24.5,12 23,5" fill="#f97316" transform="rotate(42 23 23)" />
        </svg>

        <div className="flex-1 min-w-0 flex flex-col space-y-1.5">
          <div className="flex items-center space-x-0.5">
            {['2', '3', '1'].map((d, i) => (
              <span
                key={i}
                className="px-1 py-0.5 rounded-[3px] bg-gray-200 text-black font-condensed-numbers text-[14px] font-black leading-none"
              >
                {d}
              </span>
            ))}
          </div>
          <div className="h-2 w-full rounded-sm bg-[#1f242c] overflow-hidden">
            <div className="h-full w-3/4 bg-[#f97316]" />
          </div>
        </div>
      </div>
    );
  }

  if (styleId === 'scandi') {
    return (
      <div
        aria-hidden="true"
        className="w-full h-[72px] rounded-2xl border border-slate-200/15 bg-[#19212f] px-3 py-2 flex items-center justify-between space-x-2.5 overflow-hidden"
      >
        <svg width="44" height="44" viewBox="0 0 44 44" className="shrink-0">
          <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(226,232,240,0.14)" strokeWidth="2.5" />
          <circle
            cx="22"
            cy="22"
            r="18"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.5"
            strokeDasharray="113"
            strokeDashoffset="32"
            strokeLinecap="round"
            transform="rotate(-90 22 22)"
          />
          <circle cx="22" cy="22" r="12" fill="none" stroke="rgba(134,199,167,0.75)" strokeWidth="1.5" strokeDasharray="2 3" />
        </svg>

        <div className="flex-1 min-w-0 flex flex-col space-y-1.5">
          <div className="text-[14px] font-light text-slate-100 leading-none tracking-tight">
            231.000
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-700/60 overflow-hidden">
            <div className="h-full w-3/4 bg-sky-400" />
          </div>
        </div>
      </div>
    );
  }

  if (styleId === 'stealth') {
    const accentColor =
      stealthAccent === 'amber'
        ? '#d97706'
        : stealthAccent === 'crimson'
        ? '#dc2626'
        : '#14b8a6';
    const textColor =
      stealthAccent === 'amber'
        ? '#fbbf24'
        : stealthAccent === 'crimson'
        ? '#fca5a5'
        : '#4ade80';

    return (
      <div
        aria-hidden="true"
        className="w-full h-[72px] rounded-xl border px-2.5 py-2 flex items-center justify-between space-x-2 overflow-hidden"
        style={{
          backgroundColor: '#040a08',
          borderColor: accentColor,
          backgroundImage:
            'linear-gradient(to right, rgba(20,184,166,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(20,184,166,0.08) 1px, transparent 1px)',
          backgroundSize: '12px 12px',
        }}
      >
        <svg width="46" height="46" viewBox="0 0 46 46" className="shrink-0">
          <line x1="23" y1="1" x2="23" y2="6" stroke={accentColor} strokeWidth="1.5" />
          <line x1="23" y1="40" x2="23" y2="45" stroke={accentColor} strokeWidth="1.5" />
          <line x1="1" y1="23" x2="6" y2="23" stroke={accentColor} strokeWidth="1.5" />
          <line x1="40" y1="23" x2="45" y2="23" stroke={accentColor} strokeWidth="1.5" />
          <circle cx="23" cy="23" r="15" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="5" />
          <circle
            cx="23"
            cy="23"
            r="15"
            fill="none"
            stroke={accentColor}
            strokeWidth="5"
            strokeDasharray="94"
            strokeDashoffset="28"
            transform="rotate(-90 23 23)"
          />
        </svg>

        <div className="flex-1 min-w-0 flex flex-col space-y-1.5">
          <div
            className="font-mono-numbers text-[14px] font-bold leading-none truncate"
            style={{ color: textColor }}
          >
            [231.000]
          </div>
          <div className="flex items-center">
            {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
              <span
                key={i}
                className="flex-1 h-2 rounded-[1px]"
                style={{
                  marginLeft: i === 0 ? '0px' : '1.5px',
                  backgroundColor:
                    i < 6
                      ? i >= 4 && stealthAccent === 'phosphor'
                        ? '#f59e0b'
                        : textColor
                      : 'rgba(255,255,255,0.12)',
                }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Padrão
  return (
    <div
      aria-hidden="true"
      className="w-full h-[72px] rounded-2xl border border-white/15 bg-[#0e1422] px-3 py-2 flex items-center justify-between space-x-2.5 overflow-hidden"
    >
      <svg width="44" height="44" viewBox="0 0 44 44" className="shrink-0">
        <circle cx="22" cy="22" r="16" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="5" />
        <circle
          cx="22"
          cy="22"
          r="16"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="5"
          strokeDasharray="100"
          strokeDashoffset="30"
          strokeLinecap="round"
          transform="rotate(-90 22 22)"
        />
      </svg>

      <div className="flex-1 min-w-0 flex flex-col space-y-1.5">
        <div className="px-1.5 py-0.5 rounded bg-black/70 border border-white/15 font-mono-numbers text-[14px] font-black text-[var(--accent-text)] leading-tight">
          231.000
        </div>
        <div className="h-2 w-full rounded-full bg-black/50 overflow-hidden">
          <div className="h-full w-3/4 bg-[var(--accent)]" />
        </div>
      </div>
    </div>
  );
};
