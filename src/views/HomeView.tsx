import React from 'react';
import { Fuel, Gauge, Droplet, Radio } from 'lucide-react';
import type { GpsUiSnapshot } from '../gps/types';
import { PanelStyleType, PartWithStats, StealthAccentType, Vehicle } from '../types';
import { formatDecimal, formatNumber, formatShortDate } from '../utils/calculations';
import { AlertStrip, type StripAlertItem } from '../components/AlertStrip';
import { ExpandableText } from '../components/ExpandableText';
import { PanelGauge } from '../components/cockpit/PanelGauge';
import { OdometerDisplay } from '../components/cockpit/OdometerDisplay';
import { TankBar } from '../components/cockpit/TankBar';
import { PilotLed } from '../components/cockpit/PilotLed';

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
  panelStyle?: PanelStyleType;
  stealthAccent?: StealthAccentType;
  onOpenFuelModal: () => void;
  onOpenFuelLevelModal?: () => void;
  onChangeFuelLevel?: (liters: number) => void;
  onOpenConsumptionModal?: () => void;
  onOpenKmModal: () => void;
  onGoToParts: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  vehicle,
  parts,
  stripAlerts,
  gpsSnapshot,
  panelStyle = 'default',
  stealthAccent = 'phosphor',
  onOpenFuelModal,
  onOpenFuelLevelModal,
  onChangeFuelLevel,
  onOpenConsumptionModal,
  onOpenKmModal,
  onGoToParts,
}) => {
  const [dragFuelLiters, setDragFuelLiters] = React.useState<number | null>(null);

  React.useEffect(() => {
    setDragFuelLiters(null);
  }, [vehicle.id]);

  // Autonomia calculation (considerando distância GPS pendente abaixo de 1 km para atualizar em tempo real)
  const pendingSubKm =
    gpsSnapshot?.enabled && gpsSnapshot.pendingKmM > 0 ? gpsSnapshot.pendingKmM / 1000 : 0;
  const liveConsumedL =
    vehicle.avg_consumption > 0 ? pendingSubKm / vehicle.avg_consumption : 0;
  const baseFuelLiters = Math.max(0, vehicle.fuel_level - liveConsumedL);
  const tankCapacity = Math.max(1, vehicle.tank_capacity);
  const fuelLiters =
    dragFuelLiters !== null ? Math.min(tankCapacity, Math.max(0, dragFuelLiters)) : baseFuelLiters;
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
      return { textClass: 'cockpit-status-exp', label: 'Vencida' };
    }
    if (status === 'warning') {
      return { textClass: 'cockpit-status-warn', label: 'Trocar breve' };
    }
    return { textClass: 'cockpit-status-ok', label: 'Em dia' };
  };

  const oilStatus = oilPart?.status || 'ok';
  const alignmentStatus = alignmentPart?.status || 'ok';
  const oilColors = getStatusStyle(oilStatus);
  const alignmentColors = getStatusStyle(alignmentStatus);

  const oilLifeVal = oilPart ? oilPart.lifeRemainingPercent : 100;
  const alignmentLifeVal = alignmentPart ? alignmentPart.lifeRemainingPercent : 100;

  const isScandi = panelStyle === 'scandi';
  const isRally = panelStyle === 'rally';
  const isStealth = panelStyle === 'stealth';

  const renderMiniRingCenter = (
    part: PartWithStats | undefined,
    lifeVal: number,
    textClass: string
  ) => {
    const numWeightClass = isScandi ? 'font-light font-sans' : isRally ? 'font-extrabold font-condensed-numbers' : 'font-black font-mono-numbers';
    if (part && part.dateAlertsPaused && !part.hasNextKm) {
      return (
        <>
          <span
            className={`cockpit-mini-ring-num leading-none ${numWeightClass} ${textClass}`}
          >
            —
          </span>
          <span className="text-[14px] leading-none font-bold uppercase cockpit-text-secondary mt-0.5">
            pausado
          </span>
        </>
      );
    }
    if (part && part.primaryMetric === 'km' && part.hasNextKm) {
      const displayVal = part.status === 'expired' ? '0' : formatNumber(part.remainingKm);
      return (
        <>
          <span
            className={`cockpit-mini-ring-num leading-none ${numWeightClass} ${textClass}`}
          >
            {displayVal}
          </span>
          <span className="text-[14px] leading-none font-bold uppercase cockpit-text-secondary mt-0.5">
            km
          </span>
        </>
      );
    }
    if (part && part.primaryMetric === 'time' && part.hasNextDate && part.remainingDays < 60) {
      const displayDays = part.status === 'expired' ? 0 : part.remainingDays;
      return (
        <>
          <span
            className={`cockpit-mini-ring-num leading-none ${numWeightClass} ${textClass}`}
          >
            {displayDays}
          </span>
          <span className="text-[14px] leading-none font-bold uppercase cockpit-text-secondary mt-0.5">
            {displayDays === 1 ? 'dia' : 'dias'}
          </span>
        </>
      );
    }
    return (
      <span className={`cockpit-mini-ring-num leading-none ${numWeightClass} ${textClass}`}>
        {lifeVal}%
      </span>
    );
  };

  return (
    <div className="cockpit-home-root max-w-[1440px] mx-auto">
      {/* ============================================================ */}
      {/* a) FAIXA ÚNICA DE AVISOS E ALERTAS                          */}
      {/* ============================================================ */}
      <AlertStrip alerts={stripAlerts} panelStyle={panelStyle} onGoToParts={onGoToParts} />

      {/* ============================================================ */}
      {/* GRADE PRINCIPAL: 2 Colunas em Horizontal / 1 em Retrato      */}
      {/* ============================================================ */}
      <div className="cockpit-home-cols">
        {/* ============================================================ */}
        {/* b) CARD DE AUTONOMIA (Coluna Esquerda)                       */}
        {/* ============================================================ */}
        <div className="cockpit-card cockpit-home-card-pad flex flex-col justify-between space-y-1.5 relative overflow-hidden min-h-0 min-w-0">
          {/* Header compacto */}
          <div className="flex flex-wrap items-center justify-between cockpit-wrap-2 shrink-0 min-w-0">
            <div className="flex items-center space-x-2 min-w-0">
              <div className="cockpit-subcard cockpit-home-fuel-icon flex items-center justify-center text-[var(--accent-text)] shrink-0">
                <Fuel size={20} />
              </div>
              <h3
                className={`cockpit-home-heading cockpit-text-primary tracking-tight leading-none truncate ${
                  isScandi ? 'font-semibold' : 'font-black'
                }`}
              >
                Autonomia
              </h3>
            </div>

            {onOpenConsumptionModal ? (
              <button
                type="button"
                onClick={onOpenConsumptionModal}
                aria-label="Editar consumo médio do veículo"
                className="cockpit-btn-secondary px-2.5 py-1 flex items-baseline space-x-1.5 active:scale-95 transition-all shrink-0"
              >
                <span className="text-[14px] cockpit-text-muted font-bold uppercase">Média</span>
                <span
                  className={`cockpit-home-avg-val font-mono-numbers cockpit-text-primary ${
                    isScandi ? 'font-medium' : 'font-black'
                  }`}
                >
                  {formatDecimal(vehicle.avg_consumption)}{' '}
                  <span className="text-[14px] cockpit-text-secondary font-bold">km/L</span>
                </span>
              </button>
            ) : (
              <div className="text-right shrink-0">
                <span className="text-[14px] cockpit-text-muted font-bold uppercase mr-1.5">Média</span>
                <span
                  className={`cockpit-home-avg-val font-mono-numbers cockpit-text-primary ${
                    isScandi ? 'font-medium' : 'font-black'
                  }`}
                >
                  {formatDecimal(vehicle.avg_consumption)}{' '}
                  <span className="text-[14px] cockpit-text-secondary font-bold">km/L</span>
                </span>
              </div>
            )}
          </div>

          {/* Anel circular / Mostrador HUD */}
          <div className="flex-1 min-h-0 flex items-center justify-center py-0.5">
            <PanelGauge
              panelStyle={panelStyle}
              size="main"
              percent={fuelPercent}
              isLow={isFuelLow}
              stealthAccent={stealthAccent}
            >
              <div
                className={`cockpit-hud-range-num tracking-tight leading-none whitespace-nowrap ${
                  isScandi
                    ? 'font-sans font-light tabular-nums'
                    : isRally
                    ? 'font-condensed-numbers font-extrabold'
                    : 'font-mono-numbers font-black'
                } ${isFuelLow ? 'cockpit-status-exp' : 'cockpit-text-primary'}`}
              >
                {formatNumber(estimatedRangeKm)}
                <span
                  className={`cockpit-odo-unit cockpit-text-secondary ml-1 ${
                    isScandi ? 'font-normal' : 'font-black'
                  }`}
                >
                  km
                </span>
              </div>
              <span
                className={`cockpit-hud-range-label cockpit-text-secondary uppercase tracking-widest mt-1 ${
                  isScandi ? 'font-semibold' : 'font-black'
                }`}
              >
                autonomia
              </span>
            </PanelGauge>
          </div>

          {/* Régua do tanque Reserva · ½ · Cheio */}
          <TankBar
            panelStyle={panelStyle}
            fuelPercent={fuelPercent}
            fuelLiters={fuelLiters}
            tankCapacity={vehicle.tank_capacity}
            isFuelLow={isFuelLow}
            stealthAccent={stealthAccent}
            interactive={Boolean(onChangeFuelLevel)}
            onSlidePreview={setDragFuelLiters}
            onSlideCommit={(targetVisibleLiters) => {
              const targetStored = Math.min(
                tankCapacity,
                Math.max(0, Math.round((targetVisibleLiters + liveConsumedL) * 10) / 10)
              );
              onChangeFuelLevel?.(targetStored);
            }}
          />

          {/* Botões "Abastecimento" e "Ajustar L" */}
          <div className="w-full shrink-0 flex items-center space-x-2">
            <button
              type="button"
              onClick={onOpenFuelModal}
              className="cockpit-btn-fuel flex-1 min-w-0 cockpit-home-cta-btn px-3 hover:brightness-110 active:scale-98 font-black flex items-center justify-center space-x-2 transition-all"
            >
              <Fuel size={20} strokeWidth={2.8} className="shrink-0" />
              <span className="truncate">Abastecimento</span>
            </button>
            {onOpenFuelLevelModal && (
              <button
                type="button"
                onClick={onOpenFuelLevelModal}
                aria-label="Ajustar nível atual do tanque em litros"
                className="cockpit-btn-tank-adj cockpit-home-cta-btn px-3.5 active:scale-98 font-black flex items-center justify-center space-x-1.5 shrink-0 transition-all"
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
          {/* Card Odômetro Digital / Mecânico */}
          <div className="cockpit-card cockpit-right-top cockpit-home-card-sm-pad flex flex-col justify-between space-y-1.5 relative overflow-hidden min-w-0">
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
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full shrink-0 bg-current"
                      />
                      {isStealth && <Radio size={14} className="shrink-0" aria-hidden="true" />}
                      <span>{label}</span>
                    </span>
                  );
                })()}
                {vehicle.plate && (
                  <div className="cockpit-display px-2.5 py-0.5 flex items-center justify-center font-mono-numbers text-[14px] sm:text-[15px] font-black tracking-widest uppercase">
                    {vehicle.plate}
                  </div>
                )}
              </div>
            </div>

            {/* ODÔMETRO */}
            <OdometerDisplay panelStyle={panelStyle} km={vehicle.current_km}>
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
            </OdometerDisplay>

            {/* Botão "Atualizar km" */}
            <button
              type="button"
              onClick={onOpenKmModal}
              className="cockpit-btn-odo w-full cockpit-home-cta-btn shrink-0 active:scale-98 font-black flex items-center justify-center space-x-2 transition-all"
            >
              <Gauge size={22} strokeWidth={2.8} />
              <span>Atualizar km</span>
            </button>
          </div>

          {/* Dois anéis menores lado a lado: ÓLEO e ALINHAMENTO */}
          <div className="cockpit-card cockpit-right-bottom cockpit-home-rings-pad cockpit-home-rings-card min-w-0">
            {/* Anel Óleo */}
            <div className="cockpit-subcard cockpit-home-ring-item-pad flex flex-col items-center justify-between text-center min-h-0 min-w-0 overflow-hidden">
              <div className="w-full min-w-0 flex flex-col items-center shrink-0">
                <ExpandableText
                  as="span"
                  lines={1}
                  text="Óleo do Motor"
                  className="cockpit-text-fluid-sm font-black uppercase tracking-wide cockpit-text-secondary leading-none w-full"
                />
                {isStealth && (
                  <div className="mt-1">
                    <PilotLed
                      panelStyle={panelStyle}
                      tone={oilStatus}
                      label={oilColors.label}
                      compact
                    />
                  </div>
                )}
              </div>

              <PanelGauge
                panelStyle={panelStyle}
                size="mini"
                percent={oilLifeVal}
                status={oilStatus}
                stealthAccent={stealthAccent}
              >
                {renderMiniRingCenter(oilPart, oilLifeVal, oilColors.textClass)}
              </PanelGauge>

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
            <div className="cockpit-subcard cockpit-home-ring-item-pad flex flex-col items-center justify-between text-center min-h-0 min-w-0 overflow-hidden">
              <div className="w-full min-w-0 flex flex-col items-center shrink-0">
                <ExpandableText
                  as="span"
                  lines={1}
                  text="Alinhamento"
                  className="cockpit-text-fluid-sm font-black uppercase tracking-wide cockpit-text-secondary leading-none w-full"
                />
                {isStealth && (
                  <div className="mt-1">
                    <PilotLed
                      panelStyle={panelStyle}
                      tone={alignmentStatus}
                      label={alignmentColors.label}
                      compact
                    />
                  </div>
                )}
              </div>

              <PanelGauge
                panelStyle={panelStyle}
                size="mini"
                percent={alignmentLifeVal}
                status={alignmentStatus}
                stealthAccent={stealthAccent}
              >
                {renderMiniRingCenter(alignmentPart, alignmentLifeVal, alignmentColors.textClass)}
              </PanelGauge>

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
