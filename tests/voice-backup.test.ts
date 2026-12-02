import { describe, expect, it } from 'vitest';
import { BACKUP_INTERVAL_MS, backupDue } from '@/core/backup-due';
import { chunkText, detectLang, stripForSpeech } from '@/lib/speech';

describe('speech helpers', () => {
  it('определяет язык по преобладающему алфавиту', () => {
    expect(detectLang('Привет, как дела?')).toBe('ru-RU');
    expect(detectLang('Hello there, how are you?')).toBe('en-US');
    expect(detectLang('Привет, my friend, how are you doing today')).toBe('en-US');
  });

  it('убирает разметку перед озвучкой', () => {
    expect(stripForSpeech('*Она улыбнулась.* «Привет!» **Ну**\n\n`код` и [ссылка](http://x.y)')).toBe(
      'Она улыбнулась. «Привет!» Ну код и ссылка',
    );
    expect(stripForSpeech('до\n```js\nconsole.log(1)\n```\nпосле')).toBe('до после');
  });

  it('режет длинный текст на фразы не длиннее лимита', () => {
    const text = 'Первая фраза. '.repeat(40) + 'Хвост без точки';
    const chunks = chunkText(text, 100);
    expect(chunks.every((c) => c.length <= 100)).toBe(true);
    expect(chunks.join(' ')).toContain('Хвост без точки');
    expect(chunkText('Коротко.')).toEqual(['Коротко.']);
  });
});

describe('backupDue', () => {
  const now = 1_000_000_000_000;
  const base = { enabled: true, hasData: true, now };
  it('не напоминает до начала отсчёта, без данных и при выключенной опции', () => {
    expect(backupDue({ ...base, lastBackupAt: 0, anchorAt: 0 })).toBe(false);
    expect(backupDue({ ...base, lastBackupAt: 0, anchorAt: now - 9 * 86400000, hasData: false })).toBe(false);
    expect(backupDue({ ...base, lastBackupAt: 0, anchorAt: now - 9 * 86400000, enabled: false })).toBe(false);
  });
  it('напоминает через неделю от последней копии или от начала отсчёта', () => {
    expect(backupDue({ ...base, lastBackupAt: 0, anchorAt: now - BACKUP_INTERVAL_MS })).toBe(true);
    expect(backupDue({ ...base, lastBackupAt: now - 2 * 86400000, anchorAt: now - 30 * 86400000 })).toBe(false);
    expect(backupDue({ ...base, lastBackupAt: now - 8 * 86400000, anchorAt: now - 30 * 86400000 })).toBe(true);
  });
});
