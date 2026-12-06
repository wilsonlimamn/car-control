import React, { useState } from 'react';
import { Check, Filter, Calendar, Gauge, Plus, SlidersHorizontal, Clock } from 'lucide-react';
import { CategoryType, PartWithStats } from '../types';
import { formatNumber, formatShortDate } from '../utils/calculations';
import type { ClockSnapshot } from '../utils/clockSync';
import { ExpandableText } from '../components/ExpandableText';

interface PartsViewProps {
  parts: PartWithStats[];
  clockSnapshot?: ClockSnapshot;
  onRenewPart: (partId: number) => void;
  onOpenConfigPart: (part: PartWithStats) => void;
  onOpenNewPart: () => void;
}

export const PartsView: React.FC<PartsViewProps> = ({
  parts,
  clockSnapshot,
  onRenewPart,
  onOpenConfigPart,
  onOpenNewPart,
}) => {
  const [selectedFilter, setSelectedFilter] = useState<'todas' | CategoryType>('todas');

  const filterOptions: { id: 'todas' | CategoryType; label: string }[] = [
    { id: 'todas', label: 'Todas' },
    { id: 'motor', label: 'Motor' },
    { id: 'freios', label: 'Freios' },
    { id: 'eletrica', label: 'Elétrica' },
    { id: 'pneus', label: 'Pneus / Rodagem' },
  ];

  // Filter and sort by highest wear percent first
  const filteredParts = parts
    .filter((p) => {
      if (selectedFilter === 'todas') return true;
      return p.category === selectedFilter;
    })
    .sort((a, b) => b.wearPercent - a.wearPercent);

  const getStatusBadge = (status: 'ok' | 'warning' | 'expired') => {
    switch (status) {
      case 'expired':
        return {
          label: 'Vencida',
          bg: 'bg-red-500/18',
          text: 'cockpit-status-exp',
          border: 'border-red-500/50',
          barColor: 'from-red-600 to-red-500',
          shadow: 'shadow-[0_0_16px_rgba(239,68,68,0.45)]',
        };
      case 'warning':
        return {
          label: 'Trocar em breve',
          bg: 'bg-amber-500/18',
          text: 'cockpit-status-warn',
          border: 'border-amber-500/50',
          barColor: 'from-amber-600 to-amber-400',
          shadow: 'shadow-[0_0_16px_rgba(245,158,11,0.45)]',
        };
      case 'ok':
      default:
        return {
          label: 'Em dia',
          bg: 'bg-emerald-500/18',
          text: 'cockpit-status-ok',
          border: 'border-emerald-500/50',
          barColor: 'from-emerald-600 to-emerald-400',
          shadow: 'shadow-[0_0_16px_rgba(16,185,129,0.4)]',
        };
    }
  };

  return (
    <div className="flex flex-col space-y-6 w-full max-w-5xl mx-auto pb-16 animate-in fade-in duration-200">
      {/* Top Header and Add Button */}
      <div className="flex flex-col space-y-4">
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-4">
          <div className="min-w-0">
            <h2 className="text-2xl sm:text-4xl font-black cockpit-text-primary tracking-tight uppercase">
              Peças & Manutenção
            </h2>
            {clockSnapshot && (
              <div className="flex flex-wrap items-center cockpit-wrap-2 mt-1 text-[14px] font-bold cockpit-text-secondary">
                <Clock
                  size={16}
                  className={clockSnapshot.isSystemClockReset ? 'cockpit-status-warn shrink-0' : 'text-[var(--accent-text)] shrink-0'}
                />
                <span className="font-mono-numbers">
                  {clockSnapshot.todayIso ? formatShortDate(clockSnapshot.todayIso) : clockSnapshot.dateText} · {clockSnapshot.timeText}
                </span>
                {clockSnapshot.isSystemClockReset && (
                  <span className="cockpit-gps-badge-warn px-2 py-0.5 rounded-lg text-[14px] font-black">
                    Aguardando sincronização
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onOpenNewPart}
              className="min-h-[56px] px-6 rounded-2xl bg-[var(--accent)] hover:brightness-110 active:scale-95 text-[var(--accent-fg)] font-black text-base sm:text-lg shadow-[0_0_24px_rgba(var(--accent-rgb),0.4)] flex items-center justify-center space-x-2 transition-all"
            >
              <Plus size={22} strokeWidth={3} />
              <span>Nova Peça</span>
            </button>
          </div>
        </div>

        {/* Filtros em botões grandes */}
        <div className="flex flex-wrap cockpit-wrap-3 pt-1">
          {filterOptions.map((f) => {
            const isSelected = selectedFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedFilter(f.id)}
                className={`min-h-[54px] px-5 sm:px-6 rounded-2xl font-black text-base sm:text-lg transition-all active:scale-95 flex items-center justify-center space-x-2 border-2 ${
                  isSelected
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent-border)] shadow-[0_0_24px_rgba(var(--accent-rgb),0.4)]'
                    : 'cockpit-btn-secondary'
                }`}
              >
                {f.id === 'todas' && <Filter size={20} />}
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Lista de cards */}
      <div className="flex flex-col space-y-5">
        {filteredParts.length === 0 ? (
          <div className="cockpit-card rounded-3xl p-12 text-center cockpit-text-muted text-xl font-bold">
            Nenhuma peça cadastrada nesta categoria.
          </div>
        ) : (
          filteredParts.map((part) => {
            const badge = getStatusBadge(part.status);
            const clampedWear = Math.min(100, Math.max(0, part.wearPercent));

            return (
              <div
                key={part.id}
                className="cockpit-card rounded-3xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between space-y-5 md:space-y-0 md:space-x-5 transition-all overflow-hidden min-w-0"
              >
                {/* Bloco de Informações da Peça */}
                <div className="flex-1 min-w-0 flex flex-col space-y-3.5">
                  <div className="flex items-center justify-between space-x-3 min-w-0">
                    <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                      <ExpandableText
                        as="h3"
                        lines={1}
                        text={part.name}
                        className="text-xl sm:text-2xl font-black cockpit-text-primary tracking-tight flex-1 min-w-0"
                      />
                      <span className="cockpit-subcard text-[14px] uppercase tracking-wider cockpit-text-secondary font-black px-2.5 py-1 rounded-xl shrink-0">
                        {part.category}
                      </span>
                    </div>

                    <div
                      className={`min-h-[40px] px-3 py-1 rounded-xl border-2 flex items-center space-x-2 font-black text-[14px] uppercase tracking-wider shrink-0 ${badge.bg} ${badge.text} ${badge.border}`}
                    >
                      <div
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          part.status === 'expired'
                            ? 'bg-red-500 animate-pulse'
                            : part.status === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                      />
                      <span className="whitespace-nowrap">{badge.label}</span>
                    </div>
                  </div>

                  {/* Barra de Desgaste */}
                  <div className="flex flex-col space-y-1.5 min-w-0">
                    <div className="flex justify-between items-baseline space-x-2 min-w-0">
                      <span className="font-bold cockpit-text-secondary text-[15px] sm:text-base truncate">
                        Desgaste Calculado
                      </span>
                      <span className={`font-mono-numbers font-black text-2xl sm:text-3xl shrink-0 ${badge.text}`}>
                        {part.wearPercent}%
                      </span>
                    </div>

                    <div className="cockpit-subcard w-full h-5 rounded-full overflow-hidden p-1">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${badge.barColor} ${badge.shadow} transition-all duration-500`}
                        style={{ width: `${clampedWear}%` }}
                      />
                    </div>
                  </div>

                  {/* Prazo Restante & Última Troca (dd/mm/aa) */}
                  <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 pt-1 min-w-0">
                    <div className="flex items-baseline space-x-2 min-w-0">
                      <span className="text-[15px] font-bold cockpit-text-muted shrink-0">Prazo:</span>
                      <span className={`text-lg sm:text-xl font-black truncate ${badge.text}`}>
                        {part.shortDueText}
                      </span>
                    </div>

                    <div className="text-[14px] font-semibold cockpit-text-muted flex flex-wrap items-center cockpit-wrap-2 min-w-0">
                      <span className="flex items-center space-x-1.5 whitespace-nowrap">
                        <Calendar size={16} className="shrink-0" />
                        <span>
                          Última troca:{' '}
                          <strong className="cockpit-text-primary font-mono-numbers">
                            {formatShortDate(part.last_change_date)}
                          </strong>
                        </span>
                      </span>
                      <span>·</span>
                      <span className="flex items-center space-x-1.5 whitespace-nowrap">
                        <Gauge size={16} className="shrink-0" />
                        <strong className="cockpit-text-primary font-mono-numbers">
                          {formatNumber(part.last_change_km)} km
                        </strong>
                      </span>
                      {part.targetDueDate && (
                        <>
                          <span>·</span>
                          <span className="cockpit-text-secondary whitespace-nowrap">
                            {part.due_date ? 'Data fixa:' : 'Previsão:'}{' '}
                            <strong className="cockpit-text-primary font-mono-numbers">
                              {formatShortDate(part.targetDueDate)}
                            </strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Botões Grandes de Ação com largura fixa/estável */}
                <div className="shrink-0 flex flex-col sm:flex-row items-stretch sm:items-center space-y-2.5 sm:space-y-0 sm:space-x-3 md:pl-2">
                  <button
                    type="button"
                    onClick={() => onOpenConfigPart(part)}
                    className="cockpit-btn-secondary min-h-[58px] min-w-[140px] px-5 rounded-2xl active:scale-95 font-black text-base shadow-sm transition-all flex items-center justify-center space-x-2 shrink-0"
                  >
                    <SlidersHorizontal size={20} className="shrink-0" />
                    <span>Configurar</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onRenewPart(part.id)}
                    aria-label={`Confirmar troca de ${part.name}`}
                    className="cockpit-btn-secondary min-h-[58px] min-w-[132px] px-5 rounded-2xl active:bg-[var(--accent)] active:text-[var(--accent-fg)] font-black text-base shadow-sm transition-all flex items-center justify-center space-x-2 shrink-0"
                  >
                    <Check size={22} strokeWidth={3} className="shrink-0" />
                    <span>Troquei</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
