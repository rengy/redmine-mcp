#!/usr/bin/env node
/**
 * 扫描仓库中疑似硬编码的凭据（CI 用）。
 *
 * 只做启发式检查：`api_key/secret/token/password` 后面跟着 32 位以上的长串。
 * 明显是占位符或环境变量引用的会被跳过（`process.env.X`、`${...}`、`your-...`、`<...>`）。
 *
 * 用法：node scripts/scan-secrets.mjs
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SKIP = [/package-lock\.json$/, /\.md$/, /^docs\//, /^dist\//, /\.env\.example$/, /^\.github\/workflows\//];

const PATTERNS = [
  // 形如 API_KEY=abcdef...(32+) 或 "token": "..." 的赋值
  /(?:api[_-]?key|secret|token|password|passwd)["']?\s*[:=]\s*["']?([A-Za-z0-9_\-+/=]{32,})/gi,
];

function placeholder(value) {
  return /^(your|example|change|placeholder|dummy|sample|test|fake)/i.test(value) || /^(x+|0+|-+)$/i.test(value);
}

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .filter((file) => !SKIP.some((pattern) => pattern.test(file)));

const findings = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, index) => {
    if (line.includes('process.env') || line.includes('${')) return;
    for (const pattern of PATTERNS) {
      pattern.lastIndex = 0;
      const match = pattern.exec(line);
      if (!match) continue;
      if (placeholder(match[1])) continue;
      findings.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
    }
  });
}

if (findings.length > 0) {
  process.stderr.write('发现疑似硬编码凭据（请改用环境变量或配置文件）：\n');
  for (const finding of findings) process.stderr.write(`  ${finding}\n`);
  process.exit(1);
}

process.stdout.write(`未发现硬编码凭据（扫描 ${files.length} 个文件）\n`);
