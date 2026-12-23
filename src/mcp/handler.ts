import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Context } from 'hono';
import { getAuthUserId } from '../auth/middleware.js';
import type { AppBindings } from '../core/types.js';
import { createHealthMcpServer } from './server.js';

export async function mcpHandler(c: Context<AppBindings>): Promise<Response> {
  const userId = getAuthUserId(c);
  const db = c.get('db');
  const scopes = c.get('scopes') ?? [];

  // Stateless Streamable HTTP transport works identically in Cloudflare Workers isolates and Node.js
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  const server = createHealthMcpServer(db, userId, scopes);
  await server.connect(transport);

  try {
    return await transport.handleRequest(c.req.raw);
  } finally {
    await server.close().catch(() => {});
  }
}
