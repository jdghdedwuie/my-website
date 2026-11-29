import { memo, useRef, useState } from 'react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import type { CharacterRecord } from '@/types';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { useToast } from '@/features/nav/useToast';
import type { Item } from './context';
import { Markdown } from './Markdown';
import { statusText } from './status';
import { useChatStore, type GenStatus } from './useChatStore';

interface Props {
  item: Item;
  author?: CharacterRecord;
  isLast: boolean;
  streaming: boolean;
  status: GenStatus;
  busy: boolean;
}

export const Bubble = memo(function Bubble({ item, author, isLast, streaming, status, busy }: Props) {
  const { message, variant, siblings } = item;
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const touch = useRef<{ x: number; y: number } | null>(null);
  const store = useChatStore.getState;

  if (message.kind === 'error')
    return (
      <div className="mx-auto flex max-w-[88%] flex-col items-start gap-2 rounded-lg border border-ember-500/50 bg-ember-500/10 px-3 py-2 text-sm text-ember-500">
        <div className="whitespace-pre-wrap">{variant.content}</div>
        {isLast && !busy && (
          <Button size="sm" variant="outline" onClick={() => void store().reply()}>
            {t('msg.retry')}
          </Button>
        )}
      </div>
    );

  const mine = message.role === 'user';
  const idx = siblings.findIndex((v) => v.id === variant.id);
  const swipeable = !mine && (siblings.length > 1 || isLast);

  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || !swipeable || busy) return;
    const t0 = e.changedTouches[0];
    if (!t0) return;
    const dx = t0.clientX - s.x;
    const dy = t0.clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 40) void store().swipe(message.id, dx < 0 ? 1 : -1);
  };

  return (
    <div className={cn('flex items-end gap-2', mine ? 'justify-end' : 'justify-start')}>
      {!mine && author && <Avatar src={author.avatar} name={author.name} size={32} />}
      <div className="max-w-[88%] sm:max-w-[75%]">
        {!mine && author && <div className="mb-0.5 ml-1 text-xs text-ink-500">{author.name}</div>}
        <div
          onTouchStart={(e) => {
            const p = e.touches[0];
            touch.current = p ? { x: p.clientX, y: p.clientY } : null;
          }}
          onTouchEnd={onTouchEnd}
          className={cn(
            'break-words rounded-2xl px-4 py-2.5 leading-relaxed',
            mine
              ? 'rounded-br-md border border-ink-700 bg-ink-800 text-ink-100'
              : 'rounded-bl-md border border-cocoa-700 bg-cocoa-800 text-cocoa-100',
          )}
        >
          {variant.attachments?.length ? (
            <div className="mb-2 flex flex-wrap gap-2">
              {variant.attachments.map((src, i) => (
                <img key={i} src={src} alt="" className="max-h-40 rounded-lg" />
              ))}
            </div>
          ) : null}
          {variant.toolSteps?.length ? (
            <details className="mb-2 rounded-lg bg-ink-900/60 px-3 py-1.5 text-xs text-ink-300">
              <summary className="cursor-pointer">{t('msg.tools', { n: variant.toolSteps.length })}</summary>
              <div className="mt-2 space-y-2">
                {variant.toolSteps.map((s) => (
                  <div key={s.id}>
                    <div className="font-mono text-tide-500">
                      {s.name}({s.args.length > 120 ? `${s.args.slice(0, 120)}…` : s.args})
                    </div>
                    <div className={cn('whitespace-pre-wrap', s.error && 'text-ember-500')}>
                      {s.result === undefined ? '…' : s.result.length > 600 ? `${s.result.slice(0, 600)}…` : s.result}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
          {variant.content ? (
            <Markdown text={variant.content} />
          ) : streaming ? (
            <span className="text-ink-500">{statusText(status) || '…'}</span>
          ) : null}
          {variant.partial && !streaming && <div className="mt-1 text-xs text-ink-500">{t('chat.partial')}</div>}
        </div>

        <div className={cn('mt-1 flex items-center gap-2 text-xs text-ink-500', mine && 'justify-end')}>
          {swipeable && (
            <>
              <button
                className="px-1 disabled:opacity-30"
                disabled={busy || idx <= 0}
                onClick={() => void store().swipe(message.id, -1)}
              >
                ‹
              </button>
              <span>
                {idx + 1}/{siblings.length}
              </span>
              <button
                className="px-1 disabled:opacity-30"
                disabled={busy || (idx >= siblings.length - 1 && !isLast)}
                onClick={() => void store().swipe(message.id, 1)}
                title={idx >= siblings.length - 1 ? 'Новый вариант' : undefined}
              >
                ›
              </button>
            </>
          )}
          {!streaming && (
            <button className="px-1" disabled={busy} onClick={() => setMenu(true)}>
              ⋯
            </button>
          )}
        </div>
      </div>

      <Modal open={menu} onOpenChange={setMenu} title={t('msg.title')}>
        <div className="space-y-2">
          <Button
            className="w-full justify-start"
            onClick={() => {
              setDraft(variant.content);
              setMenu(false);
              setEditing(true);
            }}
          >
            {t('msg.edit')}
          </Button>
          <Button
            className="w-full justify-start"
            onClick={async () => {
              await navigator.clipboard.writeText(variant.content);
              useToast.getState().show(t('toast.copied'));
              setMenu(false);
            }}
          >
            {t('msg.copy')}
          </Button>
          <Button
            className="w-full justify-start"
            onClick={() => {
              setMenu(false);
              void store().branchFrom(message.id);
            }}
          >
            {t('msg.branch')}
          </Button>
          <Button
            className="w-full justify-start text-ember-500"
            onClick={() => {
              setMenu(false);
              void store().deleteMessage(message.id);
            }}
          >
            {t('msg.delete')}
          </Button>
        </div>
      </Modal>

      <Modal
        open={editing}
        onOpenChange={setEditing}
        title={t('msg.editTitle')}
        footer={
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-end">
            <Button onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
            <Button
              variant="outline"
              disabled={!draft.trim()}
              onClick={() => {
                void store().editMessage(message.id, draft, 'new');
                setEditing(false);
              }}
            >
              {t('msg.saveNew')}
            </Button>
            <Button
              variant="primary"
              disabled={!draft.trim()}
              onClick={() => {
                void store().editMessage(message.id, draft, 'replace');
                setEditing(false);
              }}
            >
              {t('msg.replace')}
            </Button>
          </div>
        }
      >
        <Textarea className="min-h-48" value={draft} onChange={(e) => setDraft(e.target.value)} />
      </Modal>
    </div>
  );
});
