import React from 'react';
import { PanelStyleType, StealthAccentType } from '../../types';
import { formatDecimal } from '../../utils/calculations';

interface TankBarProps {
  panelStyle: PanelStyleType;
  fuelPercent: number;
  fuelLiters: number;
  tankCapacity: number;
  isFuelLow: boolean;
  stealthAccent?: StealthAccentType;
}

export const TankBar: React.FC<TankBarProps> = ({
  panelStyle,
  fuelPercent,
  fuelLiters,
  tankCapacity,
  isFuelLow,
  stealthAccent = 'phosphor',
}) => {
  const pct = Math.max(0, Math.min(100, fuelPercent));

  if (panelStyle === 'rally') {
    return (
      <div className="flex flex-col space-y-1 shrink-0 min-w-0">
        <div className="flex items-center space-x-2 min-w-0">
          <span className="text-[14px] font-black font-mono-numbers text-orange-400 shrink-0">
            E
          </span>
          <div className="cockpit-subcard relative flex-1 h-3.5 rounded-md overflow-hidden p-0.5 min-w-0">
            <div
              className="h-full rounded-sm cockpit-gauge-transition"
              style={{
                width: `${pct}%`,
                backgroundColor: isFuelLow ? '#ef4444' : '#f97316',
              }}
            />
            <span
              aria-hidden="true"
              className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-[20%] w-[2px]"
            />
            <span
              aria-hidden="true"
              className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-1/2 w-[2px]"
            />
            <span
              aria-hidden="true"
              className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-[75%] w-[1px]"
            />
          </div>
          <span className="text-[14px] font-black font-mono-numbers cockpit-text-secondary shrink-0">
            F
          </span>
        </div>
        <div className="flex justify-between items-center space-x-2 text-[14px] font-black cockpit-text-secondary tracking-wide px-0.5 leading-none min-w-0">
          <span className={`shrink-0 ${isFuelLow ? 'cockpit-status-exp uppercase' : 'uppercase'}`}>
            Reserva
          </span>
          <span className="font-mono-numbers cockpit-text-primary truncate min-w-0 text-center">
            ½ · {formatDecimal(fuelLiters)}/{tankCapacity} L ({Math.round(pct)}%)
          </span>
          <span className="uppercase shrink-0">Cheio</span>
        </div>
      </div>
    );
  }

  if (panelStyle === 'scandi') {
    return (
      <div className="flex flex-col space-y-1.5 shrink-0 min-w-0">
        <div className="cockpit-subcard relative w-full h-2 rounded-full overflow-hidden">
          <div
            className="h-full rounded-full cockpit-gauge-transition"
            style={{
              width: `${pct}%`,
              backgroundColor: isFuelLow ? '#ef4444' : 'var(--accent)',
            }}
          />
          <span
            aria-hidden="true"
            className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-[20%] w-[1px]"
          />
          <span
            aria-hidden="true"
            className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-1/2 w-[1px]"
          />
        </div>
        <div className="flex justify-between items-center space-x-2 text-[14px] font-semibold cockpit-text-secondary tracking-wide px-0.5 leading-none min-w-0">
          <span className={`shrink-0 ${isFuelLow ? 'cockpit-status-exp uppercase' : 'uppercase'}`}>
            Reserva
          </span>
          <span className="font-mono-numbers cockpit-text-primary truncate min-w-0 text-center">
            ½ · {formatDecimal(fuelLiters)}/{tankCapacity} L ({Math.round(pct)}%)
          </span>
          <span className="uppercase shrink-0">Cheio</span>
        </div>
      </div>
    );
  }

  if (panelStyle === 'stealth') {
    const totalSegments = 16;
    const filledCount = Math.round((pct / 100) * totalSegments);
    const getSegmentColor = (idx: number, active: boolean) => {
      if (!active) return 'rgba(255, 255, 255, 0.08)';
      if (isFuelLow || idx < 3) return '#dc2626';
      if (stealthAccent === 'crimson') {
        return idx >= 12 ? '#f87171' : '#b91c1c';
      }
      if (stealthAccent === 'amber') {
        return idx >= 12 ? '#fbbf24' : '#d97706';
      }
      // Phosphor: verde para âmbar conforme sobe, mantendo contraste noturno
      return idx >= 12 ? '#f59e0b' : '#22c55e';
    };

    return (
      <div className="flex flex-col space-y-1 shrink-0 min-w-0">
        <div className="cockpit-subcard w-full h-3.5 rounded-md p-0.5 flex items-stretch">
          {Array.from({ length: totalSegments }).map((_, idx) => {
            const active = idx < filledCount;
            return (
              <span
                key={idx}
                className="flex-1 h-full rounded-[2px] cockpit-gauge-transition"
                style={{
                  marginLeft: idx === 0 ? '0px' : '2px',
                  backgroundColor: getSegmentColor(idx, active),
                }}
              />
            );
          })}
        </div>
        <div className="flex justify-between items-center space-x-2 text-[14px] font-bold cockpit-text-secondary tracking-wide px-0.5 leading-none min-w-0">
          <span className={`shrink-0 ${isFuelLow ? 'cockpit-status-exp uppercase' : 'uppercase'}`}>
            Reserva
          </span>
          <span className="font-mono-numbers cockpit-text-primary truncate min-w-0 text-center">
            ½ · {formatDecimal(fuelLiters)}/{tankCapacity} L ({Math.round(pct)}%)
          </span>
          <span className="uppercase shrink-0">Cheio</span>
        </div>
      </div>
    );
  }

  // Default
  return (
    <div className="flex flex-col space-y-1 shrink-0 min-w-0">
      <div className="cockpit-subcard relative w-full h-3 rounded-full overflow-hidden p-0.5">
        <div
          className={`h-full rounded-full cockpit-gauge-transition ${
            isFuelLow
              ? 'bg-gradient-to-r from-red-600 to-red-500 shadow-[0_0_12px_rgba(239,68,68,0.6)]'
              : 'bg-[var(--accent)] shadow-[0_0_12px_var(--accent-glow)]'
          }`}
          style={{ width: `${pct}%` }}
        />
        <span
          aria-hidden="true"
          className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-[20%] w-[2px]"
        />
        <span
          aria-hidden="true"
          className="cockpit-tank-tick pointer-events-none absolute top-0 bottom-0 left-1/2 w-[2px]"
        />
      </div>
      <div className="flex justify-between items-center space-x-2 text-[14px] font-black cockpit-text-secondary tracking-wide px-0.5 leading-none min-w-0">
        <span className={`shrink-0 ${isFuelLow ? 'cockpit-status-exp uppercase' : 'uppercase'}`}>
          Reserva
        </span>
        <span className="font-mono-numbers cockpit-text-primary truncate min-w-0 text-center">
          ½ · {formatDecimal(fuelLiters)}/{tankCapacity} L ({Math.round(pct)}%)
        </span>
        <span className="uppercase shrink-0">Cheio</span>
      </div>
    </div>
  );
};
