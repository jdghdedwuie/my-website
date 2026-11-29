import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/schema';
import { useNav } from '@/features/nav/useNav';
import { Button } from '@/ui/button';
import { Shell } from '@/ui/shell';
import { useChatStore } from './useChatStore';

export function ChatsView() {
  const chats = useLiveQuery(
    () => db.chats.orderBy('updatedAt').reverse().filter((c) => !c.deletedAt).toArray(),
    [],
  );
  const currentId = useChatStore((s) => s.chat?.id);
  const setView = useNav((s) => s.setView);

  return (
    <Shell
      title="Чаты"
      actions={
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            await useChatStore.getState().newChat();
            setView('chat');
          }}
        >
          Новый чат
        </Button>
      }
    >
      <div className="space-y-3">
        {chats && chats.length === 0 && <p className="mt-10 text-center text-ink-500">Чатов пока нет.</p>}
        {chats?.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-xl border border-ink-800 bg-ink-900 p-3">
            <button
              className="min-w-0 flex-1 text-left"
              onClick={async () => {
                await useChatStore.getState().openChat(c.id);
                setView('chat');
              }}
            >
              <div className="truncate font-medium">
                {c.title}
                {c.id === currentId && <span className="ml-2 text-xs text-tide-500">открыт</span>}
              </div>
              <div className="text-xs text-ink-500">{new Date(c.updatedAt).toLocaleString('ru-RU')}</div>
            </button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void useChatStore.getState().deleteChat(c.id)}
            >
              Удалить
            </Button>
          </div>
        ))}
      </div>
    </Shell>
  );
}
