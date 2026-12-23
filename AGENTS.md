# AGENTS.md — Health Hub API & MCP Server

Инструкция для AI-агентов программирования и разработчиков, работающих с репозиторием **Health Hub API & MCP Server**.

---

## 1. Описание проекта

**Health Hub** — централизованный AI-ориентированный бэкенд-сервис для сбора, хранения и аналитики персональных данных о здоровье:
- **Питание**: детальные приёмы пищи (`meals` + `meal_items`) с авторасчётом итоговых КБЖУ и дневные агрегаты нутриентов из Android Health Connect (`daily_nutrition_sync`).
- **Физическая активность**: дневные показатели (`daily_activity`) и отдельные тренировки (`workouts`) с дедупликацией между источниками.
- **Сон**: ночной сон (включая переход через полночь) и дневные сны (`sleep_sessions`) с фазами (`light`, `deep`, `rem`, `awake`) и расчётом эффективности.
- **Замеры тела**: вес, процент жира, рост, костная и сухая мышечная масса с автоматическим расчётом BMI (`body_measurements`).
- **Артериальное давление**: систолическое/диастолическое давление (мм рт. ст.), опциональный пульс (уд/мин) и заметки (`blood_pressure_records`).
- **Лабораторные анализы**: персональный каталог биомаркеров с дедупликацией синонимов между лабораториями (`lab_biomarkers`) и индивидуальные результаты с датой/временем, значением, единицами измерения и референсами (`lab_results`).

### Ключевые сценарии
1. **Фоновая синхронизация** с мобильных приложений / Health Connect через REST API (`/api/v1/sync/batch`, `/api/v1/import/csv`, доменные upsert-эндпоинты).
2. **Запись данных через AI** (питание, сон, активность, вес) напрямую через встроенный MCP-сервер (`/mcp`).
3. **Аналитика и выводы в AI-агентах** по произвольному периоду, временным рядам, энергобалансу, качеству сна, динамике веса и нутриентам.

### Обязательные ограничения
- **Dual-runtime**: один и тот же исходный код без переписывания бизнес-логики работает на **Cloudflare Workers (D1)** и в **Docker (Node.js 22 Alpine + SQLite/LibSQL)**.
- **Встроенный MCP-сервер**: Streamable HTTP в том же Hono-приложении на маршруте `/mcp` (stateless).
- **Документированный REST API v1**: OpenAPI 3.1 (`/openapi.json`) и интерактивная документация Scalar (`/docs`).
- **Аутентификация**: JWT (HS256, access + refresh с ротацией) и долгоживущие персональные API-токены (`hh_live_...`).

---

## 2. Технологический стек

| Слой | Технологии |
| :--- | :--- |
| Язык и сборка | TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), ESM (`"type": "module"`), `tsup` (сборка Docker-бандла в `dist/docker.js`), `tsx` (dev watch). |
| HTTP и OpenAPI | `hono` (`^5.0.4`), `@hono/zod-openapi` (`^1.6.5`), `@hono/node-server` (`^2.1.13`), `@scalar/hono-api-reference` (`^0.12.34`). |
| Валидация | `zod` (`^4.6.7`) — единые схемы для REST, OpenAPI и MCP. |
| БД и ORM | `drizzle-orm` (`^0.45.4`), `drizzle-kit` (`^0.31.11`). Cloudflare Workers: `drizzle-orm/d1` (D1). Docker и тесты: `@libsql/client` (`^0.18.0`) + `drizzle-orm/libsql` (асинхронный SQLite, без нативной компиляции C++ в Alpine). |
| MCP-сервер | `@modelcontextprotocol/sdk` (`^1.32.3`), `McpServer` + `WebStandardStreamableHTTPServerTransport` (stateless, JSON response). |
| Auth и криптография | `jose` (`^6.0.0`) для HS256 JWT + Web Crypto API (`PBKDF2-SHA256`, `SHA-256`, `crypto.randomUUID`). |
| Тестирование | `vitest` (`^3.2.0`) поверх in-memory LibSQL (`:memory:`) с реальными Drizzle-миграциями. |
| Деплой | `wrangler` (`^4.176.2`) для Cloudflare Workers/D1; `Dockerfile` (multi-stage `node:22-alpine`) + `docker-compose.yml`. |

---

## 3. Архитектура и структура репозитория

```text
health-service-mcp/
  src/
    core/
      config.ts              # Парсинг и валидация env (JWT_SECRET, TTL, ALLOW_REGISTRATION, INVITE_CODE, DATABASE_URL, PORT, CORS_ORIGINS, LOG_LEVEL, PUBLIC_BASE_URL, OAUTH_*, CIMD_*)
      errors.ts              # AppError и подклассы (400/401/403/404/409/422)
      logger.ts              # Структурированный JSON-логгер с redact() для секретов/токенов/паролей
      time.ts                # Чистые Web Standards (Intl.DateTimeFormat) утилиты для дат, IANA-таймзон, периодов и детекции naps
      types.ts               # AppBindings, AppVariables, AuthScope, RuntimeName
    db/
      schema.ts              # Единая Drizzle SQLite-схема (16 таблиц, включая oauth_clients, oauth_cimd_cache, oauth_authorization_codes, FK onDelete: 'cascade', индексы)
      client.ts              # Общий async-тип DbClient и checkDbHealth()
      adapters/
        d1.ts                # Адаптер Cloudflare D1
        sqlite.ts            # Адаптер @libsql/client (PRAGMA foreign_keys = ON, WAL для file:*, migrate())
      migrations/            # SQL-миграции drizzle-kit (0000_useful_vulture.sql + meta/)
    auth/
      crypto.ts              # PBKDF2-SHA256 (100_000 итераций), constant-time сравнение, SHA-256 hex/base64url, генерация hh_live_ и opaque-токенов
      jwt.ts                 # Выпуск/проверка HS256 access (опциональный aud) и refresh JWT через jose
      middleware.ts          # authMiddleware, requireScope(), requireJwtSession, requireRestMethodScope, getAuthUserId()
      cimd.service.ts        # CIMD (Client ID Metadata Documents): валидация URL, SSRF-защита, кэширование в oauth_cimd_cache
      oauth.service.ts       # OAuth 2.1 (DCR RFC 7591, CIMD, static client, PKCE S256, RFC 8707 resource, persistent refresh, revoke)
    services/                # Вся бизнес-логика (не зависит от HTTP, MCP и runtime)
      auth.service.ts        # Регистрация, логин, refresh с ротацией, logout, профиль, API-токены
      meals.service.ts       # CRUD meals + meal_items, автопересчёт total_*, изоляция по userId
      nutrition.service.ts   # Upsert и выборка daily_nutrition_sync
      activity.service.ts    # Upsert/выборка daily_activity и workouts, дедупликация по источникам
      sleep.service.ts       # Upsert/выборка sleep_sessions, авторасчёт total_sleep_min, in_bed_min, efficiency_pct, is_nap
      body.service.ts        # Upsert/выборка body_measurements, авторасчёт BMI
      blood-pressure.service.ts # Upsert/CRUD/выборка blood_pressure_records (систолическое, диастолическое, пульс)
      labs.service.ts        # Каталог биомаркеров (нормализация, алиасы, merge) и CRUD/upsert lab_results
      sync.service.ts        # Пакетный sync/batch и RFC 4180 парсеры Health Connect CSV
      analytics.service.ts   # daily-series, summary (тренды, энергобаланс, compare_previous_period), nutrition и lab analytics
    api/
      app.ts                 # Сборка OpenAPIHono, requestLogger, CORS, error handler, / и /tokens (Web UI), /health, /openapi.json, /docs, /api/v1/*, /mcp
      schemas.ts             # Общие Zod/OpenAPI схемы запросов и ответов (в т.ч. явные DTO-схемы)
      middleware/
        request-logger.ts    # Глобальный HTTP-логгер, проброс X-Request-Id (cf-ray / UUID)
      ui/
        tokens-page.ts       # Встроенный Web UI (логин/регистрация, управление API/MCP-токенами, сниппеты)
      routes/
        auth.routes.ts
        oauth.routes.ts        # /.well-known/oauth-*, /oauth/register, /oauth/authorize, /oauth/token, /oauth/revoke
        meals.routes.ts
        activity.routes.ts
        sleep.routes.ts
        body.routes.ts
        blood-pressure.routes.ts
        labs.routes.ts
        sync.routes.ts
        analytics.routes.ts
    mcp/
      server.ts              # Регистрация 15 MCP tools и 4 MCP resources
      handler.ts             # Hono-обработчик /mcp (stateless WebStandardStreamableHTTPServerTransport)
      format.ts              # compactJson() (удаление null/undefined для экономии контекста LLM), mcpJsonResponse/mcpErrorResponse
      tools/
        meals.tools.ts       # log_meal, update_meal, delete_meal, get_meals
        health.tools.ts      # log_body_measurement, log_blood_pressure, log_sleep, log_activity, get_health_period
        labs.tools.ts        # get_lab_catalog, log_lab_results, merge_lab_biomarkers
        analytics.tools.ts   # get_health_summary, get_nutrition_analytics, get_lab_analytics
    entry/
      worker.ts              # Entrypoint Cloudflare Workers (инъекция D1, env и runtime='cloudflare-workers')
      docker.ts              # Entrypoint Docker (авто-миграции, @hono/node-server, graceful shutdown, runtime='docker')
  tests/
    fixtures/                # Образцы Nutrition.csv, Activity.csv, Sleep.csv, Body_Measurements.csv
    helpers.ts               # createTestApp() (in-memory SQLite + миграции), registerTestUser()
    auth.test.ts
    meals.test.ts
    sync-dedup.test.ts
    analytics.test.ts
    blood-pressure.test.ts
    labs.test.ts
    mcp.test.ts
    oauth.test.ts
    oauth-dcr-cimd.test.ts
  drizzle.config.ts
  wrangler.toml
  Dockerfile
  docker-compose.yml
  .env.example
  README.md
```

### Ключевые архитектурные принципы
1. **Инъекция зависимостей через `AppBindings`**: `src/entry/worker.ts` и `src/entry/docker.ts` инжектируют `db`, `config` и `runtime` в Hono-контекст. Всё ниже уровня `entry/` ничего не знает о конкретной среде запуска.
2. **Единый асинхронный `DbClient`**: и D1, и LibSQL приводятся к `BaseSQLiteDatabase<'async', unknown, typeof schema>`. Все запросы в сервисах асинхронные и идентичные.
3. **Тонкие транспортные слои**: `src/api/routes/*` и `src/mcp/tools/*` занимаются только валидацией, авторизацией и сериализацией, делегируя всю логику в `src/services/*`.
4. **Доменная корректность данных Health Connect**:
   - **Активность**: таблица `daily_activity` (ключ `(user_id, date, source)`) строго отделена от `workouts` (ключ `(user_id, source, started_at, exercise_name)`). Повторяющиеся в строках тренировок дневные шаги/дистанция/калории **никогда не суммируются**. При дедупликации приоритет: `com.sec.android.app.shealth` → `com.android.healthconnect.phone.*` → прочие, с дозаполнением пустых метрик (например, `active_calories_kcal`) из вторичных источников за тот же день.
   - **Сон**: хранится посессионно; `sleep_date` — дата пробуждения. Если `Start Time > End Time` (переход через полночь), `started_at` автоматически относится к предыдущему календарному дню. Дневной сон (`is_nap`) сохраняется отдельно и определяется автоматически при длительности `< 180` мин и начале в дневные часы `[6..20]`, если не задан явно.
   - **Питание**: в аналитике за день детальные `meals` имеют приоритет над `daily_nutrition_sync`, чтобы исключить двойной учёт калорий и БЖУ.

---

## 4. Запуск, тестирование и деплой

### NPM-скрипты

| Команда | Назначение |
| :--- | :--- |
| `npm run typecheck` | Проверка типов (`tsc --noEmit`). |
| `npm test` | Запуск всех Vitest-тестов (`tests/*.test.ts`). |
| `npm run build` | Сборка `src/entry/docker.ts` в `dist/docker.js` (`@libsql/client` оставлен external). |
| `npm run dev:docker` | Локальный запуск Node-сервера с hot-reload (`tsx watch`). |
| `npm run dev:worker` | Локальный запуск Cloudflare Worker (`wrangler dev`). |
| `npm run db:generate` | Генерация SQL-миграции из `src/db/schema.ts` в `src/db/migrations`. |
| `npm run db:migrate:d1:local` | Применение миграций к локальной D1. |
| `npm run db:migrate:d1:remote` | Применение миграций к удалённой D1. |
| `npm run deploy:worker` | Деплой в Cloudflare Workers (`wrangler deploy`). |

### Переменные окружения

Шаблон — [.env.example](file:///c:/Workspaces/projects/health-service-mcp/.env.example).
- `JWT_SECRET` (обязательна, минимум 32 символа) — секрет для подписи HS256 JWT.
- `JWT_ACCESS_TTL_SEC` (по умолчанию `3600`), `JWT_REFRESH_TTL_SEC` (по умолчанию `2592000`).
- `ALLOW_REGISTRATION` (`true`/`false`, по умолчанию `true`).
- `INVITE_CODE` (опционально) — код приглашения для `POST /api/v1/auth/register`.
- `DATABASE_URL` (только Docker, по умолчанию `file:./data/health.db`, в Compose `file:/data/health.db`).
- `PORT` (только Docker, по умолчанию `8787`).
- `CORS_ORIGINS` (по умолчанию `*`, или список через запятую).
- `LOG_LEVEL` (`debug`/`info`/`warn`/`error`, по умолчанию `info`) — уровень структурированных JSON-логов.
- `PUBLIC_BASE_URL` (опционально, для OAuth 2.1) — публичный HTTPS-домен сервиса без завершающего `/` (для `issuer`, `/.well-known/*` и заголовка `WWW-Authenticate` на `/mcp`).
- `OAUTH_CLIENT_ID` (опционально, для обратной совместимости) — статический Client ID.
- `OAUTH_CLIENT_SECRET` (опционально, для обратной совместимости) — статический Client Secret (хранить как секрет).
- `OAUTH_ALLOWED_REDIRECT_PREFIXES` (опционально) — дополнительные разрешённые префиксы `redirect_uri` для статического клиента через запятую (например `http://localhost:`).
- `CIMD_ALLOWED_HOSTS` (опционально) — белый список доменов для загрузки CIMD-документов через запятую.

### Локальный запуск и деплой в Docker

```bash
cp .env.example .env
# Задайте JWT_SECRET (минимум 32 символа) в .env
docker compose up -d --build
```
- SQLite-база хранится в named volume `health_data:/data` (режим `WAL`, `PRAGMA foreign_keys = ON`).
- Миграции применяются автоматически при старте `dist/docker.js`.
- `Dockerfile` ставит только production-зависимости + `tsup`/`typescript` и делает `npm prune --omit=dev` (не тянет `wrangler`/`workerd` внутрь образа), запускает сервис от непривилегированного пользователя `healthhub`.
- Проверка: `GET http://localhost:8787/health`, документация: `http://localhost:8787/docs`.

### Локальный запуск и деплой в Cloudflare Workers

Локально:
```bash
npm install
npm run db:migrate:d1:local
echo "JWT_SECRET=change-me-to-a-strong-random-secret-at-least-32-chars" > .dev.vars
npm run dev:worker
```

Продакшен:
```bash
wrangler d1 create health-hub-db
# Пропишите полученный database_id в wrangler.toml
npm run db:migrate:d1:remote
wrangler secret put JWT_SECRET
npm run deploy:worker
```

---

## 5. Правила изменения кода и добавления новых фичей

### 5.1. Совместимость с dual-runtime (Workers + Docker)
- **Не импортируйте `node:*` модули** (например `node:fs`, `node:path`, `node:crypto`) вне `src/entry/docker.ts` и `src/db/adapters/sqlite.ts`. Используйте Web Standards (`crypto.subtle`, `crypto.getRandomValues`, `crypto.randomUUID`, `Intl.DateTimeFormat`, `fetch`, `Request`/`Response`).
- **Не используйте `db.transaction(...)`**: Cloudflare D1 не поддерживает явные SQL-транзакции (`BEGIN`/`COMMIT`). Пишите идемпотентные последовательные запросы или используйте `db.batch([...])` при необходимости атомарности.
- **Не повышайте `PBKDF2_ITERATIONS` выше `100_000`** в `src/auth/crypto.ts`: Cloudflare Workers выбрасывает `NotSupportedError` при большем значении.
- **Держите MCP-транспорт stateless**: `sessionIdGenerator: undefined`, `enableJsonResponse: true` в `src/mcp/handler.ts`, чтобы корректно работать в изолированных V8 Isolates Cloudflare Workers.
- Не добавляйте зависимости с обязательной C++-компиляцией в ядро; `@libsql/client` должен оставаться `--external` в скрипте `build`.

### 5.2. Безопасность и изоляция данных
- **Каждый запрос к БД с пользовательскими данными обязан фильтровать по `userId`** (и проверять владение записью при `GET /:id`, `PATCH /:id`, `DELETE /:id`, возвращая `404`, если запись принадлежит другому пользователю).
- Защищайте все новые REST-маршруты через `authMiddleware` и `requireRestMethodScope` (для `GET` требуется `read`, для `POST`/`PATCH`/`DELETE` — `write`), берите `userId` только через `getAuthUserId(c)`. Управление `/api/v1/auth/tokens*` защищено `requireJwtSession` (API-токены получают `403`). Для MCP-маршрутов обязательно сохраняйте `requireScope('mcp')`; мутирующие MCP-инструменты регистрируются только при наличии скоупа `write`.
- Никогда не возвращайте и не логируйте `passwordHash`, `tokenHash` или сырые секреты. В БД хранится только `token_prefix` (первые 16 символов), а сырой API-токен `hh_live_...` возвращается только один раз при создании или ротации (`POST /tokens/:id/rotate`).

### 5.3. База данных и миграции
1. Измените схему в `src/db/schema.ts` (идентификаторы `TEXT` UUID, временные метки ISO 8601 UTC `TEXT`, локальные даты `YYYY-MM-DD` `TEXT`, внешние ключи на `users.id` с `onDelete: 'cascade'`, индексы по `(user_id, <date_col>)`).
2. Сгенерируйте миграцию: `npm run db:generate`.
3. Не редактируйте уже применённые миграции вручную — добавляйте новые.
4. Проверьте применение на обеих БД: локальной LibSQL (`npm test`) и локальной D1 (`npm run db:migrate:d1:local`).

### 5.4. REST API и OpenAPI 3.1 (Zod v4)
- В `src/api/*` импортируйте `z` из `@hono/zod-openapi` (не из `'zod'`), чтобы работало `.openapi(...)`.
- **Избегайте `z.any()` и `z.array(z.any())` в response-схемах маршрутов**: в связке `@hono/zod-openapi` + Zod v4 это приводит к выводу `TypedResponse<never, 200, "json">` при `tsc --noEmit`. Описывайте явные DTO-схемы в `src/api/schemas.ts`.
- Учитывайте синтаксис Zod v4: `z.record(keySchema, valueSchema)` всегда принимает 2 аргумента.
- Бросайте типизированные ошибки из `src/core/errors.ts` (`BadRequestError`, `UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ValidationError`) — глобальный `onError` в `src/api/app.ts` сам сформирует единый JSON-формат.

### 5.5. MCP-инструменты и ресурсы
- Любой новый tool/resource в `src/mcp/tools/*` или `src/mcp/server.ts` должен **переиспользовать сервисы из `src/services/*`** без дублирования бизнес-логики.
- Используйте `mcpJsonResponse(...)` и `mcpErrorResponse(...)` из `src/mcp/format.ts` (удаляет `null`/`undefined` для экономии контекста LLM).
- Всегда включайте единицы измерения в имена полей (`_g`, `_kcal`, `_min`, `_kg`, `_m`, `_pct`) и метаданные периода (`from`, `to`, `days_with_data`).
- В тестах и клиентах MCP передавайте заголовок `Accept: application/json, text/event-stream` и `Content-Type: application/json` (требование `WebStandardStreamableHTTPServerTransport`).

### 5.6. Целостность данных и дедупликация
- При изменении парсеров в `src/services/sync.service.ts` или дедупликации в `src/services/activity.service.ts` / `analytics.service.ts` обязательно проверяйте:
  - повторный импорт CSV идемпотентен (`inserted: 0` при втором прогоне);
  - дневные шаги не умножаются на количество тренировок;
  - ночной сон через полночь и дневные сны сохраняются корректно;
  - `meals` за дату замещают `daily_nutrition_sync`, а не суммируются с ним.
- При создании или обновлении `meals` итоговые поля `total_*` всегда пересчитываются на сервере из `items`.

### 5.7. Обязательная проверка перед завершением задачи
1. `npm run typecheck` — 0 ошибок.
2. `npm test` — все тесты зелёные (добавляйте/обновляйте тесты в `tests/` для новой функциональности).
3. `npm run build` — успешная сборка `dist/docker.js`.
4. Если менялась схема БД — `npm run db:generate` и `npm run db:migrate:d1:local`.
5. Если менялись `src/entry/*`, `Dockerfile`, `wrangler.toml` или зависимости — выполнить smoke-check локального Worker (`wrangler dev --local`) и/или контейнера (`docker compose up -d --build`).
6. Если добавлялись новые эндпоинты, переменные окружения или MCP-инструменты — актуализируйте [README.md](file:///c:/Workspaces/projects/health-service-mcp/README.md) и этот файл.
