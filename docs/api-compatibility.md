# Redmine 版本判定与接口兼容性分析

> 目标环境：`https://redmine.example.com`（环境变量 `REDMINE_API_URL` / `REDMINE_API_SK`）
> 对比基线：Redmine 6.0.x、6.1.x、7.0.1
> 取证时间：2026-12-09
> 取证手段：实例只读探测 + 三个版本的 `config/routes.rb` 与 `app/views/**.api.rsb` 源码逐字节 diff

---

## 1. 结论

| 项目 | 结论 | 置信度 |
|:--|:--|:--|
| 目标实例产品 | Redmine | 确定 |
| 目标实例版本 | **7.0.x** | 确定 |
| 下限 | **≥ 7.0.1** | 确定（`wiki/index.json` 返回 `project` 字段） |
| 上限 | **< 7.0.4** | 确定（受控写探测：`assigned_to_id:null` 仍被静默忽略，该缺陷 7.0.4 才修复） |
| **确定区间** | **7.0.1 / 7.0.2 / 7.0.3 三者之一** | — |
| 当前登录身份 | `demo-user`（id=7），`admin=false` | 确定 |

**再往下无法收窄到具体补丁号**：Redmine 无 `/api/info`、`/api/version` 这类版本端点（实测 `/api/info` 返回 404），Atom feed 的 `<generator>` 自 5.x 起已不带版本号，`/admin/info` 需要管理员权限（非 admin 访问 `custom_fields.json` 即 403，`/admin/info` 同理）。7.0.1 → 7.0.2 → 7.0.3 之间剩下的差异（`include=children` 私有主题过滤、Webhook 管理页、Wiki 宏 ReDoS、OAuth scope）**在只读接口上与本次工具集无交集**，对实现没有影响。

**若要精确到补丁号**：
1. 管理后台 `管理 → 信息`（`/admin/info`）页面直接给出 `Redmine 7.0.x`；
2. 服务器上 `cd /path/to/redmine && bundle exec rails runner 'puts Redmine::VERSION.to_s'`；
3. 复跑本节的写探测（已做过，见 §2.1 第 7 行），只能区分「是否 7.0.4」。

---

## 2. 判定证据链

### 2.1 决定性证据

| # | 探测 | 观察结果 | 版本含义 |
|:--|:--|:--|:--|
| 1 | `GET /projects/32/wiki/index.json` | `wiki_pages[].project` **存在** | 列表响应带 `project` 由 **7.0.1** 的 #44353 引入 → **≥ 7.0.1** |
| 2 | `GET /projects/32/wiki/<title>.json` | `wiki_page.project` **存在** | 详情带 `project` 由 **7.0.0** 的 #43569 引入 → ≥ 7.0.0 |
| 3 | `/login` 页 importmap 的 Stimulus 控制器清单 | 15 个：`api_key_copy`、`application`、`clipboard`、`custom_field_default_value`、`dropdown`、`gantt/{chart,column,options,subjects}`、`list_autofill`、`quote_reply`、`reports/details`、`repositories/stats`、`selection_indent`、`sticky_issue_header`、`table_paste`、`tablesort` | 与 GitHub `7.0.1/app/javascript/controllers` **逐项完全一致**；6.1.0 只有 5 个（`api_key_copy`/`application`/`list_autofill`/`quote_reply`/`sticky_issue_header`） → **≥ 7.0.0** |
| 4 | `GET /trackers.json` | 同时返回 `default_status` 与 `enabled_standard_fields` | 该两个字段属 6.0 引入的 tracker 改造（`trackers/index.api.rsb` 三个版本内容一致，说明 6.0 起就有）→ ≥ 6.0 |
| 5 | `GET /issues/100005.json?include=allowed_statuses` | 返回 10 条 `allowed_statuses` | `include=allowed_statuses` 自 5.0 起 → ≥ 5.0 |
| 6 | `/assets/jquery-3.7.1-ui-1.13.3-*.js` | 与三版本 `app/assets/javascripts/jquery-3.7.1-ui-1.13.3.js` 同名 | 6.0/6.1/7.0 共用，无区分力 |
| 7 | **受控写探测**：在 `demo`(32) 建自建工单 → `PUT {"assigned_to_id":7}` → `PUT {"assigned_to_id":null}` → 回读 | 204 → **仍为 `张三(id 7)`**；随后 `PUT {"assigned_to_id":""}` → 204 → **已清空** | `null` 被静默忽略是 #33744，**7.0.4 才修复** → **< 7.0.4** |

> 说明：实例主题 `nuark` 不在 Redmine 核心 `app/assets/themes`（核心只有 `alternate`、`classic`），属第三方主题，**不能**用于版本指纹。

### 2.2 不确定性来源

- **7.0.0 vs 7.0.1**：证据 #1 已排除 7.0.0（7.0.0 的列表响应无 `project`）。
- **7.0.4 已排除**：证据 #7 的写探测表明 `assigned_to_id:null` 仍被忽略，而该缺陷在 7.0.4 的 changelog 中列为已修复。
- **7.0.1 vs 7.0.2 vs 7.0.3 无法区分**，剩余差异对本次工具集无影响：
  - 7.0.2（2026-10）：`include=children` 过滤私有子工单主题（需"别人创建的私有子任务"才能观测）、Webhook 管理页（**admin**）、粘贴 XSS；
  - 7.0.3（2026-11）：Wiki 宏 ReDoS、返回 URL 校验、OAuth token scope（**均非正常读写的可观测差异**）。

---

## 3. 三版本在工具所用接口上的差异

### 3.1 路由层：**无差异**（已 diff 验证）

对 `config/routes.rb` 做 6.0.0 → 6.1.0 → 7.0.1 的逐行 diff，与本服务相关的 REST 路由**零变更**。全部增量如下：

| 增量 | 版本 | 与本服务的关系 |
|:--|:--|:--|
| `use_doorkeeper`（OAuth2 provider） | 6.1.0 | 仅认证方式扩展，路由不冲突 |
| `resources :reactions, only: [:create, :destroy]` | 6.1.0 | 不实现 |
| `get "up" => "rails/health#show"` | 6.1.0 | 不影响 |
| `resources :webhooks` | 7.0.1 | 不实现（且需 admin） |
| `delete 'groups/:id/users'` | 7.0.1 | 不实现 |
| `context_menus#issues` 改为 `context_menus/issues#index` | 7.0.1 | 纯内部重构，URL 不变 |
| `attachments/download/:id/:filename` 增加 `:format => 'html'` 约束 | 6.1.0 | 影响下载 URL 的 `.zip` 后缀写法（见 §5.6） |

**结论**：本服务用到的 20 余个端点（issues / projects / users / wiki / attachments / relations / watchers / search / time_entries / enumerations / custom_fields / queries / roles）在 6.0.x、6.1.x、7.0.1 上**全部存在且路径相同**。

### 3.2 响应载荷：仅 3 处差异

对 `app/views/**.api.rsb` 做三版本 diff：

**完全一致（逐字节）的模板**：`issues/show`、`issues/index`、`projects/show`、`projects/index`、`issue_relations/index`、`attachments/show`、`versions/index`、`users/index`、`search/index`、`trackers/index`。

| 模板 | 6.0.0 → 6.1.0 | 6.1.0 → 7.0.1 | 影响 |
|:--|:--|:--|:--|
| `wiki/show.api.rsb` | 无变化 | 新增 `project{id,name}` | 解析时置 optional |
| `wiki/index.api.rsb` | 无变化 | 新增 `project{id,name}` | 解析时置 optional |
| `custom_fields/index.api.rsb` | 新增 `editable` | 新增 `is_for_all`、`default_value_mode`（date 类）、`projects[]`、可见角色（按类） | 需 admin，做 optional + 403 降级 |

> 所有 `issues` 相关载荷（含 `include` 的 journals/children/relations/attachments/watchers/allowed_statuses）在三个版本间**完全相同**，这是本服务可以"一套 DTO 打三个版本"的根本依据。

### 3.3 行为差异：4 处（必须写进代码）

| # | 行为 | 6.0.x | 6.1.x | 7.0.1 | 处理 |
|:--|:--|:--|:--|:--|:--|
| B1 | `PUT /issues/:id.json` 用 **JSON `null`** 清空 `assigned_to_id` | 静默忽略，仍返回 204 | 同 | 同（7.0.4 才修） | **禁止发 `null`**，统一发 `""` |
| B2 | 用 **`""`** 清空 `assigned_to_id` | 生效 | 生效 | 生效 | 唯一可靠方式 |
| B3 | API key 校验失败时是否带 `WWW-Authenticate: Basic` | 无 | 无 | 7.0.0 有（#44165），**7.0.1 修** | 401 一律直接报 `AUTH_FAILED`，不重试、不弹 Basic |
| B4 | `include=children` 是否过滤私有子工单 | 不过滤 | 不过滤 | 7.0.2 起过滤 | 无需处理（服务端行为） |

B1/B2 的实证（redmine.org #33744 复现表，在 7.0.2 实测）：

| 请求体 | 结果 |
|:--|:--|
| XML 空值 / `nil` | 仍指派，静默 |
| JSON `{"assigned_to_id": ""}` | **解绑成功** |
| JSON `{"assigned_to_id": null}` | **仍指派**，返回 204（客户端无法察觉失败） |

同一规律适用于所有可空字段：`category_id`、`fixed_version_id`、`parent_issue_id`、`start_date`、`due_date`、`estimated_hours`。

> **本实例已复现（2026-12-09）**：`PUT /issues/100001.json {"assigned_to_id":7}` → 204，回读为「张三(7)」；`{"assigned_to_id":null}` → 204，回读**仍为「张三(7)」**；`{"assigned_to_id":""}` → 204，回读为 `null`。
> 因此「统一发空串」不只是文档建议，而是本环境的**唯一正确写法**。
> 附带结论：当前角色在 `demo` 项目**没有 `delete_issues` 权限**（`DELETE /issues/100001.json` 返回 403），探测工单已改为「已拒绝」关闭收尾 —— 这也说明 `redmine_delete_issue` 必须放在 `full` 模式并配确认令牌，且要对 403 给出明确 hint。

### 3.4 认证差异

| 认证方式 | 6.0.x | 6.1.x | 7.0.1 | 本服务 |
|:--|:--|:--|:--|:--|
| `X-Redmine-API-Key` 头 | ✓ | ✓ | ✓ | **默认**（实测 200） |
| `?key=` 查询参数 | ✓ | ✓ | ✓ | 备用（实测 200，用于无法设头的场景） |
| HTTP Basic（用户名/密码） | ✓ | ✓ | ✓ | 不实现（密码不可控） |
| OAuth2 Bearer（`/oauth/*`） | ✗ | ✓ | ✓ | 预留，第一阶段不实现 |
| `X-Redmine-Switch-User` | ✓ | ✓ | ✓ | **不实现**：非 admin 会被**静默忽略**（实测带 `admin` 仍返回自己），静默失败比报错更危险 |

### 3.5 明确不在实现范围的版本特性

| 特性 | 起始版本 | 决策 |
|:--|:--|:--|
| `include=reactions`（工单/评论的表情） | 7.1.0 | 不实现（当前实例 7.0.x 尚无） |
| `POST/DELETE /reactions.json` | 6.1.0 | 不实现 |
| Webhooks（`/webhooks`） | 7.0.0 | 不实现（需 admin + 用户级注册，语义复杂） |
| OAuth2 provider | 6.1.0 | 预留配置位，不实现 |
| Sudo mode 默认开启 | 7.0.0 | 不影响 API key 调用 |

### 3.6 实例特有的两个陷阱（并非版本差异，但同样影响实现）

以下行为在 6.0/6.1/7.0 上一致（均为 Redmine 既有行为），只是在 `redmine.example.com` 上被实测放大，**必须写进实现约束**：

**T1 · 自定义过滤器数组恒定 500**

Redmine 的 `f[] / op[] / v[]` 是 Web 表单与 plugin 使用的过滤器协议，**不是官方 REST 参数**。在实例上实测全部返回 500：

| 请求 | 结果 |
|:--|:--|
| `/issues.json?f[]=status_id&op[]=o` | **500** |
| `/issues.json?f[]=status_id&op[]=o&v[]=` | **500** |
| `/issues.json?f[]=project_id&op[]==&v[]=32` | **500** |
| `/issues.json?f[]=tracker_id&op[]==&v[]=15` | **500** |

→ 本服务**只使用具名参数**（`project_id`/`status_id`/`tracker_id`/`assigned_to_id`/`subject=~kw`/`created_on`/`updated_on`/`sort` 等），并在工具文档中禁止模型自行拼装 `f[]`。

**T2 · 保存的查询无法应用，`id=` 参数被忽略**

| 请求 | 结果 | 结论 |
|:--|:--|:--|
| `/issues.json?query_id=874` | 404（空体） | 不可用 |
| `/issues.json?query_id=874&project_id=620` | 200，`total_count=0` | 语义不可靠 |
| `/queries.json` | 200，137 条（含 `id/name/is_public/project_id`） | 仅可列出 |
| `/issues.json?id=100005&limit=2` | 200，`total_count=2959`，返回无关工单 | 参数被忽略 |
| `/issues.json?issue_id=100005,100004` | 200，`total_count=2` | **正确的批量方式** |

→ 保存的查询只做"列出"（`redmine_list_queries`，放在 `admin` 工具集），不提供 `query_id` 参数；批量取工单只用 `issue_id`。

---

## 4. 本服务用到的接口全量清单（含实测状态）

| # | 方法 | 路径 | 用途 | 三版本 | 实例实测 |
|:--|:--|:--|:--|:--:|:--|
| 1 | GET | `/users/current.json` | 当前用户 | ✓ | 200 |
| 2 | GET | `/users.json` | 用户列表 | ✓ | 200（非 admin 字段受限） |
| 3 | GET | `/users/:id.json` | 用户详情 | ✓ | 未测（同族） |
| 4 | GET | `/projects.json` | 项目列表 | ✓ | 200，**默认 limit=25**，总数 178 |
| 5 | GET | `/projects/:id.json` | 项目详情 | ✓ | 200 |
| 6 | GET | `/projects/:id/versions.json` | 版本列表 | ✓ | 200，`demo` 有 **412** 个版本，**不支持 status 过滤** |
| 7 | GET | `/projects/:id/issue_categories.json` | 类别 | ✓ | 200 |
| 8 | GET | `/projects/:id/memberships.json` | 成员 | ✓ | 200 |
| 9 | GET | `/projects/:id/wiki/index.json` | Wiki 页面列表 | ✓ | 200，`demo` 有 **2267** 页（含 `project` 字段） |
| 10 | GET/PUT/DELETE | `/projects/:id/wiki/:title.json` | Wiki 页面 | ✓ | GET 200 |
| 11 | GET | `/trackers.json` | 工单类型 | ✓ | 200，23 个，均带 `default_status` |
| 12 | GET | `/issue_statuses.json` | 状态 | ✓ | 200，13 个（`待测试`=12，`已完成`=5 且 `is_closed=true`） |
| 13 | GET | `/enumerations/issue_priorities.json` | 优先级 | ✓ | 200 |
| 14 | GET | `/issues.json` | 工单列表 | ✓ | 200，可见 2959 条 |
| 15 | GET | `/issues/:id.json` | 工单详情 | ✓ | 200 |
| 16 | POST | `/issues.json` | 创建 | ✓ | 422 错误体已实测 |
| 17 | PUT/PATCH | `/issues/:id.json` | 更新 | ✓ | PATCH 实测 204 |
| 18 | DELETE | `/issues/:id.json` | 删除 | ✓ | 未测（写） |
| 19 | GET | `/issues/:id/relations.json` | 关联列表 | ✓ | 200 |
| 20 | POST | `/issues/:id/relations.json` | 建关联 | ✓ | 未测（写） |
| 21 | GET/DELETE | `/relations/:id.json` | 关联详情/删除 | ✓ | GET 200 |
| 22 | POST | `/issues/:id/watchers` | 加关注 | ✓ | 未测（写） |
| 23 | DELETE | `/issues/:id/watchers/:user_id` | 移除关注 | ✓ | 未测（写） |
| 24 | PUT | `/journals/:id.json` | 编辑备注 | ✓ | 未测（写） |
| 25 | POST | `/uploads.json` | 上传 | ✓ | **201**（必须 `application/octet-stream` 原始体） |
| 26 | GET | `/attachments/:id.json` | 附件元数据 | ✓ | 200 |
| 27 | GET | `/attachments/download/:id` | 下载 | ✓ | 200，52 MB 成功 |
| 28 | DELETE | `/attachments/:id.json` | 删除附件 | ✓ | 未测（写） |
| 29 | GET | `/search.json` | 全站搜索 | ✓ | 200 |
| 30 | GET | `/time_entries.json` | 工时列表 | ✓ | 200 |
| 31 | POST | `/time_entries.json` | 记工时 | ✓ | 未测（写） |
| 32 | GET | `/custom_fields.json` | 自定义字段 | ✓ | **403**（admin only） |
| 33 | GET | `/queries.json` | 保存的查询 | ✓ | 200，137 条 |
| 34 | GET | `/roles.json` | 角色 | ✓ | 200 |

**不存在的端点（易误用）**：

| 路径 | 实测 | 正确写法 |
|:--|:--|:--|
| `/versions.json?project_id=` | 404 | `/projects/:id/versions.json` |
| `/issue_categories.json?project_id=` | 404 | `/projects/:id/issue_categories.json` |
| `/memberships.json` | 404 | `/projects/:id/memberships.json` |
| `/issues/:id/watchers.json`（GET） | 404 | `GET /issues/:id.json?include=watchers` |
| `/issue_relations/:id.json` | 404 | `/relations/:id.json`（shallow 路由） |
| `/api/info` | 404 | 无版本端点 |
| `/users/me.json` | 404 | `/users/current.json` |
| `/documents.json`、`/files.json` | 404 | `/projects/:id/documents.json`（本实例 403） |

---

## 5. 兼容性矩阵（按能力，本服务逐条实现）

图例：✓ 支持 ｜ ✗ 不支持 ｜ △ 有条件 ｜ **—** 不涉及

| # | 能力 | 6.0.x | 6.1.x | 7.0.1 | 依据 | 本服务处理 |
|:--|:--|:--:|:--:|:--:|:--|:--|
| 1 | 工单列表/详情字段 | ✓ | ✓ | ✓ | `issues/{index,show}.api.rsb` 三版本逐字节一致 | 单一 DTO，无分支 |
| 2 | 标准筛选参数（project/tracker/status/priority/assigned_to/category/fixed_version/created_on/updated_on/subject/sort） | ✓ | ✓ | ✓ | Query 层多年稳定，实例实测 | 直接透传 |
| 3 | `status_id=*` 通配 | ✓ | ✓ | ✓ | 实测 200 | 默认 `*` 显式化 |
| 4 | `issue_id=a,b,c` 批量过滤 | ✓ | ✓ | ✓ | 实测 `total=2` | 批量取详情（每批 ≤100） |
| 5 | `subject=~关键词`（模糊） | ✓ | ✓ | ✓ | 实测 `total=3` | `keyword` 参数 |
| 6 | index 的 `include` | 仅 attachments/relations | 同 | 同 | 实测 journals/children/allowed_statuses/watchers **被忽略**；`issues/index.api.rsb` 一致 | 批量详情退化为逐条 GET |
| 7 | show 的 `include`（journals/children/relations/attachments/watchers/allowed_statuses/changesets） | ✓ | ✓ | ✓ | `issues/show.api.rsb` 一致；`include=watchers` 实测返回 `[]` | 全支持 |
| 8 | `include=reactions` | ✗ | ✗ | ✗（7.1+） | 官方 REST 文档 "Since 7.1.0" | 不实现 |
| 9 | 创建工单（含 `uploads[]`、`watcher_user_ids`） | ✓ | ✓ | ✓ | `issue.rb` safe_attributes；`issues_controller.rb:157` | 支持 + `dry_run` |
| 10 | 更新工单（字段 + `status_id` + `notes` + `private_notes` + `lock_version`） | ✓ | ✓ | ✓ | `issue.rb:507-546` | 支持 |
| 11 | `watcher_user_ids` 仅创建时有效 | ✓ | ✓ | ✓ | `safe_attributes 'watcher_user_ids', if: new_record?` | 创建用该字段，更新走 `/watchers` |
| 12 | 乐观锁 `lock_version` | ✓ | ✓ | ✓ | safe_attributes 含 `lock_version`；冲突 409 | 可选透传，409 → `CONFLICT` |
| 13 | 空串清空可空字段 | ✓ | ✓ | ✓ | #33744 复现表 | 统一 `null`/`""` → `""` |
| 14 | `null` 清空可空字段 | ✗ | ✗ | ✗（≤7.0.3） | #33744 于 7.0.4 修复 | **禁止发送 `null`** |
| 15 | 删除工单 | ✓ | ✓ | ✓ | `resources :issues` | `full` 模式 + 确认令牌 |
| 16 | 编辑备注 `PUT /journals/:id.json` | ✓ | ✓ | ✓ | routes `journals only [:edit,:update]`；REST 文档 "Journals 5.0" | 可选实现（`full`） |
| 17 | 关联工单 CRUD | ✓ | ✓ | ✓ | `resources :relations, shallow: true` | 全支持 |
| 18 | 关注者增删 | ✓ | ✓ | ✓ | `routes.rb:139-141` | 支持 |
| 19 | 关注者列表 | △（仅 show include） | △ | △ | 无独立 GET 端点（实测 404） | 走 `include=watchers` |
| 20 | 附件元数据 / 下载 | ✓ | ✓ | ✓ | `attachments/show.api.rsb` 一致 | 支持 |
| 21 | 附件上传 | ✓ | ✓ | ✓ | `attachments_controller#upload` 强制 `application/octet-stream` | 支持（见 §5.6） |
| 22 | 附件删除 | ✓ | ✓ | ✓ | `resources :attachments` | `full` 模式 |
| 23 | Wiki 列表 / 读 / 写 / 删 | ✓ | ✓ | ✓ | `wikis_controller` + 视图 | 支持 |
| 24 | Wiki `project` 字段 | ✗ | ✗ | ✓（7.0.0 详情 / 7.0.1 列表） | `wiki/*.api.rsb` diff | DTO 置 optional，缺失不影响 |
| 25 | 项目列表/详情 + include | ✓ | ✓ | ✓ | `projects/show.api.rsb` 一致 | 支持 |
| 26 | 版本列表 | ✓ | ✓ | ✓ | `versions/index.api.rsb` 一致；**无 status 过滤参数** | 本地按 status/关键字过滤（同技能语义） |
| 27 | 类别 / 成员 | ✓ | ✓ | ✓ | 路由为嵌套 | 支持 |
| 28 | 用户列表/详情 | ✓ | ✓ | ✓ | `users/index.api.rsb` 一致 | 支持；非 admin 字段受限需容错 |
| 29 | 自定义字段 | ✓ | ✓ | ✓（admin） | 实例 403；7.0 载荷有增量 | 403 → `supported:false`，不阻塞 |
| 30 | 类型 / 状态 / 优先级枚举 | ✓ | ✓ | ✓ | `trackers/index.api.rsb` 一致（含 `default_status`） | 支持 |
| 31 | 全站搜索 | ✓ | ✓ | ✓ | `search/index.api.rsb` 一致 | 支持 |
| 32 | 工时读写 | ✓ | ✓ | ✓ | `timelog` 控制器 | 支持 |
| 33 | 保存的查询 | 仅列表 | 仅列表 | 仅列表 | `queries.json` 实测 137 条；`?query_id=` 实测 404 / 结果恒 0 | **只列不应用**，见 §3.6 T2 |
| 33b | 自定义过滤器 `f[]/op[]/v[]` | ✗ | ✗ | ✗ | 实例实测恒 500 | 禁止使用，见 §3.6 T1 |
| 34 | 分页上限 | 100 | 100 | 100 | 实测 `limit=500` → `limit:100, count:100` | `limit>100` 自动分片 |
| 35 | 错误响应体 | 401/403/404 空体；422 `{"errors":[...]}` | 同 | 同 | 实测 | 按状态码映射，不解析空体 |
| 36 | Basic 认证挑战 | 无 | 无 | 7.0.0 有 / 7.0.1 修 | #44165 | 不重试 401 |

### 5.6 附件上传的精确约定（三版本一致）

源码 `app/controllers/attachments_controller.rb#upload`：

```ruby
unless request.media_type == 'application/octet-stream'
  head :not_acceptable
  return
end
@attachment.filename = params[:filename].presence || Redmine::Utils.random_hex(16)
@attachment.content_type = params[:content_type].presence
```

实测行为对照：

| 请求方式 | 结果 |
|:--|:--|
| `POST /uploads.json` + `multipart/form-data` | **406**（不是格式协商问题，是 content-type 校验） |
| `POST /uploads` + `multipart/form-data` | **422** |
| `POST /uploads.json` + `Content-Type: application/octet-stream` + 原始体 + `?filename=x.bin` | **201** `{"upload":{"id":1289020,"token":"1289020.0ac8..."}}` |

→ 上传必须先取 token，再把 `{token, filename, content_type, description}` 放进 `issue[uploads][]` / `wiki_page[uploads][]`。

### 5.7 下载的精确约定

- `GET /attachments/download/:id` **可用**（带 API key 头），52 MB zip 实测 200；
- `GET /attachments/download/:id/:filename` 也可用，但 6.1.0 起该路由加了 `:format => 'html'` 约束，**文件名里的 `.` 不会被当作格式后缀切走**，因此推荐统一用**不带文件名**的短形式；
- 未认证访问返回 `302 → /login?back_url=...`（不是 401），客户端必须把 `302` 也当作认证失败处理；
- `content_url` 字段是**绝对 URL**（`https://redmine.example.com/attachments/download/...`），但 MCP 端应统一用 `baseUrl + /attachments/download/:id` 自行拼接，避免实例域名与实际 API 域不一致。

---

## 6. 对本服务的兼容策略（落到实现）

### 6.1 版本自适应探测（`redmine_probe_connection`）

启发式，返回 `version_guess` + `evidence[]`，不做硬判断：

| 探测项 | 命中含义 |
|:--|:--|
| `GET /wiki/index.json` 返回项含 `project` | ≥ 7.0.1 |
| `GET /wiki/:title.json` 含 `project` | ≥ 7.0.0 |
| `GET /trackers.json` 含 `default_status` | ≥ 6.0.0 |
| `GET /custom_fields.json` 200 且含 `projects[]` | ≥ 7.0.0（且是 admin） |
| `GET /custom_fields.json` 200 且含 `editable` | ≥ 6.1.0 |
| `GET /issues/:id.json?include=allowed_statuses` 含 `allowed_statuses` | ≥ 5.0 |

同时输出 `capabilities`：`{ clear_assignee_via_null: false, wiki_page_project: true, oauth2: false, webhooks: true, reactions: false }`，供模型决定用哪种写法。

### 6.2 空值清空

- 工具入参允许 `null` / `""` / 显式 `clear: true`；
- `client` 层在序列化时把三者统一转成 `""`；
- 对 `assigned_to_id`、`category_id`、`fixed_version_id`、`parent_issue_id`、`start_date`、`due_date`、`estimated_hours` 全部套用；
- 更新后**回读校验**（`GET /issues/:id.json`）只在 `verify: true` 时执行，默认不额外发请求。

### 6.3 分页与批量

- 服务端 `limit` 硬上限 **100**（实测），请求 >100 会被静默钳制 —— 客户端必须自己分片，不能依赖服务端报错；
- `list_issues` 的 `limit` 语义是"本次返回条数"，>100 时内部循环 offset 拉取并合并（`requests` 字段记录实际请求次数）；
- `get_issues(ids)` 用 `issue_id=a,b,c` 每批 100 拉摘要；若请求了 index 不支持的 `include`，退化为逐条 `GET /issues/:id.json` + `mapLimit(concurrency)`（默认 4，最大 8）；
- `/projects.json` **默认只返回 25 条**（技能里"只查首页"的坑），本服务默认 `limit=100` 并显式返回 `total_count`。

### 6.4 版本相关的"不做"

- 不发送 `null`（B1）；
- 不依赖 `assigned_to` 的 `null` 语义做幂等；
- 不实现 OAuth2 / Webhooks / Reactions / `X-Redmine-Switch-User`；
- 不假设 `wiki_page.project` 存在；
- 不假设 `custom_fields` 可读（403 时降级）。

---

## 7. 升级路径建议

| 场景 | 建议 |
|:--|:--|
| 实例停留在 7.0.1 | 一切可用；清空指派人必须用 `""` |
| 实例升到 7.0.4 | `null` 生效，但服务端仍统一发 `""`，无需改动 |
| 未来升到 7.1.x | 可评估 `include=reactions`；`wiki` 载荷继续向后兼容 |
| 需要降级兼容 6.0/6.1 客户 | 只需容忍 `wiki.project` 缺失与 `custom_fields` 载荷更少；路由与 issues 载荷无差异 |
| 需要支持 OAuth2 客户 | 6.1+ 才可用；作为独立认证模式接入，不改工具层 |
