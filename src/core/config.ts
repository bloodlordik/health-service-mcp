export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface RawEnv {
  JWT_SECRET?: string;
  JWT_ACCESS_TTL_SEC?: string;
  JWT_REFRESH_TTL_SEC?: string;
  ALLOW_REGISTRATION?: string;
  INVITE_CODE?: string;
  DATABASE_URL?: string;
  PORT?: string;
  CORS_ORIGINS?: string;
  LOG_LEVEL?: string;
  PUBLIC_BASE_URL?: string;
  OAUTH_CLIENT_ID?: string;
  OAUTH_CLIENT_SECRET?: string;
  OAUTH_ALLOWED_REDIRECT_PREFIXES?: string;
  CIMD_ALLOWED_HOSTS?: string;
  CIMD_ALLOW_HTTP?: string;
}

export interface AppConfig {
  jwtSecret: string;
  jwtAccessTtlSec: number;
  jwtRefreshTtlSec: number;
  allowRegistration: boolean;
  inviteCode?: string;
  databaseUrl: string;
  port: number;
  corsOrigins: string[];
  logLevel: LogLevel;
  publicBaseUrl?: string;
  oauthClientId?: string;
  oauthClientSecret?: string;
  oauthAllowedRedirectPrefixes: string[];
  cimdAllowedHosts: string[];
  cimdAllowHttp: boolean;
}

function parsePositiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid environment variable ${name}: expected positive integer, got "${value}"`);
  }
  return parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return fallback;
}

function parseLogLevel(value: string | undefined): LogLevel {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'debug' || normalized === 'info' || normalized === 'warn' || normalized === 'error') {
    return normalized;
  }
  return 'info';
}

export function parseConfig(env: RawEnv): AppConfig {
  const jwtSecret = env.JWT_SECRET?.trim() ?? '';
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET environment variable is required and must be at least 32 characters long');
  }

  const corsRaw = env.CORS_ORIGINS?.trim() || '*';
  const corsOrigins = corsRaw === '*'
    ? ['*']
    : corsRaw.split(',').map((s) => s.trim()).filter(Boolean);

  const inviteCode = env.INVITE_CODE?.trim() || undefined;
  const publicBaseUrl = env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || undefined;
  const oauthClientId = env.OAUTH_CLIENT_ID?.trim() || undefined;
  const oauthClientSecret = env.OAUTH_CLIENT_SECRET?.trim() || undefined;
  const oauthAllowedRedirectPrefixes = (env.OAUTH_ALLOWED_REDIRECT_PREFIXES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const cimdAllowedHosts = (env.CIMD_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  return {
    jwtSecret,
    jwtAccessTtlSec: parsePositiveInt(env.JWT_ACCESS_TTL_SEC, 3600, 'JWT_ACCESS_TTL_SEC'),
    jwtRefreshTtlSec: parsePositiveInt(env.JWT_REFRESH_TTL_SEC, 2592000, 'JWT_REFRESH_TTL_SEC'),
    allowRegistration: parseBoolean(env.ALLOW_REGISTRATION, true),
    inviteCode,
    databaseUrl: env.DATABASE_URL?.trim() || 'file:./data/health.db',
    port: parsePositiveInt(env.PORT, 8787, 'PORT'),
    corsOrigins,
    logLevel: parseLogLevel(env.LOG_LEVEL),
    publicBaseUrl,
    oauthClientId,
    oauthClientSecret,
    oauthAllowedRedirectPrefixes,
    cimdAllowedHosts,
    cimdAllowHttp: parseBoolean(env.CIMD_ALLOW_HTTP, false),
  };
}
