import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { configFileSchema } from '../src/config/schema.js';

/**
 * 由 zod schema 生成 config.schema.json（对外发布的编辑器补全用）。
 *
 * 以前是手写，容易与实现漂移；现在唯一事实来源是 src/config/schema.ts。
 * 用法：
 *   tsx scripts/generate-config-schema.ts          生成/覆盖
 *   tsx scripts/generate-config-schema.ts --check  只校验已提交文件是否一致（CI 用）
 */

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(projectRoot, 'config.schema.json');
const DRAFT = 'http://json-schema.org/draft-07/schema#';

function build(): string {
  const generated = z.toJSONSchema(configFileSchema, { target: 'draft-7', io: 'input' }) as Record<string, unknown>;
  const { $schema: _ignoredSchema, $id: _ignoredId, title: _ignoredTitle, ...rest } = generated;

  const document = {
    $schema: DRAFT,
    $id: 'https://github.com/rengy/redmine-mcp/config.schema.json',
    title: '@fzdz/redmine-mcp configuration',
    description:
      'redmine-mcp.config.json 的契约。由 src/config/schema.ts 的 zod schema 生成（scripts/generate-config-schema.ts），请勿手改。',
    ...rest,
  };

  return `${JSON.stringify(document, null, 2)}\n`;
}

function main(): number {
  const generated = build();
  const check = process.argv.includes('--check');

  if (check) {
    if (!existsSync(target)) {
      process.stderr.write('config.schema.json 不存在，请先运行 tsx scripts/generate-config-schema.ts\n');
      return 1;
    }
    const same = JSON.stringify(JSON.parse(readFileSync(target, 'utf8'))) === JSON.stringify(JSON.parse(generated));
    if (!same) {
      process.stderr.write('config.schema.json 与 zod schema 不一致，请重新生成\n');
      return 1;
    }
    process.stdout.write('config.schema.json 与 zod schema 一致\n');
    return 0;
  }

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, generated, 'utf8');
  process.stdout.write(`已生成 ${target}（${Buffer.byteLength(generated)} 字节）\n`);
  return 0;
}

process.exitCode = main();
