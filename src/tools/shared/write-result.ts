import type { CallToolResult } from '@modelcontextprotocol/server';
import type { WriteOutcome } from '../../services/write-service.js';
import { textResult } from './result.js';

/**
 * 统一渲染写操作结果：
 * - applied      → 中文摘要 + {applied}
 * - dry_run      → 预演 payload，提醒未发送
 * - confirmation → 需二次确认，把 preview 原样交给用户
 */
export function writeResult<T>(outcome: WriteOutcome<T>, appliedText: string): CallToolResult {
  if (outcome.kind === 'applied') {
    return textResult(appliedText, { applied: outcome.value } as unknown as Record<string, unknown>);
  }
  if (outcome.kind === 'dry_run') {
    const payload = JSON.stringify(outcome.payload, null, 2);
    return textResult(`[预演] 未发送任何请求。\n目标：${outcome.target}\n请求体：\n${payload}`, {
      dry_run: true,
      target: outcome.target,
      payload: outcome.payload,
    });
  }
  const confirmation = outcome.confirmation;
  return textResult(
    `需要二次确认（${confirmation.action}），尚未执行：\n${confirmation.preview}\n` +
      `请把上面的预览交给用户确认，同意后带 confirm_token 重试（${confirmation.expires_at} 前有效）。`,
    {
      confirmation_required: true,
      action: confirmation.action,
      token: confirmation.token,
      expires_at: confirmation.expires_at,
      preview: confirmation.preview,
    },
  );
}
