import React, { useState, useEffect } from 'react';
import { X, Check, Wrench, Trash2, Info, Calendar, Gauge, CalendarClock } from 'lucide-react';
import { CategoryType, PartWithStats } from '../types';
import { formatShortDate, getTodayIso, formatNumber } from '../utils/calculations';
import { ExpandableText } from './ExpandableText';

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
      <div className="cockpit-modal w-full max-w-2xl rounded-3xl p-4 sm:p-6 shadow-2xl flex flex-col space-y-4 max-h-[94vh] overflow-y-auto min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between space-x-3 pb-3 border-b cockpit-divider min-w-0">
          <div className="flex items-center space-x-3 min-w-0 flex-1">
            <div className="w-12 h-12 rounded-2xl bg-[var(--accent-muted)] border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Wrench size={24} />
            </div>
            <div className="min-w-0 flex-1">
              <ExpandableText
                as="h3"
                lines={1}
                text={isEditing ? `Configurar: ${partToEdit?.name}` : 'Nova Peça de Reposição'}
                className="text-xl sm:text-2xl font-black tracking-tight cockpit-text-primary"
              />
              <p className="text-[14px] cockpit-text-muted truncate">
                Critérios por quilometragem, tempo ou data fixa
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

        <form onSubmit={handleSubmit} className="flex flex-col space-y-4 min-w-0">
          {/* Nome da Peça */}
          <div>
            <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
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
            <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1.5">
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
                    className={`flex-1 min-w-[115px] min-h-[50px] px-2 rounded-xl text-[14px] font-bold border transition-all ${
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

          {/* 1 e 3 lado a lado em tela larga: Intervalo Km + Data Fixa */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 min-w-0">
            {/* Intervalo por Quilometragem */}
            <div className="cockpit-subcard p-3.5 rounded-2xl flex flex-col space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between cockpit-wrap-2">
                <label className="text-[14px] font-bold cockpit-text-primary flex items-center space-x-2">
                  <Gauge size={18} className="text-[var(--accent-text)] shrink-0" />
                  <span>Intervalo (km)</span>
                </label>
                <span className="text-[14px] cockpit-text-secondary font-mono-numbers font-bold">
                  {kmVal > 0 ? `${formatNumber(kmVal)} km` : 'Desativado'}
                </span>
              </div>

              <input
                type="number"
                min="0"
                step="500"
                placeholder="0 = desativado"
                value={intervalKm}
                onChange={(e) => setIntervalKm(e.target.value)}
                className="cockpit-input w-full h-14 px-4 rounded-xl focus:border-[var(--accent)] focus:outline-none text-xl font-mono-numbers font-bold"
              />
            </div>

            {/* Data Fixa de Vencimento (Opcional) */}
            <div className="cockpit-subcard p-3.5 rounded-2xl flex flex-col space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center justify-between cockpit-wrap-2">
                <label className="text-[14px] font-bold cockpit-text-primary flex items-center space-x-2">
                  <CalendarClock size={18} className="text-[var(--accent-text)] shrink-0" />
                  <span>Data Fixa (opcional)</span>
                </label>
                <span className="text-[14px] cockpit-text-secondary font-mono-numbers font-bold">
                  {dueDate ? formatShortDate(dueDate) : 'Sem data fixa'}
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
                    className="cockpit-btn-secondary px-3.5 h-14 rounded-xl text-[14px] font-bold shrink-0"
                  >
                    Limpar
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 2. Intervalo por Tempo (Meses / Dias) */}
          <div className="cockpit-subcard p-3.5 rounded-2xl flex flex-col space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between cockpit-wrap-2">
              <label className="text-[14px] font-bold cockpit-text-primary flex items-center space-x-2">
                <Calendar size={18} className="cockpit-droplet-icon shrink-0" />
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
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1">
                  Meses (0 = desativado)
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
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1">
                  Dias (0 = desativado)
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
          </div>

          {/* 4. Última Troca */}
          <div className="cockpit-subcard p-3.5 rounded-2xl flex flex-col space-y-2.5 min-w-0">
            <span className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-bold block">
              Última Troca
            </span>

            <div className="flex flex-col sm:flex-row space-y-2.5 sm:space-y-0 sm:space-x-3">
              <div className="flex-1 min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1">
                  Km na Última Troca
                </label>
                <input
                  type="number"
                  min="0"
                  value={lastChangeKm}
                  onChange={(e) => setLastChangeKm(e.target.value)}
                  className="cockpit-input w-full min-w-0 h-14 px-3.5 rounded-xl focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
                />
              </div>

              <div className="flex-1 min-w-0">
                <label className="block text-[14px] font-semibold cockpit-text-secondary mb-1">
                  Data da Última Troca
                </label>
                <input
                  type="date"
                  value={lastChangeDate}
                  onChange={(e) => setLastChangeDate(e.target.value)}
                  className="cockpit-input w-full min-w-0 h-14 px-3.5 rounded-xl focus:border-[var(--accent)] focus:outline-none text-[15px] font-mono-numbers font-bold"
                />
              </div>
            </div>
          </div>

          {/* Resumo curto da regra de alerta */}
          <div className="cockpit-subcard px-3.5 py-2.5 rounded-xl flex items-center space-x-2.5 text-[14px] cockpit-text-secondary leading-snug">
            <Info size={18} className="cockpit-status-warn shrink-0" />
            <span>
              Vence pelo maior critério (km, tempo ou data): <strong>80%</strong> âmbar, <strong>100%</strong> vermelho.
            </span>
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
                <span>Salvar</span>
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
