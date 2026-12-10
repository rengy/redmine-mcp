import { describe, expect, it } from 'vitest';
import type { CompletionPeriod } from '../../src/contracts/types.js';
import { resolvePreviousPeriod } from '../../src/services/report-service.js';

const TZ = 'Asia/Shanghai';

function period(start: string, end: string): CompletionPeriod {
  return { start, end, label: `${start} ~ ${end}` };
}

describe('上一周期规则', () => {
  it('整周（周一到周日）→ 上周一到上周日', () => {
    // 2026-11-02 是周一，11-08 是周日
    const prev = resolvePreviousPeriod(period('2026-11-02', '2026-11-08'), TZ, '2026-12-10');
    expect(prev.rule).toBe('week');
    expect(prev.start).toBe('2026-10-26');
    expect(prev.end).toBe('2026-11-01');
    expect(prev.days).toBe(7);
  });

  it('本周至今（周一到今天）也算周规则', () => {
    // 2026-12-07 是周一，today=2026-12-10（周四）
    const prev = resolvePreviousPeriod(period('2026-12-07', '2026-12-10'), TZ, '2026-12-10');
    expect(prev.rule).toBe('week');
    expect(prev.start).toBe('2026-11-30');
    expect(prev.end).toBe('2026-12-06');
  });

  it('整月 → 上月整月', () => {
    const prev = resolvePreviousPeriod(period('2026-11-01', '2026-11-30'), TZ, '2026-12-10');
    expect(prev.rule).toBe('month');
    expect(prev.start).toBe('2026-10-01');
    expect(prev.end).toBe('2026-10-31');
    expect(prev.days).toBe(31);
  });

  it('月初至今 → 上月整月', () => {
    // 2026-12-01 是周二，today=2026-12-10
    const prev = resolvePreviousPeriod(period('2026-12-01', '2026-12-10'), TZ, '2026-12-10');
    expect(prev.rule).toBe('month');
    expect(prev.start).toBe('2026-11-01');
    expect(prev.end).toBe('2026-11-30');
  });

  it('跨年月份正确回退', () => {
    const prev = resolvePreviousPeriod(period('2026-01-01', '2026-01-31'), TZ, '2026-02-05');
    expect(prev.rule).toBe('month');
    expect(prev.start).toBe('2025-12-01');
    expect(prev.end).toBe('2025-12-31');
  });

  it('其它情况按等长向前推', () => {
    const prev = resolvePreviousPeriod(period('2026-11-05', '2026-11-20'), TZ, '2026-12-10');
    expect(prev.rule).toBe('equal');
    expect(prev.start).toBe('2026-10-20');
    expect(prev.end).toBe('2026-11-04');
    expect(prev.days).toBe(16);
  });

  it('周规则优先于月规则（周一是 1 号时）', () => {
    // 2026-06-01 是周一；06-07 是周日
    const prev = resolvePreviousPeriod(period('2026-06-01', '2026-06-07'), TZ, '2026-06-20');
    expect(prev.rule).toBe('week');
    expect(prev.start).toBe('2026-05-25');
    expect(prev.end).toBe('2026-05-31');
  });

  it('周一但结束日跨出本周 → 不算周规则', () => {
    // 2026-11-02 周一，但周期到 11-15（超出本周）
    const prev = resolvePreviousPeriod(period('2026-11-02', '2026-11-15'), TZ, '2026-12-10');
    expect(prev.rule).toBe('equal');
    expect(prev.days).toBe(14);
  });

  it('1 号但不是当月最后一天且不是今天 → 不算月规则', () => {
    const prev = resolvePreviousPeriod(period('2026-11-01', '2026-11-15'), TZ, '2026-12-10');
    expect(prev.rule).toBe('equal');
  });
});
