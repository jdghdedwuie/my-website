import type { ChatMsg } from '@/types';
import type { ApiMessage } from './types';

/** ChatMsg → формат API. Если модель не умеет в изображения, они заменяются текстовой пометкой. */
export function toApiMessages(msgs: ChatMsg[], vision: boolean): ApiMessage[] {
  return msgs.map((m): ApiMessage => {
    const n = m.images?.length ?? 0;
    if (!n) return { role: m.role, content: m.content };
    if (!vision) return { role: m.role, content: `${m.content}\n[приложено изображений: ${n}]` };
    return {
      role: m.role,
      content: [
        { type: 'text', text: m.content },
        ...(m.images ?? []).map((url) => ({ type: 'image_url' as const, image_url: { url } })),
      ],
    };
  });
}
