import type { ReactNode } from 'react';
import { useNav } from '@/features/nav/useNav';

export function Shell({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  const openMenu = useNav((s) => s.setMenuOpen);
  return (
    <div className="flex h-full flex-col bg-ink-950">
      <header className="flex items-center gap-3 border-b border-ink-800/70 bg-ink-950/80 px-4 pb-2.5 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-xl">
        <button aria-label="Меню" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-800 text-ink-300 transition hover:bg-ink-700 active:scale-95" onClick={() => openMenu(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
        </button>
        <h1 className="flex-1 truncate font-medium">{title}</h1>
        {actions}
      </header>
      <div className="flex-1 overflow-y-auto p-4 overscroll-contain pb-[calc(1rem+var(--safe-b))]">{children}</div>
    </div>
  );
}
