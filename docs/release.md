# 发布流程

| 项 | 内容 |
|:--|:--|
| 工作流 | [`.github/workflows/publish.yml`](../.github/workflows/publish.yml) |
| 触发 | 推送 `v*` tag，或手动 `workflow_dispatch` 指定 tag |
| 鉴权 | **OIDC 可信发布**（`id-token: write`），不需要长期 `NPM_TOKEN` |
| 产物 | 带 [provenance](https://docs.npmjs.com/generating-provenance-statements) 的 npm 包 |
| 已发布 | `@fzdz/redmine-mcp@0.1.1`（2026-12-10，OIDC + provenance） |

---

## 1. 版本规则

1. **不 tag 发版就不改版本号**；
2. 发版前先改 `package.json` / `package-lock.json` 版本并提交；
3. tag 必须是 `v<version>`，与 `package.json` 完全一致（工作流会校验，不一致直接失败）；
4. 不默认打 tag，也不默认触发发布。

---

## 2. 常规发版

```bash
# 1) 改版本（只在这一步改）
npm version 0.1.2 --no-git-tag-version

# 2) 更新 CHANGELOG 对应章节

# 3) 本地门禁
npm run check
npm pack --dry-run

# 4) 提交并推送代码
git add -A && git commit -m "chore(release): 0.1.2"
git push github main
git push origin main

# 5) 打 tag 并推送（触发发布）
git tag -a v0.1.2 -m "redmine-mcp 0.1.2"
git push github v0.1.2
git push origin v0.1.2
```

工作流会依次：校验 tag 与版本 → `npm run check` → build → 查重 → `npm publish --provenance --access public`。
已发布过的版本会被跳过而不是失败，可安全重跑。

### 2.1 手动触发

GitHub → Actions → **Publish npm** → Run workflow，输入 `v0.1.2`。

### 2.2 发布后核对

```bash
npm view @fzdz/redmine-mcp versions dist-tags --registry https://registry.npmjs.org/
npx -y @fzdz/redmine-mcp@0.1.2 --print-tools     # 干净目录冷启动
gh release view v0.1.2
```

registry 可能延迟数分钟才可见；`npm notice Your package is being processed` 属于正常提示。

---

## 3. 一次性前置条件（已完成）

OIDC 可信发布要求包已在 npm 存在，且配置了 Trusted Publisher：

| 字段 | 值 |
|:--|:--|
| Provider | GitHub Actions |
| Owner | `rengy` |
| Repository | `redmine-mcp` |
| Workflow file | `publish.yml` |
| Environment | 留空 |

配置后无需任何 secret；`npm publish --provenance` 会用 OIDC 换取短期凭证。

---

## 4. 发布通道与归属

| 项 | 值 |
|:--|:--|
| npm 包名 | `@fzdz/redmine-mcp`（scope 属团队，与 GitHub owner 不同属有意为之） |
| 代码仓库 | GitHub `rengy/redmine-mcp`（public）+ 内网 GitLab 镜像 |
| 许可证 | MIT，版权人 `rengy` |

---

## 5. 回滚与应急

| 场景 | 处置 |
|:--|:--|
| 发布后发现严重缺陷 | 72 小时内 `npm unpublish @fzdz/redmine-mcp@x.y.z`（超时后不可撤回） |
| 不能撤回 | `npm deprecate @fzdz/redmine-mcp@x.y.z "原因，请升级到 x.y.z"` |
| 需网页鉴权 | unpublish / deprecate 需要 2FA 网页确认，自动化令牌做不了，到 npm 包页面操作 |

> **历史问题**：`0.0.0-stage` 与 `0.1.0` 发布于仓库清洗之前，包内含早期内部环境信息（CHANGELOG 与 dist 注释）。
> 两者均应下线或标记废弃，需在 npm 网页端操作（二者均在 72 小时窗口内）。

---

## 6. release notes 需说明的限制

- Node **24+** 默认可用本地缓存；Node 22 需 `--experimental-sqlite`，否则统计降级为直连（功能不受影响）
- 破坏性工具（删除工单/附件/Wiki、批量改、清理缓存）只在 `full` 模式注册，且需二次确认令牌
- `custom_fields`、`queries` 等管理员接口在非管理员账号下降级为 `supported:false`
- 保存的查询（`redmine_list_queries`）只能列出，无法应用其筛选条件
