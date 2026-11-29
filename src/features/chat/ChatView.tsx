import { useEffect, useRef, useState } from 'react';
import { db } from '@/db/schema';
import { useNav } from '@/features/nav/useNav';
import { useToast } from '@/features/nav/useToast';
import { useSettings } from '@/features/settings/useSettings';
import { t, useLang } from '@/i18n';
import { resizeImage } from '@/lib/image';
import { cn } from '@/lib/utils';
import { effectiveCaps } from '@/providers/capabilities';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Bubble } from './Bubble';
import { ChatSettings } from './ChatSettings';
import { SmartInit } from './SmartInit';
import { statusText } from './status';
import { useChatStore } from './useChatStore';

export function ChatView() {
  useLang();
  const { chat, items, ctx, speakerId, generating, status, send, stop, setSpeaker } = useChatStore();
  const s = useSettings((st) => st.settings);
  const { setMenuOpen, setSettingsOpen } = useNav();
  const [draft, setDraft] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [smartText, setSmartText] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const group = ctx.characters.length > 1;
  const caps = effectiveCaps(s.model, s.capsOverride);

  // автопрокрутка вниз, пока пользователь не отлистал вверх
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items]);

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
    if (!s.apiKey || !s.model) {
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
      <header className="flex items-center gap-3 border-b border-ink-800 px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
        <Button size="sm" onClick={() => setMenuOpen(true)}>
          {t('nav.menu')}
        </Button>
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{chat?.title ?? 'Новый чат'}</div>
          {generating && <div className="truncate text-xs text-tide-500">{statusText(status)}</div>}
        </div>
        <Button size="sm" onClick={() => setShowSettings(true)}>
          {t('chat.settings')}
        </Button>
      </header>

      <div
        ref={listRef}
        className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        {items.length === 0 && <p className="mt-16 text-center text-ink-500">{t('chat.empty')}</p>}
        {items.map((it, n) => (
          <Bubble
            key={it.message.id}
            item={it}
            author={ctx.characters.find((c) => c.id === it.message.characterId)}
            isLast={it.message.id === lastNormalId || n === items.length - 1}
            streaming={generating && n === items.length - 1}
            status={status}
            busy={generating}
          />
        ))}
        {showHint && (
          <div className="mx-auto max-w-[88%] rounded-xl border border-tide-500/40 bg-tide-600/10 p-3 text-sm">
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

      {group && (
        <div className="flex gap-2 overflow-x-auto px-3 pt-2">
          {ctx.characters.map((c) => (
            <button
              key={c.id}
              onClick={() => setSpeaker(c.id)}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-sm',
                (speakerId ?? ctx.characters[0]?.id) === c.id ? 'bg-tide-600 text-white' : 'bg-ink-800 text-ink-300',
              )}
            >
              <Avatar src={c.avatar} name={c.name} size={24} />
              {c.name}
            </button>
          ))}
        </div>
      )}

      {images.length > 0 && (
        <div className="flex gap-2 overflow-x-auto px-3 pt-2">
          {images.map((src, i) => (
            <div key={i} className="relative shrink-0">
              <img src={src} alt="" className="h-16 w-16 rounded-lg object-cover" />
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

      <div className="flex items-end gap-2 border-t border-ink-800 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2">
        {caps.supportsVision && (
          <label className="flex h-11 cursor-pointer items-center rounded-lg bg-ink-800 px-3 text-sm text-ink-300">
            {t('chat.attach')}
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
          className="max-h-40 min-h-11 flex-1 resize-none rounded-xl border border-ink-700 bg-ink-900 px-3 py-2.5 text-ink-100 placeholder:text-ink-500 focus:border-tide-500 focus:outline-none"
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
        {generating ? (
          <Button size="lg" variant="danger" onClick={stop}>
            {t('chat.stop')}
          </Button>
        ) : (
          <Button
            size="lg"
            variant="primary"
            disabled={!draft.trim() && !images.length && !group}
            onClick={submit}
          >
            {!draft.trim() && !images.length && group ? t('chat.reply') : t('chat.send')}
          </Button>
        )}
      </div>

      {showSettings && <ChatSettings onClose={() => setShowSettings(false)} />}
      {smartText !== null && <SmartInit text={smartText} onClose={() => setSmartText(null)} />}
    </div>
  );
}
