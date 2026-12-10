# redmine-mcp

An MCP (Model Context Protocol) server that allows AI agents to interact with Redmine project management data.

> 状态：**全部里程碑已完成 + 持久缓存 + 岗位类别统计**（46 个工具，stdio + streamable-http），`npm run check` 与五套真机冒烟全绿。设计与验证文档见 `docs/`。

## 目标形态

```bash
redmine-mcp                                  # stdio（默认）
redmine-mcp --transport http --http-port 8972
npx @fzdz/redmine-mcp --print-tools
```

## 设计文档

| 文档 | 内容 |
|:--|:--|
| [docs/design.md](docs/design.md) | 总体设计：架构分层、传输、配置、运行模式、行为规范、实施计划与测试方案 |
| [docs/tool-spec.md](docs/tool-spec.md) | 41 个 MCP 工具的参数 / 端点 / 返回 / 错误，以及与现有技能命令的覆盖映射 |
| [docs/api-compatibility.md](docs/api-compatibility.md) | Redmine 版本判定证据链、6.0.x / 6.1.x / 7.0.1 差异、兼容性矩阵、升级路径 |
| [docs/redmine-skill-api-inventory.md](docs/redmine-skill-api-inventory.md) | `plugins/redmine/skills/redmine` 脚本的 REST 端点与字段逆向（含已知缺陷） |
| [docs/cache-design.md](docs/cache-design.md) | 持久缓存：表结构、时间线派生规则、刷新/失效/直连策略与实施记录 |
| [docs/markdown-support.md](docs/markdown-support.md) | 工单描述/评论的 Markdown 实测支持矩阵与写作约定（含自动链接边界规则） |
| [docs/contracts/types.ts](docs/contracts/types.ts) | 接口契约：配置、工具定义、17 个错误码、分页信封、确认令牌、Redmine DTO、报告 |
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
