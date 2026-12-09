import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Check, AlertCircle, AlertTriangle, Wrench } from 'lucide-react';
import { PartWithStats } from '../types';
import {
  computeRepeatedNextDate,
  formatBrDateMask,
  formatKmWithDots,
  getTodayIso,
  isoToBrDate,
  validatePartFormFields,
} from '../utils/calculations';
import { useModalFocusAndScrollLock } from '../hooks/useModalFocusAndScrollLock';
import { TouchScrollContainer } from './TouchScrollContainer';
import { NumericModal } from './NumericModal';

interface RenewPartModalProps {
  isOpen: boolean;
  part: PartWithStats | null;
  currentVehicleKm: number;
  onClose: () => void;
  onSave: (data: {
    partId: number;
    changeKm: number;
    changeDateIso: string;
    nextChangeKm: number | null;
    nextChangeDateIso: string;
  }) => void;
}

type RenewKeypadField = 'changeKm' | 'changeDate' | 'nextKm' | 'nextDate' | null;

export const RenewPartModal: React.FC<RenewPartModalProps> = ({
  isOpen,
  part,
  currentVehicleKm,
  onClose,
  onSave,
}) => {
  const [changeKmText, setChangeKmText] = useState('');
  const [changeDateBr, setChangeDateBr] = useState('');
  const [nextKmText, setNextKmText] = useState('');
  const [nextDateBr, setNextDateBr] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeKeypadField, setActiveKeypadField] = useState<RenewKeypadField>(null);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusAndScrollLock(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen || !part) return;
    setErrorMsg(null);
    setActiveKeypadField(null);

    const todayIso = getTodayIso();
    setChangeKmText(formatKmWithDots(currentVehicleKm));
    setChangeDateBr(isoToBrDate(todayIso));

    const prevKmInterval =
      part.next_change_km !== null && part.next_change_km > part.last_change_km
        ? part.next_change_km - part.last_change_km
        : null;
    setNextKmText(
      prevKmInterval !== null ? formatKmWithDots(currentVehicleKm + prevKmInterval) : ''
    );

    const nextIso = computeRepeatedNextDate(
      part.last_change_date,
      part.next_change_date,
      todayIso
    );
    setNextDateBr(nextIso ? isoToBrDate(nextIso) : '');
  }, [isOpen, part, currentVehicleKm]);

  const liveValidation = useMemo(
    () =>
      validatePartFormFields({
        requireName: false,
        lastKmText: changeKmText,
        lastDateBr: changeDateBr,
        nextKmText,
        nextDateBr,
        currentVehicleKm,
      }),
    [changeKmText, changeDateBr, nextKmText, nextDateBr, currentVehicleKm]
  );

  if (!isOpen || !part) return null;

  const todayBr = isoToBrDate(getTodayIso());

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = validatePartFormFields({
      requireName: false,
      lastKmText: changeKmText,
      lastDateBr: changeDateBr,
      nextKmText,
      nextDateBr,
      currentVehicleKm,
    });

    if (!res.valid) {
      setErrorMsg(res.error || 'Confira os campos da troca.');
      return;
    }

    setErrorMsg(null);
    onSave({
      partId: part.id,
      changeKm: res.parsedLastKm,
      changeDateIso: res.parsedLastDateIso,
      nextChangeKm: res.parsedNextKm,
      nextChangeDateIso: res.parsedNextDateIso,
    });
    onClose();
  };

  const keypadConfig = (() => {
    switch (activeKeypadField) {
      case 'changeKm':
        return {
          title: 'Km da troca',
          subtitle: part.name,
          mode: 'km' as const,
          unit: 'km',
          initialText: changeKmText,
          allowEmpty: false,
          onConfirmText: (txt: string) => {
            setErrorMsg(null);
            setChangeKmText(txt || '0');
            setActiveKeypadField(null);
          },
        };
      case 'changeDate':
        return {
          title: 'Data da troca',
          subtitle: part.name,
          mode: 'date' as const,
          unit: '',
          initialText: changeDateBr,
          allowEmpty: false,
          onConfirmText: (txt: string) => {
            setErrorMsg(null);
            setChangeDateBr(txt);
            setActiveKeypadField(null);
          },
        };
      case 'nextKm':
        return {
          title: 'Próxima troca em km',
          subtitle: part.name,
          mode: 'km' as const,
          unit: 'km',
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
          title: 'Próxima troca em data',
          subtitle: part.name,
          mode: 'date' as const,
          unit: '',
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
        aria-labelledby="renew-part-title"
        tabIndex={-1}
        className="fixed top-0 right-0 bottom-0 left-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 animate-in fade-in duration-150"
      >
        <div className="cockpit-modal cockpit-modal-frame w-full max-w-2xl p-4 sm:p-5 shadow-2xl flex flex-col min-w-0">
          {/* Header */}
          <div className="flex items-center justify-between space-x-3 pb-2.5 border-b cockpit-divider shrink-0 min-w-0">
            <div className="flex items-center space-x-2.5 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-xl bg-[var(--accent-muted)] border border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                <Wrench size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <h3
                  id="renew-part-title"
                  className="text-lg sm:text-xl font-black tracking-tight cockpit-text-primary uppercase truncate"
                >
                  Registrar Troca: {part.name}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="cockpit-btn-secondary w-14 h-14 min-w-[56px] min-h-[56px] flex items-center justify-center shrink-0"
            >
              <X size={24} />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col min-w-0 mt-3">
            <TouchScrollContainer
              className="flex-1 min-h-0"
              contentClassName="flex flex-col space-y-3 pr-1 pb-1"
              ariaLabel="Campos de registro de troca"
            >
              <div className="cockpit-subcard p-3 flex flex-col space-y-2 min-w-0">
                <span className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-black block">
                  TROCA REALIZADA
                </span>
                <div className="cockpit-2col-grid">
                  <div className="min-w-0">
                    <label
                      htmlFor="renew-change-km"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Km da troca
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="renew-change-km"
                        type="text"
                        inputMode="none"
                        value={changeKmText}
                        onClick={() => setActiveKeypadField('changeKm')}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setChangeKmText(formatKmWithDots(e.target.value));
                        }}
                        className="cockpit-input flex-1 min-w-0 h-[52px] px-3 focus:border-[var(--accent)] focus:outline-none text-[17px] font-mono-numbers font-black cursor-pointer"
                      />
                      <span className="text-[14px] font-black cockpit-text-muted shrink-0">km</span>
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor="renew-change-date"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Data da troca
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="renew-change-date"
                        type="text"
                        inputMode="none"
                        maxLength={10}
                        placeholder="dd/mm/aaaa"
                        value={changeDateBr}
                        onClick={() => setActiveKeypadField('changeDate')}
                        onChange={(e) => {
                          setErrorMsg(null);
                          setChangeDateBr(formatBrDateMask(e.target.value));
                        }}
                        className="cockpit-input flex-1 min-w-0 h-[52px] px-3 focus:border-[var(--accent)] focus:outline-none text-[16px] font-mono-numbers font-black cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          setChangeDateBr(todayBr);
                        }}
                        className="cockpit-btn-secondary h-[52px] px-3 text-[14px] font-black shrink-0"
                      >
                        Hoje
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="cockpit-subcard p-3 flex flex-col space-y-2 min-w-0">
                <span className="text-[14px] uppercase tracking-wider cockpit-text-secondary font-black block">
                  PRÓXIMA TROCA — vale o que chegar primeiro
                </span>
                <div className="cockpit-2col-grid">
                  <div className="min-w-0">
                    <label
                      htmlFor="renew-next-km"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Próxima troca em km
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="renew-next-km"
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
                      htmlFor="renew-next-date"
                      className="block text-[14px] font-bold cockpit-text-secondary mb-1"
                    >
                      Próxima troca em data
                    </label>
                    <div className="flex items-center space-x-1.5">
                      <input
                        id="renew-next-date"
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

            <div className="cockpit-2col-grid pt-3 mt-2 border-t cockpit-divider shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="cockpit-btn-secondary min-h-[54px] font-black text-[15px] active:scale-98 transition-all"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="cockpit-btn-primary min-h-[54px] hover:brightness-110 active:scale-98 font-black text-[15px] flex items-center justify-center space-x-2 transition-all"
              >
                <Check size={20} strokeWidth={3} />
                <span>Salvar</span>
              </button>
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
          initialValue={0}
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
