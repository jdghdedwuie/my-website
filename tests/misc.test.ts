import { describe, expect, it } from 'vitest';
import { splitBlocks } from '@/core/markdown/blocks';
import { parseExtraction } from '@/core/smart-init/extract';
import { makeSnapshot, parseSnapshot } from '@/db/snapshot';
import { detectCapabilities, effectiveCaps } from '@/providers/capabilities';

describe('splitBlocks', () => {
  it('делит по пустым строкам, но не внутри ``` и $$', () => {
    const text = 'абзац 1\n\nабзац 2\n\n```js\nа\n\nб\n```\n\n$$\nx\n\ny\n$$\n\nконец';
    const b = splitBlocks(text);
    expect(b.length).toBe(5);
    expect(b[2]).toContain('а\n\nб');
    expect(b[3]).toContain('x\n\ny');
  });
  it('незакрытый блок кода — один хвостовой блок', () => {
    expect(splitBlocks('текст\n\n```py\nprint(1)\n\nprint(2)').length).toBe(2);
  });
});

describe('parseExtraction', () => {
  it('понимает JSON в ```-обёртке с мусором вокруг', () => {
    const raw = 'Вот результат:\n```json\n{"characters":[{"name":"Аня","description":"маг","tags":["фэнтези"]},{"description":"без имени"}]}\n```\nГотово!';
    const r = parseExtraction(raw);
    expect(r.length).toBe(1);
    expect(r[0]?.card.name).toBe('Аня');
    expect(r[0]?.tags).toEqual(['фэнтези']);
  });
  it('принимает голый массив', () => {
    expect(parseExtraction('[{"name":"Боб","description":"d"}]')[0]?.card.name).toBe('Боб');
  });
  it('ошибки понятны', () => {
    expect(() => parseExtraction('нет json')).toThrow('нет JSON');
    expect(() => parseExtraction('{"characters":[]}')).toThrow('не нашла');
  });
});

describe('snapshot', () => {
  const tables = () => ({
    chats: [{ id: 'c' }],
    messages: [],
    variants: [],
    characters: [],
    worldInfo: [],
    presets: [],
    personas: [],
    memory: [],
    loreDocs: [],
    settings: [
      { key: 'app', value: { apiKey: 'sk-secret', tavilyKey: 'tv', model: 'm' } },
      { key: 'draft:c', value: 'черновик' },
    ],
  });
  it('экспорт без секретов и без черновиков', () => {
    const s = makeSnapshot(tables(), 1, { includeSecrets: false });
    const rows = s.tables.settings as { key: string; value: Record<string, unknown> }[];
    expect(rows.length).toBe(1);
    expect(rows[0]?.value.apiKey).toBe('');
    expect(rows[0]?.value.model).toBe('m');
  });
  it('экспорт с секретами по явному запросу', () => {
    const s = makeSnapshot(tables(), 1, { includeSecrets: true });
    expect(JSON.stringify(s)).toContain('sk-secret');
  });
  it('импорт: проверки формата и версии', () => {
    const ok = makeSnapshot(tables(), 1, { includeSecrets: false });
    expect(parseSnapshot(JSON.parse(JSON.stringify(ok)), 1).tables.chats.length).toBe(1);
    expect(() => parseSnapshot({ app: 'other' }, 1)).toThrow('не резервная');
    expect(() => parseSnapshot({ ...ok, schemaVersion: 5 }, 1)).toThrow('более новой');
    expect(() => parseSnapshot({ ...ok, tables: { chats: 'x' } }, 1)).toThrow('повреждена');
  });
});

describe('capabilities', () => {
  it('эвристика и переопределение', () => {
    expect(detectCapabilities('openai/gpt-4o-mini').supportsVision).toBe(true);
    expect(detectCapabilities('some-unknown-model')).toEqual({
      supportsTools: false,
      supportsVision: false,
      supportsJSON: false,
    });
    expect(effectiveCaps('some-unknown-model', { supportsTools: true }).supportsTools).toBe(true);
  });
});
