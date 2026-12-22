export interface RawEnv {
  JWT_SECRET?: string;
  JWT_ACCESS_TTL_SEC?: string;
  JWT_REFRESH_TTL_SEC?: string;
  ALLOW_REGISTRATION?: string;
  INVITE_CODE?: string;
  DATABASE_URL?: string;
  PORT?: string;
  CORS_ORIGINS?: string;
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

  return {
    jwtSecret,
    jwtAccessTtlSec: parsePositiveInt(env.JWT_ACCESS_TTL_SEC, 3600, 'JWT_ACCESS_TTL_SEC'),
    jwtRefreshTtlSec: parsePositiveInt(env.JWT_REFRESH_TTL_SEC, 2592000, 'JWT_REFRESH_TTL_SEC'),
    allowRegistration: parseBoolean(env.ALLOW_REGISTRATION, true),
    inviteCode,
    databaseUrl: env.DATABASE_URL?.trim() || 'file:./data/health.db',
    port: parsePositiveInt(env.PORT, 8787, 'PORT'),
    corsOrigins,
  };
}
