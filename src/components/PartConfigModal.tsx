import React, { useState, useEffect } from 'react';
import { X, Check, Wrench, Trash2, Info, Calendar, Gauge, CalendarClock } from 'lucide-react';
import { CategoryType, PartWithStats } from '../types';
import { addToIsoDate, formatDate, getTodayIso, formatNumber } from '../utils/calculations';

interface PartConfigModalProps {
  isOpen: boolean;
  partToEdit?: PartWithStats | null;
  currentVehicleKm: number;
  onClose: () => void;
  onSave: (data: {
    name: string;
    category: CategoryType;
    interval_km: number;
    interval_months: number;
    interval_days: number;
    last_change_km: number;
    last_change_date: string;
    due_date: string;
    partId?: number;
  }) => void;
  onDelete?: (partId: number) => void;
}

export const PartConfigModal: React.FC<PartConfigModalProps> = ({
  isOpen,
  partToEdit,
  currentVehicleKm,
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<CategoryType>('motor');
  const [intervalKm, setIntervalKm] = useState('10000');
  const [intervalMonths, setIntervalMonths] = useState('12');
  const [intervalDays, setIntervalDays] = useState('0');
  const [lastChangeKm, setLastChangeKm] = useState('0');
  const [lastChangeDate, setLastChangeDate] = useState(getTodayIso());
  const [dueDate, setDueDate] = useState('');
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setShowConfirmDelete(false);
      if (partToEdit) {
        setName(partToEdit.name);
        setCategory(partToEdit.category);
        setIntervalKm(String(partToEdit.interval_km));
        setIntervalMonths(String(partToEdit.interval_months));
        setIntervalDays(String(partToEdit.interval_days || 0));
        setLastChangeKm(String(partToEdit.last_change_km));
        setLastChangeDate(partToEdit.last_change_date || getTodayIso());
        setDueDate(partToEdit.due_date || '');
      } else {
        setName('');
        setCategory('motor');
        setIntervalKm('10000');
        setIntervalMonths('12');
        setIntervalDays('0');
        setLastChangeKm(String(currentVehicleKm));
        setLastChangeDate(getTodayIso());
        setDueDate('');
      }
    }
  }, [isOpen, partToEdit, currentVehicleKm]);

  if (!isOpen) return null;

  const isEditing = Boolean(partToEdit);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const kmInt = Math.max(0, parseInt(intervalKm, 10) || 0);
    const monthsInt = Math.max(0, parseInt(intervalMonths, 10) || 0);
    const daysInt = Math.max(0, parseInt(intervalDays, 10) || 0);
    const lastKmInt = Math.max(0, parseInt(lastChangeKm, 10) || 0);
    const dateStr = lastChangeDate || getTodayIso();

    onSave({
      name: name.trim(),
      category,
      interval_km: kmInt,
      interval_months: monthsInt,
      interval_days: daysInt,
      last_change_km: lastKmInt,
      last_change_date: dateStr,
      due_date: dueDate.trim(),
      partId: partToEdit?.id,
    });
    onClose();
  };

  const categories: { id: CategoryType; label: string }[] = [
    { id: 'motor', label: 'Motor' },
    { id: 'freios', label: 'Freios' },
    { id: 'eletrica', label: 'Elétrica' },
    { id: 'pneus', label: 'Pneus / Rodagem' },
  ];

  const quickKmPresets = [
    { label: '5 mil km', val: 5000 },
    { label: '10 mil km', val: 10000 },
    { label: '20 mil km', val: 20000 },
    { label: '30 mil km', val: 30000 },
    { label: '40 mil km', val: 40000 },
    { label: '50 mil km', val: 50000 },
    { label: 'Sem limite km', val: 0 },
  ];

  const quickMonthPresets = [
    { label: '6 meses', val: 6 },
    { label: '1 ano (12m)', val: 12 },
    { label: '2 anos (24m)', val: 24 },
    { label: '3 anos (36m)', val: 36 },
    { label: 'Sem meses', val: 0 },
  ];

  const quickDayPresets = [
    { label: '15 dias', val: 15 },
    { label: '30 dias', val: 30 },
    { label: '90 dias', val: 90 },
    { label: 'Sem dias', val: 0 },
  ];

  const kmVal = Math.max(0, parseInt(intervalKm, 10) || 0);
  const monthVal = Math.max(0, parseInt(intervalMonths, 10) || 0);
  const dayVal = Math.max(0, parseInt(intervalDays, 10) || 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="part-config-title"
      className="fixed top-0 right-0 bottom-0 left-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 animate-in fade-in duration-150"
    >
      <div className="cockpit-modal w-full max-w-xl rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col space-y-5 max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between space-x-3 pb-3 border-b cockpit-divider">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[var(--accent-muted)] border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Wrench size={24} />
            </div>
            <div className="min-w-0">
              <h3 id="part-config-title" className="text-xl sm:text-2xl font-black tracking-tight cockpit-text-primary truncate">
                {isEditing ? `Configurar: ${partToEdit?.name}` : 'Nova Peça de Reposição'}
              </h3>
              <p className="text-sm cockpit-text-muted">
                Defina os critérios por quilometragem, tempo ou data fixa
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="cockpit-btn-secondary w-14 h-14 rounded-2xl flex items-center justify-center transition-colors shrink-0"
          >
            <X size={26} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col space-y-5">
          {/* Nome da Peça */}
          <div>
            <label className="block text-sm font-semibold cockpit-text-secondary mb-1.5">
              Nome da Peça ou Fluido *
            </label>
            <input
              type="text"
              required
              placeholder="Ex: Óleo do Motor, Correia Dentada, Pastilhas..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="cockpit-input w-full h-14 px-4 rounded-2xl focus:border-[var(--accent)] focus:outline-none text-lg font-semibold"
            />
          </div>

          {/* Categoria */}
          <div>
            <label className="block text-sm font-semibold cockpit-text-secondary mb-1.5">
              Sistema / Categoria *
            </label>
            <div className="flex flex-wrap cockpit-wrap-2">
              {categories.map((c) => {
                const isSelected = category === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`flex-1 min-w-[115px] min-h-[56px] px-2 rounded-xl text-[14px] font-bold border transition-all ${
                      isSelected
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent-border)] shadow-md'
                        : 'cockpit-subcard hover:opacity-90'
                    }`}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 1. Intervalo por Quilometragem */}
          <div className="cockpit-subcard p-4 rounded-2xl flex flex-col space-y-3">
            <div className="flex items-center justify-between space-x-2">
              <label className="text-[14px] font-bold cockpit-text-primary flex items-center space-x-2">
                <Gauge size={18} className="text-[var(--accent-text)]" />
                <span>Intervalo por Quilometragem (km)</span>
              </label>
              <span className="text-[14px] cockpit-text-secondary font-mono-numbers font-bold">
                {kmVal > 0 ? `${formatNumber(kmVal)} km` : 'Desativado'}
              </span>
            </div>

            <input
              type="number"
              min="0"
              step="500"
              placeholder="Ex: 10000 (ou 0 se não usa km)"
              value={intervalKm}
              onChange={(e) => setIntervalKm(e.target.value)}
              className="cockpit-input w-full h-14 px-4 rounded-xl focus:border-[var(--accent)] focus:outline-none text-xl font-mono-numbers font-bold"
            />

            <div className="flex flex-wrap cockpit-wrap-2 pt-1">
              {quickKmPresets.map((p) => (
                <button
                  key={p.val}
                  type="button"
                  onClick={() => setIntervalKm(String(p.val))}
                  className={`min-h-[48px] px-3.5 py-2 rounded-xl text-[14px] font-bold border transition-all ${
                    kmVal === p.val
                      ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--accent-text)]'
                      : 'cockpit-btn-secondary'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Intervalo por Tempo (Meses / Dias) */}
          <div className="cockpit-subcard p-4 rounded-2xl flex flex-col space-y-3">
            <div className="flex items-center justify-between space-x-2">
              <label className="text-[14px] font-bold cockpit-text-primary flex items-center space-x-2">
                <Calendar size={18} className="cockpit-droplet-icon" />
                <span>Intervalo por Tempo (Meses e Dias)</span>
              </label>
              <span className="text-[14px] cockpit-text-secondary font-mono-numbers font-bold">
                {monthVal > 0 || dayVal > 0
                  ? [
                      monthVal > 0 ? `${monthVal}m` : '',
                      dayVal > 0 ? `${dayVal}d` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Desativado'}
              </span>
            </div>

            <div className="flex flex-col sm:flex-row space-y-2.5 sm:space-y-0 sm:space-x-3">
              <div className="flex-1 min-w-0">
                <label className="block text-[13px] font-semibold cockpit-text-secondary mb-1">
                  Meses
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Ex: 6, 12, 24"
                  value={intervalMonths}
                  onChange={(e) => setIntervalMonths(e.target.value)}
                  className="cockpit-input w-full h-14 px-4 rounded-xl focus:border-[var(--accent)] focus:outline-none text-xl font-mono-numbers font-bold"
                />
              </div>
              <div className="flex-1 min-w-0">
                <label className="block text-[13px] font-semibold cockpit-text-secondary mb-1">
                  Dias (opcional, ex.: 15 ou 30)
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Ex: 0, 15, 30"
                  value={intervalDays}
                  onChange={(e) => setIntervalDays(e.target.value)}
                  className="cockpit-input w-full h-14 px-4 rounded-xl focus:border-[var(--accent)] focus:outline-none text-xl font-mono-numbers font-bold"
                />
              </div>
            </div>

            <div className="flex flex-wrap cockpit-wrap-2 pt-1">
              {quickMonthPresets.map((p) => (
                <button
                  key={`m-${p.val}`}
                  type="button"
                  onClick={() => setIntervalMonths(String(p.val))}
                  className={`min-h-[46px] px-3 py-1.5 rounded-xl text-[13px] font-bold border transition-all ${
                    monthVal === p.val
                      ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--accent-text)]'
                      : 'cockpit-btn-secondary'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap cockpit-wrap-2">
              {quickDayPresets.map((p) => (
                <button
                  key={`d-${p.val}`}
                  type="button"
                  onClick={() => setIntervalDays(String(p.val))}
                  className={`min-h-[46px] px-3 py-1.5 rounded-xl text-[13px] font-bold border transition-all ${
                    dayVal === p.val
                      ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--accent-text)]'
                      : 'cockpit-btn-secondary'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Data Fixa de Vencimento (Opcional) */}
          <div className="cockpit-subcard p-4 rounded-2xl flex flex-col space-y-3">
            <div className="flex items-center justify-between space-x-2">
              <label className="text-[14px] font-bold cockpit-text-primary flex items-center space-x-2">
                <CalendarClock size={18} className="text-[var(--accent-text)]" />
                <span>Data Fixa de Vencimento (opcional)</span>
              </label>
              <span className="text-[14px] cockpit-text-secondary font-mono-numbers font-bold">
                {dueDate ? formatDate(dueDate) : 'Sem data fixa'}
              </span>
            </div>

            <div className="flex space-x-2">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="cockpit-input flex-1 min-w-0 h-14 px-3 rounded-xl focus:border-[var(--accent)] focus:outline-none text-[15px] font-mono-numbers font-bold"
              />
              {dueDate && (
                <button
                  type="button"
                  onClick={() => setDueDate('')}
                  className="cockpit-btn-secondary px-4 h-14 rounded-xl text-[14px] font-bold shrink-0"
                >
                  Limpar
                </button>
              )}
            </div>

            <div className="flex flex-wrap cockpit-wrap-2">
              <button
                type="button"
                onClick={() => setDueDate(addToIsoDate(lastChangeDate || getTodayIso(), 0, 30))}
                className="cockpit-btn-secondary min-h-[44px] px-3 rounded-xl text-[13px] font-bold"
              >
                +30 dias
              </button>
              <button
                type="button"
                onClick={() => setDueDate(addToIsoDate(lastChangeDate || getTodayIso(), 6, 0))}
                className="cockpit-btn-secondary min-h-[44px] px-3 rounded-xl text-[13px] font-bold"
              >
                +6 meses
              </button>
              <button
                type="button"
                onClick={() => setDueDate(addToIsoDate(lastChangeDate || getTodayIso(), 12, 0))}
                className="cockpit-btn-secondary min-h-[44px] px-3 rounded-xl text-[13px] font-bold"
              >
                +1 ano
              </button>
            </div>
          </div>

          {/* 4. Ponto de Partida / Última Troca */}
          <div className="cockpit-subcard p-4 rounded-2xl flex flex-col space-y-3">
            <span className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-bold block">
              Calibragem do Ciclo Atual (Última Troca)
            </span>

            <div className="flex flex-col sm:flex-row space-y-3 sm:space-y-0 sm:space-x-3">
              <div className="flex-1 min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1">
                  Km na Última Troca
                </label>
                <div className="flex space-x-2">
                  <input
                    type="number"
                    min="0"
                    value={lastChangeKm}
                    onChange={(e) => setLastChangeKm(e.target.value)}
                    className="cockpit-input flex-1 min-w-0 h-14 px-3 rounded-xl focus:border-[var(--accent)] focus:outline-none text-base font-mono-numbers font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setLastChangeKm(String(currentVehicleKm))}
                    title="Usar odômetro atual"
                    className="cockpit-btn-secondary px-3.5 h-14 rounded-xl text-[14px] font-bold shrink-0"
                  >
                    Km Atual
                  </button>
                </div>
              </div>

              <div className="flex-1 min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1">
                  Data da Última Troca
                </label>
                <div className="flex space-x-2">
                  <input
                    type="date"
                    value={lastChangeDate}
                    onChange={(e) => setLastChangeDate(e.target.value)}
                    className="cockpit-input flex-1 min-w-0 h-14 px-3 rounded-xl focus:border-[var(--accent)] focus:outline-none text-[14px] font-mono-numbers font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setLastChangeDate(getTodayIso())}
                    title="Definir data de hoje"
                    className="cockpit-btn-secondary px-3.5 h-14 rounded-xl text-[14px] font-bold shrink-0"
                  >
                    Hoje
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Dica da Regra de Alerta */}
          <div className="cockpit-subcard p-3.5 rounded-xl flex items-start space-x-2.5 text-[14px] cockpit-text-secondary leading-relaxed">
            <Info size={20} className="cockpit-status-warn shrink-0 mt-0.5" />
            <div>
              <strong className="cockpit-text-primary block font-bold mb-0.5">Como o aviso funciona:</strong>
              O cockpit calcula o desgaste pelo MAIOR entre km rodados, meses/dias decorridos e a data fixa de vencimento (usando data e hora do Android).
              Ao atingir <strong>80%</strong> do limite, o alerta fica em <strong>âmbar</strong>; ao atingir <strong>100%</strong> ou chegar na data, fica em <strong>vermelho</strong>.
            </div>
          </div>

          {/* Ações / Botões */}
          <div className="flex flex-col space-y-2.5 pt-2">
            <div className="cockpit-2col-grid">
              <button
                type="button"
                onClick={onClose}
                className="cockpit-btn-secondary h-16 rounded-2xl font-bold text-base active:scale-98 transition-all"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="h-16 rounded-2xl bg-[var(--accent)] hover:brightness-110 active:scale-98 text-[var(--accent-fg)] font-extrabold text-base shadow-[0_0_20px_rgba(var(--accent-rgb),0.4)] flex items-center justify-center space-x-2 transition-all"
              >
                <Check size={24} strokeWidth={3} />
                <span>Salvar Configuração</span>
              </button>
            </div>

            {isEditing && onDelete && (
              <div className="pt-2 border-t cockpit-divider flex justify-end">
                {showConfirmDelete ? (
                  <div className="flex items-center space-x-2 w-full justify-between">
                    <span className="text-[14px] cockpit-status-exp font-bold">Confirmar exclusão?</span>
                    <div className="flex space-x-2">
                      <button
                        type="button"
                        onClick={() => setShowConfirmDelete(false)}
                        className="cockpit-btn-secondary min-h-[56px] px-4 rounded-xl text-[14px] font-bold"
                      >
                        Não
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (partToEdit) onDelete(partToEdit.id);
                          onClose();
                        }}
                        className="min-h-[56px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-[14px] text-white font-extrabold"
                      >
                        Sim, Excluir
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowConfirmDelete(true)}
                    className="min-h-[56px] text-[14px] font-bold text-red-500 hover:text-red-400 flex items-center space-x-2 px-4 rounded-xl hover:bg-red-500/10 transition-colors"
                  >
                    <Trash2 size={18} />
                    <span>Excluir esta peça</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
