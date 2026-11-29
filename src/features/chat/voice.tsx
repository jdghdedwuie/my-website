import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import {
  detectLang,
  dictationSupported,
  speak,
  startDictation,
  stopSpeaking,
  ttsSupported,
  type SpeechLang,
} from '@/lib/speech';

const svg = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Кнопка диктовки в поле ввода. Скрыта, если браузер не умеет (на iPhone есть микрофон на самой клавиатуре). */
export function MicButton({ value, onChange, lang }: { value: string; onChange: (v: string) => void; lang: 'ru' | 'en' }) {
  const [on, setOn] = useState(false);
  const handle = useRef<{ stop: () => void } | null>(null);
  const base = useRef('');
  useEffect(() => () => handle.current?.stop(), []);
  if (!dictationSupported()) return null;

  const toggle = () => {
    if (on) {
      handle.current?.stop();
      return;
    }
    base.current = value ? value.trimEnd() + ' ' : '';
    const l: SpeechLang = lang === 'en' ? 'en-US' : 'ru-RU';
    setOn(true);
    handle.current = startDictation(
      l,
      (txt) => onChange(base.current + txt),
      () => {
        setOn(false);
        handle.current = null;
      },
    );
  };

  return (
    <button
      type="button"
      aria-label="Диктовка"
      title="Диктовка"
      onClick={toggle}
      className={cn(
        'grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95',
        on ? 'animate-pulse bg-ember-500 text-white' : 'text-ink-300 hover:bg-ink-800',
      )}
    >
      <svg {...svg}>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    </button>
  );
}

/** Кнопка «озвучить» под ответом. */
export function SpeakButton({ text }: { text: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => () => { if (on) stopSpeaking(); }, [on]);
  if (!ttsSupported() || !text.trim()) return null;
  return (
    <button
      type="button"
      aria-label="Озвучить"
      title={on ? 'Остановить' : `Озвучить (${detectLang(text) === 'ru-RU' ? 'рус' : 'eng'})`}
      className={cn('grid h-7 w-7 place-items-center rounded-full bg-ink-800 text-ink-300', on && 'bg-tide-600 text-white')}
      onClick={() => {
        if (on) return stopSpeaking();
        setOn(true);
        speak(text, () => setOn(false));
      }}
    >
      <svg {...svg} width={16} height={16}>
        <path d="M11 5 6 9H3v6h3l5 4V5Z" />
        <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
      </svg>
    </button>
  );
}
