/** Озвучка (speechSynthesis) и диктовка (SpeechRecognition) средствами браузера. Работает без серверов и ключей. */

export type SpeechLang = 'ru-RU' | 'en-US';

export function detectLang(text: string): SpeechLang {
  const cyr = (text.match(/[а-яё]/gi) ?? []).length;
  const lat = (text.match(/[a-z]/gi) ?? []).length;
  return cyr >= lat ? 'ru-RU' : 'en-US';
}

/** Убирает разметку markdown, чтобы синтезатор не читал звёздочки и ссылки. */
export function stripForSpeech(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_~>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Режем длинный текст на фразы: Chrome обрывает слишком длинные реплики. */
export function chunkText(text: string, max = 220): string[] {
  const parts = text.match(/[^.!?…\n]+[.!?…]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > max && cur) {
      out.push(cur.trim());
      cur = '';
    }
    cur += p;
    while (cur.length > max) {
      out.push(cur.slice(0, max).trim());
      cur = cur.slice(max);
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export const ttsSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

let currentEnd: (() => void) | null = null;

export function stopSpeaking() {
  if (!ttsSupported()) return;
  window.speechSynthesis.cancel();
  const end = currentEnd;
  currentEnd = null;
  end?.();
}

export function speak(markdown: string, onEnd?: () => void) {
  if (!ttsSupported()) return;
  stopSpeaking();
  const text = stripForSpeech(markdown);
  if (!text) return;
  const lang = detectLang(text);
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2)));
  const chunks = chunkText(text);
  currentEnd = onEnd ?? null;
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c);
    u.lang = lang;
    if (voice) u.voice = voice;
    const last = i === chunks.length - 1;
    u.onend = () => {
      if (last) {
        const end = currentEnd;
        currentEnd = null;
        end?.();
      }
    };
    u.onerror = () => {
      const end = currentEnd;
      currentEnd = null;
      end?.();
    };
    window.speechSynthesis.speak(u);
  });
}

interface RecResult {
  readonly length: number;
  [i: number]: { transcript: string };
}
interface RecEvent {
  results: ArrayLike<RecResult>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
}
type RecCtor = new () => Recognition;

function recCtor(): RecCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const dictationSupported = () => recCtor() !== null;

export function startDictation(
  lang: SpeechLang,
  onText: (transcript: string) => void,
  onEnd: (error?: string) => void,
): { stop: () => void } {
  const Ctor = recCtor();
  if (!Ctor) {
    onEnd('unsupported');
    return { stop() {} };
  }
  const rec = new Ctor();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  let error: string | undefined;
  rec.onresult = (e) => {
    let s = '';
    for (let i = 0; i < e.results.length; i++) s += e.results[i]?.[0]?.transcript ?? '';
    onText(s);
  };
  rec.onerror = (e) => {
    error = e.error;
  };
  rec.onend = () => onEnd(error);
  try {
    rec.start();
  } catch {
    onEnd('start-failed');
  }
  return { stop: () => rec.stop() };
}
