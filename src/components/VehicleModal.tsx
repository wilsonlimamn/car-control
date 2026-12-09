import React, { useState, useEffect, useRef } from 'react';
import { X, Check, Car } from 'lucide-react';
import { Vehicle } from '../types';
import { useModalFocusAndScrollLock } from '../hooks/useModalFocusAndScrollLock';
import { TouchScrollContainer } from './TouchScrollContainer';

interface VehicleModalProps {
  isOpen: boolean;
  vehicleToEdit?: Vehicle | null;
  onClose: () => void;
  onSave: (name: string, plate: string, km: number, tank: number, consumption: number, vehicleId?: number) => void;
}

export const VehicleModal: React.FC<VehicleModalProps> = ({
  isOpen,
  vehicleToEdit,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [km, setKm] = useState('50000');
  const [tank, setTank] = useState('55');
  const [consumption, setConsumption] = useState('11.5');
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusAndScrollLock(isOpen, dialogRef);

  useEffect(() => {
    if (isOpen) {
      if (vehicleToEdit) {
        setName(vehicleToEdit.name);
        setPlate(vehicleToEdit.plate || '');
        setKm(String(vehicleToEdit.current_km));
        setTank(String(vehicleToEdit.tank_capacity));
        setConsumption(String(vehicleToEdit.avg_consumption));
      } else {
        setName('');
        setPlate('');
        setKm('50000');
        setTank('55');
        setConsumption('11.5');
      }
    }
  }, [isOpen, vehicleToEdit]);

  if (!isOpen) return null;

  const isEditing = Boolean(vehicleToEdit);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const kmNum = Math.max(0, parseInt(km.replace(/\D/g, ''), 10) || 0);
    const tankNum = Math.max(1, parseFloat(tank.replace(',', '.')) || 50);
    const consNum = Math.max(1, parseFloat(consumption.replace(',', '.')) || 10);
    onSave(name.trim(), plate.trim().toUpperCase(), kmNum, tankNum, consNum, vehicleToEdit?.id);
    onClose();
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vehicle-modal-title"
      tabIndex={-1}
      className="fixed top-0 right-0 bottom-0 left-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 animate-in fade-in duration-150"
    >
      <div className="cockpit-modal cockpit-modal-frame w-full max-w-lg p-4 sm:p-6 shadow-2xl flex flex-col min-w-0">
        <div className="flex items-center justify-between space-x-3 pb-3 border-b cockpit-divider min-w-0 shrink-0">
          <div className="flex items-center space-x-3 min-w-0 flex-1">
            <div className="w-12 h-12 rounded-2xl bg-accent/15 border border-accent/30 text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Car size={26} />
            </div>
            <div className="min-w-0 flex-1">
              <h3 id="vehicle-modal-title" className="text-xl font-bold tracking-tight cockpit-text-primary truncate">
                {isEditing ? 'Editar Veículo' : 'Adicionar Veículo'}
              </h3>
              <p className="text-[14px] cockpit-text-muted truncate">
                {isEditing ? 'Altere o nome, placa ou dados do carro' : 'Cadastre um novo carro no painel'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="cockpit-btn-secondary w-14 h-14 min-w-[56px] min-h-[56px] flex items-center justify-center shrink-0"
          >
            <X size={26} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col min-w-0 mt-3">
          <TouchScrollContainer
            className="flex-1 min-h-0"
            contentClassName="flex flex-col space-y-4 pr-1 pb-2"
            ariaLabel="Formulário de veículo"
          >
            <div>
              <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
                Modelo / Nome do Carro *
              </label>
              <input
                type="text"
                required
                placeholder="Ex: Corolla XEi 2.0"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="cockpit-input w-full h-[52px] px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-semibold"
              />
            </div>

            <div className="cockpit-2col-grid">
              <div className="min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
                  Placa
                </label>
                <input
                  type="text"
                  placeholder="Ex: BRA2E19"
                  value={plate}
                  onChange={(e) => setPlate(e.target.value.toUpperCase())}
                  className="cockpit-input w-full h-[52px] px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers uppercase"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
                  Odômetro Atual (km) *
                </label>
                <input
                  type="number"
                  required
                  min="0"
                  value={km}
                  onChange={(e) => setKm(e.target.value)}
                  className="cockpit-input w-full h-[52px] px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
                />
              </div>
            </div>

            <div className="cockpit-2col-grid">
              <div className="min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
                  Tanque (Litros) *
                </label>
                <input
                  type="number"
                  required
                  inputMode="decimal"
                  step="any"
                  min="1"
                  max="500"
                  value={tank}
                  onChange={(e) => setTank(e.target.value)}
                  className="cockpit-input w-full h-[52px] px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
                  Consumo Médio (km/L) *
                </label>
                <input
                  type="number"
                  required
                  inputMode="decimal"
                  step="any"
                  min="1"
                  max="60"
                  value={consumption}
                  onChange={(e) => setConsumption(e.target.value)}
                  className="cockpit-input w-full h-[52px] px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
                />
              </div>
            </div>
          </TouchScrollContainer>

          <div className="cockpit-2col-grid pt-3 border-t cockpit-divider shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="cockpit-btn-secondary h-14 min-h-[56px] font-bold text-base active:scale-98 transition-all"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="cockpit-btn-primary h-14 min-h-[56px] hover:brightness-110 active:scale-98 font-extrabold text-base flex items-center justify-center space-x-2 transition-all"
            >
              <Check size={24} strokeWidth={3} />
              <span>Salvar</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
