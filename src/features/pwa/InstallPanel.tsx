import { isIOS, promptInstall, useInstall } from '@/lib/pwa';
import { Button } from '@/ui/button';
import { Modal } from '@/ui/modal';

export function InstallPanel({ onClose }: { onClose: () => void }) {
  const { canPrompt, standalone } = useInstall();
  const ios = isIOS();
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Установка приложения" footer={<Button onClick={onClose}>Закрыть</Button>}>
      {standalone ? (
        <p className="text-ink-300">Приложение уже установлено и открыто как отдельное.</p>
      ) : ios ? (
        <ol className="list-decimal space-y-2 pl-5 text-ink-100">
          <li>Откройте эту страницу в Safari (в других браузерах iOS установка недоступна).</li>
          <li>
            Нажмите кнопку «Поделиться» <span aria-hidden>⎙</span> внизу экрана.
          </li>
          <li>Выберите «На экран «Домой»» и подтвердите.</li>
          <li>Запускайте приложение с главного экрана — оно откроется без панелей браузера.</li>
        </ol>
      ) : canPrompt ? (
        <Button
          variant="primary"
          onClick={async () => {
            if (await promptInstall()) onClose();
          }}
        >
          Установить
        </Button>
      ) : (
        <p className="text-ink-300">
          Браузер не предложил установку автоматически. В Chrome и Edge откройте меню браузера и выберите «Установить
          приложение» (или значок установки в адресной строке).
        </p>
      )}
    </Modal>
  );
}
