import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { initPwa, trackViewport } from '@/lib/pwa';
import { App } from './App';

trackViewport();
initPwa();
// Просим браузер не вычищать IndexedDB при нехватке места (особенно важно для iOS).
void navigator.storage?.persist?.().catch(() => undefined);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
