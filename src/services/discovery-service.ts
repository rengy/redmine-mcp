import type { AppContext } from '../app.js';
import type { ProbeReport, User } from '../contracts/types.js';
import { asArray, asNumber, asRecord, asString, mapUser } from '../redmine/dto.js';
import { projectsPath, STATIC_PATHS } from '../redmine/paths.js';
import { probeVersion } from '../redmine/version-probe.js';

export interface CurrentUserResult {
  user: User;
  api_key_masked?: string;
}

export async function getCurrentUser(
  ctx: AppContext,
  options: { includeApiKey?: boolean } = {},
): Promise<CurrentUserResult> {
  const payload = await ctx.client.getJson<unknown>(STATIC_PATHS.currentUser);
  const record = asRecord(asRecord(payload)?.user);
  const user = mapUser(record);
  if (!user || !record) {
    throw new Error('当前用户响应格式异常（缺少 user 字段）');
  }
  const result: CurrentUserResult = { user };
  if (options.includeApiKey) {
    const raw = asString(record.api_key);
    if (raw) result.api_key_masked = `${raw.slice(0, 4)}***${raw.slice(-4)}`;
  }
  return result;
}

export interface ProbeConnectionOptions {
  project?: string;
  deep?: boolean;
}

export async function probeConnection(ctx: AppContext, options: ProbeConnectionOptions = {}): Promise<ProbeReport> {
  const startedAt = Date.now();
  const warnings: string[] = [];

  const [currentUser, projectsPayload] = await Promise.all([
    getCurrentUser(ctx),
    ctx.client.getJson<{ projects?: unknown[]; total_count?: number }>(projectsPath(), { limit: 1 }),
  ]);

  const version = await probeVersion(
    ctx.client,
    {
      ...(options.project ? { project: options.project } : {}),
      deep: options.deep ?? false,
    },
    ctx.logger,
  );
  warnings.push(...version.warnings);

  const projectCount = asNumber(projectsPayload.total_count) ?? asArray(projectsPayload.projects).length;

  const report: ProbeReport = {
    ok: true,
    user: {
      id: currentUser.user.id,
      login: currentUser.user.login ?? '',
      name: currentUser.user.display_name ?? currentUser.user.login ?? '',
      admin: currentUser.user.admin ?? false,
    },
    version_guess: version.versionGuess,
    version_evidence: version.evidence,
    capabilities: version.capabilities,
    counts: {
      projects: projectCount,
      trackers: version.counts.trackers,
      statuses: version.counts.statuses,
    },
    latency_ms: Date.now() - startedAt,
    warnings,
  };
  if (version.note) report.version_note = version.note;
  return report;
}
