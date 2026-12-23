# Health Hub API & MCP Server

Centralized AI-oriented backend service for collecting, storing, and analyzing personal health data:
- **Nutrition** (detailed meals + food items & daily Android Health Connect nutrient sync)
- **Activity & Workouts** (daily deduplicated steps/distance/calories + separate workout sessions)
- **Sleep** (night sleep + daytime naps, stages, efficiency)
- **Body Measurements** (weight, body fat %, height, bone mass, lean body mass, auto BMI)
- **Blood Pressure** (systolic/diastolic mmHg, optional pulse bpm, notes)
- **Lab Results & Biomarker Catalog** (timestamped lab test results with values, units, reference ranges, lab name, deduplicated per-user biomarker catalog with aliases & merge)

Runs the **exact same TypeScript codebase** on both:
- **Cloudflare Workers + Cloudflare D1**
- **Docker (Node.js 22 Alpine + SQLite/LibSQL)**

Includes an embedded **MCP (Model Context Protocol)** server on `/mcp` using Streamable HTTP, and an auto-generated **OpenAPI 3.1** specification (`/openapi.json`) with interactive docs (`/docs`).

---

## Quick Start

### 1. Docker Compose

```bash
cp .env.example .env
# Edit .env and set a strong JWT_SECRET (32+ characters)
docker compose up -d --build
```

Verify the server:
```bash
curl http://localhost:8787/health
```

Interactive OpenAPI docs: `http://localhost:8787/docs`
Built-in API & MCP Token Manager UI: `http://localhost:8787/` (or `/tokens`)

### 2. Cloudflare Workers (Local & Deploy)

```bash
npm install
npm run db:generate
npm run db:migrate:d1:local

# Set JWT_SECRET for local dev in .dev.vars
echo "JWT_SECRET=change-me-to-a-strong-random-secret-at-least-32-chars" > .dev.vars
npm run dev:worker
```

For production deployment:
```bash
wrangler d1 create health-hub-db
# Update database_id in wrangler.toml
npm run db:migrate:d1:remote
wrangler secret put JWT_SECRET
npm run deploy:worker
```

---

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `JWT_SECRET` | Yes | — | Signing secret for HS256 JWT tokens (min 32 chars) |
| `JWT_ACCESS_TTL_SEC` | No | `3600` | Access token TTL in seconds |
| `JWT_REFRESH_TTL_SEC` | No | `2592000` | Refresh token TTL in seconds (30 days) |
| `ALLOW_REGISTRATION` | No | `true` | Allow `POST /api/v1/auth/register` |
| `INVITE_CODE` | No | — | If set, registration requires matching `invite_code` |
| `DATABASE_URL` | Docker | `file:./data/health.db` | SQLite/LibSQL URL (`file:/data/health.db` in Docker) |
| `PORT` | Docker | `8787` | HTTP server listen port |
| `CORS_ORIGINS` | No | `*` | Comma-separated allowed CORS origins |
| `LOG_LEVEL` | No | `info` | Structured JSON log level (`debug \| info \| warn \| error`) |
| `PUBLIC_BASE_URL` | OAuth | Request origin | Public HTTPS base URL without trailing `/` (for OAuth `issuer` and `/.well-known/*`) |
| `OAUTH_CLIENT_ID` | No | — | Optional static OAuth 2.1 Client ID (backwards compatibility) |
| `OAUTH_CLIENT_SECRET` | No | — | Optional static OAuth 2.1 Client Secret (keep secret in `.env` / `wrangler secret`) |
| `OAUTH_ALLOWED_REDIRECT_PREFIXES` | No | — | Extra comma-separated allowed redirect URI prefixes for static client (e.g. `http://localhost:`) |
| `CIMD_ALLOWED_HOSTS` | No | — | Optional comma-separated host allowlist for CIMD metadata document fetches |

---

## API Usage Examples

### Register & Get JWT Tokens

```bash
curl -X POST http://localhost:8787/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user@example.com",
    "password": "StrongPassword123!",
    "display_name": "Alex",
    "default_timezone": "Asia/Krasnoyarsk"
  }'
```

### Manage Long-Lived API & MCP Tokens

You can manage tokens via the **built-in Web UI** at `http://localhost:8787/` (or `/tokens`), or via REST API using a **JWT login session** (API tokens themselves receive `403 Forbidden` on `/api/v1/auth/tokens*`).

Available scopes:
- `read` — read access on REST API (`GET`)
- `write` — write access on REST API (`POST`/`PATCH`/`DELETE`) and mutating MCP tools
- `mcp` — access to `/mcp` (read-only tools/resources without `write`, all 15 tools with `write`)

```bash
# Create a token (supports expires_in_days, expires_at ISO timestamp, or omit for no expiry)
curl -X POST http://localhost:8787/api/v1/auth/tokens \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Claude Desktop",
    "scopes": ["read", "write", "mcp"],
    "expires_in_days": 90
  }'

# List tokens (optional filter: ?status=all|active|revoked|expired)
curl "http://localhost:8787/api/v1/auth/tokens?status=active" \
  -H "Authorization: Bearer <ACCESS_TOKEN>"

# Update name / scopes
curl -X PATCH http://localhost:8787/api/v1/auth/tokens/<TOKEN_ID> \
  -H "Authorization: Bearer <ACCESS_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Cursor Read-Only", "scopes": ["mcp"] }'

# Rotate (issues a replacement hh_live_ token and revokes the old one)
curl -X POST http://localhost:8787/api/v1/auth/tokens/<TOKEN_ID>/rotate \
  -H "Authorization: Bearer <ACCESS_TOKEN>"

# Soft-revoke (keeps record in history with status="revoked")
curl -X POST http://localhost:8787/api/v1/auth/tokens/<TOKEN_ID>/revoke \
  -H "Authorization: Bearer <ACCESS_TOKEN>"

# Permanently delete from database
curl -X DELETE http://localhost:8787/api/v1/auth/tokens/<TOKEN_ID> \
  -H "Authorization: Bearer <ACCESS_TOKEN>"
```

### Log a Meal

```bash
curl -X POST http://localhost:8787/api/v1/meals \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "eaten_at": "2026-12-10T13:15:00+07:00",
    "timezone": "Asia/Krasnoyarsk",
    "meal_type": "lunch",
    "title": "Chicken with buckwheat",
    "items": [
      {
        "name": "Grilled chicken breast",
        "weight_g": 200,
        "calories_kcal": 330,
        "protein_g": 62,
        "fat_g": 7.2,
        "carbs_g": 0
      },
      {
        "name": "Boiled buckwheat",
        "weight_g": 180,
        "calories_kcal": 198,
        "protein_g": 7.5,
        "fat_g": 1.8,
        "carbs_g": 38,
        "fiber_g": 4.8
      }
    ]
  }'
```

### Batch Sync (Mobile Client)

```bash
curl -X POST http://localhost:8787/api/v1/sync/batch \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "daily_activity": [
      { "date": "2026-12-10", "source": "com.sec.android.app.shealth", "steps": 9420, "distance_m": 6850, "total_calories_kcal": 2450 }
    ],
    "body_measurements": [
      { "measured_at": "2026-12-10T07:30:00+07:00", "weight_kg": 78.4, "body_fat_pct": 16.8, "height_m": 1.80 }
    ],
    "blood_pressure": [
      { "measured_at": "2026-12-10T08:00:00+07:00", "systolic_mmhg": 120, "diastolic_mmhg": 78, "pulse_bpm": 64 }
    ]
  }'
```

### Log Blood Pressure

```bash
curl -X POST http://localhost:8787/api/v1/blood-pressure \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "records": [
      {
        "measured_at": "2026-12-10T08:00:00+07:00",
        "timezone": "Asia/Krasnoyarsk",
        "systolic_mmhg": 120,
        "diastolic_mmhg": 78,
        "pulse_bpm": 64,
        "notes": "Morning resting reading"
      }
    ]
  }'
```

### Log Lab Results & Deduplicate via Catalog

```bash
# View existing biomarker catalog first
curl http://localhost:8787/api/v1/lab-results/catalog \
  -H "Authorization: Bearer <TOKEN>"

# Log lab test results (auto-matches by normalized name/alias or explicit biomarker_id)
curl -X POST http://localhost:8787/api/v1/lab-results \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "records": [
      {
        "name": "Тестостерон свободный",
        "tested_at": "2026-12-10T08:30:00+07:00",
        "timezone": "Asia/Krasnoyarsk",
        "value": 18.4,
        "unit": "пг/мл",
        "reference_min": 5.0,
        "reference_max": 25.0,
        "category": "Гормоны",
        "laboratory": "Invitro"
      }
    ]
  }'

# Merge duplicate catalog entries
curl -X POST http://localhost:8787/api/v1/lab-results/catalog/merge \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "source_biomarker_id": "<DUPLICATE_ID>",
    "target_biomarker_id": "<CANONICAL_ID>"
  }'
```

### Import Health Connect CSV

```bash
curl -X POST "http://localhost:8787/api/v1/import/csv?type=activity" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: text/csv" \
  --data-binary @Activity.csv
```

Supported `type` values: `nutrition`, `activity`, `sleep`, `body_measurements`, `blood_pressure`, `lab_results`.

### Analytics Endpoints

- `GET /api/v1/analytics/summary?days=14&compare_previous_period=true`
- `GET /api/v1/analytics/nutrition?days=7`
- `GET /api/v1/analytics/daily-series?from=2026-11-10&to=2026-12-10`
- `GET /api/v1/analytics/labs?names=ЛГ,Тестостерон%20свободный`

---

## Connecting MCP Clients

The MCP server runs at `/mcp` using **Streamable HTTP** (`Accept: application/json, text/event-stream`).
Authenticate with either a JWT access token or a long-lived `hh_live_...` API token containing the `mcp` scope.

### Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "health-hub": {
      "url": "http://localhost:8787/mcp",
      "headers": {
        "Authorization": "Bearer hh_live_YOUR_TOKEN_HERE"
      }
    }
  }
}
```

### Claude Desktop (via `mcp-remote`)

```json
{
  "mcpServers": {
    "health-hub": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "http://localhost:8787/mcp",
        "--header",
        "Authorization:Bearer hh_live_YOUR_TOKEN_HERE"
      ]
    }
  }
}
```

### Gemini Web, Claude, ChatGPT & MCP Inspector (OAuth 2.1 DCR + CIMD + PKCE)

The server exposes an OAuth 2.1 Authorization Server supporting **Dynamic Client Registration (RFC 7591)**, **Client ID Metadata Documents (CIMD)**, optional **static credentials**, PKCE `S256`, RFC 8707 `resource` indicators, persistent non-rotating `refresh_token`, and RFC 9728 discovery metadata:
- `GET /.well-known/oauth-protected-resource` (and `/mcp`)
- `GET /.well-known/oauth-authorization-server`
- `POST /oauth/register` (DCR for public `none` and confidential clients)
- `GET /oauth/authorize` & `POST /oauth/authorize`
- `POST /oauth/token` (`authorization_code`, `refresh_token`)
- `POST /oauth/revoke`

To connect **without manual tokens or client secrets**:
1. Set `PUBLIC_BASE_URL` (and optionally `LOG_LEVEL=info` to inspect structured JSON logs via `wrangler tail` or `docker logs`).
2. Verify `https://<your-domain>/.well-known/oauth-authorization-server` returns HTTP `200` JSON.
3. Add `https://<your-domain>/mcp` in your MCP client (e.g. Gemini App **Connected Apps → + Custom**) and sign in with your Health Hub email and password.

Static `OAUTH_CLIENT_ID` / `OAUTH_CLIENT_SECRET` remain supported for backwards compatibility.

### Available MCP Tools
- `log_meal`, `update_meal`, `delete_meal`, `get_meals`
- `log_body_measurement`, `log_blood_pressure`, `log_sleep`, `log_activity`
- `get_lab_catalog`, `log_lab_results`, `merge_lab_biomarkers`
- `get_health_period`, `get_health_summary`, `get_nutrition_analytics`, `get_lab_analytics`

### Available MCP Resources
- `health://summary/last-7-days`
- `health://summary/last-30-days`
- `health://profile`
- `health://lab-catalog`

---

## Development & Testing

```bash
npm run typecheck
npm test
npm run build
```
