import React, { useRef, useState } from 'react';
import {
  Car,
  Check,
  Sparkles,
  Upload,
  AlertCircle,
  FolderOpen,
  FileText,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  getAutoBackupStatus,
  readBackupEntryBytes,
  requestBackupFolderStoragePermission,
  restoreSqliteBinary,
  validateBackupBinary,
} from '../db/sqlite';
import {
  BACKUP_FOLDER_DISPLAY_PATH,
  type AutoBackupEntry,
  type BackupFolderStatus,
} from '../db/backupManager';
import { base64ToUint8 } from '../db/schema';
import type { BackupValidationSummary } from '../db/types';
import { formatNumber } from '../utils/calculations';
import { TouchScrollContainer } from './TouchScrollContainer';
import { useModalFocusAndScrollLock } from '../hooks/useModalFocusAndScrollLock';

interface OnboardingViewProps {
  onCreateVehicle: (
    name: string,
    plate: string,
    km: number,
    tank: number,
    consumption: number,
    fuelLiters?: number
  ) => void;
  onUseSampleData: () => void;
  onRestoredBackup: () => void;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  onCreateVehicle,
  onUseSampleData,
  onRestoredBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [km, setKm] = useState('0');
  const [tank, setTank] = useState('50');
  const [consumption, setConsumption] = useState('11.5');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Safe restore panel state (no file picker required)
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [backups, setBackups] = useState<AutoBackupEntry[]>([]);
  const [folderStatus, setFolderStatus] = useState<BackupFolderStatus | null>(null);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restorePanelMsg, setRestorePanelMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const [showTextCodeBox, setShowTextCodeBox] = useState(false);
  const [pastedCode, setPastedCode] = useState('');
  const [validating, setValidating] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    bytes: Uint8Array;
    sourceLabel: string;
    summary: BackupValidationSummary;
  } | null>(null);
  const [applyingRestore, setApplyingRestore] = useState(false);

  const restoreDialogRef = useRef<HTMLDivElement | null>(null);
  const pendingRestoreDialogRef = useRef<HTMLDivElement | null>(null);
  useModalFocusAndScrollLock(restoreModalOpen, restoreDialogRef);
  useModalFocusAndScrollLock(Boolean(pendingRestore), pendingRestoreDialogRef);

  const loadBackupsList = async (requestPerm = false) => {
    setLoadingBackups(true);
    try {
      const res = await getAutoBackupStatus({
        scanFolder: true,
        requestPermissionIfFirstTime: requestPerm,
      });
      setBackups(res.backups);
      setFolderStatus(res.folderStatus);
      return res;
    } catch (err) {
      setRestorePanelMsg({
        text: 'Falha ao buscar backups: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
      return null;
    } finally {
      setLoadingBackups(false);
    }
  };

  const openRestorePanel = () => {
    setRestorePanelMsg(null);
    setPendingRestore(null);
    setRestoreModalOpen(true);
    void loadBackupsList(true);
  };

  const prepareSafeRestore = async (
    bytes: Uint8Array,
    sourceLabel: string,
    overrideDateText?: string
  ) => {
    setValidating(true);
    setRestorePanelMsg(null);
    try {
      const validation = await validateBackupBinary(bytes, overrideDateText);
      if (!validation.valid || !validation.summary) {
        const msg = validation.error || 'Arquivo de backup inválido.';
        setRestorePanelMsg({ text: msg, isError: true });
        return;
      }
      setPendingRestore({
        bytes,
        sourceLabel,
        summary: validation.summary,
      });
    } catch (err) {
      setRestorePanelMsg({
        text: 'Erro ao validar backup: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setValidating(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || applyingRestore) return;
    setApplyingRestore(true);
    try {
      await restoreSqliteBinary(pendingRestore.bytes, {
        sourceLabel: pendingRestore.sourceLabel,
        summaryText: pendingRestore.summary.summaryText,
      });
      setPendingRestore(null);
      setRestoreModalOpen(false);
      onRestoredBackup();
      if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
        window.location.reload();
      }
    } catch (err) {
      setPendingRestore(null);
      setRestorePanelMsg({
        text: 'Falha ao restaurar backup: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setApplyingRestore(false);
    }
  };

  const handleRestoreFromEntry = async (entry: AutoBackupEntry) => {
    setValidating(true);
    setRestorePanelMsg(null);
    try {
      const payload = await readBackupEntryBytes(entry);
      if (!payload) {
        setRestorePanelMsg({ text: `Não foi possível ler "${entry.fileName}".`, isError: true });
        return;
      }
      const originLabel = entry.origin === 'folder' ? 'Pasta do aparelho' : 'Backup interno';
      await prepareSafeRestore(payload.bytes, originLabel, entry.dateText);
    } catch (err) {
      setRestorePanelMsg({
        text: 'Erro ao ler backup: ' + ((err as Error)?.message || String(err)),
        isError: true,
      });
    } finally {
      setValidating(false);
    }
  };

  const handleRestorePastedCode = async () => {
    const clean = pastedCode.trim();
    if (!clean) {
      setRestorePanelMsg({ text: 'Cole o código de backup antes de restaurar.', isError: true });
      return;
    }
    try {
      const bytes = base64ToUint8(clean);
      await prepareSafeRestore(bytes, 'Código de backup');
    } catch {
      setRestorePanelMsg({
        text: 'Código de backup inválido: o texto não está em Base64 válido.',
        isError: true,
      });
    }
  };

  const handleRequestPermission = async () => {
    const res = await requestBackupFolderStoragePermission();
    setRestorePanelMsg({ text: res.message, isError: !res.granted });
    void loadBackupsList(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setErrorMsg('Informe o nome ou modelo do carro.');
      return;
    }

    const parsedKm = Math.max(0, parseInt(km.replace(/\D/g, ''), 10) || 0);
    const parsedTank = Math.max(1, parseFloat(tank.replace(',', '.')) || 50);
    const parsedConsumption = Math.max(1, parseFloat(consumption.replace(',', '.')) || 10);

    setErrorMsg(null);
    onCreateVehicle(
      cleanName,
      plate.trim().toUpperCase(),
      parsedKm,
      parsedTank,
      parsedConsumption
    );
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      await prepareSafeRestore(new Uint8Array(buffer), `Arquivo: ${file.name}`);
    } catch (err) {
      setRestorePanelMsg({
        text: 'Falha ao ler arquivo selecionado: ' + (err as Error).message,
        isError: true,
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <TouchScrollContainer
      className="cockpit-screen-min-h max-h-screen w-full"
      contentClassName="min-h-full flex items-center justify-center p-3 sm:p-5"
      ariaLabel="Cadastro inicial de veículo"
    >
      <form
        onSubmit={handleSubmit}
        className="cockpit-card w-full max-w-4xl p-5 sm:p-7 flex flex-col space-y-5"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between cockpit-wrap-3 pb-3 border-b cockpit-divider min-w-0">
          <div className="flex items-center space-x-3.5 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-accent/20 border-2 border-[var(--accent-border)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Car size={32} />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight cockpit-text-primary uppercase leading-none">
                Configurar Veículo Inicial
              </h1>
              <p className="text-[14px] sm:text-base cockpit-text-secondary font-bold mt-1">
                Nenhum veículo salvo neste aparelho. Cadastre seu carro para iniciar o monitoramento.
              </p>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="cockpit-alert-exp cockpit-alert-strip-box p-3.5 flex items-center space-x-2.5 text-base font-bold">
            <AlertCircle size={22} className="shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Form Fields optimized for horizontal head unit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-[14px] font-black cockpit-text-secondary uppercase tracking-wider mb-1.5">
              Modelo do Carro *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Onix 1.0, Corolla 2.0, Gol..."
              className="cockpit-input w-full h-14 px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-bold"
              required
            />
          </div>

          <div>
            <label className="block text-[14px] font-black cockpit-text-secondary uppercase tracking-wider mb-1.5">
              Placa (Opcional)
            </label>
            <input
              type="text"
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="ABC-1D23"
              className="cockpit-input w-full h-14 px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold uppercase"
            />
          </div>

          <div>
            <label className="block text-[14px] font-black cockpit-text-secondary uppercase tracking-wider mb-1.5">
              Quilometragem Atual (km)
            </label>
            <input
              type="number"
              inputMode="numeric"
              value={km}
              onChange={(e) => setKm(e.target.value)}
              className="cockpit-input w-full h-14 px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
            />
          </div>

          <div>
            <label className="block text-[14px] font-black cockpit-text-secondary uppercase tracking-wider mb-1.5">
              Tanque (Litros)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="1"
              max="500"
              value={tank}
              onChange={(e) => setTank(e.target.value)}
              className="cockpit-input w-full h-14 px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
            />
          </div>

          <div>
            <label className="block text-[14px] font-black cockpit-text-secondary uppercase tracking-wider mb-1.5">
              Consumo Médio (km/L)
            </label>
            <input
              type="number"
              inputMode="decimal"
              step="any"
              min="1"
              max="60"
              value={consumption}
              onChange={(e) => setConsumption(e.target.value)}
              className="cockpit-input w-full h-14 px-4 focus:border-[var(--accent)] focus:outline-none text-lg font-mono-numbers font-bold"
            />
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center space-y-3 sm:space-y-0 sm:space-x-3 pt-2">
          <button
            type="submit"
            className="cockpit-btn-primary flex-1 min-h-[64px] px-6 hover:brightness-110 active:scale-95 font-black text-lg flex items-center justify-center space-x-2.5 transition-all"
          >
            <Check size={24} strokeWidth={3} />
            <span>Cadastrar e Abrir Painel</span>
          </button>

          <button
            type="button"
            onClick={onUseSampleData}
            className="cockpit-btn-secondary min-h-[64px] px-5 font-black text-base flex items-center justify-center space-x-2 active:scale-95 transition-all"
          >
            <Sparkles size={20} className="text-[var(--accent-text)]" />
            <span>Usar Carro de Exemplo</span>
          </button>

          <button
            type="button"
            onClick={openRestorePanel}
            className="cockpit-btn-secondary min-h-[64px] px-5 font-black text-base flex items-center justify-center space-x-2 active:scale-95 transition-all"
          >
            <Upload size={20} />
            <span>Restaurar Backup</span>
          </button>
        </div>
      </form>

      {/* Modal de Restauração sem Seletor de Arquivos */}
      {restoreModalOpen && (
        <div
          ref={restoreDialogRef}
          role="dialog"
          aria-modal="true"
          tabIndex={-1}
          className="fixed top-0 right-0 bottom-0 left-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-5"
        >
          <div className="cockpit-card cockpit-modal-frame w-full max-w-3xl p-4 sm:p-6 flex flex-col my-auto min-w-0">
            <div className="flex items-start justify-between space-x-3 pb-3 border-b cockpit-divider shrink-0">
              <div className="min-w-0">
                <h2 className="text-xl sm:text-2xl font-black cockpit-text-primary uppercase">
                  Restaurar Backup
                </h2>
                <p className="text-[14px] cockpit-text-secondary font-bold mt-0.5 break-words">
                  {folderStatus?.available
                    ? `Pasta do aparelho: ${folderStatus.displayPath}`
                    : `Pasta do aparelho indisponível; usando backup interno (${BACKUP_FOLDER_DISPLAY_PATH} no APK)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestoreModalOpen(false)}
                className="cockpit-btn-secondary min-h-[56px] min-w-[56px] flex items-center justify-center shrink-0"
                aria-label="Fechar restauração"
              >
                <X size={24} />
              </button>
            </div>

            <TouchScrollContainer
              className="flex-1 min-h-0 mt-3"
              contentClassName="flex flex-col space-y-4 pr-1 pb-2"
              ariaLabel="Backups para restauração"
            >

            {folderStatus?.available && folderStatus.needsPermission && (
              <div className="cockpit-alert-warn cockpit-alert-strip-box p-4 flex flex-col sm:flex-row sm:items-center justify-between space-y-2.5 sm:space-y-0 sm:space-x-3">
                <span className="text-[14px] font-bold">
                  {folderStatus.permissionExplanation}
                </span>
                <button
                  type="button"
                  onClick={() => void handleRequestPermission()}
                  className="cockpit-btn-primary min-h-[48px] px-4 font-black text-[14px] shrink-0"
                >
                  Liberar permissão
                </button>
              </div>
            )}

            {restorePanelMsg && (
              <div
                className={`cockpit-alert-strip-box p-3.5 flex items-center space-x-2.5 text-[14px] sm:text-base font-bold ${
                  restorePanelMsg.isError ? 'cockpit-alert-exp' : 'cockpit-alert-ok'
                }`}
              >
                <AlertCircle size={20} className="shrink-0" />
                <span className="break-words min-w-0">{restorePanelMsg.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center cockpit-wrap-2.5">
              <button
                type="button"
                disabled={loadingBackups}
                onClick={() => void loadBackupsList(true)}
                className="cockpit-btn-secondary min-h-[52px] px-4 font-black text-[15px] flex items-center space-x-2 disabled:opacity-60"
              >
                <FolderOpen size={18} className="text-cyan-400 shrink-0" />
                <span>{loadingBackups ? 'Lendo pasta…' : 'Ler pasta'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowTextCodeBox((v) => !v)}
                className="cockpit-btn-secondary min-h-[52px] px-4 font-black text-[15px] flex items-center space-x-2"
              >
                <FileText size={18} className="text-amber-400 shrink-0" />
                <span>{showTextCodeBox ? 'Ocultar código de backup' : 'Colar código de backup'}</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="cockpit-btn-secondary min-h-[52px] px-4 font-black text-[15px] flex items-center space-x-2"
              >
                <Upload size={18} className="shrink-0" />
                <span>Escolher arquivo</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".sqlite,.db"
                onChange={handleRestoreFile}
                className="hidden"
              />
            </div>

            <p className="text-[14px] cockpit-text-muted font-bold">
              Se não abrir, use a lista acima ou o código de backup.
            </p>

            {showTextCodeBox && (
              <div className="cockpit-subcard p-4 flex flex-col space-y-3 border border-[var(--accent-border)]">
                <textarea
                  value={pastedCode}
                  onChange={(e) => setPastedCode(e.target.value)}
                  rows={4}
                  placeholder="Cole aqui o código gerado por Copiar código de backup..."
                  className="cockpit-input w-full p-3 text-[14px] font-mono break-all focus:border-[var(--accent)] focus:outline-none"
                />
                <div>
                  <button
                    type="button"
                    disabled={validating || applyingRestore}
                    onClick={() => void handleRestorePastedCode()}
                    className="cockpit-btn-primary min-h-[56px] px-6 font-black text-base disabled:opacity-60"
                  >
                    {validating ? 'Validando…' : 'Validar e restaurar'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col space-y-2.5">
              {backups.length === 0 ? (
                <div className="cockpit-subcard p-4 text-[14px] cockpit-text-secondary font-bold">
                  {loadingBackups
                    ? 'Procurando backups…'
                    : 'Nenhum backup encontrado automaticamente. Você pode tocar em "Ler pasta", colar o código de backup ou escolher um arquivo.'}
                </div>
              ) : (
                backups.map((entry) => (
                  <div
                    key={entry.id}
                    className="cockpit-subcard p-3.5 flex flex-col sm:flex-row sm:items-center justify-between space-y-2.5 sm:space-y-0 sm:space-x-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center cockpit-wrap-2">
                        <span className="text-base font-black font-mono-numbers cockpit-text-primary">
                          {entry.dateTimeText}
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg text-[14px] font-black bg-black/25 cockpit-text-secondary">
                          {entry.origin === 'folder' ? 'Pasta' : 'Interno'}
                        </span>
                      </div>
                      <div className="text-[14px] cockpit-text-secondary font-bold mt-0.5">
                        {entry.sizeText} ·{' '}
                        {typeof entry.vehicleKm === 'number'
                          ? `${formatNumber(entry.vehicleKm)} km`
                          : 'Sem km registrado'}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={validating || applyingRestore}
                      onClick={() => void handleRestoreFromEntry(entry)}
                      className="cockpit-btn-primary min-h-[56px] px-6 font-black text-base shrink-0 disabled:opacity-50"
                    >
                      {validating ? 'Validando…' : 'Restaurar'}
                    </button>
                  </div>
                ))
              )}
            </div>
            </TouchScrollContainer>
          </div>
        </div>
      )}

      {/* Confirmação Segura de Restauração */}
      {pendingRestore && (
        <div
          ref={pendingRestoreDialogRef}
          role="alertdialog"
          aria-modal="true"
          tabIndex={-1}
          className="fixed top-0 right-0 bottom-0 left-0 z-[60] bg-black/85 flex items-center justify-center p-4"
        >
          <div className="cockpit-card w-full max-w-lg p-6 flex flex-col space-y-5 border-2 border-[var(--accent)]">
            <div className="flex items-start space-x-3">
              <div className="cockpit-subcard w-12 h-12 flex items-center justify-center text-[var(--accent-text)] shrink-0">
                <ShieldCheck size={26} />
              </div>
              <div className="min-w-0">
                <h3 className="text-xl font-black cockpit-text-primary uppercase">
                  Confirmar Restauração
                </h3>
                <p className="text-[14px] cockpit-text-secondary font-bold">
                  Origem: {pendingRestore.sourceLabel}
                </p>
              </div>
            </div>

            <div className="cockpit-display p-4 text-base sm:text-lg font-black cockpit-text-primary">
              {pendingRestore.summary.summaryText}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end space-y-2.5 sm:space-y-0 sm:space-x-3">
              <button
                type="button"
                disabled={applyingRestore}
                onClick={() => setPendingRestore(null)}
                className="cockpit-btn-secondary min-h-[56px] px-6 font-black text-base"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={applyingRestore}
                onClick={() => void handleConfirmRestore()}
                className="cockpit-btn-primary min-h-[56px] px-6 font-black text-base disabled:opacity-50"
              >
                {applyingRestore ? 'Restaurando…' : 'Restaurar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </TouchScrollContainer>
  );
};
