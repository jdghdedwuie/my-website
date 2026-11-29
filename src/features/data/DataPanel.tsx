import { useState } from 'react';
import { exportAll, importAll } from '@/db/export-import';
import { useSettings } from '@/features/settings/useSettings';
import { downloadJson } from '@/lib/download';
import { Button } from '@/ui/button';
import { Check } from '@/ui/input';
import { Modal } from '@/ui/modal';

export function DataPanel({ onClose }: { onClose: () => void }) {
  const [secrets, setSecrets] = useState(false);
  const [mode, setMode] = useState<'replace' | 'merge'>('merge');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const s = useSettings((st) => st.settings);
  const save = useSettings((st) => st.save);

  const doExport = async () => {
    setBusy(true);
    try {
      const snap = await exportAll(secrets);
      downloadJson(`noxe-backup-${new Date().toISOString().slice(0, 10)}.json`, snap);
      await save({ lastBackupAt: Date.now() });
      setMsg({ ok: true, text: 'Резервная копия сохранена.' });
    } catch (e) {
      setMsg({ ok: false, text: `Не удалось экспортировать: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const doImport = async (file: File) => {
    if (mode === 'replace' && !window.confirm('Все текущие данные на этом устройстве будут заменены. Продолжить?')) return;
    setBusy(true);
    try {
      let raw: unknown;
      try {
        raw = JSON.parse(await file.text());
      } catch {
        throw new Error('Файл не является корректным JSON');
      }
      await importAll(raw, mode);
      setMsg({ ok: true, text: 'Импорт завершён. Перезагружаю приложение…' });
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      setMsg({ ok: false, text: `Не удалось импортировать: ${e instanceof Error ? e.message : String(e)}` });
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Данные" footer={<Button onClick={onClose}>Закрыть</Button>}>
      <p className="text-sm text-ink-300">
        Вся база (чаты, варианты, персонажи, лорбуки, пресеты, Persona, настройки) выгружается одним JSON-файлом — его
        можно перенести на другое устройство.
      </p>
      <Check label="Включить API-ключи в файл (храните его как пароль)" checked={secrets} onChange={setSecrets} />
      <Button variant="primary" disabled={busy} onClick={() => void doExport()}>
        Экспортировать всё
      </Button>
      <p className="text-xs text-ink-500">
        {s.lastBackupAt ? `Последняя копия: ${new Date(s.lastBackupAt).toLocaleString('ru-RU')}` : 'Копий ещё не делали.'}
      </p>
      <Check label="Напоминать о копии раз в неделю" checked={s.backupReminder} onChange={(v) => void save({ backupReminder: v })} />
      <p className="text-xs text-ink-500">
        Браузер не может сам сохранять файлы по расписанию, поэтому приложение напомнит при открытии, а файл скачивается
        одним нажатием. Особенно важно на iPhone: данные сайта там иногда стираются.
      </p>
      <hr className="border-ink-700" />
      <div className="flex gap-2">
        <Button variant={mode === 'merge' ? 'primary' : 'ghost'} onClick={() => setMode('merge')}>
          Объединить
        </Button>
        <Button variant={mode === 'replace' ? 'primary' : 'ghost'} onClick={() => setMode('replace')}>
          Заменить всё
        </Button>
      </div>
      <p className="text-xs text-ink-500">
        «Объединить» добавляет данные из файла и перезаписывает записи с теми же id. «Заменить всё» сначала очищает
        базу. Ключи, уже сохранённые на этом устройстве, не стираются, если в файле их нет.
      </p>
      <label className="inline-flex h-10 cursor-pointer items-center rounded-lg bg-ink-700 px-4 text-sm text-ink-100">
        Выбрать файл для импорта
        <input
          type="file"
          accept=".json,application/json"
          className="hidden"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void doImport(f);
          }}
        />
      </label>
      {msg && (
        <div
          className={`rounded-lg border p-3 text-sm ${msg.ok ? 'border-tide-500/50 bg-tide-600/10 text-tide-500' : 'border-ember-500/50 bg-ember-500/10 text-ember-500'}`}
        >
          {msg.text}
        </div>
      )}
    </Modal>
  );
}
