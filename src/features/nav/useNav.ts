import { create } from 'zustand';

export type View = 'chat' | 'chats' | 'memory' | 'characters' | 'personas' | 'lore' | 'worlds' | 'presets';

interface NavState {
  view: View;
  menuOpen: boolean;
  settingsOpen: boolean;
  paletteOpen: boolean;
  installOpen: boolean;
  dataOpen: boolean;
  accountOpen: boolean;
  adminOpen: boolean;
  setAdminOpen: (o: boolean) => void;
  accountToken?: { kind: 'reset'; token: string };
  setAccountOpen: (o: boolean, token?: { kind: 'reset'; token: string }) => void;
  setView: (v: View) => void;
  setMenuOpen: (o: boolean) => void;
  setSettingsOpen: (o: boolean) => void;
  setPaletteOpen: (o: boolean) => void;
  setInstallOpen: (o: boolean) => void;
  setDataOpen: (o: boolean) => void;
}

export const useNav = create<NavState>((set) => ({
  view: 'chat',
  menuOpen: false,
  settingsOpen: false,
  paletteOpen: false,
  installOpen: false,
  dataOpen: false,
  accountOpen: false,
  adminOpen: false,
  setAdminOpen: (adminOpen) => set({ adminOpen, accountOpen: false, menuOpen: false }),
  setAccountOpen: (accountOpen, accountToken) => set({ accountOpen, accountToken, menuOpen: false, paletteOpen: false }),
  setView: (view) => set({ view, menuOpen: false, paletteOpen: false }),
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen, menuOpen: false, paletteOpen: false }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen, menuOpen: false }),
  setInstallOpen: (installOpen) => set({ installOpen, menuOpen: false, paletteOpen: false }),
  setDataOpen: (dataOpen) => set({ dataOpen, menuOpen: false, paletteOpen: false }),
}));
