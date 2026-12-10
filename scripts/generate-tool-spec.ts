/**
 * 由工具定义生成参数速查文档，保证与实现零漂移。
 *
 * 用法：
 *   tsx scripts/generate-tool-spec.ts          生成 docs/tool-spec-params.md
 *   tsx scripts/generate-tool-spec.ts --check  只校验（CI 用），不一致返回 1
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { type AppConfig, defaultCacheConfig } from '../src/config/schema.js';
import { selectTools } from '../src/tools/registry.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(projectRoot, 'docs', 'tool-spec-params.md');

const ALL_TOOLSETS = [
  'discovery',
  'metadata',
  'projects',
  'issues',
  'attachments',
  'wiki',
  'search',
  'reports',
  'admin',
  'cache',
] as const;

function fullConfig(): AppConfig {
  return {
    transport: 'stdio',
    timezone: 'Asia/Shanghai',
    redmine: {
      baseUrl: 'https://example.com',
      apiKey: 'k',
      apiKeySource: 'env',
      verifyTls: true,
      noProxy: [],
      timeoutMs: 1000,
      concurrency: 1,
      userAgent: 'spec',
    },
    http: { host: '127.0.0.1', port: 0, path: '/mcp', allowedHosts: [], corsOrigins: [], trustProxy: false },
    tools: { mode: 'full', toolsets: [...ALL_TOOLSETS] },
    policy: {
      allowedProjects: [],
      requireConfirm: [],
      confirmSecret: 's',
      confirmTtlSeconds: 60,
      allowedUploadDirs: [],
      allowedDownloadDirs: [],
      maxUploadBytes: 1,
      maxDownloadBytes: 1,
    },
    cache: defaultCacheConfig(),
    reports: {
      outputDir: '/tmp',
      statusAliases: { pending_test: ['待测试'], completed: ['已完成'], closed: ['已完成', '已拒绝'] },
      roleFromUserField: { field: '岗位类别', map: { 研发: '研发', 测试: '测试' } },
      projects: [],
      members: [],
    },
    log: { level: 'silent', format: 'pretty' },
  };
}

interface JsonSchemaNode {
  type?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  anyOf?: JsonSchemaNode[];
  items?: JsonSchemaNode;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
}

function describeType(node: JsonSchemaNode): string {
  if (node.enum) return node.enum.map((value) => `\`${String(value)}\``).join(' \\| ');
  if (node.anyOf) {
    const parts = node.anyOf.map((item) => describeType(item));
    return [...new Set(parts)].join(' \\| ');
  }
  switch (node.type) {
    case 'array': {
      const inner = node.items ? describeType(node.items) : 'any';
      return `array<${inner}>`;
    }
    case 'integer':
      return 'integer';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'object':
      return 'object';
    case 'null':
      return 'null';
    default:
      return node.type ? String(node.type) : 'any';
  }
}

function escapeCell(text: unknown): string {
  return String(text ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');
}

function render(): string {
  const tools = selectTools(fullConfig());
  const lines: string[] = [
    '# 工具参数速查（由代码生成，勿手改）',
    '',
    '> 生成命令：`npm run spec:generate`；校验：`npm run spec:check`（CI 会跑）。',
    '> 语义说明见 [`tool-spec.md`](tool-spec.md)，这里只保证**参数名、类型、必填、默认值、说明**与实现一致。',
    '',
    `共 **${tools.length}** 个工具。`,
    '',
  ];

  let currentToolset = '';
  for (const tool of tools) {
    if (tool.toolset !== currentToolset) {
      currentToolset = tool.toolset;
      lines.push('', `## ${currentToolset}`, '');
    }
    const schema = z.toJSONSchema(tool.inputSchema, { io: 'input' }) as JsonSchemaNode;
    const properties = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    const names = Object.keys(properties);

    lines.push(`### \`${tool.name}\` — ${tool.title}`, '');
    lines.push(
      `\`${tool.toolset}\` / \`${tool.minMode}\` · 注解 readOnly=${tool.annotations.readOnlyHint} ` +
        `destructive=${tool.annotations.destructiveHint} idempotent=${tool.annotations.idempotentHint} ` +
        `openWorld=${tool.annotations.openWorldHint}`,
      '',
    );

    if (names.length === 0) {
      lines.push('无参数。', '');
      continue;
    }

    lines.push('| 参数 | 类型 | 必填 | 默认 | 说明 |', '|:--|:--|:--:|:--|:--|');
    for (const name of names) {
      const node = properties[name];
      const type = describeType(node);
      const defaultValue = node.default === undefined ? '' : `\`${JSON.stringify(node.default)}\``;
      lines.push(
        `| \`${name}\` | ${escapeCell(type)} | ${required.has(name) ? '是' : '否'} | ${defaultValue} | ${escapeCell(node.description ?? '')} |`,
      );
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

function main(): number {
  const generated = render();
  const check = process.argv.includes('--check');

  if (check) {
    if (!existsSync(target)) {
      process.stderr.write('docs/tool-spec-params.md 不存在，请运行 npm run spec:generate\n');
      return 1;
    }
    if (readFileSync(target, 'utf8') !== generated) {
      process.stderr.write('docs/tool-spec-params.md 与代码不一致，请运行 npm run spec:generate\n');
      return 1;
    }
    process.stdout.write('工具参数文档与代码一致\n');
    return 0;
  }

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, generated, 'utf8');
  process.stdout.write(`已生成 ${target}（${Buffer.byteLength(generated)} 字节）\n`);
  return 0;
}

process.exitCode = main();
