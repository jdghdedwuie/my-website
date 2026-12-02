import { ChatError, httpError, toChatError } from './errors';
import type { ApiMessage } from './types';

/** Обычный (не потоковый) запрос — для служебных задач вроде извлечения карточек. */
export async function completeOnce(o: {
  baseUrl: string;
  apiKey: string;
  url?: string;
  extraBody?: Record<string, unknown>;
  model: string;
  messages: ApiMessage[];
  json?: boolean;
  temperature?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string> {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, o.timeoutMs ?? 90_000);
  const onAbort = () => ctl.abort();
  o.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(o.url ?? `${o.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.apiKey}` },
      body: JSON.stringify({
        ...o.extraBody,
        stream: false,
        model: o.model,
        messages: o.messages,
        temperature: o.temperature ?? 0.3,
        ...(o.json ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: ctl.signal,
    });
    if (!res.ok) throw await httpError(res);
    const j = (await res.json()) as { choices?: { message?: { content?: string | null } }[] };
    const text = j.choices?.[0]?.message?.content;
    if (!text) throw new ChatError('parse', 'Модель вернула пустой ответ');
    return text;
  } catch (e) {
    if (timedOut) throw new ChatError('timeout', 'Модель не отвечает (таймаут)');
    throw toChatError(e, ctl.signal);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  }
}
