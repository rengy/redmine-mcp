# 工具参数速查（由代码生成，勿手改）

> 生成命令：`npm run spec:generate`；校验：`npm run spec:check`（CI 会跑）。
> 语义说明见 [`tool-spec.md`](tool-spec.md)，这里只保证**参数名、类型、必填、默认值、说明**与实现一致。

共 **46** 个工具。


## discovery

### `redmine_get_service_info` — 服务信息

`discovery` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=false

无参数。

### `redmine_probe_connection` — 探测连接与版本

`discovery` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 否 |  | 用于 wiki 指纹探测的项目 id 或 identifier；缺省自动取第一个可见项目 |
| `deep` | boolean | 否 | `false` | true 时额外探测 wiki 与 custom_fields，多 2~4 个请求 |

### `redmine_get_current_user` — 当前用户

`discovery` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `include_api_key` | boolean | 否 | `false` | true 时返回脱敏后的 API Key 指纹（仅排障用） |


## metadata

### `redmine_list_trackers` — 工单类型列表

`metadata` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `name_like` | string | 否 |  | 按名称模糊过滤（本地匹配，不区分大小写） |

### `redmine_list_statuses` — 状态列表

`metadata` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `include_closed` | boolean | 否 | `true` | 是否包含已关闭状态 |

### `redmine_list_priorities` — 优先级列表

`metadata` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `active_only` | boolean | 否 | `true` | 只返回启用的优先级 |

### `redmine_list_users` — 用户列表

`metadata` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `name` | string | 否 |  | 按姓名或登录名模糊搜索 |
| `group_id` | integer | 否 |  | 限定某个用户组 |
| `status` | integer | 否 |  | 1=激活 2=注册未激活 3=锁定 |
| `limit` | integer | 否 | `25` | 每页条数，上限 100 |
| `offset` | integer | 否 |  | 起始偏移 |
| `page` | integer | 否 |  | 页码，与 offset 二选一 |

### `redmine_get_user` — 用户详情

`metadata` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 否 |  | 用户 id |
| `login` | string | 否 |  | 登录名，或姓名（模糊匹配后精确对比登录名） |

### `redmine_list_user_field_options` — 用户字段可选值

`metadata` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `field` | string | 否 |  | 自定义字段名，缺省用配置里的岗位类别字段（默认「岗位类别」） |


## projects

### `redmine_list_projects` — 项目列表

`projects` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `identifier` | string | 否 |  | 项目 identifier，精确匹配；给了它就不再翻页 |
| `name_like` | string | 否 |  | 按名称/identifier 模糊过滤（本地匹配，会先扫描最多 500 个项目） |
| `status` | integer | 否 |  | 1=在用 5=已关闭 9=已归档 |
| `limit` | integer | 否 | `100` | 每页条数，上限 100 |
| `offset` | integer | 否 |  | 起始偏移 |
| `page` | integer | 否 |  | 页码，与 offset 二选一 |

### `redmine_get_project` — 项目详情

`projects` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `include` | array<`trackers` \\| `issue_categories` \\| `issue_custom_fields` \\| `enabled_modules` \\| `time_entry_activities`> | 否 | `[]` | 附加数据：trackers（含默认状态）、issue_categories、issue_custom_fields、enabled_modules |

### `redmine_list_project_versions` — 项目版本列表

`projects` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `status` | `all` \\| `open` \\| `closed` \\| `locked` | 否 | `"all"` | 版本状态筛选 |
| `keyword` | string \\| array<string> | 否 |  | 按名称/描述模糊过滤，支持逗号分隔或多个关键词（任一命中即保留） |
| `limit` | integer | 否 | `100` | 每页条数 |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |

### `redmine_list_issue_categories` — 工单类别列表

`projects` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `name_like` | string | 否 |  | 按类别名模糊过滤 |

### `redmine_list_project_members` — 项目成员

`projects` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `role_id` | integer | 否 |  | 只看某个角色（本地过滤） |
| `limit` | integer | 否 | `100` |  |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |

### `redmine_get_project_context` — 项目上下文（建单前取数）

`projects` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `include_versions` | boolean | 否 | `false` | 是否附带版本列表（项目版本可能很多） |
| `include_members` | boolean | 否 | `true` | 是否附带成员与角色 |


## issues

### `redmine_list_issues` — 工单列表

`issues` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 否 |  | 项目 id 或 identifier |
| `subproject` | string \\| array<string> | 否 |  | 子项目 id，可用逗号分隔 |
| `status` | string \\| array<string> | 否 |  | 状态：open / closed / * / 状态 id（多个用逗号）；不传时 Redmine 默认只返回未关闭 |
| `assigned_to` | string \\| array<string> | 否 |  | 指派人 id 或 me（多个用逗号） |
| `tracker` | string \\| array<string> | 否 |  | 工单类型 id |
| `category` | string \\| array<string> | 否 |  | 类别 id |
| `priority` | string \\| array<string> | 否 |  | 优先级 id |
| `fixed_version` | string \\| array<string> | 否 |  | 目标版本 id |
| `author` | string \\| array<string> | 否 |  | 作者 id 或 me |
| `created_on` | string | 否 |  | 创建时间：>=2026-01-01 / <=2026-12-31 / ><2026-01-01\|2026-06-30 |
| `updated_on` | string | 否 |  | 更新时间，语法同上 |
| `keyword` | string | 否 |  | 标题关键词，模糊匹配 |
| `sort` | string | 否 | `"updated_on:desc,id"` | 排序，例如 priority:desc,updated_on:desc |
| `include` | array<`attachments` \\| `relations`> | 否 | `[]` | 列表接口只支持 attachments / relations；journals 等请用 redmine_get_issue |
| `limit` | integer | 否 | `25` | 返回条数 |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |

### `redmine_get_issue` — 工单详情

`issues` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `include` | array<`journals` \\| `children` \\| `relations` \\| `attachments` \\| `watchers` \\| `allowed_statuses` \\| `changesets`> | 否 | `["journals","relations","attachments","allowed_statuses"]` | 附加数据；allowed_statuses 是该工单当前可切换的状态（受工作流约束） |
| `journal_limit` | integer | 否 | `20` | 只取最近 N 条变更历史（倒序） |
| `max_description_chars` | integer | 否 | `20000` | 描述正文截断长度 |

### `redmine_get_issues` — 批量取工单

`issues` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `ids` | array<integer> | 是 |  | 工单 id 列表（1~100 个，超出请分批） |
| `include` | array<`journals` \\| `children` \\| `relations` \\| `attachments` \\| `watchers` \\| `allowed_statuses`> | 否 | `[]` | attachments/relations 可批量取；journals/children/watchers/allowed_statuses 会退化为逐条读取 |
| `concurrency` | integer | 否 | `4` | 逐条读取时的并发度 |
| `journal_limit` | integer | 否 | `5` | 逐条读取时每条工单取最近 N 条历史 |

### `redmine_get_issue_journals` — 工单变更历史

`issues` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `limit` | integer | 否 | `50` |  |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |
| `order` | `asc` \\| `desc` | 否 | `"desc"` | 按创建时间排序 |
| `filter` | `all` \\| `notes_only` \\| `changes_only` | 否 | `"all"` | all=全部；notes_only=只看评论；changes_only=只看字段变更 |
| `since` | string | 否 |  | 只要该时间之后的记录（ISO 字符串） |
| `user_id` | integer | 否 |  | 只看某个人的操作 |

### `redmine_list_issue_relations` — 工单关联列表

`issues` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `expand` | boolean | 否 | `true` | 是否补充对端工单摘要（多 1 批请求） |

### `redmine_create_issue` — 创建工单

`issues` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier（必填） |
| `subject` | string | 是 |  | 标题（必填） |
| `description` | string | 否 |  | 描述，支持 CommonMark/Textile（取决于实例设置） |
| `tracker` | string,number | 否 |  | 工单类型 id；缺省用项目默认类型 |
| `status` | string,number | 否 |  | 初始状态 id；缺省用类型的默认状态 |
| `priority` | string,number | 否 |  | 优先级 id |
| `assigned_to` | string,number | 否 |  | 指派人 id 或 me |
| `category` | string,number | 否 |  | 类别 id |
| `fixed_version` | string,number | 否 |  | 目标版本 id |
| `parent_issue` | integer | 否 |  | 父工单 id（需要 manage_subtasks 权限） |
| `start_date` | string | 否 |  | 开始日期 YYYY-MM-DD |
| `due_date` | string | 否 |  | 截止日期 YYYY-MM-DD |
| `done_ratio` | integer | 否 |  | 完成度 0-100 |
| `estimated_hours` | number | 否 |  | 预估工时 |
| `is_private` | boolean | 否 |  | 是否私有 |
| `custom_fields` | array<object> | 否 |  | 自定义字段值；id 来自 redmine_get_project_context 的 custom_fields |
| `watcher_user_ids` | array<integer> | 否 |  | 关注者用户 id（仅创建时生效） |
| `uploads` | array<object> | 否 |  | 先调用 redmine_upload_file 拿 token，再在这里引用 |
| `dry_run` | boolean | 否 | `false` | true 时只返回将提交的请求体，不实际创建 |

### `redmine_update_issue` — 更新工单

`issues` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `subject` | string | 否 |  |  |
| `description` | string | 否 |  |  |
| `status` | string,number | 否 |  | 目标状态 id；先用 redmine_get_issue 看 allowed_statuses |
| `tracker` | string,number | 否 |  |  |
| `priority` | string,number | 否 |  |  |
| `assigned_to` | string,number,null | 否 |  | 指派人 id 或 me；传 null 表示清空 |
| `category` | string,number,null | 否 |  | 类别 id；null 表示清空 |
| `fixed_version` | string,number,null | 否 |  | 目标版本 id；null 表示清空 |
| `parent_issue` | integer \\| null | 否 |  | 父工单 id；null 表示解绑 |
| `start_date` | string,null | 否 |  | YYYY-MM-DD；null 表示清空 |
| `due_date` | string,null | 否 |  | YYYY-MM-DD；null 表示清空 |
| `done_ratio` | integer | 否 |  |  |
| `estimated_hours` | number \\| null | 否 |  | 预估工时；null 表示清空 |
| `is_private` | boolean | 否 |  |  |
| `notes` | string | 否 |  | 同时追加一条评论 |
| `private_notes` | boolean | 否 |  | 评论是否私有（需要 set_notes_private 权限） |
| `nil_fields` | array<string> | 否 |  | 要清空的字段名列表（不要用 null）。可清空字段：assigned_to / category / fixed_version / parent_issue / start_date / due_date / estimated_hours |
| `lock_version` | integer | 否 |  | 乐观锁版本号；与当前不一致会返回 CONFLICT |
| `custom_fields` | array<object> | 否 |  |  |
| `uploads` | array<object> | 否 |  | 把 redmine_upload_file 拿到的 token 挂到本工单 |
| `deleted_attachment_ids` | array<integer> | 否 |  | 要移除的附件 id 列表 |
| `dry_run` | boolean | 否 | `false` | true 时只返回将提交的请求体 |
| `verify` | boolean | 否 | `false` | true 时更新后回读一次，返回最新摘要 |

### `redmine_add_issue_note` — 追加工单评论

`issues` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `notes` | string | 是 |  | 评论内容 |
| `private_notes` | boolean | 否 | `false` | 是否私有评论（需要 set_notes_private 权限） |
| `verify` | boolean | 否 | `false` | true 时回读一次以返回 journal id |

### `redmine_create_issue_relation` — 创建工单关联

`issues` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 源工单 id |
| `issue_to_id` | integer | 是 |  | 目标工单 id |
| `relation_type` | `relates` \\| `duplicates` \\| `duplicated` \\| `blocks` \\| `blocked` \\| `precedes` \\| `follows` \\| `copied_to` \\| `copied_from` | 否 | `"relates"` | 关联类型 |
| `delay` | integer | 否 |  | 仅 precedes/follows 需要：间隔天数 |

### `redmine_set_issue_watchers` — 设置工单关注者

`issues` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `add` | array<integer> | 否 |  | 要添加的关注者用户 id |
| `remove` | array<integer> | 否 |  | 要移除的关注者用户 id |
| `add_me` | boolean | 否 | `false` | 把自己加为关注者 |

### `redmine_delete_issue` — 删除工单

`issues` / `full` · 注解 readOnly=false destructive=true idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 工单 id |
| `backup` | boolean | 否 | `true` | 删除前回读一遍摘要放进返回值，便于追溯 |
| `confirm_token` | string | 否 |  | 二次确认令牌 |

### `redmine_delete_issue_relation` — 删除工单关联

`issues` / `full` · 注解 readOnly=false destructive=true idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `relation_id` | integer | 是 |  | 关联 id（从 redmine_list_issue_relations 获取） |
| `confirm_token` | string | 否 |  | 二次确认令牌；首次调用不传，拿到 confirmation_required 后再带回来 |

### `redmine_bulk_update_issues` — 批量更新工单

`issues` / `full` · 注解 readOnly=false destructive=true idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `ids` | array<integer> | 是 |  | 工单 id 列表（上限 50） |
| `changes` | object | 否 | `{}` | 要统一更新的字段，与 redmine_update_issue 同构，例如 {"status":5,"assigned_to":7} |
| `notes` | string | 否 |  | 给每个工单追加同一条评论 |
| `concurrency` | integer | 否 | `4` |  |
| `stop_on_error` | boolean | 否 | `false` | true 时遇到第一个失败就中断 |
| `dry_run` | boolean | 否 | `false` |  |
| `confirm_token` | string | 否 |  | 二次确认令牌 |


## attachments

### `redmine_get_attachment` — 附件元数据

`attachments` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 附件 id |

### `redmine_download_attachment` — 下载附件

`attachments` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 附件 id |
| `save_to` | string | 否 |  | 保存路径（绝对路径，或相对于允许下载目录的相对路径）；缺省按原文件名存到下载目录 |
| `return_base64` | boolean | 否 | `false` | 是否同时返回 base64（大文件不建议） |
| `max_bytes` | integer | 否 |  | 覆盖下载大小上限（不会超过配置的全局上限） |

### `redmine_upload_file` — 上传文件

`attachments` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `path` | string | 是 |  | 本地文件路径（需在允许的上传目录内） |
| `filename` | string | 否 |  | 上传后的文件名，缺省用源文件名 |
| `content_type` | string | 否 |  | MIME 类型，缺省由 Redmine 推断 |
| `max_bytes` | integer | 否 |  | 覆盖上传大小上限（不会超过全局上限） |

### `redmine_delete_attachment` — 删除附件

`attachments` / `full` · 注解 readOnly=false destructive=true idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `id` | integer | 是 |  | 附件 id |
| `confirm_token` | string | 否 |  | 二次确认令牌 |


## wiki

### `redmine_list_wiki_pages` — Wiki 页面列表

`wiki` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `title_like` | string | 否 |  | 按标题模糊过滤（本地匹配） |
| `order` | `title` \\| `updated_on` | 否 | `"title"` | 排序字段 |
| `limit` | integer | 否 | `100` |  |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |

### `redmine_get_wiki_page` — 读取 Wiki 页面

`wiki` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `title` | string | 是 |  | 页面标题（平铺字符串；层级用 parent_title 建立） |
| `version` | integer | 否 |  | 读取指定历史版本 |
| `max_chars` | integer | 否 | `50000` | 正文截断长度 |

### `redmine_upsert_wiki_page` — 新建或更新 Wiki 页面

`wiki` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `title` | string | 是 |  | 页面标题（平铺字符串；层级用 parent_title 建立） |
| `text` | string | 是 |  | 页面正文（格式由实例设置决定：CommonMark 或 Textile） |
| `comments` | string | 否 |  | 版本说明 |
| `parent_title` | string | 否 |  | 父页面标题 |
| `expected_version` | integer | 否 |  | 乐观锁：当前版本不等于它会返回 CONFLICT |
| `overwrite_ok` | boolean | 否 | `false` | 页面已存在时必须显式设 true 才覆盖 |
| `dry_run` | boolean | 否 | `false` | true 时只返回将提交的请求体 |
| `confirm_token` | string | 否 |  | 二次确认令牌（策略要求 wiki_overwrite 时） |

### `redmine_delete_wiki_page` — 删除 Wiki 页面

`wiki` / `full` · 注解 readOnly=false destructive=true idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 是 |  | 项目 id 或 identifier |
| `title` | string | 是 |  | 页面标题 |
| `backup` | boolean | 否 | `true` | 删除前回读正文（最多 2000 字）放进返回值 |
| `confirm_token` | string | 否 |  | 二次确认令牌 |


## search

### `redmine_search` — 全站搜索

`search` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `q` | string | 是 |  | 搜索词 |
| `scope` | string | 否 |  | 限定项目（identifier）；不传则全站 |
| `types` | array<`issues` \\| `news` \\| `documents` \\| `changesets` \\| `wiki_pages` \\| `messages` \\| `projects`> | 否 | `[]` | 限定结果类型；不传则返回全部类型 |
| `all_words` | boolean | 否 | `false` | 要求命中全部关键词 |
| `titles_only` | boolean | 否 | `false` | 只搜标题 |
| `open_issues` | boolean | 否 | `false` | 只搜未关闭的工单 |
| `limit` | integer | 否 | `25` |  |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |

### `redmine_list_time_entries` — 工时列表

`search` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project` | string | 否 |  | 项目 id 或 identifier |
| `issue_id` | integer | 否 |  | 限定某个工单 |
| `user_id` | integer \\| string | 否 |  | 限定某个用户，或 me |
| `spent_on` | string | 否 |  | 工时日期：>=2026-12-01 / <=2026-12-31 / 裸日期 |
| `activity_id` | integer | 否 |  | 活动类型 id |
| `limit` | integer | 否 | `25` |  |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |

### `redmine_create_time_entry` — 登记工时

`search` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `issue_id` | integer | 否 |  | 把工时记到某个工单上（与 project 二选一） |
| `project` | string | 否 |  | 只记到项目上（与 issue_id 二选一） |
| `hours` | number | 是 |  | 工时数，例如 1.5 |
| `spent_on` | string | 否 |  | 日期 YYYY-MM-DD，缺省今天 |
| `activity_id` | integer | 否 |  | 活动类型 id，缺省用实例默认活动 |
| `comments` | string | 否 |  | 备注 |
| `dry_run` | boolean | 否 | `false` | true 时只返回请求体 |


## reports

### `redmine_analyze_completion` — 完成情况分析

`reports` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `start` | string | 否 |  | 周期开始 YYYY-MM-DD，缺省本周一 |
| `end` | string | 否 |  | 周期结束 YYYY-MM-DD，缺省今天 |
| `projects` | array<object> | 否 |  | 统计项目；缺省用配置 reports.projects |
| `members` | array<object> | 否 |  | 成员与角色；缺省用配置 reports.members |
| `status_aliases` | object | 否 |  | 状态别名，例如 {"completed":["已完成"],"pending_test":["待测试"],"closed":["已完成","已拒绝"]} |
| `include_prev_period` | boolean | 否 | `true` | 是否计算上一周期（环比） |
| `concurrency` | integer | 否 | `4` |  |
| `max_issues` | integer | 否 | `2000` |  |

### `redmine_render_completion_report` — 生成完成情况 HTML 报告

`reports` / `standard` · 注解 readOnly=false destructive=false idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `output_path` | string | 否 |  | HTML 落地路径；缺省 reports.outputDir/issues-completion-<start>_<end>.html |
| `title` | string | 否 |  | 报告标题 |
| `analysis` | object | 否 |  | 复用 redmine_analyze_completion 的返回值，避免重复计算；不传时按下面的参数重新统计 |
| `start` | string | 否 |  | 周期开始 YYYY-MM-DD（analysis 未提供时生效） |
| `end` | string | 否 |  | 周期结束 YYYY-MM-DD |
| `compare_start` | string | 否 |  | 对比周期开始 YYYY-MM-DD；与 compare_end 同时给才生效 |
| `compare_end` | string | 否 |  | 对比周期结束 YYYY-MM-DD |
| `concurrency` | integer | 否 | `4` |  |
| `max_issues` | integer | 否 | `2000` |  |


## admin

### `redmine_list_custom_fields` — 自定义字段列表（需管理员）

`admin` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `type` | `issue` \\| `time_entry` \\| `project` \\| `version` \\| `user` \\| `group` \\| `document` | 否 |  | 按自定义字段的宿主类型过滤（customized_type） |
| `name_like` | string | 否 |  | 按名称模糊过滤 |

### `redmine_list_queries` — 保存的查询列表

`admin` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `project_id` | integer | 否 |  | 只看某个项目下的查询 |
| `limit` | integer | 否 | `25` |  |
| `offset` | integer | 否 |  |  |
| `page` | integer | 否 |  |  |


## cache

### `redmine_cache_status` — 缓存状态

`cache` / `read-only` · 注解 readOnly=true destructive=false idempotent=true openWorld=false

无参数。

### `redmine_sync_cache` — 同步缓存

`cache` / `standard` · 注解 readOnly=true destructive=false idempotent=true openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `projects` | array<string> | 否 |  | 要同步的项目（id 或 identifier）；缺省用配置 reports.projects |
| `start` | string | 否 |  | 统计窗口开始 YYYY-MM-DD；缺省按 syncWindowDays 回推 |
| `end` | string | 否 |  | 统计窗口结束 YYYY-MM-DD；缺省今天 |
| `full` | boolean | 否 | `false` | 忽略已同步进度，从 start 起重扫 |
| `max_issues` | integer | 否 |  | 本次最多处理多少工单 |
| `concurrency` | integer | 否 |  |  |

### `redmine_cache_prune` — 清理缓存

`cache` / `full` · 注解 readOnly=false destructive=true idempotent=false openWorld=true

| 参数 | 类型 | 必填 | 默认 | 说明 |
|:--|:--|:--:|:--|:--|
| `days` | integer | 否 |  | 保留最近多少天的已关闭工单，缺省用配置 |
| `confirm_token` | string | 否 |  | 二次确认令牌（首次调用不传，拿令牌后重试） |

