export interface MacroVars {
  char: string;
  user: string;
}

/** {{char}} / {{user}} и старые <BOT> / <USER>. Функции-заменители защищают от спецпоследовательностей `$&`. */
export function applyMacros(text: string, v: MacroVars): string {
  return text.replace(/\{\{char\}\}|<BOT>/gi, () => v.char).replace(/\{\{user\}\}|<USER>/gi, () => v.user);
}
