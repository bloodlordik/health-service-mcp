export interface TokensUiOptions {
  allowRegistration: boolean;
  inviteRequired: boolean;
}

export function renderTokensUiHtml(opts: TokensUiOptions): string {
  const allowReg = opts.allowRegistration ? 'true' : 'false';
  const inviteReq = opts.inviteRequired ? 'true' : 'false';

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Health Hub — Токены API и MCP</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f7f9;
      --surface: #ffffff;
      --surface-muted: #f0f2f5;
      --text: #111827;
      --text-muted: #5b6472;
      --border: #e2e6ec;
      --accent: #0f766e;
      --accent-hover: #0d625b;
      --accent-soft: #e6f4f2;
      --accent-text: #0f766e;
      --danger: #b91c1c;
      --danger-soft: #fef2f2;
      --danger-border: #fecaca;
      --warn: #b45309;
      --warn-soft: #fffbeb;
      --warn-border: #fde68a;
      --ok: #15803d;
      --ok-soft: #f0fdf4;
      --ok-border: #bbf7d0;
      --muted-badge-bg: #f3f4f6;
      --muted-badge-text: #4b5563;
      --shadow: 0 1px 2px rgba(15, 23, 42, 0.05), 0 8px 24px rgba(15, 23, 42, 0.04);
      --radius: 12px;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
    }

    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0c1015;
        --surface: #141a22;
        --surface-muted: #1c2430;
        --text: #e8edf3;
        --text-muted: #93a0b2;
        --border: #263141;
        --accent: #14b8a6;
        --accent-hover: #2dd4bf;
        --accent-soft: rgba(20, 184, 166, 0.14);
        --accent-text: #5eead4;
        --danger: #f87171;
        --danger-soft: rgba(239, 68, 68, 0.12);
        --danger-border: rgba(248, 113, 113, 0.35);
        --warn: #fbbf24;
        --warn-soft: rgba(245, 158, 11, 0.12);
        --warn-border: rgba(251, 191, 36, 0.35);
        --ok: #4ade80;
        --ok-soft: rgba(34, 197, 94, 0.12);
        --ok-border: rgba(74, 222, 128, 0.32);
        --muted-badge-bg: rgba(148, 163, 184, 0.14);
        --muted-badge-text: #cbd5e1;
        --shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 12px 32px rgba(0, 0, 0, 0.28);
      }
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      min-height: 100vh;
    }

    a { color: var(--accent-text); text-decoration: none; }
    a:hover { text-decoration: underline; }

    .container {
      max-width: 1020px;
      margin: 0 auto;
      padding: 28px 20px 64px;
    }

    .auth-shell {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
    }

    .auth-card {
      width: 100%;
      max-width: 430px;
      padding: 28px;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 18px;
      letter-spacing: -0.02em;
    }

    .brand-dot {
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: var(--accent);
      box-shadow: 0 0 0 4px var(--accent-soft);
      flex-shrink: 0;
    }

    .subtitle {
      margin: 6px 0 0;
      color: var(--text-muted);
      font-size: 14px;
    }

    .tabs {
      display: flex;
      gap: 4px;
      background: var(--surface-muted);
      padding: 4px;
      border-radius: 9px;
      margin: 20px 0 18px;
    }

    .tab-btn {
      flex: 1;
      border: 0;
      background: transparent;
      color: var(--text-muted);
      font-weight: 600;
      font-size: 13px;
      padding: 8px 12px;
      border-radius: 7px;
      cursor: pointer;
    }

    .tab-btn.active {
      background: var(--surface);
      color: var(--text);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }

    label.field-label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      margin: 0 0 6px;
    }

    .field { margin-bottom: 14px; }

    input[type="text"],
    input[type="email"],
    input[type="password"],
    input[type="datetime-local"],
    select {
      width: 100%;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 14px;
      outline: none;
    }

    input:focus, select:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-soft);
    }

    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 13px;
      font-weight: 600;
      padding: 8px 13px;
      border-radius: 8px;
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
      white-space: nowrap;
    }

    .btn:hover { background: var(--surface-muted); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #ffffff;
    }
    .btn-primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
    .btn-warn {
      color: var(--warn);
      border-color: var(--warn-border);
      background: var(--warn-soft);
    }
    .btn-danger {
      color: var(--danger);
      border-color: var(--danger-border);
      background: var(--danger-soft);
    }
    .btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 7px; }
    .btn-block { width: 100%; padding: 10px 14px; font-size: 14px; }

    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 24px;
    }

    .topbar-right {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      font-size: 13px;
      color: var(--text-muted);
    }

    .user-pill {
      padding: 5px 10px;
      border-radius: 999px;
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--text);
      font-weight: 500;
    }

    .hero-row {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
      margin-bottom: 18px;
    }

    h1 {
      margin: 0;
      font-size: 24px;
      letter-spacing: -0.025em;
      line-height: 1.2;
    }

    .stats-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 18px;
    }

    @media (max-width: 680px) {
      .stats-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    .stat-card {
      padding: 14px 16px;
    }

    .stat-label {
      font-size: 12px;
      color: var(--text-muted);
      font-weight: 500;
    }

    .stat-val {
      font-size: 24px;
      font-weight: 700;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }

    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 14px;
    }

    .filter-group {
      display: inline-flex;
      gap: 4px;
      background: var(--surface);
      border: 1px solid var(--border);
      padding: 4px;
      border-radius: 9px;
      flex-wrap: wrap;
    }

    .filter-btn {
      border: 0;
      background: transparent;
      color: var(--text-muted);
      font-size: 13px;
      font-weight: 600;
      padding: 6px 12px;
      border-radius: 6px;
      cursor: pointer;
    }

    .filter-btn.active {
      background: var(--accent-soft);
      color: var(--accent-text);
    }

    .token-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .token-card {
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .token-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .token-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .token-name {
      font-size: 16px;
      font-weight: 700;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.01em;
      border: 1px solid transparent;
    }

    .badge-active {
      background: var(--ok-soft);
      color: var(--ok);
      border-color: var(--ok-border);
    }
    .badge-revoked {
      background: var(--danger-soft);
      color: var(--danger);
      border-color: var(--danger-border);
    }
    .badge-expired {
      background: var(--warn-soft);
      color: var(--warn);
      border-color: var(--warn-border);
    }

    .token-prefix {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-muted);
      background: var(--surface-muted);
      padding: 2px 7px;
      border-radius: 5px;
      margin-top: 4px;
      display: inline-block;
    }

    .scopes {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .scope-chip {
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 6px;
      background: var(--accent-soft);
      color: var(--accent-text);
    }

    .token-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      font-size: 12px;
      color: var(--text-muted);
    }

    .token-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }

    .empty-state {
      text-align: center;
      padding: 42px 20px;
      color: var(--text-muted);
      font-size: 14px;
    }

    .alert {
      padding: 10px 12px;
      border-radius: 8px;
      font-size: 13px;
      margin-bottom: 14px;
      border: 1px solid transparent;
    }
    .alert-error {
      background: var(--danger-soft);
      border-color: var(--danger-border);
      color: var(--danger);
    }
    .alert-warn {
      background: var(--warn-soft);
      border-color: var(--warn-border);
      color: var(--warn);
    }

    .preset-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 10px;
    }

    .checkbox-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }

    @media (max-width: 520px) {
      .checkbox-grid { grid-template-columns: 1fr; }
    }

    .check-card {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 9px 10px;
      border: 1px solid var(--border);
      border-radius: 8px;
      cursor: pointer;
      font-size: 13px;
      background: var(--surface);
    }
    .check-card input { margin-top: 3px; accent-color: var(--accent); }
    .check-desc { display: block; font-size: 11px; color: var(--text-muted); }

    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.56);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      z-index: 50;
    }

    .modal {
      width: 100%;
      max-width: 560px;
      max-height: 92vh;
      overflow-y: auto;
      padding: 22px;
    }

    .modal-wide { max-width: 680px; }

    .modal-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 14px;
    }

    .modal-title {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
    }

    .modal-footer {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 18px;
    }

    .token-box {
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 14px;
    }

    .token-raw {
      font-family: var(--font-mono);
      font-size: 13px;
      word-break: break-all;
      flex: 1;
      user-select: all;
    }

    pre.snippet {
      margin: 8px 0 0;
      padding: 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-muted);
      font-family: var(--font-mono);
      font-size: 12px;
      overflow-x: auto;
      line-height: 1.45;
      white-space: pre;
    }

    .snippet-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-top: 10px;
    }

    .hidden { display: none !important; }
  </style>
</head>
<body>
  <!-- Auth View -->
  <div id="auth-view" class="auth-shell">
    <div class="card auth-card">
      <div class="brand">
        <span class="brand-dot"></span>
        <span>Health Hub</span>
      </div>
      <p class="subtitle">Вход в панель управления токенами API и MCP</p>

      <div id="auth-tabs" class="tabs hidden">
        <button type="button" class="tab-btn active" data-auth-tab="login">Вход</button>
        <button type="button" class="tab-btn" data-auth-tab="register">Регистрация</button>
      </div>

      <div id="auth-error" class="alert alert-error hidden"></div>

      <form id="login-form">
        <div class="field">
          <label class="field-label" for="login-email">Email</label>
          <input id="login-email" type="email" autocomplete="email" required placeholder="you@example.com" />
        </div>
        <div class="field">
          <label class="field-label" for="login-password">Пароль</label>
          <input id="login-password" type="password" autocomplete="current-password" required placeholder="••••••••" />
        </div>
        <button type="submit" class="btn btn-primary btn-block">Войти</button>
      </form>

      <form id="register-form" class="hidden">
        <div class="field">
          <label class="field-label" for="reg-email">Email</label>
          <input id="reg-email" type="email" autocomplete="email" required placeholder="you@example.com" />
        </div>
        <div class="field">
          <label class="field-label" for="reg-password">Пароль (минимум 8 символов)</label>
          <input id="reg-password" type="password" minlength="8" autocomplete="new-password" required placeholder="••••••••" />
        </div>
        <div class="field">
          <label class="field-label" for="reg-name">Имя (опционально)</label>
          <input id="reg-name" type="text" maxlength="120" placeholder="Alex" />
        </div>
        <div id="invite-field" class="field hidden">
          <label class="field-label" for="reg-invite">Код приглашения</label>
          <input id="reg-invite" type="text" maxlength="120" placeholder="Введите invite code" />
        </div>
        <button type="submit" class="btn btn-primary btn-block">Создать аккаунт</button>
      </form>

      <div style="margin-top: 16px; text-align: center; font-size: 13px;">
        <a href="/docs">OpenAPI документация (/docs)</a>
      </div>
    </div>
  </div>

  <!-- App View -->
  <div id="app-view" class="container hidden">
    <header class="topbar">
      <div class="brand">
        <span class="brand-dot"></span>
        <span>Health Hub</span>
      </div>
      <div class="topbar-right">
        <span id="user-badge" class="user-pill"></span>
        <a href="/docs" class="btn btn-sm">OpenAPI (/docs)</a>
        <button type="button" id="logout-btn" class="btn btn-sm">Выйти</button>
      </div>
    </header>

    <div class="hero-row">
      <div>
        <h1>Токены доступа API и MCP</h1>
        <p class="subtitle">Управляйте долгоживущими ключами <code>hh_live_...</code> для REST API и клиентов MCP. Создание и отзыв доступны только через JWT-сессию.</p>
      </div>
      <button type="button" id="open-create-btn" class="btn btn-primary">+ Создать токен</button>
    </div>

    <div id="app-error" class="alert alert-error hidden"></div>

    <section class="stats-grid">
      <div class="card stat-card">
        <div class="stat-label">Всего</div>
        <div id="stat-all" class="stat-val">0</div>
      </div>
      <div class="card stat-card">
        <div class="stat-label">Активные</div>
        <div id="stat-active" class="stat-val" style="color: var(--ok);">0</div>
      </div>
      <div class="card stat-card">
        <div class="stat-label">Отозванные</div>
        <div id="stat-revoked" class="stat-val" style="color: var(--danger);">0</div>
      </div>
      <div class="card stat-card">
        <div class="stat-label">Истёкшие</div>
        <div id="stat-expired" class="stat-val" style="color: var(--warn);">0</div>
      </div>
    </section>

    <div class="toolbar">
      <div class="filter-group" id="status-filters">
        <button type="button" class="filter-btn active" data-status="all">Все</button>
        <button type="button" class="filter-btn" data-status="active">Активные</button>
        <button type="button" class="filter-btn" data-status="revoked">Отозванные</button>
        <button type="button" class="filter-btn" data-status="expired">Истёкшие</button>
      </div>
      <button type="button" id="refresh-btn" class="btn btn-sm">Обновить</button>
    </div>

    <div id="tokens-container" class="token-list"></div>
  </div>

  <!-- Create Token Modal -->
  <div id="create-modal" class="modal-backdrop hidden">
    <div class="card modal">
      <div class="modal-header">
        <h2 class="modal-title">Новый токен</h2>
        <button type="button" class="btn btn-sm" data-close="create-modal">Закрыть</button>
      </div>
      <div id="create-error" class="alert alert-error hidden"></div>
      <form id="create-form">
        <div class="field">
          <label class="field-label" for="create-name">Название</label>
          <input id="create-name" type="text" maxlength="120" required placeholder="Например: Cursor Desktop или Pixel Sync" />
        </div>
        <div class="field">
          <label class="field-label">Права доступа (scopes)</label>
          <div class="preset-row">
            <button type="button" class="btn btn-sm" data-preset="read,write,mcp">MCP полный</button>
            <button type="button" class="btn btn-sm" data-preset="mcp">MCP только чтение</button>
            <button type="button" class="btn btn-sm" data-preset="read,write">API синхронизация</button>
            <button type="button" class="btn btn-sm" data-preset="read">API только чтение</button>
          </div>
          <div class="checkbox-grid">
            <label class="check-card">
              <input type="checkbox" name="create-scope" value="read" checked />
              <span><strong>read</strong><span class="check-desc">Чтение REST API</span></span>
            </label>
            <label class="check-card">
              <input type="checkbox" name="create-scope" value="write" checked />
              <span><strong>write</strong><span class="check-desc">Запись REST и MCP</span></span>
            </label>
            <label class="check-card">
              <input type="checkbox" name="create-scope" value="mcp" checked />
              <span><strong>mcp</strong><span class="check-desc">Доступ к /mcp</span></span>
            </label>
          </div>
        </div>
        <div class="field">
          <label class="field-label" for="create-expiry">Срок действия</label>
          <select id="create-expiry">
            <option value="30">30 дней</option>
            <option value="90" selected>90 дней</option>
            <option value="365">365 дней</option>
            <option value="never">Без срока</option>
            <option value="exact">Точная дата</option>
          </select>
        </div>
        <div id="exact-expiry-field" class="field hidden">
          <label class="field-label" for="create-expiry-date">Истекает</label>
          <input id="create-expiry-date" type="datetime-local" />
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-close="create-modal">Отмена</button>
          <button type="submit" class="btn btn-primary">Создать</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Edit Token Modal -->
  <div id="edit-modal" class="modal-backdrop hidden">
    <div class="card modal">
      <div class="modal-header">
        <h2 class="modal-title">Редактировать токен</h2>
        <button type="button" class="btn btn-sm" data-close="edit-modal">Закрыть</button>
      </div>
      <div id="edit-error" class="alert alert-error hidden"></div>
      <form id="edit-form">
        <input id="edit-id" type="hidden" />
        <div class="field">
          <label class="field-label" for="edit-name">Название</label>
          <input id="edit-name" type="text" maxlength="120" required />
        </div>
        <div class="field">
          <label class="field-label">Права доступа (scopes)</label>
          <div class="checkbox-grid">
            <label class="check-card">
              <input type="checkbox" name="edit-scope" value="read" />
              <span><strong>read</strong><span class="check-desc">Чтение REST API</span></span>
            </label>
            <label class="check-card">
              <input type="checkbox" name="edit-scope" value="write" />
              <span><strong>write</strong><span class="check-desc">Запись REST и MCP</span></span>
            </label>
            <label class="check-card">
              <input type="checkbox" name="edit-scope" value="mcp" />
              <span><strong>mcp</strong><span class="check-desc">Доступ к /mcp</span></span>
            </label>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn" data-close="edit-modal">Отмена</button>
          <button type="submit" class="btn btn-primary">Сохранить</button>
        </div>
      </form>
    </div>
  </div>

  <!-- One-time Reveal Token Modal -->
  <div id="reveal-modal" class="modal-backdrop hidden">
    <div class="card modal modal-wide">
      <div class="modal-header">
        <h2 id="reveal-title" class="modal-title">Токен создан</h2>
        <button type="button" class="btn btn-sm" data-close="reveal-modal">Готово</button>
      </div>
      <div class="alert alert-warn">
        Сохраните этот токен сейчас — в целях безопасности он показывается <strong>только один раз</strong>.
      </div>
      <div class="token-box">
        <code id="reveal-raw-token" class="token-raw"></code>
        <button type="button" id="copy-raw-btn" class="btn btn-primary btn-sm">Копировать</button>
      </div>

      <div class="tabs" id="snippet-tabs" style="margin: 12px 0 8px;">
        <button type="button" class="tab-btn active" data-snippet="cursor">Cursor</button>
        <button type="button" class="tab-btn" data-snippet="claude">Claude Desktop</button>
        <button type="button" class="tab-btn" data-snippet="curl">curl (REST API)</button>
      </div>
      <div class="snippet-head">
        <span id="snippet-caption" style="font-size: 12px; color: var(--text-muted);"></span>
        <button type="button" id="copy-snippet-btn" class="btn btn-sm">Копировать сниппет</button>
      </div>
      <pre id="snippet-code" class="snippet"></pre>

      <div class="modal-footer">
        <button type="button" class="btn btn-primary" data-close="reveal-modal">Я сохранил токен</button>
      </div>
    </div>
  </div>

  <script>
    (() => {
      const ALLOW_REGISTRATION = ${allowReg};
      const INVITE_REQUIRED = ${inviteReq};
      const ACCESS_KEY = 'hh_access_token';
      const REFRESH_KEY = 'hh_refresh_token';

      let currentFilter = 'all';
      let cachedAllTokens = [];
      let revealState = { token: '', scopes: [], activeTab: 'curl' };

      const $ = (id) => document.getElementById(id);
      const show = (el) => el.classList.remove('hidden');
      const hide = (el) => el.classList.add('hidden');

      function setError(el, msg) {
        if (!msg) {
          el.textContent = '';
          hide(el);
        } else {
          el.textContent = msg;
          show(el);
        }
      }

      function getAccessToken() {
        return localStorage.getItem(ACCESS_KEY);
      }

      function getRefreshToken() {
        return localStorage.getItem(REFRESH_KEY);
      }

      function saveSession(access, refresh) {
        localStorage.setItem(ACCESS_KEY, access);
        if (refresh) localStorage.setItem(REFRESH_KEY, refresh);
      }

      function clearSession() {
        localStorage.removeItem(ACCESS_KEY);
        localStorage.removeItem(REFRESH_KEY);
      }

      function fmtDate(iso) {
        if (!iso) return '—';
        try {
          return new Date(iso).toLocaleString('ru-RU', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });
        } catch {
          return iso;
        }
      }

      function extractErrorMessage(data, fallback) {
        if (data && data.error && data.error.message) return data.error.message;
        return fallback;
      }

      async function tryRefresh() {
        const rt = getRefreshToken();
        if (!rt) return false;
        const res = await fetch('/api/v1/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        });
        if (!res.ok) return false;
        const data = await res.json();
        saveSession(data.access_token, data.refresh_token);
        return true;
      }

      async function apiFetch(path, options = {}, retried = false) {
        const token = getAccessToken();
        const headers = Object.assign({}, options.headers || {});
        if (token) headers['Authorization'] = 'Bearer ' + token;
        if (options.body && !headers['Content-Type']) {
          headers['Content-Type'] = 'application/json';
        }
        const res = await fetch(path, Object.assign({}, options, { headers }));
        if (res.status === 401 && !retried) {
          const refreshed = await tryRefresh();
          if (refreshed) {
            return apiFetch(path, options, true);
          }
          clearSession();
          showAuthView();
          throw new Error('Сессия истекла, войдите снова');
        }
        return res;
      }

      async function copyText(text, btn) {
        const prev = btn.textContent;
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = 'Скопировано';
        } catch {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          btn.textContent = 'Скопировано';
        }
        setTimeout(() => { btn.textContent = prev; }, 1600);
      }

      function showAuthView() {
        hide($('app-view'));
        hide($('create-modal'));
        hide($('edit-modal'));
        hide($('reveal-modal'));
        revealState = { token: '', scopes: [], activeTab: 'curl' };
        $('reveal-raw-token').textContent = '';
        $('snippet-code').textContent = '';
        $('login-form').reset();
        $('register-form').reset();
        switchAuthTab('login');
        show($('auth-view'));
      }

      function showAppView() {
        hide($('auth-view'));
        show($('app-view'));
      }

      function switchAuthTab(tab) {
        document.querySelectorAll('[data-auth-tab]').forEach((b) => {
          b.classList.toggle('active', b.dataset.authTab === tab);
        });
        setError($('auth-error'), '');
        if (tab === 'register') {
          hide($('login-form'));
          show($('register-form'));
        } else {
          show($('login-form'));
          hide($('register-form'));
        }
      }

      function updateStats(allTokens) {
        const counts = { all: allTokens.length, active: 0, revoked: 0, expired: 0 };
        for (const t of allTokens) {
          if (t.status === 'active') counts.active++;
          else if (t.status === 'revoked') counts.revoked++;
          else if (t.status === 'expired') counts.expired++;
        }
        $('stat-all').textContent = String(counts.all);
        $('stat-active').textContent = String(counts.active);
        $('stat-revoked').textContent = String(counts.revoked);
        $('stat-expired').textContent = String(counts.expired);
      }

      function statusLabel(status) {
        if (status === 'active') return 'Активен';
        if (status === 'revoked') return 'Отозван';
        return 'Истёк';
      }

      function renderTokens(tokens) {
        const container = $('tokens-container');
        container.replaceChildren();

        if (!tokens.length) {
          const empty = document.createElement('div');
          empty.className = 'card empty-state';
          empty.textContent = currentFilter === 'all'
            ? 'У вас пока нет ни одного токена. Нажмите «+ Создать токен», чтобы выпустить первый ключ.'
            : 'Нет токенов с выбранным статусом.';
          container.appendChild(empty);
          return;
        }

        for (const tok of tokens) {
          const card = document.createElement('div');
          card.className = 'card token-card';

          const top = document.createElement('div');
          top.className = 'token-top';

          const left = document.createElement('div');
          const titleRow = document.createElement('div');
          titleRow.className = 'token-title-row';

          const nameEl = document.createElement('span');
          nameEl.className = 'token-name';
          nameEl.textContent = tok.name;
          titleRow.appendChild(nameEl);

          const badge = document.createElement('span');
          badge.className = 'badge badge-' + tok.status;
          badge.textContent = statusLabel(tok.status);
          titleRow.appendChild(badge);
          left.appendChild(titleRow);

          const prefixEl = document.createElement('span');
          prefixEl.className = 'token-prefix';
          prefixEl.textContent = tok.token_prefix ? tok.token_prefix + '…' : 'hh_live_…';
          left.appendChild(prefixEl);
          top.appendChild(left);

          const scopesEl = document.createElement('div');
          scopesEl.className = 'scopes';
          for (const sc of tok.scopes || []) {
            const chip = document.createElement('span');
            chip.className = 'scope-chip';
            chip.textContent = sc;
            scopesEl.appendChild(chip);
          }
          top.appendChild(scopesEl);
          card.appendChild(top);

          const meta = document.createElement('div');
          meta.className = 'token-meta';
          const items = [
            'Создан: ' + fmtDate(tok.created_at),
            'Использован: ' + fmtDate(tok.last_used_at),
            'Истекает: ' + (tok.expires_at ? fmtDate(tok.expires_at) : 'бессрочно'),
          ];
          if (tok.revoked_at) items.push('Отозван: ' + fmtDate(tok.revoked_at));
          for (const txt of items) {
            const span = document.createElement('span');
            span.textContent = txt;
            meta.appendChild(span);
          }
          card.appendChild(meta);

          const actions = document.createElement('div');
          actions.className = 'token-actions';

          if (tok.status !== 'revoked') {
            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'btn btn-sm';
            editBtn.textContent = 'Редактировать';
            editBtn.addEventListener('click', () => openEditModal(tok));
            actions.appendChild(editBtn);

            const rotateBtn = document.createElement('button');
            rotateBtn.type = 'button';
            rotateBtn.className = 'btn btn-sm';
            rotateBtn.textContent = 'Перевыпустить';
            rotateBtn.addEventListener('click', () => handleRotate(tok));
            actions.appendChild(rotateBtn);

            const revokeBtn = document.createElement('button');
            revokeBtn.type = 'button';
            revokeBtn.className = 'btn btn-sm btn-warn';
            revokeBtn.textContent = 'Отозвать';
            revokeBtn.addEventListener('click', () => handleRevoke(tok));
            actions.appendChild(revokeBtn);
          }

          const deleteBtn = document.createElement('button');
          deleteBtn.type = 'button';
          deleteBtn.className = 'btn btn-sm btn-danger';
          deleteBtn.textContent = 'Удалить';
          deleteBtn.addEventListener('click', () => handleDelete(tok));
          actions.appendChild(deleteBtn);

          card.appendChild(actions);
          container.appendChild(card);
        }
      }

      async function loadProfile() {
        const res = await apiFetch('/api/v1/auth/me');
        if (!res.ok) throw new Error('Не удалось загрузить профиль');
        const data = await res.json();
        const label = data.user.display_name
          ? data.user.display_name + ' (' + data.user.email + ')'
          : data.user.email;
        $('user-badge').textContent = label;
      }

      async function loadTokens() {
        setError($('app-error'), '');
        try {
          const [allRes, filteredRes] = await Promise.all([
            apiFetch('/api/v1/auth/tokens'),
            currentFilter === 'all'
              ? Promise.resolve(null)
              : apiFetch('/api/v1/auth/tokens?status=' + encodeURIComponent(currentFilter)),
          ]);

          if (!allRes.ok) {
            const err = await allRes.json().catch(() => null);
            throw new Error(extractErrorMessage(err, 'Ошибка загрузки токенов'));
          }
          const allData = await allRes.json();
          cachedAllTokens = allData.tokens || [];
          updateStats(cachedAllTokens);

          if (filteredRes) {
            if (!filteredRes.ok) {
              const err = await filteredRes.json().catch(() => null);
              throw new Error(extractErrorMessage(err, 'Ошибка фильтрации токенов'));
            }
            const fData = await filteredRes.json();
            renderTokens(fData.tokens || []);
          } else {
            renderTokens(cachedAllTokens);
          }
        } catch (err) {
          setError($('app-error'), err instanceof Error ? err.message : 'Ошибка загрузки');
        }
      }

      function renderSnippet() {
        const origin = window.location.origin;
        const tok = revealState.token;
        const tab = revealState.activeTab;

        document.querySelectorAll('[data-snippet]').forEach((b) => {
          b.classList.toggle('active', b.dataset.snippet === tab);
        });

        if (tab === 'cursor') {
          $('snippet-caption').textContent = '~/.cursor/mcp.json';
          $('snippet-code').textContent = JSON.stringify({
            mcpServers: {
              'health-hub': {
                url: origin + '/mcp',
                headers: {
                  Authorization: 'Bearer ' + tok,
                },
              },
            },
          }, null, 2);
        } else if (tab === 'claude') {
          $('snippet-caption').textContent = 'claude_desktop_config.json';
          $('snippet-code').textContent = JSON.stringify({
            mcpServers: {
              'health-hub': {
                command: 'npx',
                args: [
                  '-y',
                  'mcp-remote',
                  origin + '/mcp',
                  '--header',
                  'Authorization:Bearer ' + tok,
                ],
              },
            },
          }, null, 2);
        } else {
          $('snippet-caption').textContent = 'Пример запроса к REST API';
          $('snippet-code').textContent = [
            'curl "' + origin + '/api/v1/analytics/summary?days=7" \\\\',
            '  -H "Authorization: Bearer ' + tok + '"',
          ].join('\\n');
        }
      }

      function openRevealModal(title, rawToken, scopes) {
        const hasMcp = Array.isArray(scopes) && scopes.includes('mcp');
        revealState = {
          token: rawToken,
          scopes: scopes || [],
          activeTab: hasMcp ? 'cursor' : 'curl',
        };
        $('reveal-title').textContent = title;
        $('reveal-raw-token').textContent = rawToken;
        document.querySelectorAll('[data-snippet="cursor"], [data-snippet="claude"]').forEach((b) => {
          b.classList.toggle('hidden', !hasMcp);
        });
        renderSnippet();
        show($('reveal-modal'));
      }

      function openEditModal(tok) {
        setError($('edit-error'), '');
        $('edit-id').value = tok.id;
        $('edit-name').value = tok.name;
        document.querySelectorAll('input[name="edit-scope"]').forEach((cb) => {
          cb.checked = (tok.scopes || []).includes(cb.value);
        });
        show($('edit-modal'));
      }

      async function handleRotate(tok) {
        if (!window.confirm('Перевыпустить токен «' + tok.name + '»? Старый ключ сразу перестанет работать.')) {
          return;
        }
        setError($('app-error'), '');
        try {
          const res = await apiFetch('/api/v1/auth/tokens/' + encodeURIComponent(tok.id) + '/rotate', {
            method: 'POST',
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Не удалось перевыпустить токен'));
          await loadTokens();
          openRevealModal('Токен перевыпущен', data.token, data.token_info.scopes);
        } catch (err) {
          setError($('app-error'), err instanceof Error ? err.message : 'Ошибка перевыпуска');
        }
      }

      async function handleRevoke(tok) {
        if (!window.confirm('Отозвать токен «' + tok.name + '»? Он сразу перестанет работать, но останется в истории.')) {
          return;
        }
        setError($('app-error'), '');
        try {
          const res = await apiFetch('/api/v1/auth/tokens/' + encodeURIComponent(tok.id) + '/revoke', {
            method: 'POST',
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Не удалось отозвать токен'));
          await loadTokens();
        } catch (err) {
          setError($('app-error'), err instanceof Error ? err.message : 'Ошибка отзыва');
        }
      }

      async function handleDelete(tok) {
        if (!window.confirm('Удалить токен «' + tok.name + '» навсегда? Это действие необратимо.')) {
          return;
        }
        setError($('app-error'), '');
        try {
          const res = await apiFetch('/api/v1/auth/tokens/' + encodeURIComponent(tok.id), {
            method: 'DELETE',
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Не удалось удалить токен'));
          await loadTokens();
        } catch (err) {
          setError($('app-error'), err instanceof Error ? err.message : 'Ошибка удаления');
        }
      }

      // Wire static UI controls
      if (ALLOW_REGISTRATION) show($('auth-tabs'));
      if (INVITE_REQUIRED) show($('invite-field'));

      document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
        btn.addEventListener('click', () => switchAuthTab(btn.dataset.authTab));
      });

      document.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', () => hide($(btn.dataset.close)));
      });

      document.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const list = btn.dataset.preset.split(',');
          document.querySelectorAll('input[name="create-scope"]').forEach((cb) => {
            cb.checked = list.includes(cb.value);
          });
        });
      });

      document.querySelectorAll('[data-status]').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentFilter = btn.dataset.status;
          document.querySelectorAll('[data-status]').forEach((b) => {
            b.classList.toggle('active', b.dataset.status === currentFilter);
          });
          loadTokens();
        });
      });

      document.querySelectorAll('[data-snippet]').forEach((btn) => {
        btn.addEventListener('click', () => {
          revealState.activeTab = btn.dataset.snippet;
          renderSnippet();
        });
      });

      $('create-expiry').addEventListener('change', (e) => {
        if (e.target.value === 'exact') show($('exact-expiry-field'));
        else hide($('exact-expiry-field'));
      });

      $('open-create-btn').addEventListener('click', () => {
        setError($('create-error'), '');
        $('create-form').reset();
        $('create-expiry').value = '90';
        hide($('exact-expiry-field'));
        document.querySelectorAll('input[name="create-scope"]').forEach((cb) => { cb.checked = true; });
        show($('create-modal'));
      });

      $('refresh-btn').addEventListener('click', () => loadTokens());
      $('copy-raw-btn').addEventListener('click', (e) => copyText(revealState.token, e.currentTarget));
      $('copy-snippet-btn').addEventListener('click', (e) => copyText($('snippet-code').textContent || '', e.currentTarget));

      $('login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        setError($('auth-error'), '');
        try {
          const res = await fetch('/api/v1/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: $('login-email').value.trim(),
              password: $('login-password').value,
              device_name: 'Web UI',
            }),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Неверный email или пароль'));
          saveSession(data.access_token, data.refresh_token);
          $('login-form').reset();
          $('register-form').reset();
          await bootApp();
        } catch (err) {
          setError($('auth-error'), err instanceof Error ? err.message : 'Ошибка входа');
        }
      });

      $('register-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        setError($('auth-error'), '');
        try {
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
          const payload = {
            email: $('reg-email').value.trim(),
            password: $('reg-password').value,
            default_timezone: tz,
            device_name: 'Web UI',
          };
          const nameVal = $('reg-name').value.trim();
          if (nameVal) payload.display_name = nameVal;
          const inviteVal = $('reg-invite').value.trim();
          if (inviteVal) payload.invite_code = inviteVal;

          const res = await fetch('/api/v1/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Не удалось зарегистрироваться'));
          saveSession(data.access_token, data.refresh_token);
          $('login-form').reset();
          $('register-form').reset();
          await bootApp();
        } catch (err) {
          setError($('auth-error'), err instanceof Error ? err.message : 'Ошибка регистрации');
        }
      });

      $('logout-btn').addEventListener('click', async () => {
        const rt = getRefreshToken();
        try {
          if (getAccessToken()) {
            await fetch('/api/v1/auth/logout', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + getAccessToken(),
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(rt ? { refresh_token: rt } : {}),
            });
          }
        } catch {
          // ignore network errors on logout
        }
        clearSession();
        cachedAllTokens = [];
        $('tokens-container').replaceChildren();
        showAuthView();
      });

      $('create-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        setError($('create-error'), '');
        const scopes = Array.from(document.querySelectorAll('input[name="create-scope"]:checked')).map((el) => el.value);
        if (!scopes.length) {
          setError($('create-error'), 'Выберите хотя бы одно право доступа (scope).');
          return;
        }
        const payload = {
          name: $('create-name').value.trim(),
          scopes,
        };
        const exp = $('create-expiry').value;
        if (exp === 'exact') {
          const dtVal = $('create-expiry-date').value;
          if (!dtVal) {
            setError($('create-error'), 'Укажите дату истечения.');
            return;
          }
          const parsed = new Date(dtVal);
          if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
            setError($('create-error'), 'Дата истечения должна быть в будущем.');
            return;
          }
          payload.expires_at = parsed.toISOString();
        } else if (exp !== 'never') {
          payload.expires_in_days = Number(exp);
        }

        try {
          const res = await apiFetch('/api/v1/auth/tokens', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Не удалось создать токен'));
          hide($('create-modal'));
          await loadTokens();
          openRevealModal('Токен создан', data.token, data.token_info.scopes);
        } catch (err) {
          setError($('create-error'), err instanceof Error ? err.message : 'Ошибка создания');
        }
      });

      $('edit-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        setError($('edit-error'), '');
        const id = $('edit-id').value;
        const scopes = Array.from(document.querySelectorAll('input[name="edit-scope"]:checked')).map((el) => el.value);
        if (!scopes.length) {
          setError($('edit-error'), 'Выберите хотя бы одно право доступа (scope).');
          return;
        }
        try {
          const res = await apiFetch('/api/v1/auth/tokens/' + encodeURIComponent(id), {
            method: 'PATCH',
            body: JSON.stringify({
              name: $('edit-name').value.trim(),
              scopes,
            }),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(extractErrorMessage(data, 'Не удалось обновить токен'));
          hide($('edit-modal'));
          await loadTokens();
        } catch (err) {
          setError($('edit-error'), err instanceof Error ? err.message : 'Ошибка сохранения');
        }
      });

      async function bootApp() {
        try {
          await loadProfile();
          showAppView();
          await loadTokens();
        } catch {
          clearSession();
          showAuthView();
        }
      }

      if (getAccessToken()) {
        bootApp();
      } else {
        showAuthView();
      }
    })();
  </script>
</body>
</html>`;
}
