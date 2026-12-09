import React from 'react';
import { AlertTriangle, Check, Clock, Radio } from 'lucide-react';
import { PanelStyleType } from '../../types';

export type PilotTone = 'ok' | 'warning' | 'expired' | 'off';

interface PilotLedProps {
  panelStyle: PanelStyleType;
  tone: PilotTone;
  label: string;
  compact?: boolean;
}

export const PilotLed: React.FC<PilotLedProps> = ({
  panelStyle,
  tone,
  label,
  compact = false,
}) => {
  const colorMap: Record<PilotTone, { dot: string; text: string }> = {
    ok: {
      dot: '#22c55e',
      text: 'cockpit-status-ok',
    },
    warning: {
      dot: '#f59e0b',
      text: 'cockpit-status-warn',
    },
    expired: {
      dot: '#ef4444',
      text: 'cockpit-status-exp',
    },
    off: {
      dot: '#64748b',
      text: 'cockpit-text-muted',
    },
  };

  const c = colorMap[tone];

  const Icon =
    tone === 'expired'
      ? AlertTriangle
      : tone === 'warning'
      ? Clock
      : tone === 'off'
      ? Radio
      : Check;

  const isStealth = panelStyle === 'stealth';

  return (
    <span
      className={`inline-flex items-center space-x-1 leading-none whitespace-nowrap ${
        compact ? 'text-[14px]' : 'text-[14px]'
      } font-bold ${c.text}`}
    >
      <span
        aria-hidden="true"
        className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/40"
        style={{
          backgroundColor: c.dot,
          boxShadow: isStealth && tone !== 'off' ? `0 0 6px ${c.dot}` : undefined,
        }}
      />
      <Icon size={14} strokeWidth={2.5} className="shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};
