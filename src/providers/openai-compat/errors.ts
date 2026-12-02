export type ChatErrorKind =
  | 'auth'
  | 'forbidden'
  | 'billing'
  | 'rate_limit'
  | 'context'
  | 'not_found'
  | 'unavailable'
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
  /** Сколько мс провайдер просит подождать (заголовок Retry-After). */
  readonly retryAfterMs?: number;

  constructor(
    kind: ChatErrorKind,
    message: string,
    opts: { status?: number; retryable?: boolean; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.kind = kind;
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

const RE_BILLING = /insufficient|balance|credit|quota|billing|payment|余额|欠费|1113\b|1308\b|1310\b/i;
const RE_CONTEXT = /context.{0,20}(length|window)|maximum context|too many tokens|too long|prompt is too long|exceeds?.{0,30}(token|context)|token limit|1261\b/i;
const RE_RATE = /rate.?limit|too many requests|concurren|overloaded|high traffic|1302\b|1305\b|1312\b/i;

/** Разбор Retry-After: секунды или дата. Не больше 30 с — дольше ждать в чате бессмысленно. */
function retryAfter(res: Response): number | undefined {
  const h = res.headers.get('retry-after');
  if (!h) return undefined;
  const sec = Number(h);
  const ms = Number.isFinite(sec) ? sec * 1000 : Date.parse(h) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 30_000) : undefined;
}

/**
 * Превращает статус и текст провайдера в понятную русскую ошибку.
 * Провайдеры по-разному кодируют одно и то же (Z.ai присылает коды 1113/1302/1305, OpenRouter — 402), поэтому
 * смотрим и на статус, и на текст.
 */
export function classifyError(status: number | undefined, detail: string, retryAfterMs?: number): ChatError {
  const s = status;
  const tail = detail ? `\n${detail}` : '';
  const code = s ? `${s}: ` : '';
  if (s === 401) return new ChatError('auth', `${code}неверный или отсутствующий API-ключ.${tail}`, { status: s });
  if (s === 402 || (s !== 429 && RE_BILLING.test(detail) && !RE_RATE.test(detail)))
    return new ChatError('billing', `${code}недостаточно средств на счёте провайдера или исчерпан тариф.${tail}`, {
      status: s,
    });
  if (s === 403) return new ChatError('forbidden', `403: доступ запрещён (ключ не подходит к этой модели или адресу API).${tail}`, { status: s });
  if (s === 404)
    return new ChatError('not_found', `404: модель или адрес API не найдены — проверьте название модели и API URL.${tail}`, {
      status: s,
    });
  if (s === 413 || (s === 400 && RE_CONTEXT.test(detail)) || RE_CONTEXT.test(detail))
    return new ChatError(
      'context',
      `${code}переписка не помещается в контекстное окно модели. Уменьшите «Контекст» в настройках генерации или выберите модель с большим окном.${tail}`,
      { status: s },
    );
  if (s === 429 || RE_RATE.test(detail)) {
    // 429 с «баланс/квота» в тексте — это не временный лимит, ждать бесполезно.
    if (RE_BILLING.test(detail) && !RE_RATE.test(detail))
      return new ChatError('billing', `${code}исчерпан лимит или недостаточно средств у провайдера.${tail}`, { status: s });
    return new ChatError('rate_limit', `${code}превышен лимит запросов провайдера (слишком часто или много одновременных).${tail}`, {
      status: s,
      retryable: !/суточн|daily/i.test(detail), // исчерпанный суточный лимит повторами не лечится
      retryAfterMs,
    });
  }
  if (s === 502 || s === 503 || s === 504)
    return new ChatError('unavailable', `${s}: провайдер временно недоступен.${tail}`, {
      status: s,
      retryable: true,
      retryAfterMs,
    });
  if (s !== undefined && s >= 500)
    return new ChatError('server', `${s}: ошибка на стороне провайдера.${tail}`, { status: s, retryable: true });
  return new ChatError(s ? 'http' : 'server', `${s ? `HTTP ${s}.` : 'Ошибка провайдера.'}${tail}`, { status: s });
}

/**
 * 401 от сервера NOXE из-за просроченной сессии (а не от провайдера: у провайдерских 401 другой текст).
 * Тогда нужно не «проверьте ключ», а «войдите заново».
 */
export function sessionExpired(err: ChatError | undefined): boolean {
  return !!err && err.kind === 'auth' && /Сессия недействительна|Требуется вход/.test(err.message);
}

export const SESSION_EXPIRED_TEXT = 'Сессия истекла: войдите в аккаунт заново (меню → «Аккаунт и сервер»).';

export async function httpError(res: Response): Promise<ChatError> {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail = (typeof j.error === 'string' ? j.error : j.error?.message) ?? j.message ?? text;
    } catch {
      detail = text;
    }
  } catch {
    /* тело недоступно */
  }
  return classifyError(res.status, detail.slice(0, 300), retryAfter(res));
}

export function toChatError(e: unknown, signal: AbortSignal): ChatError {
  if (e instanceof ChatError) return e;
  if (signal.aborted || (e instanceof DOMException && e.name === 'AbortError'))
    return new ChatError('aborted', 'Генерация остановлена');
  if (e instanceof TypeError)
    return new ChatError('network', 'Нет сети или сервер недоступен', { retryable: true });
  return new ChatError('unknown', e instanceof Error ? e.message : String(e));
}
