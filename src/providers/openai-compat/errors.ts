export type ChatErrorKind =
  | 'auth'
  | 'forbidden'
  | 'rate_limit'
  | 'server'
  | 'http'
  | 'network'
  | 'timeout'
  | 'parse'
  | 'aborted'
  | 'unknown';

export class ChatError extends Error {
  readonly kind: ChatErrorKind;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(kind: ChatErrorKind, message: string, opts: { status?: number; retryable?: boolean } = {}) {
    super(message);
    this.kind = kind;
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
  }
}

export async function httpError(res: Response): Promise<ChatError> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text) as { error?: { message?: string }; message?: string };
      detail = j.error?.message ?? j.message ?? text;
    } catch {
      detail = text;
    }
  } catch {
    /* тело недоступно */
  }
  detail = detail.slice(0, 300);
  const s = res.status;
  const tail = detail ? `\n${detail}` : '';
  if (s === 401) return new ChatError('auth', `401: неверный или отсутствующий API-ключ.${tail}`, { status: s });
  if (s === 403) return new ChatError('forbidden', `403: доступ запрещён.${tail}`, { status: s });
  if (s === 429)
    return new ChatError('rate_limit', `429: слишком много запросов или исчерпан лимит.${tail}`, {
      status: s,
      retryable: true,
    });
  if (s >= 500)
    return new ChatError('server', `${s}: ошибка на стороне провайдера.${tail}`, { status: s, retryable: true });
  return new ChatError('http', `HTTP ${s}.${tail}`, { status: s });
}

export function toChatError(e: unknown, signal: AbortSignal): ChatError {
  if (e instanceof ChatError) return e;
  if (signal.aborted || (e instanceof DOMException && e.name === 'AbortError'))
    return new ChatError('aborted', 'Генерация остановлена');
  if (e instanceof TypeError)
    return new ChatError('network', 'Нет сети или сервер недоступен', { retryable: true });
  return new ChatError('unknown', e instanceof Error ? e.message : String(e));
}
