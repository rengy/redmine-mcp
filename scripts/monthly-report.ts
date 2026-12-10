/**
 * 生成多周期月报 HTML（数据来自本地缓存，不会写 Redmine）。
 *
 * 用法：
 *   tsx scripts/monthly-report.ts                     # 上个月 + 本月至今
 *   tsx scripts/monthly-report.ts --month 2026-11     # 指定月份 + 下月至今
 *   tsx scripts/monthly-report.ts --start 2026-11-01 --end 2026-11-30 \
 *       --compare-start 2026-12-01 --compare-end 2026-12-10
 *
 * 需要先执行过一次同步（redmine_sync_cache 或本脚本会自动补同步）。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppContext } from '../src/app.js';
import { loadConfig } from '../src/config/load.js';
import { createLogger } from '../src/infra/logger.js';
import { addDays, todayInZone } from '../src/infra/time.js';
import { analyzeCompletion, renderMonthlyHtml } from '../src/services/report-service.js';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function argValue(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}

function monthRange(month: string): { start: string; end: string } {
  const [year, mm] = month.split('-').map((part) => Number(part));
  const start = `${year}-${String(mm).padStart(2, '0')}-01`;
  const nextMonth = mm === 12 ? `${year + 1}-01-01` : `${year}-${String(mm + 1).padStart(2, '0')}-01`;
  return { start, end: addDays(nextMonth, -1) };
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const { config } = await loadConfig({ argv: [] });
  const ctx = createAppContext(config, { logger: createLogger({ level: 'warn', format: 'pretty' }) });

  const projects =
    config.reports.projects.length > 0 ? config.reports.projects : [{ id: 'demo', name: '示例产品' }];
  if (config.reports.projects.length === 0) {
    process.stderr.write('提示：未配置 reports.projects，默认使用 demo\n');
  }

  const month = argValue(argv, 'month');
  const base = month ? monthRange(month) : monthRange(previousMonth(todayInZone(config.timezone)));
  const start = argValue(argv, 'start') ?? base.start;
  const end = argValue(argv, 'end') ?? base.end;
  process.stdout.write(`统计范围 ${start} ~ ${end}\n`);
  const main = await analyzeCompletion(ctx, { start, end, projects });

  // 没显式给对比期时，用上一周期（整周/整月/等长，规则见 report-service.resolvePreviousPeriod）
  const fallbackPrev = main.prev_period?.period;
  const compareStart = argValue(argv, 'compare-start') ?? fallbackPrev?.start ?? addDays(end, 1);
  const compareEnd = argValue(argv, 'compare-end') ?? fallbackPrev?.end ?? todayInZone(config.timezone);
  process.stdout.write(`对比期 ${compareStart} ~ ${compareEnd}\n`);

  const compare = await analyzeCompletion(ctx, { start: compareStart, end: compareEnd, projects });

  const projectLabel = projects.map((item) => item.name ?? item.id).join('、');
  const html = renderMonthlyHtml(
    [
      { heading: `本期 ${main.period.label}`, analysis: main },
      { heading: `对比期 ${compare.period.label}`, analysis: compare },
    ],
    {
      title: `${projectLabel}（含子项目）· 工单完成情况`,
      subtitle: `统计口径：首次转关闭（已完成 + 已拒绝）· 人员归属：用户字段「${config.reports.roleFromUserField.field}」· 范围：${projects
        .map((item) => item.id)
        .join('、')} 及其子项目`,
      timezone: config.timezone,
    },
  );

  const output =
    argValue(argv, 'out') ??
    join(projectRoot, 'tmp', 'reports', `redmine-${projects[0]?.id ?? 'report'}-${start}_${end}.html`);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, html, 'utf8');

  process.stdout.write(`已生成 ${output}（${(Buffer.byteLength(html) / 1024).toFixed(1)} KB）\n`);
  process.stdout.write(
    `本期关单 ${main.totals.completed}（上期 ${main.prev_period?.totals.completed ?? 0}，未归属 ${main.unattributed ?? 0}，来源 ${main.role_source ?? '-'}）\n` +
      `对比期关单 ${compare.totals.completed}（未归属 ${compare.unattributed ?? 0}）\n`,
  );
  return 0;
}

function previousMonth(today: string): string {
  const [year, month] = today.split('-').map((part) => Number(part));
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`[monthly-report] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
