import { useEffect, useState } from 'react';
import { EXTRACTION_SYSTEM, parseExtraction, type ExtractedCharacter } from '@/core/smart-init/extract';
import { db } from '@/db/schema';
import { useSettings } from '@/features/settings/useSettings';
import { transportFor } from '@/lib/transport';
import { uid } from '@/lib/uid';
import { effectiveCaps } from '@/providers/capabilities';
import { completeOnce } from '@/providers/openai-compat/complete';
import { Button } from '@/ui/button';
import { Check } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { useChatStore } from './useChatStore';

/** «Умная инициализация»: модель выделяет персонажей из описания сюжета, пользователь выбирает, каких сохранить. */
export function SmartInit({ text, onClose }: { text: string; onClose: () => void }) {
  const s = useSettings((st) => st.settings);
  const [found, setFound] = useState<ExtractedCharacter[] | null>(null);
  const [picked, setPicked] = useState<boolean[]>([]);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setFound(null);
    setError('');
    const caps = effectiveCaps(s.model, s.capsOverride);
    completeOnce({
      ...transportFor(s),
      model: s.model,
      messages: [
        { role: 'system', content: EXTRACTION_SYSTEM },
        { role: 'user', content: text },
      ],
      json: caps.supportsJSON,
      signal: ctl.signal,
    })
      .then((raw) => {
        const list = parseExtraction(raw);
        setFound(list);
        setPicked(list.map(() => true));
      })
      .catch((e: unknown) => {
        if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => ctl.abort();
  }, [attempt, text, s.baseUrl, s.apiKey, s.model, s.capsOverride]);

  const save = async () => {
    const chosen = (found ?? []).filter((_, i) => picked[i]);
    const ids: string[] = [];
    for (const c of chosen) {
      const id = uid();
      ids.push(id);
      await db.characters.put({ id, name: c.card.name, card: c.card, tags: c.tags, deletedAt: null });
    }
    const chat = useChatStore.getState().chat;
    await useChatStore.getState().updateChat({
      characterIds: [...(chat?.characterIds ?? []), ...ids],
      hintDismissed: true,
    });
    onClose();
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Карточки из описания"
      footer={
        <>
          <Button onClick={onClose}>Закрыть</Button>
          {error && <Button onClick={() => setAttempt((a) => a + 1)}>Повторить</Button>}
          {found && (
            <Button variant="primary" disabled={!picked.some(Boolean)} onClick={() => void save()}>
              Сохранить и добавить в чат
            </Button>
          )}
        </>
      }
    >
      {!found && !error && <p className="text-ink-300">Модель разбирает описание…</p>}
      {error && (
        <div className="rounded-lg border border-ember-500/50 bg-ember-500/10 p-3 text-sm text-ember-500">{error}</div>
      )}
      {found?.map((c, i) => (
        <div key={i} className="space-y-1 rounded-xl border border-ink-700 p-3">
          <Check
            label={c.card.name}
            checked={!!picked[i]}
            onChange={(v) => setPicked((p) => p.map((x, k) => (k === i ? v : x)))}
          />
          <p className="text-sm text-ink-300">{c.card.description.slice(0, 220)}</p>
          {c.tags.length > 0 && <p className="text-xs text-ink-500">{c.tags.join(', ')}</p>}
        </div>
      ))}
    </Modal>
  );
}
