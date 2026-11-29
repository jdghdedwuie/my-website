import { encode } from 'gpt-tokenizer';
import type { ChatMsg } from '@/types';

/** Точный подсчёт через gpt-tokenizer, при любой ошибке — грубая оценка chars/4. */
export function countTokens(text: string): number {
  if (!text) return 0;
  try {
    return encode(text).length;
  } catch {
    return Math.ceil(text.length / 4);
  }
}

export function countMessagesTokens(messages: ChatMsg[], count = countTokens): number {
  return messages.reduce((sum, m) => sum + count(m.content) + 4, 3);
}
