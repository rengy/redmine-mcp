import { RedmineError } from '../../redmine/errors.js';

export type Args = Record<string, unknown>;

export function str(args: Args, key: string): string | undefined {
  const value = args[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

export function requiredStr(args: Args, key: string, label: string): string {
  const value = str(args, key);
  if (!value) {
    throw new RedmineError('INVALID_ARGUMENT', `缺少必填参数 ${key}（${label}）`, {
      hint: `在调用参数里补上 ${key}`,
    });
  }
  return value;
}

export function num(args: Args, key: string): number | undefined {
  const value = args[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

export function requiredNum(args: Args, key: string, label: string): number {
  const value = num(args, key);
  if (value === undefined) {
    throw new RedmineError('INVALID_ARGUMENT', `缺少必填参数 ${key}（${label}）`, {
      hint: `在调用参数里补上数字类型的 ${key}`,
    });
  }
  return value;
}

export function bool(args: Args, key: string, fallback = false): boolean {
  const value = args[key];
  return typeof value === 'boolean' ? value : fallback;
}

/** 支持 string[] 与 "a,b|c" 两种写法，统一成去空的字符串数组 */
export function list(args: Args, key: string): string[] {
  const value = args[key];
  if (Array.isArray(value)) {
    return value
      .flatMap((item) =>
        typeof item === 'string' ? item.split(/[,|]/) : typeof item === 'number' ? [String(item)] : [],
      )
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/[,|]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === 'number') return [String(value)];
  return [];
}

export function optionalList(args: Args, key: string): string[] | undefined {
  const items = list(args, key);
  return items.length > 0 ? items : undefined;
}

/** 分页入参：limit 默认 25，服务端上限 100（超出由 service 分批） */
export function paging(args: Args, defaultLimit = 25, maxLimit = 100): { limit: number; offset: number } {
  const rawLimit = num(args, 'limit');
  const rawOffset = num(args, 'offset');
  const rawPage = num(args, 'page');
  const limit = Math.min(Math.max(Math.trunc(rawLimit ?? defaultLimit), 1), maxLimit);
  const offset =
    rawOffset !== undefined
      ? Math.max(0, Math.trunc(rawOffset))
      : rawPage !== undefined && rawPage > 1
        ? Math.max(0, (Math.trunc(rawPage) - 1) * limit)
        : 0;
  return { limit, offset };
}
