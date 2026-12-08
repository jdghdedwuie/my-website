import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Content-Security-Policy только для production-сборки (в dev Vite использует inline-скрипты).
 * connect-src разрешает любые https-адреса, потому что пользователь сам выбирает API-провайдера; всё остальное — только свой домен.
 * Если после обновления что-то перестало загружаться, временно уберите плагин noxe-csp ниже и пришлите ошибку из консоли браузера.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com",
  "img-src 'self' data: blob: https://*.googleusercontent.com",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "frame-src https://accounts.google.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export default defineConfig({
  base: './', // сайт лежит в подпапке (GitHub Pages: /my-website/) — пути к файлам должны быть относительными
  plugins: [
    react(),
    {
      name: 'noxe-csp',
      apply: 'build',
      transformIndexHtml: (html: string) =>
        html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="no-referrer" />`),
    },
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
