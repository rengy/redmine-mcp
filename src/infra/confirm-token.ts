import { createHmac, timingSafeEqual } from 'node:crypto';

export interface ConfirmPayload {
  /** 工具名，例如 redmine_delete_issue */
  tool: string;
  /** 作用对象，例如 issue:100001 */
  target: string;
  /** 入参排序后的 HMAC，防止「确认了 A 参数却执行 B 参数」 */
  paramsHash: string;
  /** 过期时间（epoch ms） */
  exp: number;
}

export interface ConfirmToken {
  token: string;
  expiresAt: string;
}

function sign(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
}

function encode(payload: ConfirmPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/** 入参排序后取 HMAC，作为参数指纹 */
export function paramsHash(params: Record<string, unknown>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((key) => [key, params[key]]);
  return createHmac('sha256', 'redmine-mcp-params').update(JSON.stringify(sorted)).digest('base64url').slice(0, 32);
}

export function createConfirmToken(
  secret: string,
  payload: Omit<ConfirmPayload, 'exp'>,
  ttlMs = 120_000,
): ConfirmToken {
  const exp = Date.now() + ttlMs;
  const body = encode({ ...payload, exp });
  return {
    token: `${body}.${sign(secret, body)}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export function verifyConfirmToken(
  secret: string,
  token: string | undefined,
  expected: Omit<ConfirmPayload, 'exp'>,
): VerifyResult {
  if (!token) return { ok: false, reason: '缺少 confirm_token' };
  const separator = token.lastIndexOf('.');
  if (separator <= 0) return { ok: false, reason: '令牌格式不正确' };
  const body = token.slice(0, separator);
  const signature = token.slice(separator + 1);

  const expectedSignature = sign(secret, body);
  const actual = Buffer.from(signature, 'utf8');
  const wanted = Buffer.from(expectedSignature, 'utf8');
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) {
    return { ok: false, reason: '令牌签名不匹配' };
  }

  let payload: ConfirmPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ConfirmPayload;
  } catch {
    return { ok: false, reason: '令牌内容无法解析' };
  }

  if (typeof payload.exp !== 'number' || payload.exp < Date.now()) {
    return { ok: false, reason: '令牌已过期，请重新发起确认' };
  }
  if (payload.tool !== expected.tool) {
    return { ok: false, reason: '令牌与本次操作的工具不一致' };
  }
  if (payload.target !== expected.target) {
    return { ok: false, reason: '令牌与本次操作的对象不一致' };
  }
  if (payload.paramsHash !== expected.paramsHash) {
    return { ok: false, reason: '令牌与本次请求的参数不一致' };
  }
  return { ok: true };
}
