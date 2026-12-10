# 环境变量与配置契约

> 优先级：**CLI 参数 > 环境变量 > 配置文件 > 内置默认值**（逐层 `setIf` 覆盖，不做深合并）。
> 配置文件查找：`--config` / `REDMINE_MCP_CONFIG` → `./redmine-mcp.config.json` → `~/.config/redmine-mcp/config.json`。
> 显式指定的路径不存在 → 直接报错退出（`exit 2`）；隐式路径不存在 → 视为 `{}`。

---

## 1. 兼容本机已有变量（重要）

本机（以及现有 `redmine` 技能）已经在用两个变量，服务**必须优先兼容**，避免二次配置：

| 兼容变量 | 映射到 | 说明 |
|:--|:--|:--|
| `REDMINE_API_URL` | `redmine.baseUrl` | 仅当 `REDMINE_MCP_BASE_URL` 未设置时生效 |
| `REDMINE_API_SK` | `redmine.apiKey` | 仅当 `REDMINE_MCP_API_KEY` 与 `_API_KEY_FILE` 都未设置时生效 |

---

## 2. 变量清单

### 2.1 通用

| 变量 | 类型 | 默认 | 配置键 | 说明 |
|:--|:--|:--|:--|:--|
| `REDMINE_MCP_CONFIG` | path | — | — | 配置文件路径（等价 `--config`） |
| `REDMINE_MCP_TRANSPORT` | `stdio`\|`http` | `stdio` | `transport` | 传输方式 |
| `REDMINE_MCP_TIMEZONE` | string | `Asia/Shanghai` | `timezone` | IANA 时区；非法值 → 配置错误 |
| `REDMINE_MCP_LOG_LEVEL` | `trace`\|`debug`\|`info`\|`warn`\|`error`\|`silent` | `info` | `log.level` | |
| `REDMINE_MCP_LOG_FORMAT` | `pretty`\|`json` | `pretty` | `log.format` | |

### 2.2 Redmine 连接

| 变量 | 类型 | 默认 | 配置键 | 说明 |
|:--|:--|:--|:--|:--|
| `REDMINE_MCP_BASE_URL` | url | ← `REDMINE_API_URL` | `redmine.baseUrl` | 必须 `http(s)://`，不带 `/api` 前缀 |
| `REDMINE_MCP_API_KEY` | string | ← `REDMINE_API_SK` | `redmine.apiKey` | 推荐来源 |
| `REDMINE_MCP_API_KEY_FILE` | path | — | `redmine.apiKeyFile` | 与上者互斥，优先于 `apiKey` |
| `REDMINE_MCP_VERIFY_TLS` | bool | `true` | `redmine.verifyTls` | |
| `REDMINE_MCP_CA_FILE` | path | — | `redmine.caFile` | 自签证书 |
| `REDMINE_MCP_PROXY` | url | — | `redmine.proxy` | |
| `REDMINE_MCP_NO_PROXY` | csv | — | `redmine.noProxy` | 支持 `.suffix` / `*.suffix` |
| `REDMINE_MCP_TIMEOUT_MS` | int | `30000` | `redmine.timeoutMs` | 1000–300000 |
| `REDMINE_MCP_CONCURRENCY` | int | `4` | `redmine.concurrency` | 1–8 |

### 2.3 工具暴露

| 变量 | 类型 | 默认 | 配置键 | 说明 |
|:--|:--|:--|:--|:--|
| `REDMINE_MCP_MODE` | `read-only`\|`standard`\|`full` | `standard` | `tools.mode` | 决定注册 30 / 40 / 46 个工具 |
| `REDMINE_MCP_TOOLSETS` | csv | 除 `admin` 外的 9 个 | `tools.toolsets` | 逗号分隔；非法值 → 配置错误 |

### 2.4 HTTP 传输

| 变量 | 类型 | 默认 | 配置键 | 说明 |
|:--|:--|:--|:--|:--|
| `REDMINE_MCP_HTTP_HOST` | string | `127.0.0.1` | `http.host` | 容器内需显式 `0.0.0.0` |
| `REDMINE_MCP_HTTP_PORT` | int | `8972` | `http.port` | |
| `REDMINE_MCP_HTTP_PATH` | string | `/mcp` | `http.path` | 必须以 `/` 开头 |
| `REDMINE_MCP_HTTP_AUTH_TOKEN` | string | — | `http.authToken` | 为空则不鉴权 |
| `REDMINE_MCP_HTTP_ALLOWED_HOSTS` | csv | — | `http.allowedHosts` | |
| `REDMINE_MCP_HTTP_CORS_ORIGINS` | csv | — | `http.corsOrigins` | 白名单回显，不写 `*` |
| `REDMINE_MCP_HTTP_TRUST_PROXY` | bool | `false` | `http.trustProxy` | |

### 2.5 策略与安全

| 变量 | 类型 | 默认 | 配置键 | 说明 |
|:--|:--|:--|:--|:--|
| `REDMINE_MCP_ALLOWED_PROJECTS` | csv | 空（允许全部） | `policy.allowedProjects` | 非空时写操作只作用于这些项目 |
| `REDMINE_MCP_REQUIRE_CONFIRM` | csv | `delete,bulk,wiki_delete` | `policy.requireConfirm` | 取值：`delete` / `bulk` / `wiki_delete` / `wiki_overwrite` |
| `REDMINE_MCP_CONFIRM_SECRET` | string | 进程随机 | `policy.confirmSecret` | 多副本必须显式配同一值，否则令牌跨实例失效 |
| `REDMINE_MCP_CONFIRM_TTL_SECONDS` | int | `120` | `policy.confirmTtlSeconds` | 30–600 |
| `REDMINE_MCP_ALLOWED_UPLOAD_DIRS` | csv(path) | 空（禁用上传） | `policy.allowedUploadDirs` | |
| `REDMINE_MCP_ALLOWED_DOWNLOAD_DIRS` | csv(path) | `/tmp/redmine-mcp-downloads` | `policy.allowedDownloadDirs` | |
| `REDMINE_MCP_MAX_UPLOAD_BYTES` | int | `52428800` | `policy.maxUploadBytes` | 50MB |
| `REDMINE_MCP_MAX_DOWNLOAD_BYTES` | int | `104857600` | `policy.maxDownloadBytes` | 100MB |

### 2.6 缓存与报告

| 变量 | 类型 | 默认 | 配置键 | 说明 |
|:--|:--|:--|:--|:--|
| `REDMINE_MCP_CACHE_ENABLED` | bool | `true` | `cache.enabled` | 关闭后不读写本地缓存，统计降级为直连 |
| `REDMINE_MCP_CACHE_DRIVER` | enum | `sqlite` | `cache.driver` | `sqlite` / `memory` / `off` |
| `REDMINE_MCP_CACHE_PATH` | path | `~/.cache/redmine-mcp` | `cache.path` | 缓存目录，库文件按站点自动命名 |
| `REDMINE_MCP_CACHE_TTL_SECONDS` | int | `300` | `cache.metadataTtlSeconds` | 只影响内存中的元数据（trackers/statuses/priorities） |
| `REDMINE_MCP_CACHE_MAX_ENTRIES` | int | `200` | `cache.maxEntries` | 元数据 LRU 容量 |
| `REDMINE_MCP_CACHE_OPEN_TTL` | int | `30` | `cache.openIssueTtlSeconds` | 未关闭工单的缓存新鲜度（秒） |
| `REDMINE_MCP_CACHE_SYNC_WINDOW_DAYS` | int | `90` | `cache.syncWindowDays` | 默认同步窗口 |
| `REDMINE_MCP_CACHE_PRUNE_DAYS` | int | `180` | `cache.pruneAfterDays` | 清理时保留的已关闭工单天数 |
| `REDMINE_MCP_REPORTS_OUTPUT_DIR` | path | `./tmp` | `reports.outputDir` | HTML 报告落盘目录 |

> 布尔值解析接受 `1/0`、`true/false`、`yes/no`、`on/off`（大小写不敏感）；非法值不会静默忽略，而是计入 `problems` 并 `exit 2`。

> 路径类变量（`*_PATH`、`*_DIRS`、`*_FILE`、`*_OUTPUT_DIR`）支持 `~` 前缀：`~/x`（POSIX）与 `~\x`（Windows）
> 都会展开到用户主目录；`~user` 形式与 `$HOME`/`%VAR%` 变量展开**不支持**，原样当字面路径。
> 相对路径按进程工作目录解析，Windows 下写在 JSON 配置里需转义反斜杠（`"C:\\data"`）。

---

## 3. CLI 参数（覆盖环境变量）

| 参数 | 等价配置 | 说明 |
|:--|:--|:--|
| `--config <path>` | — | 指定配置文件 |
| `--transport <stdio\|http>` | `transport` | |
| `--http-host` / `--http-port` / `--http-path` | `http.*` | |
| `--mode <read-only\|standard\|full>` | `tools.mode` | |
| `--toolsets <a,b>` | `tools.toolsets` | |
| `--no-cache` | `cache.metadataTtlSeconds=0` | 本次运行禁用元数据缓存 |
| `--dry-run` | — | 打印脱敏后的有效配置、`problems`、`sources` 后退出（不联网） |
| `--print-tools` | — | 打印工具清单 JSON（不需要网络、不需要凭据） |
| `--probe` | — | 联网探测并打印 `probe_connection` 的结果后退出 |
| `--version` / `--help` | — | |

---

## 4. 典型接入片段

**stdio（本地）**

```json
{
  "mcpServers": {
    "redmine": {
      "command": "npx",
      "args": ["-y", "@fzdz/redmine-mcp"],
      "env": {
        "REDMINE_MCP_BASE_URL": "https://redmine.example.com",
        "REDMINE_MCP_API_KEY": "<api-key>",
        "REDMINE_MCP_TIMEZONE": "Asia/Shanghai"
      }
    }
  }
}
```

**streamable-http**

```bash
REDMINE_MCP_BASE_URL=https://redmine.example.com \
REDMINE_MCP_API_KEY=xxx \
REDMINE_MCP_HTTP_AUTH_TOKEN=$(openssl rand -hex 24) \
redmine-mcp --transport http --http-port 8972
# 端点：http://127.0.0.1:8972/mcp   健康检查：http://127.0.0.1:8972/healthz
```
