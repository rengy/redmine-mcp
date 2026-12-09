import type { LogFormat, LogLevel } from '../config/schema.js';
import { redactText } from './redact.js';

const LEVELS: Record<LogLevel, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, silent: 100 };

export interface Logger {
  child(fields: Record<string, unknown>): Logger;
  trace(event: string, fields?: Record<string, unknown>): void;
  debug(event: string, fields?: Record<string, unknown>): void;
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export interface LoggerOptions {
  level: LogLevel;
  format: LogFormat;
  /** Test hook: defaults to process.stderr. stdout must stay clean for JSON-RPC. */
  sink?: (line: string) => void;
  baseFields?: Record<string, unknown>;
}

function pretty(fields: Record<string, unknown> | undefined): string {
  if (!fields) return '';
  const parts: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const rendered = typeof value === 'string' ? value : JSON.stringify(value);
    parts.push(`${key}=${redactText(String(rendered))}`);
  }
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = LEVELS[options.level];
  const sink = options.sink ?? ((line: string) => process.stderr.write(line));
  const baseFields = options.baseFields ?? {};

  const emit = (level: LogLevel, event: string, fields?: Record<string, unknown>): void => {
    if (LEVELS[level] < threshold) return;
    const merged = { ...baseFields, ...fields };
    const time = new Date().toISOString();
    if (options.format === 'pretty') {
      sink(`${time} ${level.toUpperCase().padEnd(5)} ${event}${pretty(merged)}\n`);
      return;
    }
    sink(`${redactText(JSON.stringify({ time, level, event, ...merged }))}\n`);
  };

  const logger: Logger = {
    child: (fields) => createLogger({ ...options, baseFields: { ...baseFields, ...fields } }),
    trace: (event, fields) => emit('trace', event, fields),
    debug: (event, fields) => emit('debug', event, fields),
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  };
  return logger;
}

export function silentLogger(): Logger {
  const noop = (): void => {};
  const logger: Logger = {
    child: () => logger,
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
  };
  return logger;
}
