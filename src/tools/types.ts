import type { CallToolResult } from '@modelcontextprotocol/server';
import type { z } from 'zod';
import type { AppContext } from '../app.js';
import type { Mode, Toolset } from '../config/schema.js';

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  toolset: Toolset;
  minMode: Mode;
  inputSchema: z.ZodType;
  annotations: ToolAnnotations;
  handler: (args: Record<string, unknown>, ctx: AppContext) => Promise<CallToolResult>;
}

export interface ToolManifestEntry {
  name: string;
  title: string;
  toolset: Toolset;
  minMode: Mode;
  annotations: ToolAnnotations;
  description: string;
}

/** 只读、幂等、不访问外部系统的本地工具 */
export const LOCAL_READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** 只读但会访问 Redmine */
export const REMOTE_READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** 写操作，非破坏性、非幂等 */
export const WRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

/** 破坏性写操作 */
export const DESTRUCTIVE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};
