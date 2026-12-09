import { createAppContext } from './app.js';
import { CliError, helpText, parseCli } from './cli.js';
import { loadConfig } from './config/load.js';
import { createLogger } from './infra/logger.js';
import { redactValue } from './infra/redact.js';
import { VERSION } from './infra/version.js';
import { probeConnection } from './services/discovery-service.js';
import { toolManifest } from './tools/registry.js';
import { startStdioServer } from './transports/stdio.js';

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let cli: ReturnType<typeof parseCli>;
  try {
    cli = parseCli(argv);
  } catch (error) {
    if (error instanceof CliError) {
      process.stderr.write(`${error.message}\n`);
      return 2;
    }
    throw error;
  }

  if (cli.help) {
    process.stdout.write(helpText());
    return 0;
  }
  if (cli.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }

  const loaded = loadConfig(cli, {
    // 自检命令不需要凭据，方便在 CI 里跑
    requireCredentials: !cli.printTools && !cli.dryRun,
  });

  if (cli.printTools) {
    process.stdout.write(
      `${JSON.stringify(
        {
          version: VERSION,
          mode: loaded.config.tools.mode,
          toolsets: loaded.config.tools.toolsets,
          tools: toolManifest(loaded.config),
        },
        null,
        2,
      )}\n`,
    );
    return loaded.problems.some((problem) => problem.severity === 'error') ? 2 : 0;
  }

  if (cli.dryRun) {
    process.stdout.write(
      `${JSON.stringify(
        {
          valid: !loaded.problems.some((problem) => problem.severity === 'error'),
          problems: loaded.problems,
          sources: loaded.sources,
          config: redactValue(loaded.config),
        },
        null,
        2,
      )}\n`,
    );
    return loaded.problems.some((problem) => problem.severity === 'error') ? 2 : 0;
  }

  const errors = loaded.problems.filter((problem) => problem.severity === 'error');
  if (errors.length > 0) {
    for (const problem of loaded.problems) {
      const prefix = problem.severity === 'error' ? '配置错误' : '配置提示';
      process.stderr.write(`${prefix}：${problem.message}${problem.hint ? `\n  提示：${problem.hint}` : ''}\n`);
    }
    return 2;
  }

  const { config } = loaded;
  const logger = createLogger({ level: config.log.level, format: config.log.format });
  for (const warning of loaded.problems) {
    logger.warn('config.warning', { message: warning.message });
  }

  const ctx = createAppContext(config, { logger });

  logger.info('server.start', {
    version: VERSION,
    transport: config.transport,
    mode: config.tools.mode,
    toolsets: config.tools.toolsets,
    tools: toolManifest(config).length,
    base_url: config.redmine.baseUrl,
    api_key_source: config.redmine.apiKeySource,
  });

  if (cli.probe) {
    try {
      const report = await probeConnection(ctx, { deep: true });
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      await ctx.client.close();
      return report.ok ? 0 : 1;
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      await ctx.client.close();
      return 1;
    }
  }

  if (config.transport === 'http') {
    process.stderr.write('HTTP 传输尚未实现（计划在 M4 落地）；当前请使用 --transport stdio\n');
    await ctx.client.close();
    return 2;
  }

  const running = startStdioServer(ctx);

  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info('server.stop', { signal });
    const timer = setTimeout(() => {
      logger.error('server.stop.timeout');
      process.exit(1);
    }, 10_000);
    timer.unref();
    void running
      .close()
      .then(() => ctx.client.close())
      .then(() => {
        process.exit(0);
      })
      .catch((error: unknown) => {
        logger.error('server.stop.error', { error: error instanceof Error ? error.message : String(error) });
        process.exit(1);
      });
  };

  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });

  return 0;
}
