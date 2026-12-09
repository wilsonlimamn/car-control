import React from 'react';
import { Plus, Gauge, Fuel, Droplet, History, Car, Check, Pencil } from 'lucide-react';
import { MaintenanceRecord, Vehicle } from '../types';
import { formatDecimal, formatNumber, formatShortDate } from '../utils/calculations';
import { ExpandableText } from '../components/ExpandableText';
import { TouchScrollContainer } from '../components/TouchScrollContainer';

interface VehicleViewProps {
  vehicles: Vehicle[];
  activeVehicle: Vehicle;
  history: MaintenanceRecord[];
  onSelectVehicle: (id: number) => void;
  onOpenAddVehicle: () => void;
  onEditVehicle: (vehicle: Vehicle) => void;
  onOpenKmModal: () => void;
  onOpenFuelLevelModal: () => void;
  onOpenConsumptionModal: () => void;
}

export const VehicleView: React.FC<VehicleViewProps> = ({
  vehicles,
  activeVehicle,
  history,
  onSelectVehicle,
  onOpenAddVehicle,
  onEditVehicle,
  onOpenKmModal,
  onOpenFuelLevelModal,
  onOpenConsumptionModal,
}) => {
  return (
    <TouchScrollContainer
      className="flex-1 min-h-0 w-full max-w-5xl mx-auto animate-in fade-in duration-200"
      contentClassName="flex flex-col space-y-6 pb-12 pr-1"
      ariaLabel="Veículos e histórico de manutenções"
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between cockpit-wrap-4">
        <div className="min-w-0">
          <h2 className="text-2xl sm:text-4xl font-black cockpit-text-primary tracking-tight uppercase">
            Veículos & Combustível
          </h2>
        </div>

        <button
          type="button"
          onClick={onOpenAddVehicle}
          className="cockpit-btn-primary min-h-[56px] px-6 hover:brightness-110 active:scale-95 font-black text-base sm:text-lg flex items-center justify-center space-x-2 transition-all shrink-0"
        >
          <Plus size={22} strokeWidth={3} />
          <span>Adicionar Veículo</span>
        </button>
      </div>

      {/* Lista de Veículos Cadastrados */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {vehicles.map((v) => {
          const isActive = v.id === activeVehicle.id;
          return (
            <div
              key={v.id}
              onClick={() => onSelectVehicle(v.id)}
              className={`cockpit-card p-5 sm:p-6 cursor-pointer transition-all border-2 min-w-0 ${
                isActive
                  ? 'border-[var(--accent)]'
                  : 'hover:opacity-95'
              }`}
            >
              <div className="flex items-start justify-between space-x-3 min-w-0">
                <div className="flex items-center space-x-3 min-w-0 flex-1">
                  <div
                    className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] shadow-md'
                        : 'cockpit-subcard cockpit-text-secondary'
                    }`}
                  >
                    <Car size={28} strokeWidth={2.5} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <ExpandableText
                      as="h3"
                      lines={1}
                      text={v.name}
                      className="text-xl sm:text-2xl font-black cockpit-text-primary tracking-tight leading-tight"
                    />
                    {v.plate && (
                      <span className="text-[14px] font-mono-numbers font-black cockpit-text-secondary tracking-wider block mt-0.5">
                        {v.plate}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditVehicle(v);
                    }}
                    title="Editar nome e dados deste veículo"
                    className="cockpit-btn-secondary min-h-[48px] px-3.5 rounded-xl active:scale-95 text-[14px] font-black flex items-center space-x-1.5 transition-all shrink-0"
                  >
                    <Pencil size={16} />
                    <span>Editar</span>
                  </button>

                  {isActive ? (
                    <span className="min-h-[48px] px-3 rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] text-[14px] font-black tracking-wider uppercase flex items-center space-x-1 shrink-0">
                      <Check size={16} strokeWidth={3.5} />
                      <span>Ativo</span>
                    </span>
                  ) : (
                    <span className="text-[14px] cockpit-text-muted font-bold px-2 py-1 shrink-0">
                      Ativar
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-5 pt-4 border-t cockpit-divider flex flex-wrap items-center justify-between cockpit-wrap-2 text-base min-w-0">
                <div className="min-w-0">
                  <span className="text-[14px] cockpit-text-muted block font-bold uppercase">Odômetro</span>
                  <span className="font-mono-numbers font-black text-xl sm:text-2xl cockpit-text-primary">
                    {formatNumber(v.current_km)} km
                  </span>
                </div>
                <div className="text-right min-w-0">
                  <span className="text-[14px] cockpit-text-muted block font-bold uppercase">Tanque</span>
                  <span className="font-mono-numbers font-black text-xl sm:text-2xl cockpit-text-secondary">
                    {formatDecimal(v.fuel_level)} / {v.tank_capacity} L
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bloco Combustível & Odômetro do Veículo Ativo */}
      <div className="cockpit-card p-6 sm:p-8 flex flex-col space-y-6">
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-4">
          <div className="flex items-center space-x-4 min-w-0">
            <div className="cockpit-subcard w-14 h-14 text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Fuel size={30} />
            </div>
            <div className="min-w-0">
              <h3 className="text-2xl sm:text-3xl font-black cockpit-text-primary tracking-tight uppercase">
                Combustível & Odômetro
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenKmModal}
            className="cockpit-btn-odo min-h-[60px] px-6 active:scale-95 font-black text-base sm:text-lg flex items-center space-x-2.5 transition-all shrink-0"
          >
            <Gauge size={22} />
            <span>Atualizar Odômetro</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
          {/* Nível do Tanque */}
          <div className="cockpit-subcard p-5 sm:p-6 flex flex-col justify-between space-y-5 min-w-0">
            <div className="min-w-0">
              <span className="text-[14px] uppercase tracking-wider cockpit-text-muted font-black block mb-1">
                Volume Atual no Tanque
              </span>
              <div className="flex items-baseline flex-wrap cockpit-wrap-2">
                <span className="font-mono-numbers text-4xl sm:text-5xl font-black cockpit-text-primary">
                  {formatDecimal(activeVehicle.fuel_level)}
                </span>
                <span className="text-xl sm:text-2xl font-bold cockpit-text-muted">
                  / {activeVehicle.tank_capacity} L
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenFuelLevelModal}
              className="cockpit-btn-secondary w-full min-h-[60px] px-4 active:scale-98 font-black text-base sm:text-lg flex items-center justify-center space-x-2 transition-all"
            >
              <Droplet size={20} className="cockpit-droplet-icon shrink-0" />
              <span className="truncate">Ajustar Nível do Tanque (L)</span>
            </button>
          </div>

          {/* Consumo Médio */}
          <div className="cockpit-subcard p-5 sm:p-6 flex flex-col justify-between space-y-5 min-w-0">
            <div className="min-w-0">
              <span className="text-[14px] uppercase tracking-wider cockpit-text-muted font-black block mb-1">
                Consumo Médio do Veículo
              </span>
              <div className="flex items-baseline flex-wrap cockpit-wrap-2">
                <span className="font-mono-numbers text-4xl sm:text-5xl font-black text-[var(--accent-text)]">
                  {formatDecimal(activeVehicle.avg_consumption)}
                </span>
                <span className="text-xl sm:text-2xl font-bold cockpit-text-muted">km/L</span>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenConsumptionModal}
              className="cockpit-btn-secondary w-full min-h-[60px] px-4 active:scale-98 font-black text-base sm:text-lg flex items-center justify-center space-x-2 transition-all"
            >
              <Fuel size={20} className="text-[var(--accent-text)] shrink-0" />
              <span className="truncate">Editar Consumo Médio (km/L)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Histórico das Últimas Trocas com área dedicada de rolagem tátil */}
      <div className="cockpit-card p-6 sm:p-8 flex flex-col space-y-5">
        <div className="flex items-center space-x-3">
          <div className="cockpit-subcard w-12 h-12 rounded-2xl flex items-center justify-center cockpit-text-secondary shrink-0">
            <History size={26} />
          </div>
          <div className="min-w-0">
            <h3 className="text-2xl font-black cockpit-text-primary tracking-tight uppercase">
              Histórico de Trocas
            </h3>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="cockpit-subcard p-10 text-center cockpit-text-muted text-lg font-bold rounded-2xl">
            Nenhuma troca registrada ainda para este veículo.
          </div>
        ) : (
          <TouchScrollContainer
            className="max-h-[340px]"
            contentClassName="pr-1"
            ariaLabel="Histórico de trocas"
          >
            <table className="w-full text-left border-collapse table-fixed sm:table-auto">
              <thead>
                <tr className="border-b cockpit-divider text-[14px] font-black cockpit-text-muted uppercase tracking-wider">
                  <th className="py-3.5 px-3">Peça Substituída</th>
                  <th className="py-3.5 px-3 whitespace-nowrap">Odômetro</th>
                  <th className="py-3.5 px-3 text-right whitespace-nowrap">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y cockpit-divider text-base sm:text-lg font-bold">
                {history.map((record) => (
                  <tr key={record.id} className="transition-colors">
                    <td className="py-3.5 px-3 cockpit-text-primary font-black min-w-0">
                      <ExpandableText as="span" lines={1} text={record.part_name} />
                    </td>
                    <td className="py-3.5 px-3 font-mono-numbers cockpit-text-secondary whitespace-nowrap">
                      {formatNumber(record.change_km)} km
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono-numbers cockpit-text-muted whitespace-nowrap">
                      {formatShortDate(record.change_date)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TouchScrollContainer>
        )}
      </div>
    </TouchScrollContainer>
  );
};
