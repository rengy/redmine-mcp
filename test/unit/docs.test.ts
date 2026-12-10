import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relative: string): string {
  return readFileSync(join(root, relative), 'utf8');
}

/** 代码中实际读取的环境变量（`${ENV_PREFIX}XXX` + 通过别名解析的 API Key） */
function codeEnvNames(): Set<string> {
  const loader = read('src/config/load.ts');
  const names = new Set([...loader.matchAll(/\$\{ENV_PREFIX\}([A-Z0-9_]+)/g)].map((match) => match[1]));
  names.add('API_KEY');
  names.add('API_KEY_FILE');
  return names;
}

/** 文档里出现过的 REDMINE_MCP_XXX */
function docNames(text: string): Set<string> {
  return new Set([...text.matchAll(/`REDMINE_MCP_([A-Z0-9_]+)`/g)].map((match) => match[1]));
}

describe('文档与实现一致', () => {
  const envNames = codeEnvNames();
  const envDoc = docNames(read('docs/contracts/env.md'));

  it('代码读取的每个环境变量都在 env.md 有记录', () => {
    const missing = [...envNames].filter((name) => !envDoc.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it('env.md 不记录代码里不存在的环境变量', () => {
    const extra = [...envDoc].filter((name) => !envNames.has(name)).sort();
    expect(extra).toEqual([]);
  });

  it('README 引用的环境变量都在 env.md 里', () => {
    const readme = docNames(read('README.md'));
    const missing = [...readme].filter((name) => !envDoc.has(name)).sort();
    expect(missing).toEqual([]);
  });
});
