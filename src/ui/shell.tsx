import type { ReactNode } from 'react';
import { useNav } from '@/features/nav/useNav';
import { Button } from './button';

export function Shell({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  const openMenu = useNav((s) => s.setMenuOpen);
  return (
    <div className="flex h-full flex-col bg-ink-950">
      <header className="flex items-center gap-3 border-b border-ink-800/70 bg-ink-950/80 px-4 pb-2.5 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-xl">
        <Button size="sm" onClick={() => openMenu(true)}>
          Меню
        </Button>
        <h1 className="flex-1 truncate font-medium">{title}</h1>
        {actions}
      </header>
      <div className="flex-1 overflow-y-auto p-4 overscroll-contain pb-[calc(1rem+var(--safe-b))]">{children}</div>
    </div>
  );
}
