import { describe, expect, it } from 'vitest';
import { ChatError } from '@/providers/openai-compat/errors';
import { streamChat, type StreamStatus } from '@/providers/openai-compat/stream';

const enc = new TextEncoder();

/** SSE-ответ, порезанный на произвольные куски (проверяет, что парсер не зависит от границ чанков). */
function sse(events: unknown[], cut = 7): Response {
  const text = events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
  const bytes = enc.encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.subarray(i, i + cut));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

async function withFetch<T>(impl: (url: string, init: RequestInit) => Promise<Response>, run: () => Promise<T>): Promise<T> {
  const orig = globalThis.fetch;
  globalThis.fetch = ((u: string, i: RequestInit) => impl(String(u), i)) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = orig;
  }
}

const base = (extra: Partial<Parameters<typeof streamChat>[0]> = {}) => ({
  baseUrl: 'http://x/v1/',
  apiKey: 'k',
  model: 'm',
  messages: [{ role: 'user' as const, content: 'hi' }],
  signal: new AbortController().signal,
  onDelta: () => undefined,
  ...extra,
});

describe('streamChat', () => {
  it('собирает текст, usage и tool_calls из кусков', async () => {
    const events = [
      { choices: [{ delta: { content: 'При' } }] },
      { choices: [{ delta: { content: 'вет' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'roll_dice', arguments: '{"nota' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'tion":"1d20"}' } }] }, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } },
      '[DONE]',
    ];
    const deltas: string[] = [];
    const r = await withFetch(
      async () => sse(events),
      () => streamChat(base({ onDelta: (_d, full) => deltas.push(full) })),
    );
    expect(r.content).toBe('Привет');
    expect(deltas).toEqual(['При', 'Привет']);
    expect(r.usage).toEqual({ promptTokens: 10, completionTokens: 5 });
    expect(r.toolCalls?.length).toBe(1);
    expect(r.toolCalls?.[0]?.function).toEqual({ name: 'roll_dice', arguments: '{"notation":"1d20"}' });
  });

  it('ретраи с backoff на 503, затем успех; статусы сообщаются', async () => {
    let calls = 0;
    const statuses: StreamStatus['kind'][] = [];
    const r = await withFetch(
      async () => (++calls < 2 ? new Response('overloaded', { status: 503 }) : sse([{ choices: [{ delta: { content: 'ok' } }] }, '[DONE]'])),
      () => streamChat(base({ onStatus: (s) => statuses.push(s.kind) })),
    );
    expect(r.content).toBe('ok');
    expect(calls).toBe(2);
    expect(statuses).toEqual(['connecting', 'retry', 'connecting', 'streaming']);
  });

  it('401 не ретраится и даёт понятную ошибку', async () => {
    let calls = 0;
    let err: unknown;
    await withFetch(
      async () => (calls++, new Response('{"error":{"message":"bad key"}}', { status: 401 })),
      () => streamChat(base()).catch((e) => (err = e)),
    );
    expect(calls).toBe(1);
    expect(err instanceof ChatError).toBe(true);
    expect((err as ChatError).kind).toBe('auth');
    expect((err as ChatError).message).toContain('bad key');
  });

  it('отсутствие сети: ретраи исчерпываются и ошибка network', async () => {
    let calls = 0;
    let err: unknown;
    await withFetch(
      async () => {
        calls++;
        throw new TypeError('Failed to fetch');
      },
      () => streamChat(base({ retries: 1 })).catch((e) => (err = e)),
    );
    expect(calls).toBe(2);
    expect((err as ChatError).kind).toBe('network');
  });

  it('обрыв после первых данных не ретраится; частичный текст остаётся у вызывающего', async () => {
    let calls = 0;
    let partial = '';
    let err: unknown;
    await withFetch(
      async () => {
        calls++;
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'полслова' } }] })}\n\n`));
            setTimeout(() => c.error(new TypeError('network error')), 20); // error() сбрасывает очередь, поэтому даём прочитать чанк
          },
        });
        return new Response(body, { status: 200 });
      },
      () => streamChat(base({ onDelta: (_d, f) => (partial = f) })).catch((e) => (err = e)),
    );
    expect(calls).toBe(1);
    expect(partial).toBe('полслова');
    expect((err as ChatError).kind).toBe('network');
  });

  it('битый служебный фрагмент пропускается, ответ не теряется', async () => {
    const r = await withFetch(
      async () => sse([{ choices: [{ delta: { content: 'a' } }] }, 'not json', { choices: [{ delta: { content: 'b' } }] }, '[DONE]']),
      () => streamChat(base()),
    );
    expect(r.content).toBe('ab');
  });

  it('abort → kind aborted без ретраев', async () => {
    const ctl = new AbortController();
    let calls = 0;
    let err: unknown;
    await withFetch(
      (_u, init) =>
        new Promise<Response>((_res, rej) => {
          calls++;
          init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
          setTimeout(() => ctl.abort(), 10);
        }),
      () => streamChat(base({ signal: ctl.signal })).catch((e) => (err = e)),
    );
    expect(calls).toBe(1);
    expect((err as ChatError).kind).toBe('aborted');
  });
});
