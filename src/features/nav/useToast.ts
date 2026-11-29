import { create } from 'zustand';

interface Toast {
  id: number;
  text: string;
  undo?: () => void | Promise<void>;
}
interface ToastState {
  toast: Toast | null;
  show: (text: string, undo?: Toast['undo']) => void;
  hide: () => void;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;

export const useToast = create<ToastState>((set) => ({
  toast: null,
  show: (text, undo) => {
    clearTimeout(timer);
    set({ toast: { id: nextId++, text, undo } });
    timer = setTimeout(() => set({ toast: null }), undo ? 7000 : 3000);
  },
  hide: () => {
    clearTimeout(timer);
    set({ toast: null });
  },
}));
