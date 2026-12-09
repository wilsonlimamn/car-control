import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  DownloadCloud,
  RefreshCw,
  RotateCcw,
  Wrench,
  X,
} from 'lucide-react';
import type { PersistenceStatus } from '../db/types';
import type { PanelStyleType, PartWithStats } from '../types';
import type { AppUpdateState } from '../utils/appUpdater';
import type { ClockSnapshot } from '../utils/clockSync';
import { ExpandableText } from './ExpandableText';

export interface StripAlertItem {
  id: string;
  priority: number; // Lower number = higher priority
  kind: 'system' | 'expired_part' | 'warning_part';
  tone: 'exp' | 'warn' | 'info' | 'ok';
  title: string;
  detail?: string;
  icon: 'db' | 'rollback' | 'crash' | 'updating' | 'update' | 'updated' | 'clock' | 'backup' | 'sample' | 'part';
  primaryAction?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
  secondaryAction?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
  };
}

export interface BuildStripAlertsInput {
  parts: PartWithStats[];
  persistenceErrorMessage: string | null;
  retryingPersist: boolean;
  onRetryPersist: () => void;
  onDismissPersist: () => void;
  updateState: AppUpdateState;
  onApplyUpdateNow: () => void;
  onDismissRollback: () => void;
  showPrevCrashBanner: boolean;
  onDismissPrevCrash: () => void;
  clockSnapshot: ClockSnapshot;
  dismissedClockBanner: boolean;
  onRefreshClock: () => void;
  onDismissClock: () => void;
  autoRestoredDate: string | null;
  onDismissAutoRestored: () => void;
  restoreSuccessBanner?: { text: string; detail?: string } | null;
  onDismissRestoreSuccess?: () => void;
  backupReminderDaysAgo?: number | null;
  onGoToBackups?: () => void;
  isSamplePreviewMode: boolean;
  onExitSampleMode: () => void;
  onRenewPart: (partId: number) => void;
  onGoToParts: () => void;
}

export function buildOrderedStripAlerts(input: BuildStripAlertsInput): StripAlertItem[] {
  const items: StripAlertItem[] = [];

  // 1. Avisos do sistema (prioridade mais alta)
  if (input.persistenceErrorMessage) {
    items.push({
      id: 'sys-db-error',
      priority: 10,
      kind: 'system',
      tone: 'exp',
      icon: 'db',
      title: 'Falha ao salvar banco no aparelho',
      detail: input.persistenceErrorMessage,
      primaryAction: {
        label: input.retryingPersist ? 'Salvando…' : 'Tentar',
        onClick: input.onRetryPersist,
        disabled: input.retryingPersist,
      },
      secondaryAction: {
        label: 'Fechar',
        onClick: input.onDismissPersist,
      },
    });
  }

  if (input.restoreSuccessBanner) {
    items.push({
      id: 'sys-restore-success',
      priority: 12,
      kind: 'system',
      tone: 'ok',
      icon: 'backup',
      title: input.restoreSuccessBanner.text,
      detail: input.restoreSuccessBanner.detail,
      primaryAction: input.onDismissRestoreSuccess
        ? {
            label: 'Fechar',
            onClick: input.onDismissRestoreSuccess,
          }
        : undefined,
    });
  }

  if (input.updateState.rollbackInfo) {
    items.push({
      id: 'sys-rollback',
      priority: 15,
      kind: 'system',
      tone: 'exp',
      icon: 'rollback',
      title: `Falha na versão ${input.updateState.rollbackInfo.failedVersion} — versão anterior restaurada`,
      detail: 'Seus dados foram mantidos em segurança.',
      primaryAction: {
        label: 'Entendi',
        onClick: input.onDismissRollback,
      },
    });
  }

  if (input.showPrevCrashBanner) {
    items.push({
      id: 'sys-prev-crash',
      priority: 20,
      kind: 'system',
      tone: 'warn',
      icon: 'crash',
      title: 'O app não abriu corretamente da última vez',
      detail: 'Seus dados locais foram preservados.',
      primaryAction: {
        label: 'Fechar',
        onClick: input.onDismissPrevCrash,
      },
    });
  }

  if (input.updateState.phase === 'applying') {
    items.push({
      id: 'sys-updating',
      priority: 25,
      kind: 'system',
      tone: 'info',
      icon: 'updating',
      title: 'Atualizando…',
      detail: input.updateState.availableVersion
        ? `Salvando banco e aplicando versão ${input.updateState.availableVersion}`
        : 'Salvando dados antes de reiniciar',
    });
  } else if (
    input.updateState.phase === 'available' ||
    input.updateState.swWaiting
  ) {
    const nextVer = input.updateState.availableVersion || input.updateState.currentVersion;
    items.push({
      id: 'sys-update-available',
      priority: 30,
      kind: 'system',
      tone: 'info',
      icon: 'update',
      title: `Nova atualização disponível (versão ${nextVer})`,
      detail: input.updateState.availableNotes || 'Pronta para instalar sem apagar dados.',
      primaryAction: {
        label: 'Atualizar agora',
        onClick: input.onApplyUpdateNow,
      },
    });
  } else if (
    input.updateState.phase === 'updated' &&
    input.updateState.updatedToVersion
  ) {
    items.push({
      id: 'sys-updated-ok',
      priority: 35,
      kind: 'system',
      tone: 'ok',
      icon: 'updated',
      title: `Atualizado para a versão ${input.updateState.updatedToVersion} ✔`,
      detail: 'Aplicativo e banco local prontos.',
    });
  }

  if (
    (input.clockSnapshot.areDateAlertsPaused || input.clockSnapshot.isSystemClockReset) &&
    !input.dismissedClockBanner
  ) {
    items.push({
      id: 'sys-clock-reset',
      priority: 40,
      kind: 'system',
      tone: 'warn',
      icon: 'clock',
      title: 'Relógio do aparelho desajustado: alertas por data pausados',
      detail: input.clockSnapshot.dbAnchorDateIso
        ? `Referência: ${input.clockSnapshot.dateText}. Alertas por km continuam ativos.`
        : 'Alertas por km continuam ativos; retoma automaticamente com internet ou GPS.',
      primaryAction: {
        label: 'Atualizar',
        onClick: input.onRefreshClock,
      },
      secondaryAction: {
        label: 'Fechar',
        onClick: input.onDismissClock,
      },
    });
  }

  if (
    typeof input.backupReminderDaysAgo === 'number' &&
    input.backupReminderDaysAgo > 7
  ) {
    items.push({
      id: 'sys-backup-old',
      priority: 42,
      kind: 'system',
      tone: 'warn',
      icon: 'backup',
      title: 'Faça um backup',
      detail: `Último backup salvo há ${input.backupReminderDaysAgo} dias.`,
      primaryAction: input.onGoToBackups
        ? {
            label: 'Backups',
            onClick: input.onGoToBackups,
          }
        : undefined,
    });
  }

  if (input.autoRestoredDate) {
    items.push({
      id: 'sys-auto-restored',
      priority: 45,
      kind: 'system',
      tone: 'ok',
      icon: 'backup',
      title: `Dados restaurados do backup de ${input.autoRestoredDate}`,
      detail: 'Backup automático aplicado sem perda de registros.',
      primaryAction: {
        label: 'Fechar',
        onClick: input.onDismissAutoRestored,
      },
    });
  }

  if (input.isSamplePreviewMode) {
    items.push({
      id: 'sys-sample-mode',
      priority: 50,
      kind: 'system',
      tone: 'warn',
      icon: 'sample',
      title: 'Modo exemplo — alterações não são salvas',
      primaryAction: {
        label: 'Sair',
        onClick: input.onExitSampleMode,
      },
    });
  }

  // 2. Peças vencidas
  const expiredParts = input.parts
    .filter((p) => p.status === 'expired')
    .sort((a, b) => b.wearPercent - a.wearPercent);

  for (const part of expiredParts) {
    items.push({
      id: `part-exp-${part.id}`,
      priority: 100,
      kind: 'expired_part',
      tone: 'exp',
      icon: 'part',
      title: part.name,
      detail: `Vencida · ${part.shortDueText}`,
      primaryAction: {
        label: 'Troquei',
        onClick: () => input.onRenewPart(part.id),
      },
      secondaryAction: {
        label: 'Ver peças',
        onClick: input.onGoToParts,
      },
    });
  }

  // 3. Peças para trocar em breve
  const warningParts = input.parts
    .filter((p) => p.status === 'warning')
    .sort((a, b) => b.wearPercent - a.wearPercent);

  for (const part of warningParts) {
    items.push({
      id: `part-warn-${part.id}`,
      priority: 200,
      kind: 'warning_part',
      tone: 'warn',
      icon: 'part',
      title: part.name,
      detail: `Trocar em breve · ${part.shortDueText}`,
      primaryAction: {
        label: 'Troquei',
        onClick: () => input.onRenewPart(part.id),
      },
      secondaryAction: {
        label: 'Ver peças',
        onClick: input.onGoToParts,
      },
    });
  }

  return items;
}

interface AlertStripProps {
  alerts: StripAlertItem[];
  persistenceStatus?: PersistenceStatus;
  panelStyle?: PanelStyleType;
  onGoToParts: () => void;
}

export const AlertStrip: React.FC<AlertStripProps> = ({
  alerts,
  panelStyle = 'default',
  onGoToParts,
}) => {
  const [expanded, setExpanded] = useState(false);
  const isDismissLabel = (label: string) =>
    label === 'Fechar' || label === 'Entendi';

  const renderIcon = (item: StripAlertItem) => {
    switch (item.icon) {
      case 'updating':
        return <RefreshCw size={22} strokeWidth={2.6} className="animate-spin" />;
      case 'update':
        return <DownloadCloud size={22} strokeWidth={2.6} />;
      case 'updated':
      case 'backup':
        return <Check size={22} strokeWidth={3} />;
      case 'rollback':
        return <RotateCcw size={22} strokeWidth={2.6} />;
      case 'clock':
        return <Clock size={22} strokeWidth={2.6} />;
      case 'db':
      case 'crash':
      case 'sample':
        return <AlertCircle size={22} strokeWidth={2.6} />;
      case 'part':
      default:
        return item.tone === 'exp' ? (
          <AlertTriangle size={22} strokeWidth={2.6} />
        ) : (
          <Wrench size={22} strokeWidth={2.6} />
        );
    }
  };

  const getContainerClass = (tone: StripAlertItem['tone']) => {
    switch (tone) {
      case 'exp':
        return 'cockpit-alert-exp';
      case 'warn':
        return 'cockpit-alert-warn';
      case 'info':
        return 'cockpit-alert-info';
      case 'ok':
      default:
        return 'cockpit-alert-ok';
    }
  };

  const getIconBoxClass = (tone: StripAlertItem['tone']) => {
    switch (tone) {
      case 'exp':
        return 'bg-red-600 text-white';
      case 'warn':
        return 'bg-amber-500 text-black';
      case 'info':
        return 'bg-[var(--accent)] text-[var(--accent-fg)]';
      case 'ok':
      default:
        return 'bg-emerald-600 text-white';
    }
  };

  // 4. "Tudo em dia", somente quando não houver nenhum aviso/alerta acima
  if (alerts.length === 0) {
    const okBtnClass =
      panelStyle === 'stealth'
        ? 'cockpit-btn-primary'
        : panelStyle === 'scandi'
        ? 'cockpit-btn-secondary'
        : 'bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow-sm';
    return (
      <section aria-label="Avisos e alertas" className="w-full shrink-0 cockpit-alert-strip-shell">
        <div className="cockpit-alert-ok cockpit-alert-strip-box cockpit-alert-strip-pad w-full flex items-center justify-between space-x-3 min-w-0">
          <div className="flex items-center space-x-3 min-w-0 flex-1">
            <div className="cockpit-alert-icon-box rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Check size={26} strokeWidth={3.2} />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="cockpit-alert-title-lg font-black tracking-tight uppercase leading-tight truncate">
                Tudo em dia
              </h2>
              <p className="text-[14px] font-bold opacity-90 truncate">
                Manutenções e sistema dentro do prazo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onGoToParts}
            className={`cockpit-alert-btn px-4 font-black text-[15px] transition-all active:scale-95 flex items-center space-x-1.5 shrink-0 ${okBtnClass}`}
          >
            <span>Ver peças</span>
            <ArrowRight size={18} strokeWidth={2.8} />
          </button>
        </div>
      </section>
    );
  }

  const top = alerts[0];
  const extraCount = Math.max(0, alerts.length - 1);

  return (
    <section
      aria-label="Avisos e alertas"
      className="w-full shrink-0 cockpit-alert-strip-shell"
    >
      <div
        className={`${getContainerClass(
          top.tone
        )} cockpit-alert-strip-box cockpit-alert-strip-pad w-full flex flex-col transition-all`}
      >
        {/* Linha principal (sempre visível; quando há >1, mostra o mais importante + "+N") */}
        <div className="flex items-center justify-between space-x-2.5 min-w-0">
          <div className="flex items-center space-x-2.5 min-w-0 flex-1">
            <div
              className={`cockpit-alert-icon-box rounded-xl flex items-center justify-center shrink-0 shadow-sm ${getIconBoxClass(
                top.tone
              )}`}
            >
              {renderIcon(top)}
            </div>
            <div className="min-w-0 flex-1">
              <ExpandableText
                as="div"
                lines={top.detail ? 1 : 2}
                text={top.title}
                className="cockpit-alert-title-md font-black leading-tight block"
              />
              {top.detail && (
                <ExpandableText
                  as="div"
                  lines={1}
                  text={top.detail}
                  className="text-[14px] font-bold opacity-90 leading-tight mt-0.5 block"
                />
              )}
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {top.primaryAction && (
              <button
                type="button"
                disabled={top.primaryAction.disabled}
                onClick={top.primaryAction.onClick}
                className={`${
                  isDismissLabel(top.primaryAction.label)
                    ? 'cockpit-btn-alert-close'
                    : 'cockpit-btn-primary'
                } cockpit-alert-btn px-3.5 font-black text-[14px] sm:text-[15px] transition-all active:scale-95 flex items-center justify-center shrink-0 disabled:opacity-60`}
              >
                {top.primaryAction.label}
              </button>
            )}

            {/* Máximo de 2 botões: quando há mais de 1 aviso, "+N" ocupa o 2º slot; caso contrário usa secondaryAction */}
            {extraCount > 0 ? (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={expanded ? 'Recolher lista de avisos' : `Ver mais ${extraCount} avisos`}
                onClick={() => setExpanded((prev) => !prev)}
                className="cockpit-btn-secondary cockpit-alert-btn px-3.5 font-black text-[15px] font-mono-numbers flex items-center space-x-1 shrink-0 active:scale-95 transition-all"
              >
                {expanded ? <X size={18} /> : <span>+{extraCount}</span>}
              </button>
            ) : (
              top.secondaryAction && (
                <button
                  type="button"
                  disabled={top.secondaryAction.disabled}
                  onClick={top.secondaryAction.onClick}
                  className={`${
                    isDismissLabel(top.secondaryAction.label)
                      ? 'cockpit-btn-alert-close'
                      : 'cockpit-btn-secondary'
                  } cockpit-alert-btn px-3.5 font-black text-[14px] sm:text-[15px] flex items-center justify-center shrink-0 active:scale-95 transition-all disabled:opacity-60`}
                >
                  {top.secondaryAction.label}
                </button>
              )
            )}
          </div>
        </div>

        {/* Lista expandida com rolagem interna dentro da faixa (~18% da tela), sem cobrir anéis/odômetro/menu */}
        {expanded && extraCount > 0 && (
          <div className="mt-2 pt-2 border-t border-white/15 flex flex-col space-y-1.5">
            {alerts.slice(1).map((item) => (
              <div
                key={item.id}
                className="cockpit-alert-item rounded-xl px-2.5 py-1.5 flex items-center justify-between space-x-2 min-w-0"
              >
                <div className="flex items-center space-x-2 min-w-0 flex-1">
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${getIconBoxClass(
                      item.tone
                    )}`}
                  >
                    {renderIcon(item)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <ExpandableText
                      as="div"
                      lines={1}
                      text={item.title}
                      className="text-[14px] font-black leading-tight block"
                    />
                    {item.detail && (
                      <ExpandableText
                        as="div"
                        lines={1}
                        text={item.detail}
                        className="text-[14px] font-bold opacity-85 leading-tight block"
                      />
                    )}
                  </div>
                </div>
                {item.primaryAction && (
                  <button
                    type="button"
                    disabled={item.primaryAction.disabled}
                    onClick={item.primaryAction.onClick}
                    className={`${
                      isDismissLabel(item.primaryAction.label)
                        ? 'cockpit-btn-alert-close'
                        : 'cockpit-btn-secondary'
                    } min-h-[44px] px-3 font-black text-[14px] shrink-0 active:scale-95`}
                  >
                    {item.primaryAction.label}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
