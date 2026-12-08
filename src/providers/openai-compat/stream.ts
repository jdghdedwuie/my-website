import { uid } from '@/lib/uid';
import type { GenParams, Usage } from '@/types';
import { ChatError, classifyError, httpError, toChatError } from './errors';
import { parseSSE } from './sse';
import type { ApiMessage, ApiToolCall, ToolSpec } from './types';

export type StreamStatus =
  | { kind: 'connecting' }
  | { kind: 'streaming' }
  | { kind: 'retry'; attempt: number; delayMs: number };

export interface StreamOptions {
  baseUrl: string;
  apiKey: string;
  /** Полный адрес запроса (шлюз NOXE). По умолчанию `${baseUrl}/chat/completions`. */
  url?: string;
  /** Дополнительные поля тела запроса (например keyId для шлюза). */
  extraBody?: Record<string, unknown>;
  model: string;
  messages: ApiMessage[];
  params?: GenParams;
  tools?: ToolSpec[];
  /** 'none' — модель не должна вызывать инструменты (финальный ответ после лимита итераций). */
  toolChoice?: 'none' | 'auto';
  signal: AbortSignal;
  onDelta: (delta: string, full: string) => void;
  onStatus?: (s: StreamStatus) => void;
  /** Ретраи только до первого полученного байта (потом повтор задвоил бы текст). */
  retries?: number;
  /** Таймаут молчания: нет данных столько мс — считаем, что модель не отвечает. */
  idleTimeoutMs?: number;
}

export interface StreamResult {
  content: string;
  usage?: Usage;
  finishReason?: string;
  toolCalls?: ApiToolCall[];
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(new ChatError('aborted', 'Генерация остановлена'));
      },
      { once: true },
    );
  });

const backoff = (attempt: number) => Math.min(8000, 1000 * 2 ** attempt) + Math.random() * 300;

export async function streamChat(o: StreamOptions): Promise<StreamResult> {
  const retries = o.retries ?? 4;
  let attempt = 0;
  for (;;) {
    let received = false;
    o.onStatus?.({ kind: 'connecting' });
    try {
      return await once(o, () => (received = true));
    } catch (e) {
      const err = toChatError(e, o.signal);
      if (err.kind === 'aborted' || received || !err.retryable || attempt >= retries) throw err;
      const delayMs = Math.max(err.retryAfterMs ?? 0, backoff(attempt++));
      o.onStatus?.({ kind: 'retry', attempt, delayMs });
      await sleep(delayMs, o.signal);
    }
  }
}

interface Chunk {
  error?: { message?: string };
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

async function once(o: StreamOptions, markReceived: () => void): Promise<StreamResult> {
  const ctl = new AbortController();
  const firstByteMs = o.idleTimeoutMs ?? 120_000; // до первого фрагмента модель может «думать» или стоять в очереди
  const streamIdleMs = Math.min(firstByteMs, 45_000); // уже пошёл ответ, а данных нет — соединение, скорее всего, умерло
  let gotData = false;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const arm = () => {
    clearTimeout(timer);
    // Пока страница свёрнута, JS на iPhone «спит» — это не молчание модели, таймер не взводим.
    if (hidden()) return;
    timer = setTimeout(() => {
      timedOut = true;
      ctl.abort();
    }, gotData ? streamIdleMs : firstByteMs);
  };
  const onAbort = () => ctl.abort();
  const onVisible = () => {
    if (!hidden()) arm();
  };
  o.signal.addEventListener('abort', onAbort, { once: true });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
  arm();

  try {
    const res = await fetch(o.url ?? `${o.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.apiKey}` },
      body: JSON.stringify({
        ...o.extraBody,
        model: o.model,
        messages: o.messages,
        stream: true,
        stream_options: { include_usage: true },
        temperature: o.params?.temperature,
        top_p: o.params?.topP,
        max_tokens: o.params?.maxTokens,
        ...(o.tools?.length ? { tools: o.tools, tool_choice: o.toolChoice ?? 'auto' } : {}),
      }),
      signal: ctl.signal,
    });
    if (!res.ok) throw await httpError(res);
    if (!res.body) throw new ChatError('parse', 'Пустой ответ сервера');

    let content = '';
    let usage: Usage | undefined;
    let finishReason: string | undefined;
    let first = true;
    const calls = new Map<number, { id: string; name: string; args: string }>();

    for await (const data of parseSSE(res.body)) {
      gotData = true;
      arm();
      markReceived();
      if (first) {
        first = false;
        o.onStatus?.({ kind: 'streaming' });
      }
      if (data === '[DONE]') break;
      let json: Chunk;
      try {
        json = JSON.parse(data) as Chunk;
      } catch {
        continue; // служебная строка или обрезанный фрагмент — не повод терять весь ответ
      }
      if (json.error) {
        // Ошибка посреди потока (часто «Provider returned error» у агрегаторов) — обычно временная.
        const ce = classifyError(undefined, json.error.message ?? '');
        throw ce.kind === 'server' ? new ChatError('unavailable', ce.message, { retryable: true }) : ce;
      }
      const choice = json.choices?.[0];
      const delta = choice?.delta?.content;
      if (delta) {
        content += delta;
        o.onDelta(delta, content);
      }
      for (const tc of choice?.delta?.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const cur = calls.get(idx) ?? { id: '', name: '', args: '' };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name && !cur.name) cur.name = tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        calls.set(idx, cur);
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (json.usage)
        usage = {
          promptTokens: json.usage.prompt_tokens ?? 0,
          completionTokens: json.usage.completion_tokens ?? 0,
        };
    }

    const toolCalls: ApiToolCall[] = [...calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .filter(([, c]) => c.name)
      .map(([, c]) => ({
        id: c.id || `call_${uid()}`,
        type: 'function' as const,
        function: { name: c.name, arguments: c.args || '{}' },
      }));
    return { content, usage, finishReason, toolCalls: toolCalls.length ? toolCalls : undefined };
  } catch (e) {
    if (timedOut) throw new ChatError('timeout', 'Модель не отвечает (таймаут)', { retryable: true });
    if (e instanceof TypeError && !o.signal.aborted)
      throw new ChatError('network', 'Соединение оборвалось', { retryable: true });
    throw e;
  } finally {
    clearTimeout(timer);
    o.signal.removeEventListener('abort', onAbort);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  }
}
