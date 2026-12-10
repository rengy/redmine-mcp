# 工单描述与评论的 Markdown 支持范围（实测）

> 目标实例：`https://redmine.example.com`（Redmine 7.0.1~7.0.3）
> 取证方式：API 写入 → `GET /issues/:id?key=<API_KEY>` 抓取渲染后的 HTML → 解析 DOM
> 样本工单：**#100006**（`[MCP-MD] Markdown 语法渲染测试`，demo 项目，测试后已置为「已拒绝」）

## 1. 结论

该实例的正文格式为 **CommonMark**（Redmine 内置 `commonmarker` 渲染管线），并启用了以下扩展：

| 扩展 | 状态 | 说明 |
|:--|:--:|:--|
| `table` | ✅ | 表格 + `:--:` 对齐（输出 `align` 属性） |
| `strikethrough` | ✅ | `~~删除线~~` |
| `autolink` | ✅ | 裸 URL 自动成链 |
| `footnotes` | ✅ | `[^1]` → `<sup>` 引用 + 末尾 `<ol id="fn-N">` |
| `tasklist` | ✅ | `- [x]` → `li.task-list-item` + 只读 checkbox |
| `alerts` | ✅ | `> [!NOTE]` → `div.markdown-alert-note`（需 Redmine 6.1+） |
| `tagfilter` | ✅ | 危险 HTML 标签被转义（`<script>` → 文本） |
| `cjk_friendly_emphasis` | ✅ | 中文紧邻 `**粗体**` 也能生效 |
| `shortcodes` | ❌ | `:smile:` 不会转 emoji（实例关闭） |
| 单换行 | ✅ | `hardbreaks` 开启，**一个换行就渲染成 `<br>`** |

非 CommonMark 的 Redmine 专有语法：**工单引用 `#123` 与用户提及 `@login` 由 Redmine 的后处理附加**，
不是 Markdown 语法；宏 `{{toc}}` **不生效**。

## 2. 逐项实测结果

| 语法 | 写法 | 渲染产物 | 结论 |
|:--|:--|:--|:--:|
| 标题 | `#`~`####` | `<h1>`~`<h4>` + 锚点 `&para;` | ✅ |
| 行内样式 | `**b**` `*i*` `***bi***` `~~s~~` `` `code` `` | `strong/em/del/code` | ✅ |
| 转义 | `\*不是斜体\*` | 字面量 | ✅ |
| 链接 | `[文本](https://…)` | `<a href>` | ✅ |
| 自动链接 | `https://www.redmine.org/` | `<a>` | ✅ |
| 代码块 | ` ```ruby ` | `<pre><code class="ruby syntaxhl">` + 高亮 `span` | ✅ |
| 无序/有序/嵌套列表 | `-` / `1.` / 缩进 | `ul/ol/li` 嵌套 | ✅ |
| 任务清单 | `- [x] 已完成` | `li.task-list-item` + `checked disabled` | ✅ |
| 表格 | 管道表 | `table/thead/tbody/th/td` | ✅ |
| 表格对齐 | `:---` / `:--:` / `---:` | `th/td align="left|center|right"` | ✅ |
| 引用 | `> 文本` | `blockquote` | ✅ |
| 分割线 | `---` | `<hr />` | ✅ |
| 图片 | `![alt](url)` | `<img src alt>` | ✅ |
| 脚注 | `[^1]` + `[^1]: 内容` | `sup > a[href="#fn-1"]` + `ol > li#fn-1` | ✅ |
| 告警块 | `> [!NOTE]` | `div.markdown-alert.markdown-alert-note`，标题本地化为「说明」 | ✅ |
| 行内 HTML | `<b>` `<i>` `<span style="color:red">` | 原样保留（`unsafe: true` + Sanitizer） | ✅ |
| 危险 HTML | `<script>alert(1)</script>` | 转义为文本 | ✅（安全） |
| 工单引用 | `见 #100001` | `a.issue`（带 tracker/status 样式与 title） | ✅ 有边界要求 |
| 用户提及 | `@demo-user ` | `a.user-mention`（显示为 `@张三`） | ✅ 有边界要求 |
| 宏 | `{{toc}}` | 原样输出 | ❌ |
| emoji 短码 | `:smile:` | 原样输出 | ❌ |

### 2.1 自动链接的边界规则（实测）

工单引用与用户提及由 Redmine 在 Markdown 渲染后追加，**前面必须是空格或左括号**才识别：

| 写法 | 是否成链 |
|:--|:--:|
| `见 #100001 这个工单` | ✅ |
| `(#100001)` | ✅ |
| `G #100001。`（后接中文句号） | ✅ |
| `A：#100001`（全角冒号） | ❌ |
| `B:#100001`（半角冒号） | ❌ |
| `E，#100001`（全角逗号） | ❌ |
| `F、#100001`（顿号） | ❌ |
| `@demo-user 与`（后接空格） | ✅ |
| `@demo-user,`（后接逗号） | ❌ |

→ **写作约定：引用工单写 ` #123`，提及写 `@login `，前后各留一个空格**，不要紧跟中文标点。

### 2.2 换行行为

`hardbreaks` 开启，因此描述/评论里**单个换行即产生 `<br>`**，不需要两个空格或空行。
写多段内容时建议仍用空行分段（会成 `<p>`），避免一大段被 `<br>` 拆得过碎。

## 3. 对 MCP 工具的影响

1. `redmine_create_issue` / `redmine_update_issue` / `redmine_add_issue_note` 的文本字段**原样透传**，
   客户端不做任何转义或格式转换（已用 53 行混合语法样本验证往返一致）；
2. 描述超过 `max_description_chars`（默认 20000）会被服务端截断——这是**返回**侧截断，写入侧不受影响；
3. 附件图片：`![alt](url)` 只能引用公开可访问的 URL；私有附件需要用 Redmine 的 inline attachment 语法
   （`attachment:文件名.png`，属于 wiki 语法，非 CommonMark 标准）；
4. 宏与 emoji 短码不可用，写文档时直接用 Unicode 字符（如 😄）即可。

## 4. 复现步骤

```bash
export B=https://redmine.example.com K=<api-key>
# 1) 写入含各类语法的描述
curl -s -X POST -H "X-Redmine-API-Key: $K" -H "Content-Type: application/json" \
  -d @payload.json "$B/issues.json"
# 2) 用 ?key= 直接抓渲染后的 HTML（API Key 对 HTML 页面同样有效）
curl -s "$B/issues/<id>?key=$K" -o issue.html
# 3) 解析 div.wiki 内的标签
```

## 5. 版本相关性

| 特性 | 起始版本 | 本实例 |
|:--|:--|:--:|
| CommonMark 作为可选格式 | 5.0 | — |
| `alerts`（`> [!NOTE]`） | 6.1 | ✅ |
| `tasklist` / `footnotes` / `table` | 5.0 起逐步完善 | ✅ |
| `cjk_friendly_emphasis` | 5.1 | ✅ |
| `{{宏}}` 在 CommonMark 下生效 | 不支持（仅 Textile） | ❌ |

> 若实例切成 Textile（`管理 → 配置 → 文本格式`），上表大部分语法会失效，需改用 `h2.`、`*粗体*`、`|_.表头|` 等写法。
> 本服务不内置 Textile 支持，按 CommonMark 编写即可。
