const SECRET_KEYS =
  /^(authorization|token|api_?key|api_?token|password|passwd|secret|confirm_?secret|redmine_api_key|x-redmine-api-key)$/i;

/** Recursively masks secret-looking fields so config dumps and logs stay safe. */
export function redactValue(input: unknown, depth = 0): unknown {
  if (depth > 8) return '[depth-limit]';
  if (Array.isArray(input)) return input.map((item) => redactValue(item, depth + 1));
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      out[key] =
        SECRET_KEYS.test(key) && typeof value === 'string' && value.length > 0 ? '***' : redactValue(value, depth + 1);
    }
    return out;
  }
  return input;
}

/** Masks a secret while keeping a short fingerprint for debugging. */
export function maskSecret(secret: string | undefined): string {
  if (!secret) return '';
  if (secret.length <= 8) return '***';
  return `${secret.slice(0, 4)}***${secret.slice(-4)}`;
}

/** Redacts credentials that may leak inside a free-form line (headers, upstream echoes). */
export function redactText(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1***')
    .replace(/(X-Redmine-API-Key["':\s=]+)[A-Za-z0-9]{8,}/gi, '$1***');
}
