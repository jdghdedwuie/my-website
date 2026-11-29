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
        <D.Overlay className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        <D.Content
          aria-describedby={undefined}
          className="sheet-pos fixed inset-x-0 z-40 flex flex-col rounded-t-3xl bg-ink-800 shadow-sheet outline-none data-[state=closed]:animate-sheet-down data-[state=open]:animate-sheet-up sm:inset-auto sm:data-[state=closed]:animate-none sm:data-[state=open]:animate-none sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl"
        >
          <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-ink-700 sm:hidden" />
          <div className="px-6 pt-4">
            <D.Title className="text-lg font-semibold">{title}</D.Title>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-4">{children}</div>
          {footer && (
            <div className="flex justify-end gap-2 border-t border-ink-700 px-6 pb-[calc(0.75rem+var(--safe-b))] pt-3">
              {footer}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
