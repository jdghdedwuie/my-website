import * as D from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}

/** Диалог в стиле shadcn/ui (Radix Dialog): снизу-шторкой на телефоне, по центру на десктопе. */
export function Modal({ open, onOpenChange, title, children, footer }: Props) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-30 bg-black/60" />
        <D.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-40 flex max-h-[92dvh] flex-col rounded-t-2xl bg-ink-800 outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
        >
          <div className="px-5 pt-5">
            <D.Title className="text-lg font-semibold">{title}</D.Title>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">{children}</div>
          {footer && (
            <div className="flex justify-end gap-2 border-t border-ink-700 px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
              {footer}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
