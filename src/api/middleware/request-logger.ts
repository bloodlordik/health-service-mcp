import { createMiddleware } from 'hono/factory';
import { createLogger } from '../../core/logger.js';
import type { AppBindings } from '../../core/types.js';

const MAX_USER_AGENT_LENGTH = 160;

export const requestLoggerMiddleware = createMiddleware<AppBindings>(async (c, next) => {
  const start = Date.now();
  const requestId =
    c.req.header('cf-ray')?.trim() ||
    c.req.header('x-request-id')?.trim() ||
    crypto.randomUUID();
  const config = c.get('config');
  const logger = createLogger({ level: config.logLevel, requestId });

  c.set('requestId', requestId);
  c.set('logger', logger);
  c.header('X-Request-Id', requestId);

  await next();

  try {
    if (!c.res.headers.has('X-Request-Id')) {
      c.res.headers.set('X-Request-Id', requestId);
    }
  } catch {
    // ignore if response headers are immutable
  }

  const durationMs = Date.now() - start;
  const status = c.res.status;
  const uaRaw = c.req.header('user-agent');
  const userAgent = uaRaw ? uaRaw.slice(0, MAX_USER_AGENT_LENGTH) : undefined;
  const contentType = c.req.header('content-type');

  const fields: Record<string, unknown> = {
    method: c.req.method,
    path: c.req.path,
    status,
    durationMs,
    ...(userAgent ? { userAgent } : {}),
    ...(contentType ? { contentType } : {}),
  };

  if (status >= 500) {
    logger.error('http.request', fields);
  } else if (status >= 400) {
    logger.warn('http.request', fields);
  } else {
    logger.info('http.request', fields);
  }
});
