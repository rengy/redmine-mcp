# 发布清单（0.1.0）

> 状态：**准备就绪，待确认 5 项后即可发布**。本文件不触发发布。

## 1. 当前事实（2026-12-10 实测）

| 项 | 值 |
|:--|:--|
| 包名 | `@fzdz/redmine-mcp`（`npm view` 返回 404 → **未被占用**） |
| 版本 | `0.1.0`（未打 tag，未 bump） |
| 打包体积 | 121 KB（tgz）/ 458 KB（解包），77 个运行期依赖 |
| bin | `redmine-mcp` → `dist/index.js`（带 shebang，安装后可直接执行） |
| 工具注册 | 默认 `standard` **38 个**；`full` **46 个** |
| 冒烟 | `--print-tools` / `--help` 在干净目录安装后均正常 |
| `npm publish --dry-run` | 通过（仅提示未登录 npm） |

## 2. 自动化门禁（已在 CI / 本地生效）

```bash
npm run check      # lint + typecheck + config.schema 漂移 + 工具参数文档漂移 + 115 例测试
npm pack           # prepack 自动 build
npm publish --dry-run
```

## 3. 待确认（发布前必须拍板）

| # | 事项 | 现状 | 建议 |
|:--|:--|:--|:--|
| 1 | `mcpName` | `io.github.fzdz/redmine-mcp` | 仓库在 `github.com/rengy/redmine-mcp`，按 MCP 注册表约定应改为 **`io.github.demo-user/redmine-mcp`** |
| 2 | `author` 与 LICENSE 版权人 | 都是 `fzdz` | 若仓库归属 demo-user，应改为 `demo-user`（或你的真实姓名） |
| 3 | 版本号 | `0.1.0` | AGENTS 约定「不打 tag 不 bump」，发布前最后一步再定（首个可用版本建议 `0.1.0`） |
| 4 | 是否把 `docs/` 放进包 | 当前不含 | 建议**不含**（README 已覆盖接入），需要查规格可看 GitHub |
| 5 | 发布渠道 | `publishConfig` 指向 npmjs | 若走内部镜像（npmmirror/私有 registry），需改 `publishConfig.registry` 并确认 scope 归属 |

## 4. 发布步骤（确认后执行）

```bash
# 1. 干净构建与门禁
npm ci && npm run check && npm run build

# 2. 登录（或设置 NPM_TOKEN）
npm login --registry https://registry.npmjs.org/
# 或：export NPM_TOKEN=...，在 ~/.npmrc 配置 //registry.npmjs.org/:_authToken=${NPM_TOKEN}

# 3. 再跑一次打包确认内容
npm pack --dry-run

# 4. 发布（带 provenance 更佳，需在 CI 或已配置）
npm publish --access public
# 附带来源证明：npm publish --access public --provenance（需 GitHub Actions OIDC）

# 5. 打 tag（发布成功后再打，且必须先 commit 版本号）
git tag v0.1.0 && git push origin v0.1.0   # 需明确授权
```

## 5. 发布后验证

```bash
# 冷启动（不依赖本地仓库）
npx @fzdz/redmine-mcp@0.1.0 --print-tools

# 只读真机连通
REDMINE_MCP_BASE_URL=... REDMINE_MCP_API_KEY=... npx @fzdz/redmine-mcp@0.1.0 --probe
```

预期：`--print-tools` 输出 38 个工具；`--probe` 返回身份、版本与能力清单。

## 6. 回滚与应急

| 场景 | 处置 |
|:--|:--|
| 发布后发现严重缺陷 | 72 小时内 `npm unpublish @fzdz/redmine-mcp@0.1.0`（超时后不可撤回） |
| 不能撤回 | `npm deprecate @fzdz/redmine-mcp@0.1.0 "原因，请升级到 x.y.z"` |
| 依赖被撤回 | 依赖均为 `^` 范围，需锁定 `package-lock.json` 并重新验证 |

## 7. 已知限制（应在 release notes 里说明）

- Node **24+** 默认可用持久缓存；Node 22 需 `--experimental-sqlite`，否则统计降级为直连（功能不受影响）
- 破坏性工具（删除工单/附件/Wiki、批量改）只在 `full` 模式注册，且需要二次确认令牌
- `custom_fields`、`queries` 等管理员接口在非管理员账号下降级为 `supported:false`
- 保存的查询（`redmine_list_queries`）只能列出，无法应用其筛选条件
