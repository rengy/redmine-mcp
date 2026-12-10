import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { ApiKeySource } from './schema.js';

export interface ApiKeyResolution {
  apiKey: string;
  source: ApiKeySource;
  /** 非致命提示，例如「明文写在配置文件里」 */
  warning?: { message: string; hint?: string };
  problem?: { message: string; hint?: string };
}

/** 波浪号前缀：`~/`（POSIX）与 `~\\`（Windows）都认；`~user` 形式不支持，原样返回。 */
export function expandHome(input: string): string {
  if (input === '~') return homedir();
  if (input.startsWith('~/') || input.startsWith('~\\')) return join(homedir(), input.slice(2));
  return input;
}

export function resolvePath(path: string, cwd = process.cwd()): string {
  const expanded = expandHome(path);
  return isAbsolute(expanded) ? expanded : join(cwd, expanded);
}

export interface ApiKeyInput {
  /** 配置文件里的 redmine.apiKey */
  inline?: string;
  /** 配置文件里的 redmine.apiKeyEnv；默认 REDMINE_MCP_API_KEY */
  envName?: string;
  /** 配置文件里的 redmine.apiKeyFile */
  filePath?: string;
}

const DEFAULT_KEY_ENV = 'REDMINE_MCP_API_KEY';
/** 兼容现有 redmine 技能使用的变量 */
const LEGACY_KEY_ENV = 'REDMINE_API_SK';

/**
 * 解析顺序：专用环境变量 → 兼容环境变量 → 密钥文件 → 配置文件明文。
 * 明文只告警不拒绝，与 jenkins-mcp 的策略一致。
 */
export function resolveApiKey(input: ApiKeyInput, env: NodeJS.ProcessEnv, cwd = process.cwd()): ApiKeyResolution {
  const envName = input.envName ?? DEFAULT_KEY_ENV;

  const fromEnv = env[envName]?.trim();
  if (fromEnv) return { apiKey: fromEnv, source: 'env' };

  const fromLegacy = env[LEGACY_KEY_ENV]?.trim();
  if (fromLegacy) return { apiKey: fromLegacy, source: 'legacy-env' };

  if (input.filePath) {
    const path = resolvePath(input.filePath, cwd);
    try {
      const value = readFileSync(path, 'utf8').trim();
      if (value) return { apiKey: value, source: 'file' };
      return {
        apiKey: '',
        source: 'none',
        problem: { message: `密钥文件为空：${path}`, hint: `把 Redmine API Key 写入 ${path}` },
      };
    } catch (error) {
      return {
        apiKey: '',
        source: 'none',
        problem: {
          message: `无法读取密钥文件：${path}`,
          hint: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  const inline = input.inline?.trim();
  if (inline) {
    return {
      apiKey: inline,
      source: 'config',
      warning: { message: 'API Key 明文写在配置文件里', hint: '建议改用 REDMINE_MCP_API_KEY 或 apiKeyFile' },
    };
  }

  return {
    apiKey: '',
    source: 'none',
    problem: {
      message: '未配置 Redmine API Key',
      hint: `export ${DEFAULT_KEY_ENV}="<key>"（也兼容 ${LEGACY_KEY_ENV}），或配置 redmine.apiKeyFile`,
    },
  };
}

export function resolveEnvValue(
  name: string,
  env: NodeJS.ProcessEnv,
  fallbackEnvName?: string,
): { value?: string; key?: string } {
  const direct = env[name]?.trim();
  if (direct) return { value: direct, key: name };
  if (fallbackEnvName) {
    const legacy = env[fallbackEnvName]?.trim();
    if (legacy) return { value: legacy, key: fallbackEnvName };
  }
  return {};
}
