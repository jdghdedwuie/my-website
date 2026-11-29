export interface Caps {
  supportsTools: boolean;
  supportsVision: boolean;
  supportsJSON: boolean;
}

/** Эвристика по id модели. Это только значения по умолчанию — пользователь может переопределить флаги в настройках. */
export function detectCapabilities(model: string): Caps {
  const m = model.toLowerCase();
  return {
    supportsVision:
      /gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|\bo[134]\b|claude|gemini|pixtral|llava|vision|-vl|qwen.*vl|grok-(2-vision|4)|llama-?3\.2-(11|90)b|llama-?4/.test(m),
    supportsTools:
      /gpt-|\bo[134]\b|claude|gemini|mistral|mixtral|llama-?3\.[1-9]|llama-?4|qwen|deepseek|command|grok|glm|kimi/.test(m),
    supportsJSON: /gpt-|\bo[134]\b|gemini|mistral|mixtral|llama|qwen|deepseek|command|grok|glm|kimi/.test(m),
  };
}

export const effectiveCaps = (model: string, override?: Partial<Caps>): Caps => ({
  ...detectCapabilities(model),
  ...override,
});
