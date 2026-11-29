# NOXE

Персональный PWA-клиент для ролевых игр с LLM в духе SillyTavern. Только фронтенд: всё хранится в IndexedDB на вашем устройстве,
запросы идут напрямую из браузера к выбранному OpenAI-совместимому API.

```bash
npm install
npm test          # Vitest: Context Builder, парсер карточек, инструменты, экспорт/импорт и др.
npm run dev       # http://localhost:5173
npm run build     # tsc --noEmit + vite build → dist/ (статика)
npm run lint
```

## Деплой
Папка `dist/` — обычная статика: Vercel, Cloudflare Pages, Netlify (build: `npm run build`, output: `dist`).
Нужен HTTPS — иначе не заработают service worker и установка на iPhone.
iPhone: Safari → «Поделиться» → «На экран «Домой»».

## Порядок сборки контекста (`src/core/context-builder`)
Preset System Prompt → Character Card(s) → User Persona → World Info → Author's Note → Summary → последние сообщения.
Author's Note с глубиной N вставляется в историю за N сообщений от конца; без глубины — стоит в общем порядке.

## Структура
```
src/core/        чистая логика без React/DOM: context-builder, tokenizer, st-parser, tools, markdown, smart-init
src/providers/   OpenAI-совместимый API: SSE-стриминг, ретраи, tool calls, capabilities
src/db/          Dexie-схема, репозитории, экспорт/импорт (snapshot.ts — чистая часть)
src/features/    экраны и сторы: chat, characters, personas, lore, presets, settings, onboarding, nav, data, pwa
src/ui/          базовые компоненты в стиле shadcn/ui (Radix + cva + tailwind-merge)
src/i18n/        ru (по умолчанию) и en: t(), useLang()
```

## Заметки
- Миграции БД: новые версии схемы добавляются как `this.version(n)` в `db/schema.ts`; для файлов экспорта — `SNAPSHOT_MIGRATIONS` в `db/snapshot.ts`.
- Экспорт по умолчанию не включает API-ключи; черновики сообщений в экспорт не попадают.
- В i18n переведены меню, чат, сообщения, палитра команд; остальные экраны пока на русском — строки переносятся в `ru.ts`/`en.ts` по мере необходимости.
- Поиск в интернете работает без бэкенда через Wikipedia (CORS разрешён) или Tavily (нужен ключ; если браузер заблокирует запрос, ошибка покажется в шагах инструментов).

## Что проверено, а что нет
- Чистая логика (Context Builder, парсер карточек, SSE-стриминг и ретраи, tools, markdown-блоки, экспорт/импорт, capabilities) покрыта тестами `npm test`.
- Экраны React и работа с Dexie автоматически не тестировались: при первом запуске пройдитесь по сценариям (чат, импорт карточки, свайпы, tools, экспорт/импорт) и сообщите о находках.
- Поиск в сети (Tavily / Wikipedia) вызывается прямо из браузера: если сервис не отдаёт CORS-заголовки, инструмент вернёт ошибку в шаги tool calling.
- На iOS данные сайта могут очищаться, если приложение не установлено на экран «Домой» — делайте экспорт копии (раздел «Данные»).

## Фоновая генерация (iPhone)
- Пока идёт ответ, экран не гаснет (Wake Lock). Если приложение свернули и соединение оборвалось, ответ тихо запрашивается заново при возврате; черновик ответа каждые ~2,5 с сохраняется в базу.
- Ограничение платформы: iOS замораживает свёрнутую веб-страницу, поэтому полностью «без присутствия» чисто клиентское приложение работать не может — для этого нужен промежуточный сервер (например, Cloudflare Worker).
