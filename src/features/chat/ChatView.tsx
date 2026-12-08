import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { db } from '@/db/schema';
import { useNav } from '@/features/nav/useNav';
import { useToast } from '@/features/nav/useToast';
import { ModelSwitcher } from '@/features/settings/ModelSwitcher';
import { useSettings } from '@/features/settings/useSettings';
import { t, useLang } from '@/i18n';
import { resizeImage } from '@/lib/image';
import { parseNoxeCommand } from '@/core/memory';
import { isReady } from '@/lib/transport';
import { cn } from '@/lib/utils';
import { effectiveCaps } from '@/providers/capabilities';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Bubble } from './Bubble';
import { ChatSettings } from './ChatSettings';
import { SmartInit } from './SmartInit';
import { MicButton } from './voice';
import { statusText } from './status';
import { useChatStore } from './useChatStore';

const iconProps = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const IconSend = () => (
  <svg {...iconProps}>
    <path d="M12 19V5M5 12l7-7 7 7" />
  </svg>
);
const IconStop = () => (
  <svg {...iconProps} fill="currentColor" stroke="none">
    <rect x="6" y="6" width="12" height="12" rx="3" />
  </svg>
);
const IconReply = () => (
  <svg {...iconProps}>
    <path d="M9 14L4 9l5-5M4 9h10a6 6 0 016 6v3" />
  </svg>
);
const IconClip = () => (
  <svg {...iconProps}>
    <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 01-7.8-7.8l8.6-8.6a3.7 3.7 0 015.2 5.2l-8.6 8.6a1.8 1.8 0 01-2.6-2.6l7.9-7.9" />
  </svg>
);
const IconDown = () => (
  <svg {...iconProps}>
    <path d="M12 5v14M5 12l7 7 7-7" />
  </svg>
);

export function ChatView() {
  useLang();
  const { chat, items, ctx, speakerId, generating, status, send, stop, setSpeaker, round, updateChat } = useChatStore();
  const s = useSettings((st) => st.settings);
  const { setMenuOpen, setSettingsOpen } = useNav();
  const [draft, setDraft] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [smartText, setSmartText] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const group = ctx.characters.length > 1;
  const caps = effectiveCaps(s.model, s.capsOverride);

  // автопрокрутка вниз, пока пользователь не отлистал вверх
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items]);

  // поле ввода растёт вместе с текстом (до 10 строк), чтобы всегда было видно, что пишешь
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [draft]);

  // клавиатура открылась/закрылась или поле в фокусе — держим низ переписки на виду
  useEffect(() => {
    const toBottom = () => {
      const el = listRef.current;
      if (el && stick.current) el.scrollTop = el.scrollHeight;
    };
    const vv = window.visualViewport;
    vv?.addEventListener('resize', toBottom);
    const input = inputRef.current;
    input?.addEventListener('focus', toBottom);
    return () => {
      vv?.removeEventListener('resize', toBottom);
      input?.removeEventListener('focus', toBottom);
    };
  }, []);

  // автосохранение черновика (по чатам)
  const key = `draft:${chat?.id ?? 'new'}`;
  const loadedKey = useRef('');
  useEffect(() => {
    let alive = true;
    loadedKey.current = '';
    void db.settings.get(key).then((r) => {
      if (!alive) return;
      loadedKey.current = key;
      setDraft(typeof r?.value === 'string' ? r.value : '');
    });
    return () => {
      alive = false;
    };
  }, [key]);
  useEffect(() => {
    if (loadedKey.current !== key) return;
    const h = setTimeout(() => {
      void (draft ? db.settings.put({ key, value: draft }) : db.settings.delete(key));
    }, 400);
    return () => clearTimeout(h);
  }, [draft, key]);

  // стрелки ←/→ листают варианты последнего ответа (когда фокус не в поле ввода)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const el = document.activeElement;
      if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || (el as HTMLElement).isContentEditable)) return;
      if (document.querySelector('[role="dialog"]')) return;
      const last = [...useChatStore.getState().items].reverse().find((i) => i.message.kind === 'normal');
      if (last?.message.role === 'assistant') void useChatStore.getState().swipe(last.message.id, e.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const normal = items.filter((i) => i.message.kind === 'normal');
  const firstUser = normal.find((i) => i.message.role === 'user');
  const showHint =
    !!chat &&
    !chat.hintDismissed &&
    !generating &&
    ctx.characters.length === 0 &&
    normal.filter((i) => i.message.role === 'user').length === 1 &&
    (firstUser?.variant.content.length ?? 0) >= 300;

  const submit = () => {
    if (!draft.trim() && !images.length && !group) return;
    // Просмотр памяти (/Noxe characters …) работает и без модели; update/compress без модели сообщат об этом сами.
    if (!isReady(s) && !parseNoxeCommand(draft)) {
      useToast.getState().show(t('toast.needKey'));
      setSettingsOpen(true);
      return;
    }
    const text = draft;
    const imgs = images;
    setDraft('');
    setImages([]);
    stick.current = true;
    void send(text, imgs);
  };

  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  const lastNormalId = normal[normal.length - 1]?.message.id;

  return (
    <div className="flex h-full flex-col bg-ink-950">
      <header className="z-10 flex items-center gap-2 border-b border-ink-800/70 bg-ink-950/80 px-4 pb-2.5 pt-[calc(0.5rem+env(safe-area-inset-top))] backdrop-blur-xl">
        <button aria-label="Меню" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-800 text-ink-300 transition hover:bg-ink-700 active:scale-95" onClick={() => setMenuOpen(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{chat?.title ?? 'Новый чат'}</div>
          {generating && <div className="truncate text-xs text-tide-500">{statusText(status)}</div>}
        </div>
        <ModelSwitcher />
        <button aria-label={t('chat.settings')} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-800 text-ink-300 transition hover:bg-ink-700 active:scale-95" onClick={() => setShowSettings(true)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4" /></svg>
        </button>
      </header>

      <div className="relative min-h-0 flex-1">
      <div
        ref={listRef}
        className="h-full space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          setAtBottom(stick.current);
        }}
      >
        {items.length === 0 && <p className="mt-16 text-center text-ink-500">{t('chat.empty')}</p>}
        {items.map((it, n) => (
          <Bubble
            key={it.message.id}
            item={it}
            author={ctx.characters.find((c) => c.id === it.message.characterId)}
            isLast={it.message.id === lastNormalId || n === items.length - 1}
            fresh={n >= items.length - 2}
            streaming={generating && n === items.length - 1}
            status={status}
            busy={generating}
          />
        ))}
        {showHint && (
          <div className="mx-auto max-w-[88%] rounded-2xl border border-tide-500/40 bg-tide-600/10 p-4 text-sm">
            <p className="mb-2 text-ink-100">{t('hint.smart')}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="primary" onClick={() => setSmartText(firstUser?.variant.content ?? '')}>
                {t('hint.create')}
              </Button>
              <Button size="sm" onClick={() => void useChatStore.getState().updateChat({ hintDismissed: true })}>
                {t('hint.dismiss')}
              </Button>
            </div>
          </div>
        )}
      </div>
      {!atBottom && (
        <button
          aria-label="Вниз"
          className="absolute bottom-3 right-4 grid h-10 w-10 animate-fade-in place-items-center rounded-full border border-ink-700 bg-ink-800/90 text-ink-100 shadow-soft backdrop-blur active:scale-95"
          onClick={() => {
            const el = listRef.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
          }}
        >
          <IconDown />
        </button>
      )}
      </div>

      {group && (
        <div className="flex gap-2 overflow-x-auto px-3 pt-2">
          {ctx.characters.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setSpeaker(c.id);
                // Выбор персонажа вручную выключает «Авто», иначе выбор тут же был бы перебит.
                if (chat?.groupMode === 'auto') void updateChat({ groupMode: 'manual' });
              }}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-4 text-sm transition-colors',
                (speakerId ?? ctx.characters[0]?.id) === c.id ? 'bg-tide-600 text-white' : 'bg-ink-800 text-ink-300',
              )}
            >
              <Avatar src={c.avatar} name={c.name} size={24} />
              {c.name}
            </button>
          ))}
          <button
            onClick={() => void updateChat({ groupMode: chat?.groupMode === 'auto' ? 'manual' : 'auto' })}
            title={t('chat.autoHint')}
            aria-pressed={chat?.groupMode === 'auto'}
            className={cn(
              'shrink-0 rounded-full px-4 py-1 text-sm transition-colors',
              chat?.groupMode === 'auto' ? 'bg-tide-600 text-white' : 'bg-ink-800 text-ink-300',
            )}
          >
            {t('chat.auto')}
          </button>
          <button
            onClick={() => void round()}
            disabled={generating}
            title={t('chat.roundHint')}
            className="shrink-0 rounded-full bg-ink-800 px-4 py-1 text-sm text-ink-300 transition-colors disabled:opacity-40"
          >
            {t('chat.round')}
          </button>
        </div>
      )}

      {images.length > 0 && (
        <div className="flex gap-2 overflow-x-auto px-3 pt-2">
          {images.map((src, i) => (
            <div key={i} className="relative shrink-0">
              <img src={src} alt="" className="h-16 w-16 rounded-2xl object-cover" />
              <button
                className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-ember-500 text-xs text-white"
                onClick={() => setImages((a) => a.filter((_, k) => k !== i))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="px-3 pb-[calc(0.5rem+var(--safe-b))] pt-2">
        <div className="flex items-end gap-1.5 rounded-[1.75rem] border border-ink-700 bg-ink-900/90 p-1.5 shadow-soft backdrop-blur transition-colors focus-within:border-tide-500/70">
          {caps.supportsVision && (
            <label
              aria-label={t('chat.attach')}
              className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-full text-ink-300 transition active:scale-95 hover:bg-ink-800"
            >
              <IconClip />
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={async (e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  const out = await Promise.all(files.slice(0, 4).map((f) => resizeImage(f)));
                  setImages((a) => [...a, ...out].slice(0, 4));
                }}
              />
            </label>
          )}
          <textarea
            ref={inputRef}
            className="max-h-[200px] min-h-10 flex-1 resize-none bg-transparent px-3 py-2.5 leading-5 text-ink-100 placeholder:text-ink-500 focus:outline-none"
            rows={1}
            placeholder={group ? t('chat.placeholderGroup') : t('chat.placeholder')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !coarse) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <MicButton value={draft} onChange={setDraft} lang={s.lang} />
          {generating ? (
            <button
              aria-label={t('chat.stop')}
              title={t('chat.stop')}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ember-500 text-white transition active:scale-95"
              onClick={stop}
            >
              <IconStop />
            </button>
          ) : (
            <button
              aria-label={!draft.trim() && !images.length && group ? t('chat.reply') : t('chat.send')}
              title={!draft.trim() && !images.length && group ? t('chat.reply') : t('chat.send')}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-tide-600 text-white transition active:scale-95 disabled:opacity-30"
              disabled={!draft.trim() && !images.length && !group}
              onClick={submit}
            >
              {!draft.trim() && !images.length && group ? <IconReply /> : <IconSend />}
            </button>
          )}
        </div>
      </div>

      {showSettings && <ChatSettings onClose={() => setShowSettings(false)} />}
      {smartText !== null && <SmartInit text={smartText} onClose={() => setSmartText(null)} />}
    </div>
  );
}
