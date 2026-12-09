import { timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import { createMcpExpressApp } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import type { AppContext } from '../app.js';
import { VERSION } from '../infra/version.js';
import { createMcpServer } from '../server.js';
import { selectTools } from '../tools/registry.js';
import type { RunningTransport } from './stdio.js';

export interface HttpRunningTransport extends RunningTransport {
  port: number;
  url: string;
}

function unauthorized(res: Response): void {
  res.status(401).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Unauthorized' }, id: null });
}

function bearerAuth(expectedToken: string): RequestHandler {
  const expected = Buffer.from(expectedToken, 'utf8');
  return (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const token = match?.[1];
    if (!token) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      unauthorized(res);
      return;
    }
    const actual = Buffer.from(token, 'utf8');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      unauthorized(res);
      return;
    }
    next();
  };
}

function corsMiddleware(origins: string[]): RequestHandler {
  const allowed = new Set(origins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID',
      );
      res.setHeader('Access-Control-Expose-Headers', 'MCP-Session-Id');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

/**
 * SDK 的 allowedOrigins 只接受**主机名**或 `<scheme>://*` 通配，传完整 origin 会一律 403。
 * 这里把配置里的完整 origin（https://app.example.com）降成主机名，再交给 SDK 做 Origin 校验。
 */
function originHostnames(origins: string[]): string[] {
  return origins.map((origin) => {
    try {
      return new URL(origin).hostname;
    } catch {
      return origin;
    }
  });
}

function listen(app: Express, host: string, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    server.once('listening', () => resolve(server));
    server.once('error', reject);
  });
}

export async function startHttpServer(ctx: AppContext): Promise<HttpRunningTransport> {
  const { config } = ctx;
  const corsHosts = originHostnames(config.http.corsOrigins);
  const app = createMcpExpressApp({
    host: config.http.host,
    ...(config.http.allowedHosts.length > 0 ? { allowedHosts: config.http.allowedHosts } : {}),
    ...(corsHosts.length > 0 ? { allowedOrigins: corsHosts } : {}),
    jsonLimit: '1mb',
  });
  if (config.http.trustProxy) app.set('trust proxy', true);
  if (config.http.corsOrigins.length > 0) app.use(corsMiddleware(config.http.corsOrigins));

  // /healthz 故意放在鉴权之前：容器探针不应持有令牌
  app.get('/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      version: VERSION,
      transport: 'http',
      uptime_s: Math.round((Date.now() - ctx.startedAt) / 1000),
      mode: config.tools.mode,
      toolsets: config.tools.toolsets,
      tools: selectTools(config).length,
      redmine: {
        base_url: config.redmine.baseUrl,
        api_key_source: config.redmine.apiKeySource,
      },
      cache: ctx.cache.stats(),
    });
  });

  const handler = createMcpHandler(() => createMcpServer(ctx), {
    onerror: (error) => {
      ctx.logger.error('http.handler_error', { error: error.message });
    },
  });
  const nodeHandler = toNodeHandler(handler, { maxRequestBodySize: 1024 * 1024 });

  if (config.http.authToken) {
    app.use(config.http.path, bearerAuth(config.http.authToken));
  }
  app.all(config.http.path, (req: Request, res: Response, next: NextFunction) => {
    void nodeHandler(req, res, req.body).catch(next);
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    ctx.logger.error('http.error', { error: error instanceof Error ? error.message : String(error) });
    if (!res.headersSent) res.status(500).json({ error: 'internal_error' });
  });

  const server = await listen(app, config.http.host, config.http.port);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : config.http.port;
  const url = `http://${config.http.host}:${port}${config.http.path}`;

  ctx.logger.info('transport.ready', { transport: 'http', url, auth: Boolean(config.http.authToken) });

  return {
    port,
    url,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      await handler.close();
      ctx.logger.info('transport.closed', { transport: 'http' });
    },
  };
}
