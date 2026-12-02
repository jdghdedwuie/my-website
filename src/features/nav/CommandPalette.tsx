import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { db } from '@/db/schema';
import { useChatStore } from '@/features/chat/useChatStore';
import { t, useLang } from '@/i18n';
import { cn } from '@/lib/utils';
import { Input } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { useNav } from './useNav';

interface Cmd {
  id: string;
  label: string;
  run: () => void | Promise<void>;
}

function Palette() {
  useLang();
  const nav = useNav();
  const chats = useLiveQuery(
    () => db.chats.orderBy('updatedAt').reverse().filter((c) => !c.deletedAt).limit(15).toArray(),
    [],
  );
  const chars = useLiveQuery(() => db.characters.filter((c) => !c.deletedAt).limit(30).toArray(), []);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);

  const cmds = useMemo<Cmd[]>(() => {
    const go = (view: Parameters<typeof nav.setView>[0]) => () => nav.setView(view);
    return [
      {
        id: 'new',
        label: t('palette.newChat'),
        run: async () => {
          await useChatStore.getState().newChat();
          nav.setView('chat');
        },
      },
      { id: 'v-chat', label: t('nav.chat'), run: go('chat') },
      { id: 'v-chats', label: t('nav.chats'), run: go('chats') },
      { id: 'v-chars', label: t('nav.characters'), run: go('characters') },
      { id: 'v-personas', label: t('nav.personas'), run: go('personas') },
      { id: 'v-worlds', label: t('nav.worlds'), run: go('worlds') },
      { id: 'v-lore', label: t('nav.lore'), run: go('lore') },
      { id: 'v-presets', label: t('nav.presets'), run: go('presets') },
      { id: 'settings', label: t('nav.settings'), run: () => nav.setSettingsOpen(true) },
      { id: 'data', label: t('nav.data'), run: () => nav.setDataOpen(true) },
      { id: 'install', label: t('nav.install'), run: () => nav.setInstallOpen(true) },
      ...(chats ?? []).map((c) => ({
        id: `chat-${c.id}`,
        label: t('palette.openChat', { t: c.title }),
        run: async () => {
          await useChatStore.getState().openChat(c.id);
          nav.setView('chat');
        },
      })),
      ...(chars ?? []).map((c) => ({
        id: `char-${c.id}`,
        label: t('palette.startWith', { n: c.name }),
        run: async () => {
          await useChatStore.getState().startChat([c.id]);
          nav.setView('chat');
        },
      })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats, chars]);

  const needle = q.trim().toLowerCase();
  const shown = cmds.filter((c) => !needle || c.label.toLowerCase().includes(needle)).slice(0, 40);
  const run = (c?: Cmd) => {
    if (!c) return;
    nav.setPaletteOpen(false);
    void c.run();
  };

  return (
    <Modal open onOpenChange={(o) => !o && nav.setPaletteOpen(false)} title={t('palette.title')}>
      <Input
        autoFocus
        placeholder={t('palette.placeholder')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setIdx(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIdx((i) => Math.min(shown.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIdx((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            run(shown[idx]);
          }
        }}
      />
      <div className="max-h-72 space-y-1 overflow-y-auto">
        {shown.length === 0 && <p className="py-4 text-center text-ink-500">{t('palette.empty')}</p>}
        {shown.map((c, i) => (
          <button
            key={c.id}
            onClick={() => run(c)}
            onMouseEnter={() => setIdx(i)}
            className={cn('w-full truncate rounded-lg px-3 py-2 text-left text-sm', i === idx ? 'bg-tide-600/30 text-white' : 'text-ink-300')}
          >
            {c.label}
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function CommandPalette() {
  const open = useNav((s) => s.paletteOpen);
  return open ? <Palette /> : null;
}
