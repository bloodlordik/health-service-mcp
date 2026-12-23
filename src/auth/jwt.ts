import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../core/config.js';
import { UnauthorizedError } from '../core/errors.js';

const encoder = new TextEncoder();

export interface AccessTokenPayload {
  userId: string;
  email: string;
  type: 'access';
}

export interface RefreshTokenPayload {
  userId: string;
  email: string;
  jti: string;
  type: 'refresh';
}

function getSecretKey(config: AppConfig): Uint8Array {
  return encoder.encode(config.jwtSecret);
}

export async function signAccessToken(
  input: { userId: string; email: string; audience?: string },
  config: AppConfig,
): Promise<{ token: string; expiresIn: number }> {
  const expiresIn = config.jwtAccessTtlSec;
  const jwt = new SignJWT({ email: input.email, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(input.userId)
    .setIssuedAt()
    .setExpirationTime(`${expiresIn}s`);
  if (input.audience) {
    jwt.setAudience(input.audience);
  }
  const token = await jwt.sign(getSecretKey(config));
  return { token, expiresIn };
}

export async function signRefreshToken(
  input: { userId: string; email: string; jti: string },
  config: AppConfig,
): Promise<{ token: string; expiresAt: string; expiresIn: number }> {
  const expiresIn = config.jwtRefreshTtlSec;
  const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const token = await new SignJWT({ email: input.email, typ: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(input.userId)
    .setJti(input.jti)
    .setIssuedAt()
    .setExpirationTime(`${expiresIn}s`)
    .sign(getSecretKey(config));
  return { token, expiresAt, expiresIn };
}

export async function verifyAccessToken(
  token: string,
  config: AppConfig,
): Promise<AccessTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(config), {
      algorithms: ['HS256'],
    });
    if (payload['typ'] !== 'access' || typeof payload.sub !== 'string') {
      throw new UnauthorizedError('Invalid access token');
    }
    return {
      userId: payload.sub,
      email: typeof payload['email'] === 'string' ? payload['email'] : '',
      type: 'access',
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new UnauthorizedError('Invalid or expired access token');
  }
}

export async function verifyRefreshToken(
  token: string,
  config: AppConfig,
): Promise<RefreshTokenPayload> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(config), {
      algorithms: ['HS256'],
    });
    if (
      payload['typ'] !== 'refresh' ||
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string'
    ) {
      throw new UnauthorizedError('Invalid refresh token');
    }
    return {
      userId: payload.sub,
      email: typeof payload['email'] === 'string' ? payload['email'] : '',
      jti: payload.jti,
      type: 'refresh',
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    throw new UnauthorizedError('Invalid or expired refresh token');
  }
}
