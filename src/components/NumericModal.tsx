import React, { useState, useEffect, useRef } from 'react';
import { Delete, X, Check, Fuel } from 'lucide-react';
import { formatDecimal } from '../utils/calculations';

interface NumericModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  initialValue: number;
  unit: string;
  allowDecimals?: boolean;
  deductFuelOption?: {
    currentKm: number;
    fuelLevel: number;
    avgConsumption: number;
  };
  onConfirm: (val: number, deductFuel?: boolean) => void;
  onClose: () => void;
}

export const NumericModal: React.FC<NumericModalProps> = ({
  isOpen,
  title,
  subtitle,
  initialValue,
  unit,
  allowDecimals = false,
  deductFuelOption,
  onConfirm,
  onClose,
}) => {
  const [valStr, setValStr] = useState<string>('');
  const [deductFuel, setDeductFuel] = useState<boolean>(false);
  const deductTouchedRef = useRef<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      deductTouchedRef.current = false;
      setValStr(initialValue > 0 ? String(initialValue) : '');
    }
  }, [isOpen, initialValue]);

  const parsedNum = valStr === '' ? 0 : parseFloat(valStr);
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
    setValStr((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setValStr('');
  };

  const handleConfirm = () => {
    const num = valStr === '' ? 0 : parseFloat(valStr);
    if (!isNaN(num)) {
      onConfirm(num, canDeductFuel ? deductFuel : false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key >= '0' && e.key <= '9') {
      handleDigit(e.key);
    } else if (e.key === '.' || e.key === ',') {
      handleDigit('.');
    } else if (e.key === 'Backspace') {
      handleBackspace();
    } else if (e.key === 'Enter') {
      handleConfirm();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  const displayNum = valStr === '' ? '0' : valStr;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="numeric-modal-title"
      onKeyDown={handleKeyDown}
      tabIndex={0}
      className="fixed top-0 right-0 bottom-0 left-0 z-50 flex items-center justify-center p-2 bg-black/80 animate-in fade-in duration-150"
    >
      <div className="cockpit-numeric-card cockpit-num-modal-card cockpit-modal rounded-3xl shadow-2xl overflow-hidden">
        {/* Coluna Esquerda (Landscape) / Topo (Portrait) */}
        <div className="flex flex-col justify-between space-y-3 min-w-0">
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
              className="cockpit-btn-secondary w-12 h-12 sm:w-14 sm:h-14 shrink-0 rounded-2xl flex items-center justify-center transition-colors focus-visible:outline-3 focus-visible:outline-[var(--accent)]"
            >
              <X size={24} />
            </button>
          </div>

          {/* Big Digital Display */}
          <div className="cockpit-display cockpit-num-display rounded-2xl px-4 flex items-baseline justify-between shadow-inner min-w-0">
            <div className="overflow-x-auto whitespace-nowrap font-mono-numbers cockpit-num-display-val font-black text-[var(--accent-text)] tracking-tight leading-none min-w-0">
              {displayNum}
            </div>
            <span className="cockpit-num-display-unit font-black cockpit-text-secondary ml-3 tracking-wide shrink-0">
              {unit}
            </span>
          </div>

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
              className="cockpit-btn-secondary cockpit-num-action-btn rounded-2xl font-black text-[16px] sm:text-[18px] active:scale-98 transition-all flex items-center justify-center"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="cockpit-num-action-btn rounded-2xl bg-[var(--accent)] hover:brightness-110 active:scale-98 text-[var(--accent-fg)] font-black text-[16px] sm:text-[18px] shadow-[0_0_24px_rgba(var(--accent-rgb),0.5)] flex items-center justify-center space-x-2 transition-all"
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
              className="cockpit-btn-secondary cockpit-num-key-btn rounded-2xl active:bg-[var(--accent)] active:text-[var(--accent-fg)] font-mono-numbers font-bold shadow-sm transition-all flex items-center justify-center select-none"
            >
              {digit}
            </button>
          ))}
          {allowDecimals ? (
            <button
              type="button"
              onClick={() => handleDigit('.')}
              className="cockpit-subcard cockpit-num-key-btn rounded-2xl active:scale-95 text-[28px] font-bold cockpit-text-secondary flex items-center justify-center select-none"
            >
              ,
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClear}
              className="cockpit-subcard cockpit-num-key-btn rounded-2xl active:scale-95 text-[15px] font-black cockpit-text-muted flex items-center justify-center select-none"
            >
              LIMPAR
            </button>
          )}
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="cockpit-btn-secondary cockpit-num-key-btn rounded-2xl active:bg-[var(--accent)] active:text-[var(--accent-fg)] font-mono-numbers font-bold shadow-sm transition-all flex items-center justify-center select-none"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleBackspace}
            aria-label="Apagar dígito"
            className="cockpit-subcard cockpit-num-key-btn rounded-2xl hover:bg-red-500/20 active:scale-95 cockpit-text-secondary hover:text-red-500 flex items-center justify-center transition-all select-none"
          >
            <Delete size={26} />
          </button>
        </div>
      </div>
    </div>
  );
};
