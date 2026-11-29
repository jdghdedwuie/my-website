import type { ToolSpec } from '@/providers/openai-compat/types';

export interface ToolCtx {
  signal: AbortSignal;
  lang: string;
  searchProvider: 'wikipedia' | 'tavily';
  tavilyKey: string;
  enabled: string[];
}

export interface ToolDef {
  name: string;
  label: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ToolCtx) => Promise<string>;
}

function secureRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return (a[0] ?? 0) / 2 ** 32;
}

export function rollDice(notation: string, rand: () => number = secureRandom) {
  const m = /^(\d*)d(\d+)([+-]\d+)?$/i.exec(notation.replace(/\s+/g, ''));
  if (!m) throw new Error('Формат: NdM или NdM+K, например 2d6+1');
  const count = m[1] ? Number(m[1]) : 1;
  const sides = Number(m[2]);
  const modifier = m[3] ? Number(m[3]) : 0;
  if (count < 1 || count > 100 || sides < 2 || sides > 1000)
    throw new Error('Допустимо 1–100 костей и 2–1000 граней');
  const rolls = Array.from({ length: count }, () => Math.floor(rand() * sides) + 1);
  return { rolls, modifier, total: rolls.reduce((a, b) => a + b, 0) + modifier };
}

/** Безопасный калькулятор (без eval): + - * / % ^ и скобки. */
export function calculate(src: string): number {
  const s = src.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');
  let i = 0;
  const fail = (msg: string): never => {
    throw new Error(`${msg} (позиция ${i + 1})`);
  };
  const expr = (): number => {
    let v = term();
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++];
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = unary();
    while (s[i] === '*' || s[i] === '/' || s[i] === '%') {
      const op = s[i++];
      const r = unary();
      if ((op === '/' || op === '%') && r === 0) throw new Error('Деление на ноль');
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const unary = (): number => {
    if (s[i] === '-') {
      i++;
      return -unary();
    }
    if (s[i] === '+') {
      i++;
      return unary();
    }
    return power();
  };
  const power = (): number => {
    const base = atom();
    if (s[i] === '^') {
      i++;
      return Math.pow(base, unary());
    }
    return base;
  };
  const atom = (): number => {
    if (s[i] === '(') {
      i++;
      const v = expr();
      if (s[i] !== ')') fail('Нет закрывающей скобки');
      i++;
      return v;
    }
    const m = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (!m) return fail('Ожидалось число');
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const v = expr();
  if (i < s.length) fail('Лишние символы');
  if (!Number.isFinite(v)) throw new Error('Результат не является конечным числом');
  return v;
}

async function wikipedia(q: string, ctx: ToolCtx): Promise<string> {
  const lang = /^[a-z]{2,3}$/.test(ctx.lang) ? ctx.lang : 'en';
  const url =
    `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}` +
    `&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exchars=700&format=json&origin=*`;
  const res = await fetch(url, { signal: ctx.signal });
  if (!res.ok) throw new Error(`Wikipedia: HTTP ${res.status}`);
  const j = (await res.json()) as {
    query?: { pages?: Record<string, { pageid: number; title: string; extract?: string; index?: number }> };
  };
  const pages = Object.values(j.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  if (!pages.length) return 'Ничего не найдено.';
  return pages
    .map((p) => `# ${p.title}\n${p.extract ?? ''}\nhttps://${lang}.wikipedia.org/?curid=${p.pageid}`)
    .join('\n\n');
}

async function tavily(q: string, ctx: ToolCtx): Promise<string> {
  if (!ctx.tavilyKey) throw new Error('Не указан ключ Tavily (Настройки → Инструменты)');
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: ctx.tavilyKey, query: q, max_results: 5 }),
    signal: ctx.signal,
  });
  if (!res.ok) throw new Error(`Tavily: HTTP ${res.status}`);
  const j = (await res.json()) as { results?: { title: string; url: string; content: string }[] };
  if (!j.results?.length) return 'Ничего не найдено.';
  return j.results.map((r) => `# ${r.title}\n${r.content}\n${r.url}`).join('\n\n');
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Параметр «${name}» обязателен`);
  return v;
};

export const TOOLS: ToolDef[] = [
  {
    name: 'roll_dice',
    label: 'Кубики (NdM+K)',
    description: 'Roll dice in NdM+K notation (e.g. 2d6+1) and return each roll and the total.',
    parameters: {
      type: 'object',
      properties: { notation: { type: 'string', description: 'Dice notation, e.g. 1d20+3' } },
      required: ['notation'],
    },
    run: async (a) => {
      const r = rollDice(str(a.notation, 'notation'));
      return `Броски: [${r.rolls.join(', ')}]${r.modifier ? ` ${r.modifier > 0 ? '+' : ''}${r.modifier}` : ''} = ${r.total}`;
    },
  },
  {
    name: 'calculator',
    label: 'Калькулятор',
    description: 'Evaluate an arithmetic expression (+ - * / % ^ and parentheses).',
    parameters: {
      type: 'object',
      properties: { expression: { type: 'string' } },
      required: ['expression'],
    },
    run: async (a) => String(calculate(str(a.expression, 'expression'))),
  },
  {
    name: 'current_time',
    label: 'Текущее время',
    description: 'Get the current date and time, optionally in an IANA time zone (e.g. Europe/Moscow).',
    parameters: { type: 'object', properties: { timezone: { type: 'string' } } },
    run: async (a, ctx) => {
      const tz = typeof a.timezone === 'string' && a.timezone ? a.timezone : undefined;
      try {
        return new Intl.DateTimeFormat(ctx.lang === 'en' ? 'en-US' : 'ru-RU', {
          dateStyle: 'full',
          timeStyle: 'long',
          timeZone: tz,
        }).format(new Date());
      } catch {
        throw new Error(`Неизвестный часовой пояс: ${tz}`);
      }
    },
  },
  {
    name: 'web_search',
    label: 'Поиск в интернете',
    description: 'Search the web for up-to-date facts. Returns titles, excerpts and links.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
    },
    run: async (a, ctx) => {
      const q = str(a.query, 'query');
      return ctx.searchProvider === 'tavily' ? tavily(q, ctx) : wikipedia(q, ctx);
    },
  },
];

export const ALL_TOOL_NAMES = TOOLS.map((t) => t.name);

export const toolSpecs = (enabled: string[]): ToolSpec[] =>
  TOOLS.filter((t) => enabled.includes(t.name)).map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

export async function executeTool(
  name: string,
  argsJson: string,
  ctx: ToolCtx,
): Promise<{ text: string; error: boolean }> {
  const def = TOOLS.find((t) => t.name === name);
  if (!def || !ctx.enabled.includes(name)) return { text: `Инструмент «${name}» недоступен.`, error: true };
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = argsJson.trim() ? JSON.parse(argsJson) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) args = parsed as Record<string, unknown>;
  } catch {
    return { text: 'Аргументы не являются корректным JSON.', error: true };
  }
  try {
    return { text: (await def.run(args, ctx)).slice(0, 4000), error: false };
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    return { text: `Ошибка: ${e instanceof Error ? e.message : String(e)}`, error: true };
  }
}
