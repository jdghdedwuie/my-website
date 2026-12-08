import * as D from '@radix-ui/react-dialog';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ReactNode } from 'react';
import { db } from '@/db/schema';
import { useChatStore } from '@/features/chat/useChatStore';
import { t, useLang, type Key } from '@/i18n';
import { useAccount } from '@/lib/account';
import { useInstall } from '@/lib/pwa';
import { cn } from '@/lib/utils';
import { useNav, type View } from './useNav';

const ic = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const P = (d: string) => (
  <svg {...ic}>
    <path d={d} />
  </svg>
);
const ICONS = {
  plus: P('M12 5v14M5 12h14'),
  chats: P('M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z'),
  memory: P('M12 3a6 6 0 00-3 11.2V17h6v-2.8A6 6 0 0012 3zM9 21h6'),
  characters: P('M16 20v-1a4 4 0 00-4-4H8a4 4 0 00-4 4v1M10 11a4 4 0 100-8 4 4 0 000 8zM20 20v-1a4 4 0 00-3-3.9'),
  personas: P('M12 12a4 4 0 100-8 4 4 0 000 8zM5 21a7 7 0 0114 0'),
  worlds: P('M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18'),
  lore: P('M4 5a2 2 0 012-2h12v16H6a2 2 0 00-2 2V5zM8 7h6'),
  presets: P('M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4'),
  palette: P('M4 17l6-6-6-6M12 19h8'),
  data: P('M12 3v12M7 10l5 5 5-5M5 21h14'),
  settings: P('M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z'),
  install: P('M12 3v12M7 8l5-5 5 5M5 21h14'),
  close: P('M6 6l12 12M18 6L6 18'),
};

const GROUPS: { title: string; items: { view: View; key: Key; icon: keyof typeof ICONS }[] }[] = [
  {
    title: 'История',
    items: [
      { view: 'chats', key: 'nav.chats', icon: 'chats' },
      { view: 'memory', key: 'nav.memory', icon: 'memory' },
    ],
  },
  {
    title: 'Мир и персонажи',
    items: [
      { view: 'characters', key: 'nav.characters', icon: 'characters' },
      { view: 'personas', key: 'nav.personas', icon: 'personas' },
      { view: 'worlds', key: 'nav.worlds', icon: 'worlds' },
      { view: 'lore', key: 'nav.lore', icon: 'lore' },
    ],
  },
  { title: 'Инструменты', items: [{ view: 'presets', key: 'nav.presets', icon: 'presets' }] },
];

function Row({ icon, active, onClick, children, danger }: { icon: ReactNode; active?: boolean; onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition active:scale-[0.99]',
        active ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:bg-ink-800',
        danger && 'text-ember-500',
      )}
    >
      <span className={cn('shrink-0', active ? 'text-tide-500' : 'text-ink-500')}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}

/** Боковое меню в стиле Qwen/ChatGPT: профиль, «Новый чат», последние чаты, разделы и настройки внизу. */
export function NavMenu() {
  useLang();
  const { menuOpen, setMenuOpen, setView, setSettingsOpen, setPaletteOpen, setDataOpen, setInstallOpen, setAccountOpen, view } = useNav();
  const standalone = useInstall((s) => s.standalone);
  const user = useAccount((s) => s.user);
  const currentId = useChatStore((s) => s.chat?.id);
  const chats = useLiveQuery(() => db.chats.orderBy('updatedAt').reverse().filter((c) => !c.deletedAt).limit(8).toArray(), []);
  const initial = (user?.email ?? 'N').slice(0, 1).toUpperCase();

  return (
    <D.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        <D.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-40 flex w-[min(20rem,86vw)] flex-col bg-ink-900 pt-[env(safe-area-inset-top)] shadow-soft outline-none data-[state=closed]:animate-drawer-out data-[state=open]:animate-drawer-in"
        >
          <D.Title className="sr-only">{t('nav.menu')}</D.Title>

          <div className="flex items-center gap-3 px-4 pb-3 pt-4">
            <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setAccountOpen(true)}>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-tide-600 font-semibold text-white">{initial}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink-100">{user?.email ?? 'NOXE'}</span>
                <span className="block text-xs text-ink-500">{user ? (user.plan === 'premium' ? 'Premium' : 'Бесплатный тариф') : 'Аккаунт и сервер'}</span>
              </span>
            </button>
            <D.Close className="grid h-9 w-9 place-items-center rounded-full text-ink-500 hover:bg-ink-800" aria-label="Закрыть">
              {ICONS.close}
            </D.Close>
          </div>

          <div className="px-3 pb-2">
            <button
              onClick={async () => {
                await useChatStore.getState().newChat();
                setView('chat');
              }}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-tide-600 text-[15px] font-medium text-white transition hover:bg-tide-500 active:scale-[0.98]"
            >
              {ICONS.plus} Новый чат
            </button>
          </div>

          <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 py-2">
            {!!chats?.length && (
              <div>
                <div className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-ink-500">Недавние</div>
                {chats.map((c) => (
                  <Row
                    key={c.id}
                    icon={ICONS.chats}
                    active={view === 'chat' && c.id === currentId}
                    onClick={async () => {
                      await useChatStore.getState().openChat(c.id);
                      setView('chat');
                    }}
                  >
                    {c.title}
                  </Row>
                ))}
              </div>
            )}
            {GROUPS.map((g) => (
              <div key={g.title}>
                <div className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-ink-500">{g.title}</div>
                {g.items.map((it) => (
                  <Row key={it.view} icon={ICONS[it.icon]} active={view === it.view} onClick={() => setView(it.view)}>
                    {t(it.key)}
                  </Row>
                ))}
              </div>
            ))}
          </nav>

          <div className="space-y-0.5 border-t border-ink-800 px-3 pb-[calc(0.75rem+var(--safe-b))] pt-2">
            <Row icon={ICONS.settings} onClick={() => setSettingsOpen(true)}>
              Настройки
            </Row>
            <Row icon={ICONS.palette} onClick={() => setPaletteOpen(true)}>
              Команды
            </Row>
            <Row icon={ICONS.data} onClick={() => setDataOpen(true)}>
              Данные: экспорт и импорт
            </Row>
            {!standalone && (
              <Row icon={ICONS.install} onClick={() => setInstallOpen(true)}>
                Установить приложение
              </Row>
            )}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
