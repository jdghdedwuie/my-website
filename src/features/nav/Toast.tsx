import { t } from '@/i18n';
import { Button } from '@/ui/button';
import { useToast } from './useToast';

export function Toast() {
  const { toast, hide } = useToast();
  if (!toast) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4">
      <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-ink-700 py-2 pl-5 pr-2.5 text-sm text-ink-100 shadow-soft animate-bubble-in">
        <span>{toast.text}</span>
        {toast.undo && (
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              await toast.undo?.();
              hide();
            }}
          >
            {toast.actionLabel ?? t('toast.undo')}
          </Button>
        )}
      </div>
    </div>
  );
}
