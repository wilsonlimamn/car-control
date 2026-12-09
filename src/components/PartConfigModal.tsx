import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Check, Wrench, Trash2, AlertCircle, AlertTriangle } from 'lucide-react';
import { CategoryType, PartWithStats } from '../types';
import {
  formatBrDateMask,
  formatKmWithDots,
  getTodayIso,
  isoToBrDate,
  validatePartFormFields,
} from '../utils/calculations';
import { useModalFocusAndScrollLock } from '../hooks/useModalFocusAndScrollLock';
import { TouchScrollContainer } from './TouchScrollContainer';
import { NumericModal } from './NumericModal';

interface PartConfigModalProps {
  isOpen: boolean;
  partToEdit?: PartWithStats | null;
  currentVehicleKm: number;
  onClose: () => void;
  onSave: (data: {
    name: string;
    category: CategoryType;
    last_change_km: number;
    last_change_date: string;
    next_change_km: number | null;
    next_change_date: string;
    partId?: number;
  }) => void;
  onDelete?: (partId: number) => void;
}

type KeypadField = 'lastKm' | 'lastDate' | 'nextKm' | 'nextDate' | null;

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
  const [lastKmText, setLastKmText] = useState('');
  const [lastDateBr, setLastDateBr] = useState('');
  const [nextKmText, setNextKmText] = useState('');
  const [nextDateBr, setNextDateBr] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [activeKeypadField, setActiveKeypadField] = useState<KeypadField>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusAndScrollLock(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setShowConfirmDelete(false);
    setActiveKeypadField(null);

    if (partToEdit) {
      setName(partToEdit.name);
      setCategory(partToEdit.category);
      setLastKmText(formatKmWithDots(partToEdit.last_change_km));
      setLastDateBr(isoToBrDate(partToEdit.last_change_date || getTodayIso()));
      setNextKmText(
        typeof partToEdit.next_change_km === 'number' && partToEdit.next_change_km > 0
          ? formatKmWithDots(partToEdit.next_change_km)
          : ''
      );
      setNextDateBr(partToEdit.next_change_date ? isoToBrDate(partToEdit.next_change_date) : '');
    } else {
      setName('');
      setCategory('motor');
      setLastKmText(formatKmWithDots(currentVehicleKm));
      setLastDateBr(isoToBrDate(getTodayIso()));
      setNextKmText('');
      setNextDateBr('');
    }
  }, [isOpen, partToEdit, currentVehicleKm]);

  const liveValidation = useMemo(
    () =>
      validatePartFormFields({
        name,
        requireName: true,
        lastKmText,
        lastDateBr,
        nextKmText,
        nextDateBr,
        currentVehicleKm,
      }),
    [name, lastKmText, lastDateBr, nextKmText, nextDateBr, currentVehicleKm]
  );

  if (!isOpen) return null;

  const isEditing = Boolean(partToEdit);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = validatePartFormFields({
      name,
      requireName: true,
      lastKmText,
      lastDateBr,
      nextKmText,
      nextDateBr,
      currentVehicleKm,
    });

    if (!res.valid) {
      setErrorMsg(res.error || 'Confira os campos obrigatórios.');
      return;
    }

    setErrorMsg(null);
    onSave({
      name: name.trim(),
      category,
      last_change_km: res.parsedLastKm,
      last_change_date: res.parsedLastDateIso,
      next_change_km: res.parsedNextKm,
      next_change_date: res.parsedNextDateIso,
      partId: partToEdit?.id,
    });
    onClose();
  };

  const categories: { id: CategoryType; label: string }[] = [
    { id: 'motor', label: 'Motor' },
    { id: 'freios', label: 'Freios' },
    { id: 'eletrica', label: 'Elétrica' },
    { id: 'pneus', label: 'Pneus' },
  ];

  const todayBr = isoToBrDate(getTodayIso());

  const keypadConfig = (() => {
    switch (activeKeypadField) {
      case 'lastKm':
        return {
          title: 'Km da Última Troca',
          subtitle: name.trim() || 'Peça ou fluido',
          mode: 'km' as const,
          unit: 'km',
          initialValue: 0,
          initialText: lastKmText,
          allowEmpty: false,
          onConfirmText: (txt: string) => {
            setErrorMsg(null);
            setLastKmText(txt || '0');
            setActiveKeypadField(null);
          },
        };
      case 'lastDate':
        return {
          title: 'Data da Última Troca',
          subtitle: 'Digite dd/mm/aaaa ou toque em Hoje',
          mode: 'date' as const,
          unit: '',
          initialValue: 0,
          initialText: lastDateBr,
          allowEmpty: false,
          onConfirmText: (txt: string) => {
            setErrorMsg(null);
            setLastDateBr(txt);
            setActiveKeypadField(null);
          },
        };
      case 'nextKm':
        return {
          title: 'Próxima Troca (km)',
          subtitle: 'Deixe vazio se controlar apenas por data',
          mode: 'km' as const,
          unit: 'km',
          initialValue: 0,
          initialText: nextKmText,
          allowEmpty: true,
          onConfirmText: (txt: string) => {
            setErrorMsg(null);
            setNextKmText(txt);
            setActiveKeypadField(null);
          },
        };
      case 'nextDate':
        return {
          title: 'Próxima Troca (Data)',
          subtitle: 'Digite dd/mm/aaaa ou limpe para só km',
          mode: 'date' as const,
          unit: '',
          initialValue: 0,
          initialText: nextDateBr,
          allowEmpty: true,
          onConfirmText: (txt: string) => {
            setErrorMsg(null);
            setNextDateBr(txt);
            setActiveKeypadField(null);
          },
        };
      default:
        return null;
    }
  })();

  return (
    <>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="part-config-title"
        tabIndex={-1}
        className="fixed top-0 right-0 bottom-0 left-0 z-50 flex items-center justify-center p-2 sm:p-3 bg-black/80 animate-in fade-in duration-150"
      >
        <div className="cockpit-modal cockpit-modal-frame w-full max-w-4xl p-3 sm:p-4 shadow-2xl flex flex-col min-w-0">
          {/* Cabeçalho compacto */}
          <div className="flex items-center justify-between space-x-3 pb-2 border-b cockpit-divider shrink-0 min-w-0">
            <div className="flex items-center space-x-2.5 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-[var(--accent-muted)] border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                <Wrench size={20} />
              </div>
              <h3
                id="part-config-title"
                className="text-lg sm:text-xl font-black tracking-tight cockpit-text-primary uppercase truncate"
              >
                {isEditing ? 'Editar Peça' : 'Nova Peça'}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="cockpit-btn-secondary w-14 h-14 min-w-[56px] min-h-[56px] flex items-center justify-center transition-colors shrink-0"
            >
              <X size={24} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col min-w-0 mt-2.5">
            <TouchScrollContainer
              className="flex-1 min-h-0"
              contentClassName="flex flex-col space-y-2.5 pr-1 pb-1"
              ariaLabel="Campos da peça"
            >
              {/* Linha 1: Nome da peça (esq) + Sistema 4 botões (dir) */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end min-w-0">
                <div className="md:col-span-5 min-w-0">
                  <label
                    htmlFor="part-name-input"
                    className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                  >
                    Nome da peça *
                  </label>
                  <input
                    id="part-name-input"
                    type="text"
                    placeholder="Ex: Óleo do Motor, Pastilhas..."
                    value={name}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setName(e.target.value);
                    }}
                    className="cockpit-input w-full h-[52px] px-3.5 focus:border-[var(--accent)] focus:outline-none text-[16px] font-bold"
                  />
                </div>

                <div className="md:col-span-7 min-w-0">
                  <span className="block text-[14px] font-bold cockpit-text-secondary mb-1">
                    Sistema *
                  </span>
                  <div className="cockpit-grid-4">
                    {categories.map((c) => {
                      const isSelected = category === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setCategory(c.id)}
                          className={`h-[52px] px-2 text-[14px] font-black transition-all truncate ${
                            isSelected
                              ? 'cockpit-btn-primary'
                              : 'cockpit-subcard cockpit-text-primary hover:opacity-90'
                          }`}
                        >
                          {c.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Linha 2: ÚLTIMA TROCA (Km e Data lado a lado) */}
              <div className="cockpit-subcard p-2.5 sm:p-3 flex flex-col space-y-1.5 min-w-0">
                <span className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-black block">
                  ÚLTIMA TROCA
                </span>

                <div className="cockpit-2col-grid">
                  <div className="min-w-0">
                    <label
                      htmlFor="part-last-km"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Km
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="part-last-km"
                        type="text"
                        inputMode="none"
                        placeholder="0"
                        value={lastKmText}
                        onClick={() => setActiveKeypadField('lastKm')}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setLastKmText(formatKmWithDots(e.target.value));
                        }}
                        className="cockpit-input flex-1 min-w-0 h-[52px] px-3 focus:border-[var(--accent)] focus:outline-none text-[17px] font-mono-numbers font-black cursor-pointer"
                      />
                      <span className="text-[14px] font-black cockpit-text-muted shrink-0">km</span>
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor="part-last-date"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Data
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="part-last-date"
                        type="text"
                        inputMode="none"
                        maxLength={10}
                        placeholder="dd/mm/aaaa"
                        value={lastDateBr}
                        onClick={() => setActiveKeypadField('lastDate')}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setLastDateBr(formatBrDateMask(e.target.value));
                        }}
                        className="cockpit-input flex-1 min-w-0 h-[52px] px-3 focus:border-[var(--accent)] focus:outline-none text-[16px] font-mono-numbers font-black cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setLastDateBr(todayBr);
                        }}
                        className="cockpit-btn-secondary h-[52px] px-3 text-[14px] font-black shrink-0"
                      >
                        Hoje
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Linha 3: PRÓXIMA TROCA — vale o que chegar primeiro */}
              <div className="cockpit-subcard p-2.5 sm:p-3 flex flex-col space-y-1.5 min-w-0">
                <span className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-black block">
                  PRÓXIMA TROCA — vale o que chegar primeiro
                </span>

                <div className="cockpit-2col-grid">
                  <div className="min-w-0">
                    <label
                      htmlFor="part-next-km"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Km
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="part-next-km"
                        type="text"
                        inputMode="none"
                        placeholder="Opcional"
                        value={nextKmText}
                        onClick={() => setActiveKeypadField('nextKm')}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setNextKmText(formatKmWithDots(e.target.value));
                        }}
                        className="cockpit-input flex-1 min-w-0 h-[52px] px-3 focus:border-[var(--accent)] focus:outline-none text-[17px] font-mono-numbers font-black cursor-pointer"
                      />
                      {nextKmText ? (
                        <button
                          type="button"
                          aria-label="Limpar próximo km"
                          onClick={() => {
                            setErrorMsg(null);
                            setNextKmText('');
                          }}
                          className="cockpit-btn-secondary h-[52px] px-2.5 text-[14px] font-black shrink-0"
                        >
                          Limpar
                        </button>
                      ) : (
                        <span className="text-[14px] font-black cockpit-text-muted shrink-0">km</span>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor="part-next-date"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Data
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="part-next-date"
                        type="text"
                        inputMode="none"
                        maxLength={10}
                        placeholder="dd/mm/aaaa"
                        value={nextDateBr}
                        onClick={() => setActiveKeypadField('nextDate')}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setNextDateBr(formatBrDateMask(e.target.value));
                        }}
                        className="cockpit-input flex-1 min-w-0 h-[52px] px-3 focus:border-[var(--accent)] focus:outline-none text-[16px] font-mono-numbers font-black cursor-pointer"
                      />
                      {nextDateBr ? (
                        <button
                          type="button"
                          aria-label="Limpar próxima data"
                          onClick={() => {
                            setErrorMsg(null);
                            setNextDateBr('');
                          }}
                          className="cockpit-btn-secondary h-[52px] px-2.5 text-[14px] font-black shrink-0"
                        >
                          Limpar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setNextDateBr(todayBr);
                          }}
                          className="cockpit-btn-secondary h-[52px] px-3 text-[14px] font-black shrink-0"
                        >
                          Hoje
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Validação bloqueante (erro) ou aviso não-bloqueante */}
              {errorMsg && (
                <div
                  role="alert"
                  className="cockpit-alert-exp cockpit-alert-strip-box px-3 py-2 flex items-center space-x-2 text-[14px] font-bold"
                >
                  <AlertCircle size={18} className="shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {!errorMsg && liveValidation.valid && liveValidation.warning && (
                <div
                  role="status"
                  className="cockpit-alert-warn cockpit-alert-strip-box px-3 py-2 flex items-center space-x-2 text-[14px] font-bold"
                >
                  <AlertTriangle size={18} className="shrink-0" />
                  <span>{liveValidation.warning}</span>
                </div>
              )}
            </TouchScrollContainer>

            {/* Rodapé fixo */}
            <div className="pt-2.5 mt-2 border-t cockpit-divider shrink-0 flex flex-wrap items-center justify-between cockpit-wrap-2">
              {isEditing && onDelete ? (
                showConfirmDelete ? (
                  <div className="flex items-center space-x-2 w-full justify-between">
                    <span className="text-[14px] cockpit-status-exp font-black">
                      Confirmar exclusão?
                    </span>
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={() => setShowConfirmDelete(false)}
                        className="cockpit-btn-secondary min-h-[52px] px-4 text-[14px] font-black"
                      >
                        Não
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (partToEdit) onDelete(partToEdit.id);
                          onClose();
                        }}
                        className="min-h-[52px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-[14px] text-white font-black"
                      >
                        Sim, Excluir
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowConfirmDelete(true)}
                      className="min-h-[52px] px-4 rounded-2xl text-[15px] font-black text-red-500 hover:bg-red-500/10 border border-red-500/35 flex items-center space-x-1.5 shrink-0"
                    >
                      <Trash2 size={18} />
                      <span>Excluir</span>
                    </button>
                    <div className="flex items-center space-x-2.5 flex-1 justify-end">
                      <button
                        type="button"
                        onClick={onClose}
                        className="cockpit-btn-secondary min-h-[52px] px-5 sm:px-7 font-black text-[15px] active:scale-98 transition-all"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="cockpit-btn-primary min-h-[52px] px-6 sm:px-8 hover:brightness-110 active:scale-98 font-black text-[15px] flex items-center justify-center space-x-2 transition-all"
                      >
                        <Check size={20} strokeWidth={3} />
                        <span>Salvar</span>
                      </button>
                    </div>
                  </>
                )
              ) : (
                <div className="cockpit-2col-grid w-full">
                  <button
                    type="button"
                    onClick={onClose}
                    className="cockpit-btn-secondary min-h-[52px] font-black text-[15px] active:scale-98 transition-all"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="cockpit-btn-primary min-h-[52px] hover:brightness-110 active:scale-98 font-black text-[15px] flex items-center justify-center space-x-2 transition-all"
                  >
                    <Check size={20} strokeWidth={3} />
                    <span>Salvar</span>
                  </button>
                </div>
              )}
            </div>
          </form>
        </div>
      </div>

      {keypadConfig && (
        <NumericModal
          isOpen={true}
          zIndexClass="z-[60]"
          title={keypadConfig.title}
          subtitle={keypadConfig.subtitle}
          mode={keypadConfig.mode}
          unit={keypadConfig.unit}
          initialValue={keypadConfig.initialValue}
          initialText={keypadConfig.initialText}
          allowEmpty={keypadConfig.allowEmpty}
          onConfirm={() => {}}
          onConfirmText={keypadConfig.onConfirmText}
          onClose={() => setActiveKeypadField(null)}
        />
      )}
    </>
  );
};
