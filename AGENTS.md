# AGENTS.md — redmine-mcp 工程约定

## 测试规约

- 只允许在 `demo`（项目 id=32）下进行测试。
- 测试时只允许修改自己创建的工单 / Wiki 页面 / 附件；**不允许**改动他人的数据。
- **已知权限事实**：当前测试账号（`demo-user`, id=7）在 `demo` 下**没有 `delete_issues` 权限**（`DELETE /issues/:id.json` 返回 403）。
  - 冒烟脚本以「创建 → 修改 → 关闭（`已拒绝`）+ 留痕评论」收尾，不做物理删除；
  - 删除类工具（`redmine_delete_issue` 等）的真机验证必须在**具备权限的项目**或由管理员执行，且测试数据必须是自建。
- 真机测试前必须先跑 `redmine_probe_connection`，确认身份、版本区间与能力，再执行写操作。
- 写操作前先 `--dry-run` / `dry_run: true` 生成 payload 并自检，确认无误再实际提交。

## 版本与发布规约

1. 不是每次调整都要提交或推送到远程仓库；必须先向用户确认，确认后才能执行 `git commit` / `git push`。
2. 不是每次推送远程都要打 tag 发版；禁止默认创建 tag 或触发发布。
3. 不打 tag 发版时，不修改版本号（`package.json` / `package-lock.json`）。
4. 打 tag 发版前，必须先修改版本号并提交，确保 tag 与 `package.json` 版本一致。

## 代码约定

### 分层边界（强约束，违反即评审不通过）

1. `src/tools/**` 不得 import 任何 `transports/**`。
2. `src/services/**` 不得 import `CallToolResult` 等 MCP 传输类型。
3. `src/transports/**` 不得 import 具体工具实现。
4. 只有 `src/tools/registry.ts` 可以 catch 领域异常并翻译成 `isError` 结果。

### 命名

- 文件：kebab-case（`get-issue.ts`、`issue-service.ts`）；类型/接口 PascalCase；常量 UPPER_SNAKE。
- 工具名：`redmine_` 前缀 + snake_case 动词短语（`redmine_list_issues`）。
- 工具参数与返回字段：snake_case；`name` 与字段名保持英文，`title` / `description` / 错误文案用中文。

### 契约

- 工具定义必须四个 `annotations` 全填，不得省略。
- 工具返回必须带 `content[0].text`（纯文本客户端只能看到它），且文本自带关键 id 与下一步提示。
- 失败返回统一形状：`{ error: { code, message, hint, retryable } }`，`code` 必须取自 `docs/tool-spec.md` §11 的 17 个错误码。
- 可空字段的"清空"一律序列化为**空字符串**，禁止向 Redmine 发送 `null`（实测会被静默忽略）。

### 依赖

- 运行期只允许 `@modelcontextprotocol/*`、`undici`、`zod` 三类直接依赖；需要新依赖必须先在设计文档里说明理由。
- Node `>=22.19.0`；ESM only（`"type": "module"`）；`node:` 前缀强制（biome `useNodejsImportProtocol: error`）。

### 日志

- **stdout 只留给 JSON-RPC**。所有日志写 stderr，经 `redactText` 脱敏。
- 日志字段固定 `time` / `level` / `event` + 业务字段。

## 提交与文档

- 提交信息格式见 `git-workflow` 技能（`feat|fix|docs|test|chore(scope): 描述`）。
- 每次行为变更都要更新 `CHANGELOG.md`，按「版本（日期）+ 主题分组 + 工具计数 + 真机验证记录」组织。
- 设计变更先改 `docs/`，再动代码；`docs/tool-spec.md` 与 `src/tools/registry.ts` 必须同步。
