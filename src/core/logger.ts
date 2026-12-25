import type { LogLevel } from './config.js';

export type { LogLevel };

export interface Logger {
  debug: (event: string, fields?: Record<string, unknown>) => void;
  info: (event: string, fields?: Record<string, unknown>) => void;
  warn: (event: string, fields?: Record<string, unknown>) => void;
  error: (event: string, fields?: Record<string, unknown>) => void;
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED_KEYS = new Set([
  'authorization',
  'password',
  'passwordhash',
  'clientsecret',
  'clientassertion',
  'code',
  'codeverifier',
  'accesstoken',
  'refreshtoken',
  'token',
  'cookie',
  'setcookie',
  'jwt',
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, '');
}

function redactInternal(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactInternal(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(normalizeKey(k))) {
      out[k] = '[REDACTED]';
    } else if (v !== undefined) {
      out[k] = redactInternal(v, seen);
    }
  }
  return out;
}

export function redact(value: unknown): unknown {
  return redactInternal(value, new WeakSet<object>());
}

export function createLogger(options: {
  level: LogLevel;
  requestId?: string;
  defaultFields?: Record<string, unknown>;
}): Logger {
  const minPriority = LEVEL_PRIORITY[options.level] ?? LEVEL_PRIORITY.info;

  const emit = (level: LogLevel, event: string, fields?: Record<string, unknown>) => {
    if (LEVEL_PRIORITY[level] < minPriority) {
      return;
    }

    const payload: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      event,
    };

    if (options.requestId) {
      payload['requestId'] = options.requestId;
    }

    if (options.defaultFields) {
      const redactedDefaults = redact(options.defaultFields);
      if (redactedDefaults && typeof redactedDefaults === 'object' && !Array.isArray(redactedDefaults)) {
        Object.assign(payload, redactedDefaults);
      }
    }

    if (fields) {
      const redactedFields = redact(fields);
      if (redactedFields && typeof redactedFields === 'object' && !Array.isArray(redactedFields)) {
        Object.assign(payload, redactedFields);
      }
    }

    const line = JSON.stringify(payload);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return {
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
}
