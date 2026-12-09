import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PanelStyleType, StealthAccentType } from '../../types';
import { formatDecimal } from '../../utils/calculations';

interface TankBarProps {
  panelStyle: PanelStyleType;
  fuelPercent: number;
  fuelLiters: number;
  tankCapacity: number;
  isFuelLow: boolean;
  stealthAccent?: StealthAccentType;
  interactive?: boolean;
  onSlidePreview?: (liters: number | null) => void;
  onSlideCommit?: (liters: number) => void;
}

export const TankBar: React.FC<TankBarProps> = ({
  panelStyle,
  fuelPercent,
  fuelLiters,
  tankCapacity,
  isFuelLow,
  stealthAccent = 'phosphor',
  interactive = true,
  onSlidePreview,
  onSlideCommit,
}) => {
  const pct = Math.max(0, Math.min(100, fuelPercent));
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const latestLitersRef = useRef<number>(fuelLiters);
  const activeTouchIdRef = useRef<number | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const canInteract = interactive && Boolean(onSlidePreview || onSlideCommit);
  const step = tankCapacity <= 10 ? 0.1 : 0.5;

  const snapLiters = useCallback(
    (rawLiters: number) => {
      const clamped = Math.min(tankCapacity, Math.max(0, rawLiters));
      const snapped = Math.round(clamped / step) * step;
      return Math.min(tankCapacity, Math.max(0, Math.round(snapped * 10) / 10));
    },
    [step, tankCapacity]
  );

  const computeLitersFromClientX = useCallback(
    (clientX: number): number | null => {
      const el = trackRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return snapLiters(ratio * tankCapacity);
    },
    [snapLiters, tankCapacity]
  );

  const finishDrag = useCallback(
    (commit: boolean) => {
      if (cleanupListenersRef.current) {
        cleanupListenersRef.current();
        cleanupListenersRef.current = null;
      }
      activeTouchIdRef.current = null;
      setIsDragging(false);
      onSlidePreview?.(null);
      if (commit) {
        onSlideCommit?.(latestLitersRef.current);
      }
    },
    [onSlideCommit, onSlidePreview]
  );

  useEffect(() => {
    return () => {
      if (cleanupListenersRef.current) {
        cleanupListenersRef.current();
        cleanupListenersRef.current = null;
      }
    };
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!canInteract || e.button !== 0) return;
    e.preventDefault();
    const nextLiters = computeLitersFromClientX(e.clientX);
    if (nextLiters !== null) {
      latestLitersRef.current = nextLiters;
      onSlidePreview?.(nextLiters);
    } else {
      latestLitersRef.current = fuelLiters;
    }
    setIsDragging(true);

    const onMouseMove = (ev: MouseEvent) => {
      const val = computeLitersFromClientX(ev.clientX);
      if (val !== null) {
        latestLitersRef.current = val;
        onSlidePreview?.(val);
      }
    };
    const onMouseUp = () => {
      finishDrag(true);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    cleanupListenersRef.current = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canInteract || e.changedTouches.length === 0) return;
    const touch = e.changedTouches[0];
    activeTouchIdRef.current = touch.identifier;
    const nextLiters = computeLitersFromClientX(touch.clientX);
    if (nextLiters !== null) {
      latestLitersRef.current = nextLiters;
      onSlidePreview?.(nextLiters);
    } else {
      latestLitersRef.current = fuelLiters;
    }
    setIsDragging(true);

    const findTrackedTouch = (touches: TouchList): Touch | null => {
      const id = activeTouchIdRef.current;
      for (let i = 0; i < touches.length; i++) {
        if (touches[i].identifier === id) return touches[i];
      }
      return null;
    };

    const onTouchMove = (ev: TouchEvent) => {
      const tracked = findTrackedTouch(ev.touches) || findTrackedTouch(ev.changedTouches);
      if (!tracked) return;
      if (ev.cancelable) ev.preventDefault();
      const val = computeLitersFromClientX(tracked.clientX);
      if (val !== null) {
        latestLitersRef.current = val;
        onSlidePreview?.(val);
      }
    };
    const onTouchEnd = (ev: TouchEvent) => {
      const tracked = findTrackedTouch(ev.changedTouches);
      if (!tracked && ev.touches.length > 0) return;
      finishDrag(true);
    };
    const onTouchCancel = () => {
      finishDrag(false);
    };

    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchCancel);
    cleanupListenersRef.current = () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canInteract) return;
    let target: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      target = snapLiters(fuelLiters + step);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      target = snapLiters(fuelLiters - step);
    } else if (e.key === 'PageUp') {
      target = snapLiters(fuelLiters + Math.max(step, 5));
    } else if (e.key === 'PageDown') {
      target = snapLiters(fuelLiters - Math.max(step, 5));
    } else if (e.key === 'Home') {
      target = 0;
    } else if (e.key === 'End') {
      target = tankCapacity;
    }
    if (target !== null) {
      e.preventDefault();
      onSlideCommit?.(target);
    }
  };

  const getKnobClass = () => {
    if (panelStyle === 'rally') {
      return isFuelLow
        ? 'bg-red-500 border-2 border-neutral-950 rounded-[4px]'
        : 'bg-orange-400 border-2 border-neutral-950 rounded-[4px]';
    }
    if (panelStyle === 'scandi') {
      return isFuelLow
        ? 'bg-slate-100 border-2 border-red-500 rounded-full'
        : 'bg-slate-100 border-2 border-[var(--accent)] rounded-full';
    }
    if (panelStyle === 'stealth') {
      const accentBorder =
        isFuelLow || stealthAccent === 'crimson'
          ? 'border-red-400'
          : stealthAccent === 'amber'
          ? 'border-amber-300'
          : 'border-teal-300';
      return `bg-neutral-950 border-2 ${accentBorder} rounded-[3px]`;
    }
    return isFuelLow
      ? 'bg-white border-2 border-red-500 rounded-md shadow-md'
      : 'bg-white border-2 border-[var(--accent)] rounded-md shadow-md';
  };

  const renderKnob = () => {
    if (!canInteract) return null;
    return (
      <div
        role="slider"
        tabIndex={0}
        aria-label="Nível do tanque de combustível"
        aria-valuemin={0}
        aria-valuemax={tankCapacity}
        aria-valuenow={Math.round(fuelLiters * 10) / 10}
        aria-valuetext={`${formatDecimal(fuelLiters)} de ${tankCapacity} litros (${Math.round(pct)}%)`}
        onKeyDown={handleKeyDown}
        data-tank-knob="true"
        className={`cockpit-tank-knob absolute top-1/2 z-10 w-3.5 h-6 flex items-center justify-center cursor-grab active:cursor-grabbing focus:outline-none focus-visible:outline-3 focus-visible:outline-[var(--accent)] ${
          isDragging ? 'scale-110' : 'cockpit-gauge-transition'
        } ${getKnobClass()}`}
        style={{
          left: `${pct}%`,
          transform: `translate(-${pct}%, -50%)`,
        }}
      >
        <span
          aria-hidden="true"
          className={`w-[2px] h-3 rounded-full ${
            panelStyle === 'stealth'
              ? 'bg-current opacity-80'
              : panelStyle === 'rally'
              ? 'bg-neutral-950/70'
              : 'bg-slate-900/45'
          }`}
        />
      </div>
    );
  };

  const trackWrapperProps = canInteract
    ? {
        onMouseDown: handleMouseDown,
        onTouchStart: handleTouchStart,
        style: { touchAction: 'none' as const },
        className: 'relative flex-1 py-2 -my-1.5 cursor-pointer select-none min-w-0',
      }
    : {
        className: 'relative flex-1 min-w-0',
      };

  const transitionClass = isDragging ? '' : 'cockpit-gauge-transition';

  if (panelStyle === 'rally') {
    return (
      <div className="flex flex-col space-y-1.5 shrink-0 min-w-0">
        <div className="flex items-center space-x-2 min-w-0">
          <span className="text-[14px] font-black font-mono-numbers text-orange-400 shrink-0">
            E
          </span>
          <div ref={trackRef} {...trackWrapperProps}>
            <div className="cockpit-subcard relative w-full h-3.5 rounded-md overflow-hidden p-0.5 min-w-0">
              <div
                className={`h-full rounded-sm ${transitionClass}`}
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
            {renderKnob()}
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
        <div ref={trackRef} {...trackWrapperProps}>
          <div className="cockpit-subcard relative w-full h-2.5 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full ${transitionClass}`}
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
          {renderKnob()}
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
      return idx >= 12 ? '#f59e0b' : '#22c55e';
    };

    return (
      <div className="flex flex-col space-y-1.5 shrink-0 min-w-0">
        <div ref={trackRef} {...trackWrapperProps}>
          <div className="cockpit-subcard w-full h-3.5 rounded-md p-0.5 flex items-stretch">
            {Array.from({ length: totalSegments }).map((_, idx) => {
              const active = idx < filledCount;
              return (
                <span
                  key={idx}
                  className={`flex-1 h-full rounded-[2px] ${transitionClass}`}
                  style={{
                    marginLeft: idx === 0 ? '0px' : '2px',
                    backgroundColor: getSegmentColor(idx, active),
                  }}
                />
              );
            })}
          </div>
          {renderKnob()}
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
    <div className="flex flex-col space-y-1.5 shrink-0 min-w-0">
      <div ref={trackRef} {...trackWrapperProps}>
        <div className="cockpit-subcard relative w-full h-3 rounded-full overflow-hidden p-0.5">
          <div
            className={`h-full rounded-full ${transitionClass} ${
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
        {renderKnob()}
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
