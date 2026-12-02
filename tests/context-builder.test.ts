import { describe, expect, it } from 'vitest';
import { buildContext, type BuildInput } from '@/core/context-builder/build';

const count = (s: string) => Math.ceil(s.length / 4);

const base = (over: Partial<BuildInput> = {}): BuildInput => ({
  presetSystemPrompt: 'PRESET',
  worldInfo: [],
  messages: [],
  maxContext: 10_000,
  reserveForReply: 500,
  countTokens: count,
  ...over,
});

describe('buildContext', () => {
  it('соблюдает порядок блоков', () => {
    const r = buildContext(
      base({
        characters: [{ name: 'Аня', description: 'CHARDESC' }],
        persona: { name: 'Игрок', description: 'PERSONADESC' },
        worldInfo: [{ id: 'l1', keys: ['замок'], content: 'LORE', priority: 1, enabled: true }],
        authorsNote: { text: 'NOTE', depth: null },
        summary: 'SUMMARY',
        messages: [{ role: 'user', content: 'Идём в замок' }],
      }),
    );
    const order = ['PRESET', 'CHARDESC', 'PERSONADESC', 'LORE', 'NOTE', 'SUMMARY', 'Идём в замок'];
    const idx = order.map((t) => r.messages.findIndex((m) => m.content.includes(t)));
    expect(idx.every((n) => n >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  it("Author's Note с depth=2 встаёт перед двумя последними сообщениями", () => {
    const msgs = ['u1', 'a1', 'u2', 'a2'].map((c, n) => ({
      role: (n % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: c,
    }));
    const r = buildContext(base({ messages: msgs, authorsNote: { text: 'NOTE', depth: 2 } }));
    expect(r.messages.map((m) => m.content)).toEqual(['PRESET', 'u1', 'a1', 'NOTE', 'u2', 'a2']);
    expect(r.droppedHistory).toBe(0);
  });

  it('при нехватке бюджета отбрасывает старые сообщения, но не последнее', () => {
    const msgs = Array.from({ length: 20 }, (_, n) => ({
      role: 'user' as const,
      content: `сообщение номер ${n} `.repeat(10),
    }));
    const r = buildContext(base({ messages: msgs, maxContext: 400, reserveForReply: 100 }));
    expect(r.droppedHistory).toBeGreaterThan(0);
    expect(r.messages.at(-1)?.content).toBe(msgs.at(-1)?.content);
  });

  it('World Info активируется только по ключам (и constant)', () => {
    const r = buildContext(
      base({
        messages: [{ role: 'user', content: 'Расскажи про дракона' }],
        worldInfo: [
          { id: 'hit', keys: ['Дракон'], content: 'A', priority: 1, enabled: true },
          { id: 'miss', keys: ['эльф'], content: 'B', priority: 1, enabled: true },
          { id: 'const', keys: [], content: 'C', priority: 0, enabled: true, constant: true },
          { id: 'off', keys: ['дракон'], content: 'D', priority: 5, enabled: false },
        ],
      }),
    );
    expect(r.activatedLore.sort()).toEqual(['const', 'hit']);
  });

  it('selective: нужен и основной, и вторичный ключ', () => {
    const entry = { id: 's', keys: ['меч'], secondaryKeys: ['огонь'], selective: true, content: 'X', priority: 1, enabled: true };
    const only = buildContext(base({ worldInfo: [entry], messages: [{ role: 'user', content: 'меч' }] }));
    const both = buildContext(base({ worldInfo: [entry], messages: [{ role: 'user', content: 'меч и огонь' }] }));
    expect(only.activatedLore).toEqual([]);
    expect(both.activatedLore).toEqual(['s']);
  });

  it('макросы {{char}} и {{user}} подставляются', () => {
    const r = buildContext(
      base({
        presetSystemPrompt: 'Ты — {{char}}, собеседник — {{user}}.',
        characters: [{ name: 'Аня', description: '{{char}} дружит с {{user}}' }],
        persona: { name: 'Борис', description: 'описание' },
      }),
    );
    expect(r.messages[0]?.content).toBe('Ты — Аня, собеседник — Борис.');
    expect(r.messages[1]?.content).toContain('Аня дружит с Борис');
  });

  it('группа: карточки всех персонажей, имя отвечающего и префиксы в истории', () => {
    const r = buildContext(
      base({
        characters: [
          { name: 'Аня', description: 'ADESC' },
          { name: 'Вика', description: 'VDESC' },
        ],
        speaker: 'Вика',
        messages: [
          { role: 'user', content: 'привет' },
          { role: 'assistant', content: 'здравствуй', name: 'Аня' },
        ],
      }),
    );
    const sys = r.messages.find((m) => m.content.includes('ADESC'))?.content ?? '';
    expect(sys).toContain('VDESC');
    expect(sys).toContain('reply of Вика');
    expect(r.messages.at(-1)?.content).toBe('Аня: здравствуй');
  });

  it('maxContext = 0 — без лимита: история не обрезается', () => {
    const msgs = Array.from({ length: 200 }, (_, n) => ({ role: 'user' as const, content: `сообщение ${n} `.repeat(20) }));
    const r = buildContext(base({ messages: msgs, maxContext: 0 }));
    expect(r.droppedHistory).toBe(0);
    expect(r.messages.length).toBe(201);
  });
});
