import { useEffect, useState } from 'react';
import { AccountPanel } from '@/features/account/AccountPanel';
import { AdminPanel } from '@/features/admin/AdminPanel';
import { AuthGate } from '@/features/auth/AuthGate';
import { MemoryView } from '@/features/memory/MemoryView';
import { CharactersView } from '@/features/characters/CharactersView';
import { ChatView } from '@/features/chat/ChatView';
import { ChatsView } from '@/features/chat/ChatsView';
import { useChatStore } from '@/features/chat/useChatStore';
import { DataPanel } from '@/features/data/DataPanel';
import { LoreView } from '@/features/lore/LoreView';
import { WorldsView } from '@/features/world/WorldsView';
import { CommandPalette } from '@/features/nav/CommandPalette';
import { NavMenu } from '@/features/nav/NavMenu';
import { Toast } from '@/features/nav/Toast';
import { useNav } from '@/features/nav/useNav';
import { Onboarding } from '@/features/onboarding/Onboarding';
import { PersonasView } from '@/features/personas/PersonasView';
import { PresetsView } from '@/features/presets/PresetsView';
import { InstallPanel } from '@/features/pwa/InstallPanel';
import { SettingsPanel } from '@/features/settings/SettingsPanel';
import { useToast } from '@/features/nav/useToast';
import { useSettings } from '@/features/settings/useSettings';
import { apiCall, useAccount } from '@/lib/account';
import { finishOpenRouterLogin } from '@/lib/openrouterAuth';
import { checkBackupReminder, seedPresets } from './startup';

export function App() {
  const loaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.settings.onboarded);
  const token = useAccount((s) => s.token);
  const nav = useNav();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      await useSettings.getState().load();
      // Вернулись со страницы входа OpenRouter (?code=…) — получаем ключ до показа интерфейса.
      const login = await finishOpenRouterLogin();
      if (login.status === 'ok') useToast.getState().show('Вход выполнен, ключ получен. Выберите модель.', undefined, undefined, 6000);
      if (login.status === 'error') useToast.getState().show(login.error, undefined, undefined, 10000);
      // Ссылки из писем: #/verify?token=… подтверждает почту, #/reset?token=… открывает смену пароля.
      const m = /^#\/(verify|reset)\?token=([\w-]+)$/.exec(location.hash);
      const backend = useSettings.getState().settings.backendUrl;
      if (m) {
        history.replaceState(null, '', location.pathname + location.search);
        if (m[1] === 'reset') useNav.getState().setAccountOpen(true, { kind: 'reset', token: m[2]! });
        else if (backend)
          await apiCall(backend, '/verify', { body: { token: m[2] } })
            .then(() => useToast.getState().show('Почта подтверждена, теперь можно войти', undefined, undefined, 8000))
            .catch((e: Error) => useToast.getState().show(e.message, undefined, undefined, 8000));
      }
      void useAccount.getState().restore(backend);
      await useChatStore.getState().init();
      await seedPresets();
      await checkBackupReminder();
      setReady(true);
    })();
  }, []);

  // Ctrl/Cmd+K — палитра команд
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const s = useNav.getState();
        s.setPaletteOpen(!s.paletteOpen);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Персонажи, Persona и лор могли измениться на других экранах — обновляем контекст при возврате в чат.
  useEffect(() => {
    if (nav.view === 'chat' && loaded) void useChatStore.getState().reloadCtx();
  }, [nav.view, loaded]);

  if (!loaded || !ready) return null;
  // Вход обязателен: без аккаунта приложение показывает только экран входа.
  if (!token) return (
    <>
      <AuthGate />
      <Toast />
    </>
  );
  return (
    <>
      {nav.view === 'chat' && <ChatView />}
      {nav.view === 'chats' && <ChatsView />}
      {nav.view === 'memory' && <MemoryView />}
      {nav.view === 'characters' && <CharactersView />}
      {nav.view === 'personas' && <PersonasView />}
      {nav.view === 'lore' && <LoreView />}
      {nav.view === 'worlds' && <WorldsView />}
      {nav.view === 'presets' && <PresetsView />}
      <NavMenu />
      <CommandPalette />
      {nav.settingsOpen && <SettingsPanel onClose={() => nav.setSettingsOpen(false)} />}
      {nav.dataOpen && <DataPanel onClose={() => nav.setDataOpen(false)} />}
      {nav.adminOpen && <AdminPanel onClose={() => nav.setAdminOpen(false)} />}
      {nav.accountOpen && <AccountPanel onClose={() => nav.setAccountOpen(false)} />}
      {nav.installOpen && <InstallPanel onClose={() => nav.setInstallOpen(false)} />}
      {!onboarded && <Onboarding />}
      <Toast />
    </>
  );
}
