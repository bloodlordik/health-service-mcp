import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Context } from 'hono';
import { getAuthUserId } from '../auth/middleware.js';
import type { AppBindings } from '../core/types.js';
import { createHealthMcpServer } from './server.js';

export async function mcpHandler(c: Context<AppBindings>): Promise<Response> {
  const userId = getAuthUserId(c);
  const db = c.get('db');
  const scopes = c.get('scopes') ?? [];
  const logger = c.get('logger');
  const start = Date.now();

  let jsonrpcMethod: string | undefined;
  let toolName: string | undefined;
  const contentType = (c.req.header('content-type') ?? '').toLowerCase();
  if (c.req.method === 'POST' && contentType.includes('application/json')) {
    const body = await c.req.raw.clone().json().catch(() => null);
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      const rpc = body as Record<string, unknown>;
      if (typeof rpc['method'] === 'string') {
        jsonrpcMethod = rpc['method'];
      }
      if (
        jsonrpcMethod === 'tools/call' &&
        rpc['params'] &&
        typeof rpc['params'] === 'object' &&
        !Array.isArray(rpc['params'])
      ) {
        const name = (rpc['params'] as Record<string, unknown>)['name'];
        if (typeof name === 'string') {
          toolName = name;
        }
      }
    }
  }

  // Stateless Streamable HTTP transport works identically in Cloudflare Workers isolates and Node.js
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  const server = createHealthMcpServer(db, userId, scopes);
  await server.connect(transport);

  try {
    const response = await transport.handleRequest(c.req.raw);
    logger?.info('mcp.rpc', {
      userId,
      jsonrpcMethod,
      toolName,
      status: response.status,
      durationMs: Date.now() - start,
    });
    return response;
  } catch (err) {
    logger?.error('mcp.rpc', {
      userId,
      jsonrpcMethod,
      toolName,
      status: 500,
      durationMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  } finally {
    await server.close().catch(() => {});
  }
}
