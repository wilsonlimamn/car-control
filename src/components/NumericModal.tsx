import React, { useState, useEffect, useRef } from 'react';
import { Delete, X, Check, Fuel, Calendar } from 'lucide-react';
import {
  brDateToIso,
  formatBrDateMask,
  formatDecimal,
  formatKmWithDots,
  getTodayIso,
  isoToBrDate,
} from '../utils/calculations';
import { useModalFocusAndScrollLock } from '../hooks/useModalFocusAndScrollLock';

export type NumericModalMode = 'number' | 'km' | 'date';

interface NumericModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  initialValue: number;
  initialText?: string;
  unit: string;
  mode?: NumericModalMode;
  allowDecimals?: boolean;
  allowEmpty?: boolean;
  zIndexClass?: string;
  deductFuelOption?: {
    currentKm: number;
    fuelLevel: number;
    avgConsumption: number;
  };
  onConfirm: (val: number, deductFuel?: boolean) => void;
  onConfirmText?: (formattedText: string) => void;
  onClose: () => void;
}

export const NumericModal: React.FC<NumericModalProps> = ({
  isOpen,
  title,
  subtitle,
  initialValue,
  initialText,
  unit,
  mode = 'number',
  allowDecimals = false,
  allowEmpty = false,
  zIndexClass = 'z-50',
  deductFuelOption,
  onConfirm,
  onConfirmText,
  onClose,
}) => {
  const [valStr, setValStr] = useState<string>('');
  const [deductFuel, setDeductFuel] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const deductTouchedRef = useRef<boolean>(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalFocusAndScrollLock(isOpen, dialogRef);

  useEffect(() => {
    if (!isOpen) return;
    deductTouchedRef.current = false;
    setValidationError(null);

    if (mode === 'date') {
      const source = initialText || '';
      const isoConverted = /^\d{4}-\d{2}-\d{2}/.test(source.trim())
        ? isoToBrDate(source.trim())
        : source;
      setValStr(isoConverted.replace(/\D/g, '').slice(0, 8));
      return;
    }

    if (mode === 'km') {
      if (initialText !== undefined) {
        setValStr(initialText.replace(/\D/g, '').slice(0, 7));
      } else {
        setValStr(initialValue > 0 ? String(Math.round(initialValue)) : '');
      }
      return;
    }

    setValStr(initialValue > 0 ? String(initialValue) : '');
  }, [isOpen, initialValue, initialText, mode]);

  const parsedNum =
    mode === 'date'
      ? 0
      : valStr === ''
      ? 0
      : mode === 'km'
      ? parseInt(valStr, 10) || 0
      : parseFloat(valStr);

  const deltaKm =
    deductFuelOption && !isNaN(parsedNum) ? parsedNum - deductFuelOption.currentKm : 0;
  const canDeductFuel = Boolean(
    deductFuelOption && deltaKm > 0 && deductFuelOption.avgConsumption > 0
  );
  const estimatedConsumedL =
    canDeductFuel && deductFuelOption
      ? Math.min(deductFuelOption.fuelLevel, deltaKm / deductFuelOption.avgConsumption)
      : 0;

  useEffect(() => {
    if (!isOpen || deductTouchedRef.current) return;
    if (
      deductFuelOption &&
      deductFuelOption.avgConsumption > 0 &&
      deltaKm > 0 &&
      deltaKm <= Math.max(50, deductFuelOption.fuelLevel * deductFuelOption.avgConsumption * 1.15)
    ) {
      setDeductFuel(true);
    } else {
      setDeductFuel(false);
    }
  }, [isOpen, deltaKm, deductFuelOption]);

  if (!isOpen) return null;

  const handleDigit = (digit: string) => {
    setValidationError(null);
    if (mode === 'date') {
      if (digit === '.') return;
      setValStr((prev) => (prev.length >= 8 ? prev : prev + digit));
      return;
    }

    if (mode === 'km') {
      if (digit === '.') return;
      setValStr((prev) => {
        if (prev.length >= 7) return prev;
        if (prev === '0') return digit;
        return prev + digit;
      });
      return;
    }

    if (digit === '.') {
      if (!allowDecimals) return;
      if (valStr.includes('.')) return;
      setValStr((prev) => (prev === '' ? '0.' : prev + '.'));
      return;
    }
    if (valStr === '0' && digit !== '.') {
      setValStr(digit);
      return;
    }
    setValStr((prev) => prev + digit);
  };

  const handleBackspace = () => {
    setValidationError(null);
    setValStr((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setValidationError(null);
    setValStr('');
  };

  const handleFillToday = () => {
    setValidationError(null);
    const br = isoToBrDate(getTodayIso());
    setValStr(br.replace(/\D/g, '').slice(0, 8));
  };

  const handleConfirm = () => {
    if (mode === 'date') {
      if (valStr.length === 0) {
        if (allowEmpty) {
          onConfirmText?.('');
          onConfirm(0);
          return;
        }
        setValidationError('Informe a data completa (dd/mm/aaaa).');
        return;
      }
      const masked = formatBrDateMask(valStr);
      const iso = brDateToIso(masked);
      if (!iso) {
        setValidationError('Data inválida. Use o formato dd/mm/aaaa.');
        return;
      }
      onConfirmText?.(masked);
      onConfirm(0);
      return;
    }

    if (mode === 'km') {
      if (valStr.length === 0) {
        if (allowEmpty) {
          onConfirmText?.('');
          onConfirm(0);
          return;
        }
        onConfirmText?.('0');
        onConfirm(0, canDeductFuel ? deductFuel : false);
        return;
      }
      const num = parseInt(valStr, 10);
      if (Number.isFinite(num) && num >= 0) {
        onConfirmText?.(formatKmWithDots(num));
        onConfirm(num, canDeductFuel ? deductFuel : false);
      }
      return;
    }

    const num = valStr === '' ? 0 : parseFloat(valStr);
    if (!isNaN(num)) {
      onConfirmText?.(String(num));
      onConfirm(num, canDeductFuel ? deductFuel : false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key >= '0' && e.key <= '9') {
      e.preventDefault();
      handleDigit(e.key);
    } else if (e.key === '.' || e.key === ',') {
      if (mode === 'number' && allowDecimals) {
        e.preventDefault();
        handleDigit('.');
      }
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      handleBackspace();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handleConfirm();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const displayNum =
    mode === 'date'
      ? valStr === ''
        ? 'dd/mm/aaaa'
        : formatBrDateMask(valStr)
      : mode === 'km'
      ? valStr === ''
        ? allowEmpty
          ? '—'
          : '0'
        : formatKmWithDots(valStr)
      : valStr === ''
      ? '0'
      : valStr;

  const isDateEmptyPlaceholder = mode === 'date' && valStr === '';

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="numeric-modal-title"
      onKeyDown={handleKeyDown}
      tabIndex={-1}
      className={`fixed top-0 right-0 bottom-0 left-0 ${zIndexClass} flex items-center justify-center p-2 bg-black/80 animate-in fade-in duration-150`}
    >
      <div className="cockpit-numeric-card cockpit-num-modal-card cockpit-modal shadow-2xl">
        {/* Coluna Esquerda (Landscape) / Topo (Portrait) */}
        <div className="flex flex-col justify-between space-y-2.5 min-w-0">
          {/* Header */}
          <div className="flex items-center justify-between space-x-2 pb-1.5 border-b cockpit-divider min-w-0">
            <div className="min-w-0 flex-1">
              <h3
                id="numeric-modal-title"
                className="cockpit-num-title font-black tracking-tight cockpit-text-primary uppercase truncate"
              >
                {title}
              </h3>
              {subtitle && (
                <p className="text-[14px] cockpit-text-secondary font-bold mt-0.5 truncate">
                  {subtitle}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="cockpit-btn-secondary w-14 h-14 min-w-[56px] min-h-[56px] shrink-0 flex items-center justify-center transition-colors focus-visible:outline-3 focus-visible:outline-[var(--accent)]"
            >
              <X size={24} />
            </button>
          </div>

          {/* Big Digital Display */}
          <div className="cockpit-display cockpit-num-display px-4 flex items-baseline justify-between shadow-inner min-w-0">
            <div
              className={`overflow-x-auto whitespace-nowrap font-mono-numbers cockpit-num-display-val font-black tracking-tight leading-none min-w-0 ${
                isDateEmptyPlaceholder ? 'cockpit-text-muted opacity-70' : 'text-[var(--accent-text)]'
              }`}
            >
              {displayNum}
            </div>
            {unit && (
              <span className="cockpit-num-display-unit font-black cockpit-text-secondary ml-3 tracking-wide shrink-0">
                {unit}
              </span>
            )}
          </div>

          {mode === 'date' && (
            <button
              type="button"
              onClick={handleFillToday}
              className="cockpit-btn-secondary w-full min-h-[52px] px-4 rounded-2xl font-black text-[15px] flex items-center justify-center space-x-2 active:scale-98 transition-all"
            >
              <Calendar size={18} className="text-[var(--accent-text)] shrink-0" />
              <span>Hoje ({isoToBrDate(getTodayIso())})</span>
            </button>
          )}

          {validationError && (
            <div
              role="alert"
              className="cockpit-alert-exp px-3 py-2 rounded-xl text-[14px] font-bold"
            >
              {validationError}
            </div>
          )}

          {canDeductFuel && (
            <button
              type="button"
              role="switch"
              aria-checked={deductFuel}
              onClick={() => {
                deductTouchedRef.current = true;
                setDeductFuel((prev) => !prev);
              }}
              className={`w-full min-h-[44px] px-3 py-1.5 rounded-xl border flex items-center justify-between space-x-2 text-left transition-all min-w-0 ${
                deductFuel
                  ? 'bg-[var(--accent-muted)] border-[var(--accent-border)] cockpit-text-primary'
                  : 'cockpit-subcard cockpit-text-secondary'
              }`}
            >
              <span className="flex items-center space-x-2 min-w-0 flex-1 text-[14px] font-bold">
                <Fuel size={18} className="text-[var(--accent-text)] shrink-0" />
                <span className="truncate">
                  Descontar combustível (-{formatDecimal(estimatedConsumedL, 1)} L)
                </span>
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-lg text-[14px] font-black uppercase shrink-0 ${
                  deductFuel
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'cockpit-btn-secondary'
                }`}
              >
                {deductFuel ? 'Sim' : 'Não'}
              </span>
            </button>
          )}

          {/* Action Buttons */}
          <div className="cockpit-2col-grid pt-1 mt-auto">
            <button
              type="button"
              onClick={onClose}
              className="cockpit-btn-secondary cockpit-num-action-btn font-black text-[16px] sm:text-[18px] active:scale-98 transition-all flex items-center justify-center"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="cockpit-btn-primary cockpit-num-action-btn hover:brightness-110 active:scale-98 font-black text-[16px] sm:text-[18px] flex items-center justify-center space-x-2 transition-all"
            >
              <Check size={24} strokeWidth={3.5} />
              <span>Salvar</span>
            </button>
          </div>
        </div>

        {/* Coluna Direita (Landscape) / Inferior (Portrait): Teclado Numérico Próprio */}
        <div className="cockpit-numpad-grid content-stretch">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleDigit(digit)}
              className="cockpit-btn-secondary cockpit-num-key-btn active:bg-[var(--accent)] active:text-[var(--accent-fg)] font-mono-numbers font-bold shadow-sm transition-all flex items-center justify-center select-none"
            >
              {digit}
            </button>
          ))}
          {mode === 'number' && allowDecimals ? (
            <button
              type="button"
              onClick={() => handleDigit('.')}
              className="cockpit-btn-secondary cockpit-num-key-btn active:scale-95 text-[28px] font-bold flex items-center justify-center select-none"
            >
              ,
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClear}
              className="cockpit-btn-secondary cockpit-num-key-btn active:scale-95 text-[15px] font-black flex items-center justify-center select-none"
            >
              LIMPAR
            </button>
          )}
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="cockpit-btn-secondary cockpit-num-key-btn active:bg-[var(--accent)] active:text-[var(--accent-fg)] font-mono-numbers font-bold shadow-sm transition-all flex items-center justify-center select-none"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleBackspace}
            aria-label="Apagar dígito"
            className="cockpit-btn-secondary cockpit-num-key-btn hover:bg-red-500/20 active:scale-95 hover:text-red-500 flex items-center justify-center transition-all select-none"
          >
            <Delete size={26} />
          </button>
        </div>
      </div>
    </div>
  );
};
