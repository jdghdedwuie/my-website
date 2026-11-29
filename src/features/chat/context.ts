import type { BuildInput, HistoryMsg } from '@/core/context-builder/build';
import { countTokens } from '@/core/tokenizer';
import { activeLore } from '@/db/repos';
import { db } from '@/db/schema';
import type { AppSettings } from '@/features/settings/useSettings';
import { useSettings } from '@/features/settings/useSettings';
import type { CharacterRecord, Chat, LoreEntry, Message, Persona, Preset, Variant } from '@/types';

/** Сообщение + все его варианты (swipes). `variant` — активный, он же участвует в контексте. */
export interface Item {
  message: Message;
  variant: Variant;
  siblings: Variant[];
}

export interface ChatCtx {
  characters: CharacterRecord[];
  persona?: Persona;
  preset?: Preset;
  lore: LoreEntry[];
}

export const emptyCtx: ChatCtx = { characters: [], lore: [] };

export async function loadCtx(chat: Chat | null): Promise<ChatCtx> {
  const presetId = chat?.presetId || useSettings.getState().settings.activePresetId;
  const preset = presetId ? await db.presets.get(presetId) : undefined;
  if (!chat) return { characters: [], preset, lore: await activeLore(null) };
  const chars = (await db.characters.bulkGet(chat.characterIds)).filter(
    (c): c is CharacterRecord => !!c && !c.deletedAt,
  );
  const persona = chat.personaId ? await db.personas.get(chat.personaId) : undefined;
  return {
    characters: chars,
    persona: persona && !persona.deletedAt ? persona : undefined,
    preset,
    lore: await activeLore(chat),
  };
}

export function toHistory(items: Item[], ctx: ChatCtx): HistoryMsg[] {
  return items
    .filter((it) => it.message.kind === 'normal' && it.message.role !== 'system')
    .map((it) => ({
      role: it.message.role as 'user' | 'assistant',
      content: it.variant.content,
      images: it.variant.attachments,
      name: ctx.characters.find((c) => c.id === it.message.characterId)?.name,
    }));
}

export function makeBuildInput(a: {
  settings: AppSettings;
  chat: Chat | null;
  ctx: ChatCtx;
  items: Item[];
  speakerId?: string;
}): BuildInput {
  const speaker = a.ctx.characters.find((c) => c.id === a.speakerId) ?? a.ctx.characters[0];
  return {
    presetSystemPrompt: a.ctx.preset?.systemPrompt ?? a.settings.systemPrompt,
    characters: a.ctx.characters.map((c) => c.card),
    speaker: speaker?.name,
    persona: a.ctx.persona,
    worldInfo: a.ctx.lore,
    authorsNote: a.chat?.authorsNote,
    summary: a.chat?.summary,
    messages: toHistory(a.items, a.ctx),
    maxContext: a.settings.maxContext,
    reserveForReply: a.settings.reserveForReply,
    countTokens,
  };
}
