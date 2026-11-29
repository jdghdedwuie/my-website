import { t } from '@/i18n';
import type { GenStatus } from './useChatStore';

export function statusText(s: GenStatus): string {
  if (!s) return '';
  switch (s.kind) {
    case 'connecting':
      return t('status.connecting');
    case 'streaming':
      return t('status.typing');
    case 'retry':
      return t('status.retry', { s: Math.round(s.delayMs / 1000), n: s.attempt });
    case 'tool':
      return t('status.tool', { name: s.name });
  }
}
