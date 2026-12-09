import React, { useId } from 'react';
import { PanelStyleType, StealthAccentType } from '../../types';

interface PanelGaugeProps {
  panelStyle: PanelStyleType;
  size: 'main' | 'mini';
  percent: number;
  status?: 'ok' | 'warning' | 'expired';
  isLow?: boolean;
  stealthAccent?: StealthAccentType;
  children: React.ReactNode;
}

function clampPercent(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

function buildSweepTicks(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number,
  count: number
): Array<{ x1: number; y1: number; x2: number; y2: number; major: boolean }> {
  const ticks: Array<{ x1: number; y1: number; x2: number; y2: number; major: boolean }> = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const deg = startDeg + t * (endDeg - startDeg);
    const rad = ((deg - 90) * Math.PI) / 180;
    const major = i % 2 === 0;
    const r0 = major ? innerR - 2 : innerR;
    ticks.push({
      x1: cx + Math.cos(rad) * r0,
      y1: cy + Math.sin(rad) * r0,
      x2: cx + Math.cos(rad) * outerR,
      y2: cy + Math.sin(rad) * outerR,
      major,
    });
  }
  return ticks;
}

function describeArc(
  cx: number,
  cy: number,
  radius: number,
  startAngleDeg: number,
  endAngleDeg: number
): string {
  const startRad = ((startAngleDeg - 90) * Math.PI) / 180;
  const endRad = ((endAngleDeg - 90) * Math.PI) / 180;
  const x1 = cx + radius * Math.cos(startRad);
  const y1 = cy + radius * Math.sin(startRad);
  const x2 = cx + radius * Math.cos(endRad);
  const y2 = cy + radius * Math.sin(endRad);
  const largeArcFlag = Math.abs(endAngleDeg - startAngleDeg) <= 180 ? '0' : '1';
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 ${largeArcFlag} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export const PanelGauge: React.FC<PanelGaugeProps> = ({
  panelStyle,
  size,
  percent,
  status = 'ok',
  isLow = false,
  stealthAccent = 'phosphor',
  children,
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const pct = clampPercent(percent);
  const isMain = size === 'main';

  const getStatusStroke = (style: PanelStyleType) => {
    if (style === 'scandi') {
      if (status === 'expired') return '#ef4444';
      if (status === 'warning') return '#f59e0b';
      return '#74a88c';
    }
    if (style === 'stealth') {
      if (status === 'expired') return '#ef4444';
      if (status === 'warning') return '#d97706';
      if (stealthAccent === 'amber') return '#eab308';
      if (stealthAccent === 'crimson') return '#dc2626';
      return '#22c55e';
    }
    if (status === 'expired') return '#dc2626';
    if (status === 'warning') return '#d97706';
    return '#10b981';
  };

  const getStealthMainColors = () => {
    if (isLow) {
      return {
        stroke: '#dc2626',
        track: 'rgba(220, 38, 38, 0.2)',
        reticle: 'rgba(248, 113, 113, 0.5)',
      };
    }
    if (stealthAccent === 'amber') {
      return {
        stroke: '#d97706',
        track: 'rgba(217, 119, 6, 0.16)',
        reticle: 'rgba(251, 191, 36, 0.45)',
      };
    }
    if (stealthAccent === 'crimson') {
      return {
        stroke: '#b91c1c',
        track: 'rgba(220, 38, 38, 0.18)',
        reticle: 'rgba(248, 113, 113, 0.45)',
      };
    }
    return {
      stroke: '#14b8a6',
      track: 'rgba(20, 184, 166, 0.16)',
      reticle: 'rgba(45, 212, 191, 0.48)',
    };
  };

  /* ============================================================ */
  /* RALLY CLÁSSICO (Mostrador analógico SVG + ponteiro externo)  */
  /* ============================================================ */
  if (panelStyle === 'rally') {
    const vb = isMain ? 200 : 110;
    const cx = vb / 2;
    const cy = vb / 2;
    const bezelR = isMain ? 93 : 51;
    const hubR = isMain ? 54 : 34;
    const tickInner = isMain ? 76 : 41;
    const tickOuter = isMain ? 85 : 47;
    const needleInner = isMain ? 56 : 35.5;
    const needleTip = isMain ? 86 : 47.5;
    const startDeg = -135;
    const endDeg = 135;
    const needleDeg = startDeg + (pct / 100) * (endDeg - startDeg);
    const ticks = buildSweepTicks(cx, cy, tickInner, tickOuter, startDeg, endDeg, isMain ? 16 : 12);

    // Zona de alerta laranja/vermelha na faixa de reserva / troca próxima (0%..25% = -135deg..-67.5deg)
    const alertZoneEndDeg = -67.5;
    const arcR = isMain ? 82 : 45;
    const baseArcPath = describeArc(cx, cy, arcR, startDeg, endDeg);
    const alertArcPath = describeArc(cx, cy, arcR, startDeg, alertZoneEndDeg);
    const activeArcPath =
      pct > 0.5 ? describeArc(cx, cy, arcR, startDeg, Math.min(endDeg, needleDeg)) : '';

    return (
      <div
        className={`relative flex items-center justify-center ${
          isMain ? 'cockpit-hud-ring-box' : 'cockpit-mini-ring-box my-auto shrink-0'
        }`}
      >
        <svg className="w-full h-full" viewBox={`0 0 ${vb} ${vb}`} aria-hidden="true">
          <defs>
            <linearGradient id={`rally-bezel-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#9ca3af" />
              <stop offset="45%" stopColor="#4b5563" />
              <stop offset="75%" stopColor="#d1d5db" />
              <stop offset="100%" stopColor="#374151" />
            </linearGradient>
            <radialGradient id={`rally-face-${uid}`} cx="50%" cy="45%" r="55%">
              <stop offset="0%" stopColor="#1b1f27" />
              <stop offset="100%" stopColor="#090b0e" />
            </radialGradient>
          </defs>

          {/* Fundo e aro metálico cinza */}
          <circle
            cx={cx}
            cy={cy}
            r={bezelR}
            fill={`url(#rally-face-${uid})`}
            stroke={`url(#rally-bezel-${uid})`}
            strokeWidth={isMain ? 7 : 4}
          />
          <circle
            cx={cx}
            cy={cy}
            r={bezelR - (isMain ? 4.5 : 2.5)}
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="1"
          />

          {/* Trilha de fundo da escala */}
          <path
            d={baseArcPath}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={isMain ? 5 : 3}
            strokeLinecap="round"
          />

          {/* Faixa de progresso laranja suave até o ponteiro */}
          {activeArcPath && (
            <path
              d={activeArcPath}
              fill="none"
              stroke={
                isLow || status === 'expired'
                  ? '#ef4444'
                  : status === 'warning'
                  ? '#fb923c'
                  : '#f97316'
              }
              strokeWidth={isMain ? 4.5 : 2.8}
              strokeLinecap="round"
              strokeOpacity="0.55"
            />
          )}

          {/* Faixa de alerta laranja/vermelha no fim da escala (reserva / vencimento) */}
          <path
            d={alertArcPath}
            fill="none"
            stroke="#ef4444"
            strokeWidth={isMain ? 6 : 3.6}
            strokeLinecap="round"
          />

          {/* Marcas de escala brancas */}
          {ticks.map((t, idx) => (
            <line
              key={idx}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={t.major ? '#f8fafc' : 'rgba(248,250,252,0.55)'}
              strokeWidth={t.major ? (isMain ? 2 : 1.4) : isMain ? 1 : 0.8}
              strokeLinecap="round"
            />
          ))}

          {/* Disco central escuro protegendo o texto — garante ZERO sobreposição com o ponteiro */}
          <circle
            cx={cx}
            cy={cy}
            r={hubR}
            fill="#0d1016"
            stroke="#374151"
            strokeWidth={isMain ? 1.5 : 1}
          />

          {/* Ponteiro laranja-avermelhado na banda externa apontando para o percentual */}
          <g
            transform={`rotate(${needleDeg.toFixed(1)} ${cx} ${cy})`}
            className="cockpit-gauge-transition"
          >
            <polygon
              points={`${(cx - (isMain ? 4 : 2.4)).toFixed(1)},${(cy - needleInner).toFixed(1)} ${(cx + (isMain ? 4 : 2.4)).toFixed(1)},${(cy - needleInner).toFixed(1)} ${cx.toFixed(1)},${(cy - needleTip).toFixed(1)}`}
              fill="#f97316"
              stroke="#fecaca"
              strokeWidth={isMain ? 0.8 : 0.5}
            />
          </g>
        </svg>

        <div
          className={`absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center text-center select-none pointer-events-none ${
            isMain ? 'px-7' : 'px-3'
          }`}
        >
          {children}
        </div>
      </div>
    );
  }

  /* ============================================================ */
  /* ESCANDINAVO CLEAN (Anel fino SVG + ticks discretos + degrade)*/
  /* ============================================================ */
  if (panelStyle === 'scandi') {
    const vb = isMain ? 200 : 110;
    const cx = vb / 2;
    const cy = vb / 2;
    const r = isMain ? 84 : 45;
    const strokeW = isMain ? 7 : 6;
    const circ = 2 * Math.PI * r;
    const offset = circ - (pct / 100) * circ;
    const ticks = buildSweepTicks(cx, cy, isMain ? 73 : 38, isMain ? 76.5 : 40.5, 0, 345, isMain ? 23 : 15);
    const strokeColor = isMain
      ? isLow
        ? '#ef4444'
        : `url(#scandi-grad-${uid})`
      : getStatusStroke('scandi');

    return (
      <div
        className={`relative flex items-center justify-center ${
          isMain ? 'cockpit-hud-ring-box' : 'cockpit-mini-ring-box my-auto shrink-0'
        }`}
      >
        <svg className="w-full h-full" viewBox={`0 0 ${vb} ${vb}`} aria-hidden="true">
          <defs>
            <linearGradient id={`scandi-grad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="100%" stopColor="var(--accent)" />
            </linearGradient>
          </defs>

          {ticks.map((t, idx) => (
            <line
              key={idx}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke="rgba(226, 232, 240, 0.22)"
              strokeWidth="1"
              strokeLinecap="round"
            />
          ))}

          <circle
            cx={cx}
            cy={cy}
            r={r}
            stroke="rgba(226, 232, 240, 0.12)"
            strokeWidth={strokeW}
            fill="none"
          />

          <circle
            cx={cx}
            cy={cy}
            r={r}
            transform={`rotate(-90 ${cx} ${cy})`}
            stroke={strokeColor}
            strokeWidth={strokeW}
            strokeDasharray={circ}
            strokeDashoffset={offset}
            strokeLinecap="round"
            fill="none"
            className="cockpit-gauge-transition"
          />
        </svg>

        <div
          className={`absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center text-center select-none pointer-events-none ${
            isMain ? 'px-5' : 'px-2.5'
          }`}
        >
          {children}
        </div>
      </div>
    );
  }

  /* ============================================================ */
  /* STEALTH NOTURNO (Mira/cruz tática + anel grosso baixa luz)   */
  /* ============================================================ */
  if (panelStyle === 'stealth') {
    const vb = isMain ? 200 : 110;
    const cx = vb / 2;
    const cy = vb / 2;
    const r = isMain ? 79 : 44;
    const strokeW = isMain ? 14 : 10;
    const circ = 2 * Math.PI * r;
    const offset = circ - (pct / 100) * circ;
    const mainPalette = getStealthMainColors();
    const ringStroke = isMain ? mainPalette.stroke : getStatusStroke('stealth');
    const trackStroke = isMain ? mainPalette.track : 'rgba(34, 197, 94, 0.14)';
    const reticleStroke = isMain ? mainPalette.reticle : 'rgba(74, 222, 128, 0.35)';
    const ticks = buildSweepTicks(
      cx,
      cy,
      isMain ? 66 : 36,
      isMain ? 70 : 38.5,
      0,
      345,
      isMain ? 23 : 11
    );

    const chOuter = isMain ? 97 : 53;
    const chInner = isMain ? 88 : 49;

    return (
      <div
        className={`relative flex items-center justify-center ${
          isMain ? 'cockpit-hud-ring-box' : 'cockpit-mini-ring-box my-auto shrink-0'
        }`}
      >
        <svg className="w-full h-full" viewBox={`0 0 ${vb} ${vb}`} aria-hidden="true">
          {/* Anel interno tracejado de HUD */}
          <circle
            cx={cx}
            cy={cy}
            r={isMain ? 62 : 34}
            fill="none"
            stroke={reticleStroke}
            strokeWidth="1"
            strokeDasharray={isMain ? '3 5' : '2 4'}
          />

          {/* Ticks ao redor da escala */}
          {ticks.map((t, idx) => (
            <line
              key={idx}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={reticleStroke}
              strokeWidth={t.major ? 1.4 : 0.9}
            />
          ))}

          {/* Mira / cruz nos 4 pontos cardeais dentro do viewBox */}
          <line x1={cx} y1={cx - chOuter} x2={cx} y2={cx - chInner} stroke={reticleStroke} strokeWidth={isMain ? 2.2 : 1.5} />
          <line x1={cx} y1={cx + chInner} x2={cx} y2={cx + chOuter} stroke={reticleStroke} strokeWidth={isMain ? 2.2 : 1.5} />
          <line x1={cx - chOuter} y1={cy} x2={cx - chInner} y2={cy} stroke={reticleStroke} strokeWidth={isMain ? 2.2 : 1.5} />
          <line x1={cx + chInner} y1={cy} x2={cx + chOuter} y2={cy} stroke={reticleStroke} strokeWidth={isMain ? 2.2 : 1.5} />

          {/* Trilha */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            stroke={trackStroke}
            strokeWidth={strokeW}
            fill="none"
          />

          {/* Progresso */}
          <circle
            cx={cx}
            cy={cy}
            r={r}
            transform={`rotate(-90 ${cx} ${cy})`}
            stroke={ringStroke}
            strokeWidth={strokeW}
            strokeDasharray={circ}
            strokeDashoffset={offset}
            strokeLinecap="butt"
            fill="none"
            className="cockpit-gauge-transition"
          />
        </svg>

        <div
          className={`absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center text-center select-none pointer-events-none ${
            isMain ? 'px-5' : 'px-2.5'
          }`}
        >
          {children}
        </div>
      </div>
    );
  }

  /* ============================================================ */
  /* ESTILO PADRÃO (Visual original preservado)                   */
  /* ============================================================ */
  const vb = isMain ? 200 : 110;
  const cx = vb / 2;
  const cy = vb / 2;
  const r = isMain ? 82 : 45;
  const strokeW = isMain ? 16 : 11;
  const circ = 2 * Math.PI * r;
  const offset = circ - (pct / 100) * circ;
  const strokeColor = isMain
    ? isLow
      ? '#ef4444'
      : 'var(--accent)'
    : getStatusStroke('default');

  return (
    <div
      className={`relative flex items-center justify-center ${
        isMain ? 'cockpit-hud-ring-box' : 'cockpit-mini-ring-box my-auto shrink-0'
      }`}
    >
      <svg className="w-full h-full -rotate-90 transform" viewBox={`0 0 ${vb} ${vb}`} aria-hidden="true">
        <circle
          cx={cx}
          cy={cy}
          r={r}
          className="cockpit-ring-track"
          strokeWidth={strokeW}
          fill="none"
        />
        <circle
          cx={cx}
          cy={cy}
          r={r}
          stroke={strokeColor}
          strokeWidth={strokeW}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          strokeLinecap="round"
          fill="none"
          className="cockpit-gauge-transition"
        />
      </svg>

      <div
        className={`absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center text-center select-none pointer-events-none ${
          isMain ? 'px-4' : 'px-2.5'
        }`}
      >
        {children}
      </div>
    </div>
  );
};
