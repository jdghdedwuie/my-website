import { t, useLang, type Key } from '@/i18n';
import { useInstall } from '@/lib/pwa';
import { Button } from '@/ui/button';
import { Modal } from '@/ui/modal';
import { useNav, type View } from './useNav';

const views: { view: View; key: Key }[] = [
  { view: 'chat', key: 'nav.chat' },
  { view: 'chats', key: 'nav.chats' },
  { view: 'memory', key: 'nav.memory' },
  { view: 'characters', key: 'nav.characters' },
  { view: 'personas', key: 'nav.personas' },
  { view: 'worlds', key: 'nav.worlds' },
  { view: 'lore', key: 'nav.lore' },
  { view: 'presets', key: 'nav.presets' },
];

export function NavMenu() {
  useLang();
  const { menuOpen, setMenuOpen, setView, setSettingsOpen, setPaletteOpen, setDataOpen, setInstallOpen, setAccountOpen, view } = useNav();
  const standalone = useInstall((s) => s.standalone);
  return (
    <Modal open={menuOpen} onOpenChange={setMenuOpen} title={t('nav.menu')}>
      <div className="space-y-2">
        {views.map((it) => (
          <Button
            key={it.view}
            variant={view === it.view ? 'primary' : 'ghost'}
            className="w-full justify-start"
            size="lg"
            onClick={() => setView(it.view)}
          >
            {t(it.key)}
          </Button>
        ))}
        <hr className="border-ink-700" />
        <Button className="w-full justify-start" size="lg" onClick={() => setPaletteOpen(true)}>
          {t('nav.palette')}
        </Button>
        <Button className="w-full justify-start" size="lg" onClick={() => setAccountOpen(true)}>
          {t('nav.account')}
        </Button>
        <Button className="w-full justify-start" size="lg" onClick={() => setSettingsOpen(true)}>
          {t('nav.settings')}
        </Button>
        <Button className="w-full justify-start" size="lg" onClick={() => setDataOpen(true)}>
          {t('nav.data')}
        </Button>
        {!standalone && (
          <Button className="w-full justify-start" size="lg" onClick={() => setInstallOpen(true)}>
            {t('nav.install')}
          </Button>
        )}
      </div>
    </Modal>
  );
}
