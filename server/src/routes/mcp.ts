import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { App, RouteContext } from '../app.ts';
import { createMcpServer } from '../mcp/mcp.ts';

/**
 * MCP over Streamable HTTP, stateless: every POST gets its own server bound to
 * the authenticated user. Claude Code:
 *   claude mcp add --transport http stash https://<host>/api/mcp --header "Authorization: Bearer <token>"
 */
export function mcpRoutes(app: App, { services }: RouteContext): void {
  app.post('/mcp', async (req, reply) => {
    const server = createMcpServer(services, req.user, req.canWrite !== false);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });

  // no server-initiated streams or sessions in stateless mode
  const notAllowed = async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) =>
    reply.code(405).send({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}
