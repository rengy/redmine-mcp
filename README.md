# redmine-mcp

[![npm](https://img.shields.io/npm/v/@fzdz/redmine-mcp.svg)](https://www.npmjs.com/package/@fzdz/redmine-mcp)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.19-brightgreen.svg)](package.json)

把 Redmine 的 REST API 收敛成一组**契约稳定、按风险分级、带本地统计缓存**的 MCP 工具。
既能 `npx` 本地起，也能内网 HTTP 常驻给团队共用；项目、工单、附件、Wiki、工时与完成情况统计都覆盖，
对版本差异做能力探测，缺权限时降级为 `supported:false` 而不是报错。

---

## 功能

- **46 个工具**：项目与成员、工单读写与变更历史、附件、Wiki、全站搜索、工时、完成情况分析与报告、缓存管理。
- **三种模式**：`read-only`（30 个只读）/ `standard`（40 个，默认）/ `full`（46 个，含删除与批量改）。
- **双传输**：stdio（本机客户端）与 Streamable HTTP（`POST /mcp`、`GET /healthz`、Bearer 鉴权、CORS 白名单）。
- **完成情况统计**：把工单变更历史推导成「首次转待测试」「首次转关闭」两组时间线落到本地 SQLite，
  统计从逐单拉历史变成毫秒级查询；支持环比、对比期与自包含 HTML 报告。
- **写操作安全**：破坏性工具只在 `full` 注册且需二次确认令牌；上传下载走目录白名单；
  清空可空字段用 `nil_fields`（Redmine 对 `null` 的处理不可靠）。
- **真实环境适配**：能力探测、子项目自动并入统计、中文标点下的自动链接差异、
  CommonMark 与 Textile 两种正文格式。

---

## 快速开始

需要 Node.js ≥ 22.19；本地统计缓存依赖内置 `node:sqlite`，**Node 24+ 默认可用**，
Node 22 需追加 `NODE_OPTIONS=--experimental-sqlite`（不加也能用，只是统计降级为直连、变慢）。

### 方式一：stdio（推荐，本机使用）

```json
{
  "mcpServers": {
    "redmine": {
      "command": "npx",
      "args": ["-y", "@fzdz/redmine-mcp"],
      "env": {
        "REDMINE_MCP_BASE_URL": "https://redmine.example.com",
        "REDMINE_MCP_API_KEY": "<your-api-key>",
        "REDMINE_MCP_MODE": "standard"
      }
    }
  }
}
```

也可以全局安装：

```bash
npm i -g @fzdz/redmine-mcp
redmine-mcp --print-tools     # 当前配置下可见的工具
redmine-mcp --probe           # 连一次 Redmine，输出版本/身份/能力
```

> 兼容旧变量名：`REDMINE_API_URL`、`REDMINE_API_SK`。

> **用 npx 接入时注意参数顺序**：`-y` 与包名必须放在最前，自定义参数只能放在包名之后。
> 写成 `npx --mode full -y @fzdz/redmine-mcp` 会被 npm 当成它自己的配置项，报
> `EUNKNOWNCONFIG: Unknown cli flag`。推荐做法是**配置一律走环境变量**，`args` 只留 `["-y", "@fzdz/redmine-mcp"]`。

### 方式二：HTTP 常驻（团队共享）

```bash
export REDMINE_MCP_HTTP_AUTH_TOKEN="$(openssl rand -hex 32)"
redmine-mcp --transport http --http-host 127.0.0.1 --http-port 8972 --http-path /mcp
```

- 端点：`POST /mcp`；健康检查：`GET /healthz`
- 鉴权：`Authorization: Bearer <token>`（监听非回环地址时务必设置，否则只给出启动警告）

---

## 配置

常用变量（优先级：CLI > 环境变量 > 配置文件 > 默认值）：

| 变量 | 默认 | 说明 |
|:---|:---|:---|
| `REDMINE_MCP_BASE_URL` | — | Redmine 地址（兼容 `REDMINE_API_URL`） |
| `REDMINE_MCP_API_KEY` | — | API Key（兼容 `REDMINE_API_SK`，也可用 `_API_KEY_FILE`） |
| `REDMINE_MCP_MODE` | `standard` | `read-only` / `standard` / `full` |
| `REDMINE_MCP_TOOLSETS` | 除 `admin` 外全部 | 逗号分隔，见下方工具分组 |
| `REDMINE_MCP_TIMEZONE` | `Asia/Shanghai` | 时间展示与周期计算的时区 |
| `REDMINE_MCP_TIMEOUT_MS` | `30000` | 单次请求超时 |
| `REDMINE_MCP_CONCURRENCY` | `4` | 批量请求并发度（1–8） |
| `REDMINE_MCP_HTTP_HOST` / `_PORT` / `_PATH` | `127.0.0.1` / `8972` / `/mcp` | HTTP 传输监听参数 |
| `REDMINE_MCP_HTTP_AUTH_TOKEN` | — | HTTP Bearer 令牌 |
| `REDMINE_MCP_VERIFY_TLS` / `_CA_FILE` | `true` / — | TLS 校验与自签 CA |
| `REDMINE_MCP_HTTP_CORS_ORIGINS` | 空 | HTTP 跨域白名单 |

### 本地统计缓存

统计与报告走本地 SQLite，缓存关闭时自动降级为直连（功能不变、速度变慢）。

| 变量 | 默认 | 说明 |
|:---|:---|:---|
| `REDMINE_MCP_CACHE_ENABLED` | `true` | 关闭后不读写本地缓存 |
| `REDMINE_MCP_CACHE_PATH` | `~/.cache/redmine-mcp` | 库文件按站点自动命名 |
| `REDMINE_MCP_CACHE_OPEN_TTL` | `30` | 未关闭工单的缓存新鲜度（秒） |
| `REDMINE_MCP_CACHE_SYNC_WINDOW_DAYS` | `90` | 默认同步窗口 |
| `REDMINE_MCP_CACHE_PRUNE_DAYS` | `180` | 清理时保留的已关闭工单天数 |

### 报告口径

完成情况统计的口径与人员归属都可在配置文件里调整（`redmine-mcp.config.json`）：

```jsonc
{
  "reports": {
    "statusAliases": {
      "pending_test": ["待测试"],
      "completed": ["已完成"],
      "closed": ["已完成", "已拒绝"]
    },
    "roleFromUserField": {
      "field": "岗位类别",
      "map": { "研发": "研发", "开发": "研发", "测试": "测试" }
    }
  }
}
```

- 统计口径固定为「首次转关闭」（`closed` 集合），可按关闭时的状态拆分「已完成 / 已拒绝」；
- 人员归属优先级：`reports.members`（手工指定）> 用户字段（如「岗位类别」）> 按动作推断；
- 上一周期按 **整周 → 整月/月初至今 → 等长** 三级规则推导，结果里会标明用的是哪条。

### 模式与工具集

| 模式 | 可见工具 | 说明 |
|:---|:---:|:---|
| `read-only` | 30 | 只读，适合先试跑或只做查询 |
| `standard` | 40 | 默认，含建单、改单、评论、上传、记工时、出报告 |
| `full` | 46 | 额外开放删除与批量改 |

工具集：`discovery`、`metadata`、`projects`、`issues`、`attachments`、`wiki`、`search`、
`reports`、`cache`，以及需显式开启的 `admin`。

### 写操作安全

- **建单 / 改单**：先 `redmine_get_project_context` 取齐各 id；支持 `dry_run` 预演请求体；
- **破坏性操作**（删除工单/附件/Wiki、批量改、清理缓存）：只在 `full` 注册，
  首次调用返回 `confirmation_required` + 预览，确认后带 `confirm_token` 重试；
- **文件传输**：上传读取与下载落盘都限制在配置的目录白名单内，越界返回 `POLICY_DENIED`；
- **清空字段**：用 `nil_fields` 传字段名，不要传 `null`。

---

## 工具

### discovery（3）

| 工具 | 说明 |
|:---|:---|
| `redmine_get_service_info` | 本服务状态：地址、模式、已启用工具集（纯本地） |
| `redmine_probe_connection` | 探测身份、权限与可用能力 |
| `redmine_get_current_user` | 当前账号信息与自定义字段 |

### metadata（6）

| 工具 | 说明 |
|:---|:---|
| `redmine_list_trackers` | 工单类型（含默认状态与可用字段） |
| `redmine_list_statuses` / `_priorities` | 状态与优先级 |
| `redmine_list_users` / `redmine_get_user` | 查用户，含「岗位类别」等自定义字段 |
| `redmine_list_user_field_options` | 某个用户字段的可选值 |

### projects（6）

| 工具 | 说明 |
|:---|:---|
| `redmine_list_projects` / `redmine_get_project` | 项目列表与详情（可附带类型、类别、模块） |
| `redmine_get_project_context` | 建单前一次取齐：类型、状态、优先级、类别、成员 |
| `redmine_list_project_versions` / `_issue_categories` / `_project_members` | 版本、类别、成员 |

### issues（13）

| 工具 | 说明 |
|:---|:---|
| `redmine_list_issues` | 按项目、状态、指派、类型、关键词分页查 |
| `redmine_get_issue` / `redmine_get_issues` | 单个详情 / 按 id 批量（≤100） |
| `redmine_get_issue_journals` | 变更历史（可按人、时间、类型过滤） |
| `redmine_list_issue_relations` | 关联工单（关联、重复、阻塞、前置） |
| `redmine_create_issue` / `redmine_update_issue` | 建单 / 改字段并追加评论 |
| `redmine_add_issue_note` | 只加评论 |
| `redmine_create_issue_relation` / `_set_issue_watchers` | 建关联 / 管关注者 |
| `redmine_delete_issue` / `_delete_issue_relation` / `_bulk_update_issues` | 删除与批量改（仅 `full`） |

### attachments（4）· wiki（4）

| 工具 | 说明 |
|:---|:---|
| `redmine_get_attachment` / `_download_attachment` | 附件元数据 / 下载到白名单目录 |
| `redmine_upload_file` | 上传取得凭证，再挂到工单或 Wiki |
| `redmine_delete_attachment` | 删除附件（仅 `full`） |
| `redmine_list_wiki_pages` / `_get_wiki_page` | 列出 / 按标题读取（可指定历史版本） |
| `redmine_upsert_wiki_page` | 新建或更新；覆盖已有页面需显式允许 |
| `redmine_delete_wiki_page` | 删除页面及历史（仅 `full`） |

### search（3）· reports（2）

| 工具 | 说明 |
|:---|:---|
| `redmine_search` | 全站或项目内搜索；中文分词较弱，精确找单用列表工具 |
| `redmine_list_time_entries` / `_create_time_entry` | 查工时 / 登记工时 |
| `redmine_analyze_completion` | 周期内关单统计：项目、人员、类型、环比 |
| `redmine_render_completion_report` | 渲染成自包含 HTML，可带对比周期 |

### admin（2，需显式开启）· cache（3）

| 工具 | 说明 |
|:---|:---|
| `redmine_list_custom_fields` | 全局自定义字段（需管理员） |
| `redmine_list_queries` | 保存的查询视图（只能列出，无法套用筛选） |
| `redmine_cache_status` | 缓存状态与各项目覆盖区间 |
| `redmine_sync_cache` | 把项目工单同步进缓存，供统计与报告使用 |
| `redmine_cache_prune` | 清理历史缓存（仅 `full`） |

---

## 常见工作流

**查工单**

```
redmine_list_issues(project, status, assigned_to, keyword…)
redmine_get_issue(id, include=[journals, children, relations, attachments])
```

**建单并挂附件**

```
redmine_upload_file(path) → token
redmine_create_issue(project, subject, description, uploads=[{token, filename}])
```

**改状态 / 加评论**

```
redmine_get_issue(id)                       # 先看 allowed_statuses
redmine_update_issue(id, status=…, notes=…)
redmine_add_issue_note(id, notes)           # 只加评论
```

**破坏性操作**

```
第一次调用 → confirmation_required + preview + token
把 preview 给用户看 → 同意后带 confirm_token 再调一次
```

**统计与月报**

```
redmine_sync_cache(projects, start, end)     # 首次或数据缺口较大时
redmine_analyze_completion(start, end, projects)
redmine_render_completion_report(analysis, compare_start, compare_end)
```

**正文格式**：用 CommonMark（标题、表格、代码块、任务清单、`> [!NOTE]` 告警块）；
单换行即换行；引用工单写 ` #123`、提及写 `@login `，前面留空格才自动成链；
`{{宏}}` 与 `:emoji:` 不生效。详见 [docs/markdown-support.md](docs/markdown-support.md)。

---

## 部署

```bash
redmine-mcp --dry-run         # 打印生效配置（密钥掩码）与配置问题
redmine-mcp --print-tools     # 当前配置下的工具清单
redmine-mcp --probe           # 连一次 Redmine，输出版本/身份/能力
curl -s http://127.0.0.1:8972/healthz
```

HTTP 模式建议放在 TLS 之后，用 systemd 或容器运行；监听非回环地址时务必设置 Bearer 令牌。

---

## 开发

```bash
npm install
npm run check      # biome + tsc + 配置/参数文档漂移校验 + 测试
npm run build      # 产出 dist/
npm run dev -- --help
```

- 测试：`vitest`，119 个用例，覆盖客户端、配置、缓存与时间线、写服务、确认令牌、双传输；
- 冒烟：`scripts/smoke*.ts` 五套（只读、工单写、附件与 Wiki、搜索与报告、缓存），对真实实例自动收尾；
- 报告：`scripts/monthly-report.ts --month 2026-11` 直接产出 HTML 月报；
- CI：`.github/workflows/ci.yml`（Node 22/24 矩阵：lint / typecheck / schema 与参数文档漂移 / 密钥扫描 / 测试 / 打包自检）；
  `security.yml` 跑 CodeQL、依赖审查与 `npm audit`；`publish.yml` 在打 `v*` tag 时用 OIDC 可信发布并校验 tag 与版本一致。

### 目录

```text
src/
  config/       配置加载与校验（环境变量 + 配置文件 + CLI）
  cache/        本地 SQLite 缓存：schema、读写、时间线推导
  redmine/      HTTP 客户端、错误映射、DTO、路径
  services/     业务服务（工单、项目、附件、Wiki、搜索、统计报告、缓存编排）
  tools/        MCP 工具定义与注册表
  transports/   stdio 与 Streamable HTTP
  infra/        日志、脱敏、确认令牌、时间、异步工具
test/unit/      单元测试（MockAgent）
docs/           设计、工具规格、兼容性、缓存、发布清单
```

---

## 文档

| 文档 | 内容 |
|:---|:---|
| [docs/tool-spec.md](docs/tool-spec.md) | 工具语义、端点、返回与错误，以及易混工具的选择指引 |
| [docs/tool-spec-params.md](docs/tool-spec-params.md) | 参数速查（由代码生成、CI 校验） |
| [docs/design.md](docs/design.md) | 总体设计与关键决策 |
| [docs/api-compatibility.md](docs/api-compatibility.md) | Redmine 版本判定与兼容矩阵 |
| [docs/cache-design.md](docs/cache-design.md) | 本地缓存：表结构、时间线口径、刷新与失效策略 |
| [docs/markdown-support.md](docs/markdown-support.md) | 正文格式实测矩阵与写作约定 |
| [docs/contracts/env.md](docs/contracts/env.md) | 环境变量与配置契约 |
| [docs/release.md](docs/release.md) | 发版流程、OIDC 配置、发布后核对与回滚 |

---

## 许可证

[MIT](LICENSE)
