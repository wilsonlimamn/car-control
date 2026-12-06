import React from 'react';
import { Fuel, Gauge, Droplet } from 'lucide-react';
import type { GpsUiSnapshot } from '../gps/types';
import { PartWithStats, Vehicle } from '../types';
import { formatDecimal, formatNumber, formatShortDate } from '../utils/calculations';
import { AlertStrip, type StripAlertItem } from '../components/AlertStrip';
import { ExpandableText } from '../components/ExpandableText';

function formatGpsTimestamp(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

interface HomeViewProps {
  vehicle: Vehicle;
  parts: PartWithStats[];
  stripAlerts: StripAlertItem[];
  gpsSnapshot?: GpsUiSnapshot | null;
  onOpenFuelModal: () => void;
  onOpenFuelLevelModal?: () => void;
  onOpenConsumptionModal?: () => void;
  onOpenKmModal: () => void;
  onGoToParts: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  vehicle,
  parts,
  stripAlerts,
  gpsSnapshot,
  onOpenFuelModal,
  onOpenFuelLevelModal,
  onOpenConsumptionModal,
  onOpenKmModal,
  onGoToParts,
}) => {
  // Autonomia calculation (considerando distância GPS pendente abaixo de 1 km para atualizar em tempo real)
  const pendingSubKm =
    gpsSnapshot?.enabled && gpsSnapshot.pendingKmM > 0 ? gpsSnapshot.pendingKmM / 1000 : 0;
  const liveConsumedL =
    vehicle.avg_consumption > 0 ? pendingSubKm / vehicle.avg_consumption : 0;
  const fuelLiters = Math.max(0, vehicle.fuel_level - liveConsumedL);
  const tankCapacity = Math.max(1, vehicle.tank_capacity);
  const fuelPercent = Math.min(100, Math.max(0, (fuelLiters / tankCapacity) * 100));
  const estimatedRangeKm = Math.round(fuelLiters * vehicle.avg_consumption);
  const isFuelLow = fuelPercent < 20;

  // Specific parts for the right column mini gauges
  const oilPart =
    parts.find((p) => p.name.toLowerCase() === 'óleo do motor') ||
    parts.find((p) => p.name.toLowerCase().includes('óleo')) ||
    parts.find((p) => p.category === 'motor');

  const alignmentPart =
    parts.find((p) => p.name.toLowerCase() === 'alinhamento') ||
    parts.find((p) => p.name.toLowerCase().includes('alinhamento')) ||
    parts.find((p) => p.category === 'pneus');

  const getStatusStyle = (status: 'ok' | 'warning' | 'expired') => {
    if (status === 'expired') {
      return { stroke: '#dc2626', textClass: 'cockpit-status-exp', glow: 'rgba(239, 68, 68, 0.4)' };
    }
    if (status === 'warning') {
      return { stroke: '#d97706', textClass: 'cockpit-status-warn', glow: 'rgba(245, 158, 11, 0.4)' };
    }
    return { stroke: '#10b981', textClass: 'cockpit-status-ok', glow: 'rgba(16, 185, 129, 0.4)' };
  };

  const oilColors = getStatusStyle(oilPart?.status || 'ok');
  const alignmentColors = getStatusStyle(alignmentPart?.status || 'ok');

  // SVG calculations for main HUD ring
  const hudRadius = 82;
  const hudCircumference = 2 * Math.PI * hudRadius;
  const hudStrokeDashoffset = hudCircumference - (fuelPercent / 100) * hudCircumference;

  // SVG calculations for mini rings
  const miniRadius = 45;
  const miniCircumference = 2 * Math.PI * miniRadius;

  const oilLifeVal = oilPart ? oilPart.lifeRemainingPercent : 100;
  const oilStrokeDashoffset = miniCircumference - (oilLifeVal / 100) * miniCircumference;

  const alignmentLifeVal = alignmentPart ? alignmentPart.lifeRemainingPercent : 100;
  const alignmentStrokeDashoffset = miniCircumference - (alignmentLifeVal / 100) * miniCircumference;

  const renderMiniRingCenter = (
    part: PartWithStats | undefined,
    lifeVal: number,
    textClass: string
  ) => {
    if (part && part.primaryMetric === 'km' && part.interval_km > 0) {
      const displayVal = part.status === 'expired' ? '0' : formatNumber(part.remainingKm);
      return (
        <>
          <span
            className={`font-mono-numbers cockpit-mini-ring-num leading-none font-black ${textClass}`}
          >
            {displayVal}
          </span>
          <span className="text-[14px] leading-none font-black uppercase cockpit-text-secondary mt-0.5">
            km
          </span>
        </>
      );
    }
    if (part && part.primaryMetric === 'time' && part.status !== 'expired' && part.remainingDays < 60) {
      return (
        <>
          <span
            className={`font-mono-numbers cockpit-mini-ring-num leading-none font-black ${textClass}`}
          >
            {part.remainingDays}
          </span>
          <span className="text-[14px] leading-none font-black uppercase cockpit-text-secondary mt-0.5">
            {part.remainingDays === 1 ? 'dia' : 'dias'}
          </span>
        </>
      );
    }
    return (
      <span className={`font-mono-numbers cockpit-mini-ring-num leading-none font-black ${textClass}`}>
        {lifeVal}%
      </span>
    );
  };

  return (
    <div className="cockpit-home-root max-w-[1440px] mx-auto animate-in fade-in duration-200">
      {/* ============================================================ */}
      {/* a) FAIXA ÚNICA DE AVISOS E ALERTAS                          */}
      {/* ============================================================ */}
      <AlertStrip alerts={stripAlerts} onGoToParts={onGoToParts} />

      {/* ============================================================ */}
      {/* GRADE PRINCIPAL: 2 Colunas em Horizontal / 1 em Retrato      */}
      {/* ============================================================ */}
      <div className="cockpit-home-cols">
        {/* ============================================================ */}
        {/* b) CARD DE AUTONOMIA (Coluna Esquerda)                       */}
        {/* ============================================================ */}
        <div className="cockpit-card cockpit-home-card-pad rounded-3xl flex flex-col justify-between space-y-1.5 relative overflow-hidden min-h-0 min-w-0">
          {/* Header compacto */}
          <div className="flex flex-wrap items-center justify-between cockpit-wrap-2 shrink-0 min-w-0">
            <div className="flex items-center space-x-2 min-w-0">
              <div className="cockpit-subcard cockpit-home-fuel-icon rounded-xl flex items-center justify-center text-[var(--accent-text)] shrink-0">
                <Fuel size={20} />
              </div>
              <h3 className="cockpit-home-heading font-black cockpit-text-primary tracking-tight leading-none truncate">
                Autonomia
              </h3>
            </div>

            {onOpenConsumptionModal ? (
              <button
                type="button"
                onClick={onOpenConsumptionModal}
                aria-label="Editar consumo médio do veículo"
                className="cockpit-btn-secondary px-2.5 py-1 rounded-xl flex items-baseline space-x-1.5 active:scale-95 transition-all shrink-0"
              >
                <span className="text-[14px] cockpit-text-muted font-bold uppercase">Média</span>
                <span className="cockpit-home-avg-val font-mono-numbers font-black cockpit-text-primary">
                  {formatDecimal(vehicle.avg_consumption)}{' '}
                  <span className="text-[14px] cockpit-text-secondary font-bold">km/L</span>
                </span>
              </button>
            ) : (
              <div className="text-right shrink-0">
                <span className="text-[14px] cockpit-text-muted font-bold uppercase mr-1.5">Média</span>
                <span className="cockpit-home-avg-val font-mono-numbers font-black cockpit-text-primary">
                  {formatDecimal(vehicle.avg_consumption)}{' '}
                  <span className="text-[14px] cockpit-text-secondary font-bold">km/L</span>
                </span>
              </div>
            )}
          </div>

          {/* Anel circular HUD */}
          <div className="flex-1 min-h-0 flex items-center justify-center py-0.5">
            <div className="relative cockpit-hud-ring-box flex items-center justify-center">
              <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 200 200">
                <circle
                  cx="100"
                  cy="100"
                  r={hudRadius}
                  className="cockpit-ring-track"
                  strokeWidth="16"
                  fill="none"
                />
                <circle
                  cx="100"
                  cy="100"
                  r={hudRadius}
                  stroke={isFuelLow ? '#ef4444' : 'var(--accent)'}
                  strokeWidth="16"
                  strokeDasharray={hudCircumference}
                  strokeDashoffset={hudStrokeDashoffset}
                  strokeLinecap="round"
                  fill="none"
                  style={{
                    transition: 'stroke-dashoffset 0.6s cubic-bezier(0.16, 1, 0.3, 1)',
                    filter: isFuelLow
                      ? 'drop-shadow(0 0 12px rgba(239, 68, 68, 0.55))'
                      : 'drop-shadow(0 0 12px var(--accent-glow))',
                  }}
                />
              </svg>

              {/* Centro do Anel */}
              <div className="absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center text-center select-none pointer-events-none px-4">
                <div
                  className={`font-mono-numbers cockpit-hud-range-num font-black tracking-tight leading-none whitespace-nowrap ${
                    isFuelLow ? 'cockpit-status-exp' : 'cockpit-text-primary'
                  }`}
                >
                  {formatNumber(estimatedRangeKm)}
                  <span className="cockpit-odo-unit cockpit-text-secondary font-black ml-1">km</span>
                </div>
                <span className="cockpit-hud-range-label font-black cockpit-text-secondary uppercase tracking-widest mt-1">
                  autonomia
                </span>
              </div>
            </div>
          </div>

          {/* Régua do tanque Reserva · ½ · Cheio */}
          <div className="flex flex-col space-y-1 shrink-0 min-w-0">
            <div className="cockpit-subcard relative w-full h-3 rounded-full overflow-hidden p-0.5">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  isFuelLow
                    ? 'bg-gradient-to-r from-red-600 to-red-500 shadow-[0_0_12px_rgba(239,68,68,0.6)]'
                    : 'bg-[var(--accent)] shadow-[0_0_12px_var(--accent-glow)]'
                }`}
                style={{ width: `${fuelPercent}%` }}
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
                ½ · {formatDecimal(fuelLiters)}/{vehicle.tank_capacity} L ({Math.round(fuelPercent)}%)
              </span>
              <span className="uppercase shrink-0">Cheio</span>
            </div>
          </div>

          {/* Botões "Abastecimento" e "Ajustar L" */}
          <div className="w-full shrink-0 flex items-center space-x-2">
            <button
              type="button"
              onClick={onOpenFuelModal}
              className="flex-1 min-w-0 cockpit-home-cta-btn px-3 rounded-2xl bg-[var(--accent)] hover:brightness-110 active:scale-98 text-[var(--accent-fg)] font-black shadow-[0_0_22px_rgba(var(--accent-rgb),0.4)] flex items-center justify-center space-x-2 transition-all"
            >
              <Fuel size={20} strokeWidth={2.8} className="shrink-0" />
              <span className="truncate">Abastecimento</span>
            </button>
            {onOpenFuelLevelModal && (
              <button
                type="button"
                onClick={onOpenFuelLevelModal}
                aria-label="Ajustar nível atual do tanque em litros"
                className="cockpit-btn-secondary cockpit-home-cta-btn px-3.5 rounded-2xl active:scale-98 font-black flex items-center justify-center space-x-1.5 shrink-0 transition-all"
              >
                <Droplet size={18} className="cockpit-droplet-icon shrink-0" />
                <span>Ajustar L</span>
              </button>
            )}
          </div>
        </div>

        {/* ============================================================ */}
        {/* c) COLUNA DIREITA (Odômetro + Óleo + Alinhamento)            */}
        {/* ============================================================ */}
        <div className="flex flex-col space-y-2 justify-between min-h-0 min-w-0">
          {/* Card Odômetro Digital */}
          <div className="cockpit-card cockpit-right-top cockpit-home-card-sm-pad rounded-3xl flex flex-col justify-between space-y-1.5 relative overflow-hidden min-w-0">
            <div className="flex items-center justify-between space-x-2 shrink-0 min-w-0">
              <div className="min-w-0 flex-1">
                <ExpandableText
                  as="span"
                  lines={1}
                  text={vehicle.name || 'Veículo Ativo'}
                  className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-black block"
                />
              </div>
              <div className="flex items-center space-x-1.5 shrink-0">
                {(() => {
                  const isOff = !gpsSnapshot || !gpsSnapshot.enabled || gpsSnapshot.signalStatus === 'off';
                  const isActive = !isOff && gpsSnapshot.signalStatus === 'active';
                  const label = isOff ? 'GPS desligado' : isActive ? 'GPS ativo' : 'Sem sinal';
                  const badgeStyle = isOff
                    ? 'cockpit-gps-badge-off'
                    : isActive
                    ? 'cockpit-gps-badge-active'
                    : 'cockpit-gps-badge-warn';
                  return (
                    <span
                      className={`px-2 py-0.5 rounded-xl text-[14px] font-black flex items-center space-x-1.5 whitespace-nowrap ${badgeStyle}`}
                    >
                      <span className="w-2 h-2 rounded-full shrink-0 bg-current" />
                      <span>{label}</span>
                    </span>
                  );
                })()}
                {vehicle.plate && (
                  <div className="cockpit-display px-2.5 py-0.5 rounded-xl flex items-center justify-center font-mono-numbers text-[14px] sm:text-[15px] font-black tracking-widest uppercase">
                    {vehicle.plate}
                  </div>
                )}
              </div>
            </div>

            {/* ODÔMETRO digital */}
            <div className="cockpit-display flex-1 min-h-0 rounded-2xl px-3 py-1 text-center flex flex-col items-center justify-center shadow-inner overflow-hidden min-w-0">
              <div className="font-mono-numbers cockpit-odo-num leading-none font-black text-[var(--accent-text)] tracking-tight whitespace-nowrap">
                {formatNumber(vehicle.current_km)}
                <span className="cockpit-odo-unit cockpit-text-muted font-bold ml-1.5">km</span>
              </div>
              {(() => {
                const showGpsBadge =
                  Boolean(gpsSnapshot?.lastKmUpdateAt) && gpsSnapshot?.lastKmVehicleId === vehicle.id;
                const showTripDist = Boolean(gpsSnapshot?.enabled || gpsSnapshot?.tripActive);
                const showSpeed = Boolean(gpsSnapshot?.tripActive && gpsSnapshot.currentSpeedKmh >= 1);
                if (!showGpsBadge && !showTripDist) return null;
                const tripKm = (gpsSnapshot?.tripDistanceM || 0) / 1000;
                const formattedTime =
                  showGpsBadge && gpsSnapshot?.lastKmUpdateAt
                    ? formatGpsTimestamp(gpsSnapshot.lastKmUpdateAt)
                    : '';
                return (
                  <div className="flex flex-wrap items-center justify-center cockpit-wrap-2 mt-1 text-[14px] font-bold leading-tight min-w-0">
                    {showGpsBadge && (
                      <span className="px-2 py-0.5 rounded-lg bg-[var(--accent-muted)] border border-[var(--accent-border)] text-[var(--accent-text)] font-black whitespace-nowrap">
                        km via GPS{formattedTime ? ` · ${formattedTime}` : ''}
                      </span>
                    )}
                    {showTripDist && (
                      <span className="cockpit-text-secondary font-mono-numbers whitespace-nowrap">
                        Viagem: <strong className="cockpit-text-primary">{formatDecimal(tripKm, 2)} km</strong>
                      </span>
                    )}
                    {showSpeed && (
                      <span className="px-2 py-0.5 rounded-lg cockpit-subcard font-mono-numbers cockpit-text-primary font-black whitespace-nowrap">
                        {Math.round(gpsSnapshot!.currentSpeedKmh)} km/h
                      </span>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Botão "Atualizar km" */}
            <button
              type="button"
              onClick={onOpenKmModal}
              className="cockpit-btn-secondary w-full cockpit-home-cta-btn shrink-0 rounded-2xl active:scale-98 font-black flex items-center justify-center space-x-2 transition-all"
            >
              <Gauge size={22} strokeWidth={2.8} />
              <span>Atualizar km</span>
            </button>
          </div>

          {/* Dois anéis menores lado a lado: ÓLEO e ALINHAMENTO */}
          <div className="cockpit-card cockpit-right-bottom cockpit-home-rings-pad cockpit-home-rings-card rounded-3xl min-w-0">
            {/* Anel Óleo */}
            <div className="cockpit-subcard cockpit-home-ring-item-pad flex flex-col items-center justify-between text-center rounded-2xl min-h-0 min-w-0 overflow-hidden">
              <ExpandableText
                as="span"
                lines={1}
                text="Óleo do Motor"
                className="cockpit-text-fluid-sm font-black uppercase tracking-wide cockpit-text-secondary leading-none w-full shrink-0"
              />
              <div className="relative cockpit-mini-ring-box flex items-center justify-center my-auto shrink-0">
                <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 110 110">
                  <circle
                    cx="55"
                    cy="55"
                    r={miniRadius}
                    className="cockpit-ring-track"
                    strokeWidth="11"
                    fill="none"
                  />
                  <circle
                    cx="55"
                    cy="55"
                    r={miniRadius}
                    stroke={oilColors.stroke}
                    strokeWidth="11"
                    strokeDasharray={miniCircumference}
                    strokeDashoffset={oilStrokeDashoffset}
                    strokeLinecap="round"
                    fill="none"
                    style={{
                      transition: 'stroke-dashoffset 0.6s cubic-bezier(0.16, 1, 0.3, 1)',
                      filter: `drop-shadow(0 0 6px ${oilColors.glow})`,
                    }}
                  />
                </svg>
                <div className="cockpit-mini-ring-center absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center pointer-events-none px-2.5 text-center">
                  {renderMiniRingCenter(oilPart, oilLifeVal, oilColors.textClass)}
                </div>
              </div>
              <div className="w-full min-w-0 flex flex-col items-center shrink-0">
                <ExpandableText
                  as="span"
                  lines={1}
                  text={oilPart ? oilPart.shortDueText : 'Em dia'}
                  className="cockpit-text-fluid-sm font-black cockpit-text-primary leading-tight w-full"
                />
                {oilPart && (
                  <div className="w-full min-w-0 flex flex-wrap items-center justify-center cockpit-wrap-2 text-[14px] cockpit-text-secondary font-bold leading-tight">
                    <span className="whitespace-nowrap">
                      Troca: {formatShortDate(oilPart.last_change_date)}
                    </span>
                    <span className="font-mono-numbers whitespace-nowrap">
                      · {formatNumber(oilPart.last_change_km)} km
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Anel Alinhamento */}
            <div className="cockpit-subcard cockpit-home-ring-item-pad flex flex-col items-center justify-between text-center rounded-2xl min-h-0 min-w-0 overflow-hidden">
              <ExpandableText
                as="span"
                lines={1}
                text="Alinhamento"
                className="cockpit-text-fluid-sm font-black uppercase tracking-wide cockpit-text-secondary leading-none w-full shrink-0"
              />
              <div className="relative cockpit-mini-ring-box flex items-center justify-center my-auto shrink-0">
                <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 110 110">
                  <circle
                    cx="55"
                    cy="55"
                    r={miniRadius}
                    className="cockpit-ring-track"
                    strokeWidth="11"
                    fill="none"
                  />
                  <circle
                    cx="55"
                    cy="55"
                    r={miniRadius}
                    stroke={alignmentColors.stroke}
                    strokeWidth="11"
                    strokeDasharray={miniCircumference}
                    strokeDashoffset={alignmentStrokeDashoffset}
                    strokeLinecap="round"
                    fill="none"
                    style={{
                      transition: 'stroke-dashoffset 0.6s cubic-bezier(0.16, 1, 0.3, 1)',
                      filter: `drop-shadow(0 0 6px ${alignmentColors.glow})`,
                    }}
                  />
                </svg>
                <div className="cockpit-mini-ring-center absolute top-0 right-0 bottom-0 left-0 flex flex-col items-center justify-center pointer-events-none px-2.5 text-center">
                  {renderMiniRingCenter(alignmentPart, alignmentLifeVal, alignmentColors.textClass)}
                </div>
              </div>
              <div className="w-full min-w-0 flex flex-col items-center shrink-0">
                <ExpandableText
                  as="span"
                  lines={1}
                  text={alignmentPart ? alignmentPart.shortDueText : 'Em dia'}
                  className="cockpit-text-fluid-sm font-black cockpit-text-primary leading-tight w-full"
                />
                {alignmentPart && (
                  <div className="w-full min-w-0 flex flex-wrap items-center justify-center cockpit-wrap-2 text-[14px] cockpit-text-secondary font-bold leading-tight">
                    <span className="whitespace-nowrap">
                      Troca: {formatShortDate(alignmentPart.last_change_date)}
                    </span>
                    <span className="font-mono-numbers whitespace-nowrap">
                      · {formatNumber(alignmentPart.last_change_km)} km
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
