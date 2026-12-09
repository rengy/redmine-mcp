import { describe, expect, it } from 'vitest';
import { createConfirmToken, paramsHash, verifyConfirmToken } from '../../src/infra/confirm-token.js';

const secret = 'test-secret';

describe('confirm token', () => {
  const base = { tool: 'redmine_delete_issue', target: 'issue:1', paramsHash: paramsHash({ id: 1 }) };

  it('签发后可校验通过', () => {
    const issued = createConfirmToken(secret, base, 60_000);
    expect(verifyConfirmToken(secret, issued.token, base)).toEqual({ ok: true });
  });

  it('过期令牌被拒绝', () => {
    const issued = createConfirmToken(secret, base, -1_000);
    const result = verifyConfirmToken(secret, issued.token, base);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('过期');
  });

  it('参数变化后指纹不匹配', () => {
    const issued = createConfirmToken(secret, base, 60_000);
    const result = verifyConfirmToken(secret, issued.token, {
      ...base,
      paramsHash: paramsHash({ id: 2 }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('参数');
  });

  it('对象或工具不同都拒绝', () => {
    const issued = createConfirmToken(secret, base, 60_000);
    const wrongTarget = verifyConfirmToken(secret, issued.token, { ...base, target: 'issue:2' });
    const wrongTool = verifyConfirmToken(secret, issued.token, { ...base, tool: 'redmine_delete_wiki_page' });
    expect(wrongTarget.ok).toBe(false);
    expect(wrongTool.ok).toBe(false);
  });

  it('篡改签名被拒绝', () => {
    const issued = createConfirmToken(secret, base, 60_000);
    const parts = issued.token.split('.');
    const tampered = `${parts[0]}.${parts[1]?.slice(0, -2)}xy`;
    const result = verifyConfirmToken(secret, tampered, base);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('签名');
  });

  it('缺少令牌时给出明确原因', () => {
    const result = verifyConfirmToken(secret, undefined, base);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('缺少');
  });

  it('paramsHash 与键顺序无关', () => {
    expect(paramsHash({ a: 1, b: 2 })).toBe(paramsHash({ b: 2, a: 1 }));
    expect(paramsHash({ a: 1 })).not.toBe(paramsHash({ a: 2 }));
  });
});
