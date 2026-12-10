# redmine-mcp

An MCP (Model Context Protocol) server that allows AI agents to interact with Redmine project management data.

> 状态：**全部里程碑已完成 + 持久缓存 + 岗位类别统计**（46 个工具，stdio + streamable-http），`npm run check` 与五套真机冒烟全绿。设计与验证文档见 `docs/`。

## 安装与接入

```bash
# 全局安装（提供 redmine-mcp 命令）
npm install -g @fzdz/redmine-mcp

# 或用 npx 免安装试跑
npx @fzdz/redmine-mcp --print-tools
```

最小配置（环境变量）：

```bash
export REDMINE_MCP_BASE_URL=https://your-redmine.example.com   # 兼容 REDMINE_API_URL
export REDMINE_MCP_API_KEY=<your-api-key>                       # 兼容 REDMINE_API_SK
redmine-mcp --print-tools                                       # 确认工具已注册
```

接入 MCP 客户端（以 Claude Desktop / DSH 等通用写法为例）：

```jsonc
{
  "mcpServers": {
    "redmine": {
      "command": "npx",
      "args": ["-y", "@fzdz/redmine-mcp"],
      "env": {
        "REDMINE_MCP_BASE_URL": "https://your-redmine.example.com",
        "REDMINE_MCP_API_KEY": "<your-api-key>",
        "REDMINE_MCP_MODE": "standard"
      }
    }
  }
}
```

模式：`read-only`（30 个只读工具）/ `standard`（默认，40 个）/ `full`（46 个，含删除等破坏性操作）。
HTTP 传输：`redmine-mcp --transport http --http-port 8972`，端点 `/mcp`，健康检查 `/healthz`。

> Node 版本：`>=22.19`。持久缓存依赖内置 `node:sqlite`，**Node 24+ 默认可用**；
> Node 22 需加 `--experimental-sqlite`，否则自动降级为直连（功能不受影响，统计会变慢）。

## 设计文档

| 文档 | 内容 |
|:--|:--|
| [docs/design.md](docs/design.md) | 总体设计：架构分层、传输、配置、运行模式、行为规范、实施计划与测试方案 |
| [docs/tool-spec.md](docs/tool-spec.md) | 46 个 MCP 工具的语义 / 端点 / 返回 / 错误，以及与现有技能命令的覆盖映射 |
| [docs/tool-spec-params.md](docs/tool-spec-params.md) | 工具参数速查（由代码生成、CI 校验，参数名/类型/必填/默认值以此为准） |
| [docs/api-compatibility.md](docs/api-compatibility.md) | Redmine 版本判定证据链、6.0.x / 6.1.x / 7.0.1 差异、兼容性矩阵、升级路径 |
| [docs/cache-design.md](docs/cache-design.md) | 持久缓存：表结构、时间线派生规则、刷新/失效/直连策略与实施记录 |
| [docs/release-checklist.md](docs/release-checklist.md) | 发布清单：打包核对、待确认项、发布与回滚步骤 |
| [docs/markdown-support.md](docs/markdown-support.md) | 工单描述/评论的 Markdown 实测支持矩阵与写作约定（含自动链接边界规则） |
| [docs/contracts/env.md](docs/contracts/env.md) | 环境变量与配置契约（含与现有 `REDMINE_API_*` 的兼容映射） |
| [config.schema.json](config.schema.json) | 配置文件 JSON Schema（编码阶段改为由 zod 生成） |

## 工程脚手架

已就绪：`package.json`（`bin: redmine-mcp`、ESM、Node ≥22.19）、`tsconfig{,.build}.json`、`biome.json`、
`vitest.config.ts`、`.github/workflows/ci.yml`、`.env.example`、`AGENTS.md`、`CHANGELOG.md`、`LICENSE`、`package-lock.json`。

## 当前能力

| 层 | 内容 |
|:--|:--|
| 传输 | stdio + streamable-http（`/mcp` + `/healthz`，可选 Bearer 鉴权与 CORS 白名单） |
| 工具 | 46 个：`discovery`(3) + `metadata`(6) + `projects`(6) + `issues`(13) + `attachments`(4) + `wiki`(4) + `search`(3) + `reports`(2) + `admin`(2) + `cache`(3)；按模式注册 30 / 40 / 46，默认 9 个 toolset 注册 38 个 |
| 自检 | `--print-tools`、`--dry-run`、`--probe`、`redmine_get_service_info`、`redmine_probe_connection` |
| 测试 | `npm test`（106 个用例：client/配置/分页/缓存/时间线/用户角色/DTO/写服务/确认令牌/路径安全/附件/Wiki/搜索/报告/管理/双传输握手） |
| 冒烟 | `smoke.ts`（只读 11 步）+ `smoke-write.ts`（工单写 10 步）+ `smoke-files.ts`（附件与 Wiki 15 步）+ `smoke-reports.ts`（搜索/工时/报告 8 步）+ `smoke-cache.ts`（同步/分析/富化），均自动收尾 |

```bash
npm run check                                  # lint + typecheck + test
npx tsx scripts/smoke.ts --dry-run             # 只打印步骤
npx tsx scripts/smoke.ts                       # 真机只读冒烟（需 REDMINE_* 凭据）
npx tsx scripts/smoke-write.ts                 # 真机工单写冒烟（demo 自建工单，自动置为已拒绝）
npx tsx scripts/smoke-files.ts                 # 真机附件与 Wiki 冒烟（上传/下载/覆盖/删除）
npx tsx scripts/smoke-reports.ts               # 真机搜索/工时/完成情况报告冒烟
npx tsx scripts/smoke-cache.ts                 # 真机缓存同步与报告校验（REDMINE_MCP_CACHE_PATH 可指定目录）
npx tsx scripts/monthly-report.ts --month 2026-11  # 生成多周期 HTML 月报（默认输出 tmp/reports/）
```

## 常见工作流

> 工具描述只讲能力，具体编排放在这里。模型按需照做即可。

**1. 第一次接入**

```
redmine_probe_connection          # 身份、权限、可用能力
redmine_get_project_context       # 建单/筛选前一次取齐 tracker/status/priority/category/member
```

**2. 查工单**

```
redmine_list_issues(project, status, assigned_to, keyword…)   # 列表 + pagination.next_offset
redmine_get_issue(id, include=[journals, children, relations, attachments])   # 详情
redmine_get_issues(ids)           # 批量，单批 ≤100
```

**3. 建单并挂附件**

```
redmine_upload_file(path) → token
redmine_create_issue(project, subject, description, uploads=[{token, filename}])
（更新工单时把 token 放进 redmine_update_issue 的 uploads）
```

**4. 改状态 / 加评论**

```
redmine_get_issue(id)             # 先看 allowed_statuses
redmine_update_issue(id, status=…, notes=…)   # 改字段 + 追加评论
redmine_add_issue_note(id, notes)             # 只加评论，不碰其它字段
```

**5. 破坏性操作**

```
第一次调用 → 返回 confirmation_required + preview + token
把 preview 给用户看 → 同意后带 confirm_token 再调一次
```

**6. 完成情况统计 / 月报**

```
redmine_sync_cache(projects, start, end)   # 首次或数据缺口较大时同步
redmine_analyze_completion(start, end, projects)    # 秒级返回聚合结果
redmine_render_completion_report(analysis, compare_start, compare_end)   # 自包含 HTML
```

**7. 正文格式**

用 CommonMark（标题、粗斜体、表格、代码块、任务清单、`> [!NOTE]` 告警块）；
单换行即换行；引用工单写 ` #123`、提及写 `@login `，前面留空格才自动成链；
`{{宏}}` 与 `:emoji:` 不生效。详见 [docs/markdown-support.md](docs/markdown-support.md)。

## 目标环境

| 项 | 值 |
|:--|:--|
| 地址 | `https://redmine.example.com`（环境变量 `REDMINE_API_URL`） |
| 认证 | `X-Redmine-API-Key`（环境变量 `REDMINE_API_SK`） |
| 版本 | Redmine **7.0.1 / 7.0.2 / 7.0.3 之一**（判定依据：wiki 列表带 `project` 排除 7.0.0；`assigned_to_id:null` 被静默忽略排除 7.0.4） |
| 当前身份 | `demo-user`（id=7），非管理员 |

## 约定

- 测试只允许在 `demo`（项目 id=32）下进行，且只操作自己创建的工单或项目；该角色在该项目**无删除工单权限**，冒烟以"关闭（已拒绝）"收尾；
- 提交 / 推送 / 打 tag 前必须获得确认，不擅自修改版本号。
