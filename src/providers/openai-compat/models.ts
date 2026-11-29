import type { Caps } from '@/providers/capabilities';

export interface ModelInfo {
  id: string;
  name?: string;
  contextLength?: number;
  free: boolean;
  /** Возможности, если сервис их сообщает (OpenRouter); иначе undefined — работает автоопределение по id. */
  caps?: Partial<Caps>;
}

interface Raw {
  id?: unknown;
  name?: unknown;
  context_length?: unknown;
  pricing?: { prompt?: unknown; completion?: unknown };
  architecture?: { input_modalities?: unknown };
  supported_parameters?: unknown;
}

const isZero = (v: unknown) => v !== undefined && v !== null && Number(v) === 0;

export function parseModelList(json: unknown): ModelInfo[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: ModelInfo[] = [];
  for (const m of data as Raw[]) {
    if (!m || typeof m.id !== 'string' || !m.id) continue;
    const caps: Partial<Caps> = {};
    if (Array.isArray(m.supported_parameters)) {
      const p = m.supported_parameters as unknown[];
      caps.supportsTools = p.includes('tools');
      caps.supportsJSON = p.includes('response_format') || p.includes('structured_outputs');
    }
    if (Array.isArray(m.architecture?.input_modalities)) caps.supportsVision = (m.architecture.input_modalities as unknown[]).includes('image');
    out.push({
      id: m.id,
      name: typeof m.name === 'string' ? m.name : undefined,
      contextLength: typeof m.context_length === 'number' ? m.context_length : undefined,
      free: m.id.endsWith(':free') || (isZero(m.pricing?.prompt) && isZero(m.pricing?.completion)),
      caps: Object.keys(caps).length ? caps : undefined,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export async function fetchModels(baseUrl: string, apiKey: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseModelList(await res.json());
}
