# 变更日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。
`engine_version` 独立维护——评分规则变更才算 engine 的破坏性变更。

## [Unreleased]

### 新增

- 单条删除历史：`DELETE /api/v1/history/{id}` + `/history` 页每行的「删除」按钮。
  docs §4.3 从 v0.1 就承诺「支持一键清除全部与单条删除」，但实现里只有一键清除——
  用户看到某一条不想留，只能把全部记录一起删掉。单条删除同样补 `VACUUM`，
  「我删了那条」在 SQLite 文件层面也成立
- 自定义改写风格：`rewrite_styles` 表 + `POST/PATCH/DELETE /styles`；内置 5 种保持只读（代码内定义）
- Web 新增 `/styles` 风格管理页，自定义风格保存后立即出现在工作台风格选择器
- 改写 / 批量 / CLI 均可按 id 使用自定义风格；`/styles` 在 DB 故障时降级为只返回内置风格
- 自定义风格测试：后端 CRUD / 内置保护 / prompt 注入，前端表单校验单测，e2e 页面可达性
- `deaiify.toml` 项目级配置层：优先级为 CLI 参数 > 环境变量 > `.env` > `./deaiify.toml` > 默认值；
  API key / DSN 等敏感项不读配置文件（兑现 docs §11 的承诺，模板见 `deaiify.toml.example`）
- CLI 补齐 `deaiify lex add` 与 `deaiify lex import`（CSV / JSON），`lex` 五个子命令全部可用
- `deaiify serve --api-docs`：OpenAPI 文档页默认关闭（`/docs`、`/openapi.json` 均 404），需要时显式打开
- `deaiify doctor` 打印 `deaiify.toml` 的生效来源与键名，配置文件是否被读到可直接验证
- 过期历史清理接进启动链路：进程启动时清一次，长跑进程按 `DEAIIFY_HISTORY_PURGE_INTERVAL_S`
  （默认 3600 秒，`0` = 只清一次）周期执行——此前 `services/history.py:purge_expired` 只有测试在调
- `/health` 增加 `batch` 段：暴露进程内批量结果缓存占用与 `max_jobs`，让「重启会丢正文」可见
- Web 端服务端注入鉴权头（`apps/web/proxy.ts`）：配置 `DEAIIFY_API_KEY` 后浏览器仍零凭证可用，
  经 Web 代理的请求由服务端补 `Authorization`；调用方已自带该头时不覆盖
- `/lexicon` 页补词库元信息编辑：改名、描述、语言（后端早有 `PATCH /lexicons/{id}`，前端一直没入口）
- `/health` 增加 `store_mode`（`never` | `optin`），工作台据此显示「保存这次原文」勾选——
  此前 `DEAIIFY_STORE=optin` 在 Web 端根本存不下原文：`/history` 的文案让用户"去勾选"，
  而那个勾选框从来没实现过（`openRewriteStream` 从未传 `store`）
- **自定义词库真正参与评分**：`/analyze`、`/rewrite`、`/rewrite/stream`、`/batch` 全部接受
  `lexicon_ids`，工作台与 `/batch` 页加了词库 chip；改写侧同时作用于 prompt 禁词表
  （只取 `cliches` / `vague` 两层）、`score_before` 与闸门重评分。此前 `/lexicon` 页能把词条
  写进库，但 Web 端从未把 id 发给后端，自定义词库在编辑器里完全不起作用
- CLI `analyze` / `rewrite` / `batch` 新增 `--lexicon/-l`（可重复，支持词库名或 id）；
  内置停用清单在 CLI 侧也始终生效。此前 `lex add` / `lex disable` 写进库后对自己无效
- `services/lexicons.load_terms_by_refs()`：API 与 CLI 共用的词库解析入口（先按 id 再按名称，
  认不出的 ref 静默跳过）；`main.py` 与 CLI 写库前共用 `db/schema.py:init_schema()`
- **corpus 补 12 篇英文 AI 样本**（`ai-en` 12 → 24，`ai-en` 均分 58.7 → 66.9）：此前 `ai-en`
  单独算低于 65 的验收线，只是被中文样本拉过合计线。同时新增两条回归测试
  `test_per_file_size`（四个语料文件各 ≥ 20 篇）与 `test_per_language_mean`
  （每个语言单独 AI ≥ 60 / 人写 ≤ 40），让这类单侧退化不再能靠合计线糊过去
- **批量页能拿回结果了**：`/batch` 跑完原本只有「展开全文 / 收起」，八段改写只能一段段手抄。
  新增「复制全部 / 导出 .txt」（含标题、AI 味变化、闸门与正文）与每行的「复制 / 下载」；
  拼装逻辑抽成纯函数 `apps/web/lib/batch-export.ts`（17 条单测）。复制优先
  `navigator.clipboard`，非安全上下文（自建部署常见 `http://192.168.x.x:3000`）回退
  `execCommand("copy")`；服务重启后没有正文的条目会如实少几段并在头部写明，不补空段落
- **本地模型耗时提示**（docs §3.2 与 §16 R4 承诺、UI 一直没做）：`apps/web/lib/model-hint.ts`
  统一判定，工作台顶栏在选到 `ollama` 时显示「本地模型较慢」徽章，批量页给出
  「每条要 30–120 秒，整批会更久」——此前用户只会以为卡死了
- **维度权重真的可以覆盖了**：docs §5.4 一直写着「权重存放在 `engine/weights.json`，可被高级用户
  覆盖」，但 `engine/analyze.py` 把路径写死成包内文件，装好之后想调权重只能去改 site-packages，
  升级即丢。新增 `DEAIIFY_WEIGHTS_FILE`（或 `deaiify.toml` 的 `weights_file`），默认仍读内置文件；
  四条护栏：未知维度名直接报错（写错 `cliches` 只会让该维度悄悄变 0 权重，分数看着正常却漏一个
  维度）、权重必须是非负数字、Σw 必须为正、按 `(路径, mtime)` 缓存所以改完文件不必重启进程。
  `deaiify doctor` 现在打印实际读的是哪个文件（`weights=内置 …` / `weights=覆盖 …`），
  文件坏掉时以退出码 2 失败——「改完权重到底生效没有」从此可验证（`tests/test_weights.py` 15 例；含带 BOM 的配置文件也能读——
  Windows 记事本与 `Set-Content -Encoding UTF8` 都会写 BOM，用 `utf-8` 硬读会把合法配置报成
  `Unexpected UTF-8 BOM`）

- **界面整体重做：「红笔 · 纸稿」**（`apps/web/app/globals.css` + 全部 12 个组件）。原来的界面是
  一套通用 SaaS 灰白圆角（`zinc-*` + `rounded-full` + 卡片阴影），而产品做的事恰恰是「去掉 AI 味」——
  界面自己长成了模板，说服力是负的。改为校对台语义：暖纸底 + 墨色字 + 朱红校对标色、宋体承担
  标题与数字、方角细边、虚线装订线、印章式档位徽标、马克笔划线高亮；深色模式同步换纸为墨。
- **`/settings` 重做成「供应商列表 + 添加向导」**：原来是一屏平铺的表单，配置第二个供应商时
  分不清正在编辑谁。左侧列出已配置项（含默认标记与密钥状态点），右侧详情；「+ 添加供应商」
  进预设网格（DeepSeek / 智谱 / Kimi / MiniMax / 百炼 / Ollama / 任意 OpenAI 兼容），点一个再填 key。
  保存前可「测试连通性」列出可用模型，不消耗 token

### 修复

- **顶栏主按钮被挤出屏幕 400px**：`globals.css` 里的组件类（`.field` / `.btn` / `.chip` …）裸写在
  顶层，而 Tailwind v4 的工具类在 `@layer utilities` 里——**无层规则永远压过带层规则**，于是
  `<select className="field w-[150px]">` 的宽度被 `.field { width: 100% }` 吃掉，select 撑到 585px，
  把「一键改写」推出视口（实测 `scrollWidth 1837 > clientWidth 1440`）。全部组件类移进
  `@layer components`，并在 `nowrap` 的操作组里给每项补 `shrink-0`（否则两字导航会被逐字竖排）
- **web 镜像构建失败**：`docker/Dockerfile.web` 要 `COPY /repo/apps/web/public`，而该目录在
  `0b12a43` 清理脚手架时被删空，`docker compose build web` 直接报 `"/repo/apps/web/public": not found`。
  补 `apps/web/public/.gitkeep` 并在文件里写明这条依赖
- **批量页会逐条拦超字数上限的条目**：后端按条校验、只要一条超就整批 400（`routers/batch.py` 报「第 N 条超过 X 字上限」），而 `/batch` 页原来只显示总字数（上限来自 `/health` 的 `limits.max_text_chars`，工作台读了、批量页没读），用户得自己数到第几条。新增 `apps/web/lib/draft-limits.ts`（`oversizedIndexes` / `oversizeWarning`，9 例单测），列表标红、提交按钮置灰、提示写明是第几条
- **`jieba` 这个 19 MB 的死依赖移除了**：它从 v0.1 起就写在 `pyproject.toml` 里，
  却**全项目零 import**——`engine/segment.py` 的 `count_words()` 从第一天就明确
  「不走分词以保证 100ms 性能预算」。代价是 `uv sync` 每次都要拉一份 19 MB sdist
  并装出 9 MB 文件，而且在受限环境里构建它的 sdist 会因临时目录权限失败
  （docs §3.1 一直挂着 `uv sync --no-install-package jieba` 这条绕法）。
  现在依赖、`uv.lock`、文档、注释一起清掉，绕法也不必再提
- **自定义词条的检测层被丢弃**：`services/lexicons.py` 的 `_term_row()` 校验了 `layer` 却没写进
  `LexiconTerm`，导致所有自定义词条（API 与 CLI 两条写入路径）都退化成 `cliches` 层，
  归错检测器、命中数与分数随之偏移
- **`ruff format --check` 在 CI 上红**：`api/routers/catalog.py` 的 `delete_style` 签名需收成一行
- **开启 `DEAIIFY_API_KEY` 后网页全线 401**：后端要求 `Authorization: Bearer <key>`，但浏览器拿不到这把
  key，而 `next.config.ts` 的 rewrites 只按 URL 转发、不会加鉴权头。新增 `apps/web/proxy.ts`
  （Next 16 起 `middleware` 改名 `proxy`）在服务端补头，`docker-compose.yml` 的 `web.environment`
  透传同一把 key。此前只有 CLI 与直连正常，网页侧无解
- **「一键清除」在 SQLite 下不兑现**：`DELETE /history` 只逻辑删行、不回收文件页，被删原文仍可能留在
  空闲页里。改为删除后补一次 `VACUUM`（独立 AUTOCOMMIT 连接；PG 侧交给 autovacuum）
- **`PATCH` 无法清空可选文本字段**：`PATCH /styles/{id}` 与 `PATCH /lexicons/{id}` 都把请求体按
  `if v is not None` 过滤，于是显式传 `null` 想清空描述会被当成"没传"——前端把描述删空后保存成功
  却什么都没变。改为用 `model_fields_set` / `exclude_unset=True` 判断"是否显式提供"，只对 NOT NULL 列
  （`name` / `prompt` / `lang`）丢弃 `None`
- **CLI 在全新机器上写库直接崩**：建表只发生在 API 的 `lifespan` 里，`deaiify lex add` 会报
  `no such table: lexicons`。抽出 `db/schema.py:init_schema()` 由两边共用，写库命令先跑一次幂等建表
- **`/analyze` 的 `store` 字段没有消费者**：`AnalyzeRequest.store` 声明了却从未被读取
  （`routers/analyze.py` 自己注明"analyze 不落库"），前端也从不发送。删掉该字段，
  docs §7.2 的 `/analyze` 示例体同步去掉 `"store": false`——免得读者以为评分也会存原文
- **provider 层的两个零引用死代码**：`providers/base.py` 的 `_iter_to_text` 与 `ProviderCapabilities`
  全仓无调用点（`capabilities()` 也从未进入 `ModelProvider` 协议），删掉；`dataclasses.field` 随之不再需要
- **`api/ratelimit.py` 的 docstring 在说谎**：写着"Redis 令牌桶在 M4 以同一接口接入"，M4 早已过去
  且未接入。改为如实描述进程内语义（重启清零、多 worker 各自计数），并说明接口为何保持 `allow(key) -> bool`
- 文档与实现对齐：§9 仓库结构补 `/batch`、`/styles` 页、`e2e/`、去掉不存在的 `migrations/` 与
  `scripts/*.ps1`；§11 命令表按实际 CLI 重写并新增 §11.1 `deaiify.toml`、§11.2 文档页开关；
  §8.1 澄清 `settings` / `api_keys` 两张表是 v1.1 规划（当前无对应模型）；
  §4.3 / §10.1 纠正"隐私开关在设置页"——它是部署级环境变量 `DEAIIFY_STORE`，UI 只有单次勾选；
  §6.5 补「批量不提供 opt-in」的隐私理由；§3.1 / §10.2 / §10.4 标注 react-query、
  shadcn/radix、zod、lucide、`@node-rs/jieba` 为「评估过但未引入」；§7.4 错误码表按
  `api/errors.py` 与实际 `ApiError` 调用点补全（去掉不存在的 `text_too_long`）；
  README 中英 / compose 补 `DEAIIFY_API_DOCS` 默认关闭说明
- §6.4 模型适配层接口按 `providers/base.py` 的真实形状重写（去掉从未实现的 `capabilities()` 与
  `response_format`，补 `configured()`、`tuple[str, Usage]` 返回值、`stop_after_attempt(3)` 的重试口径）；
  §6.5 的"客户端断连"改为如实描述 `sse-starlette` 的 `cancel_on_finish` 机制；§5.2 澄清 `jieba`
  全项目零 import

### 文档
- 重做中英文 README：卖点、真实截图、架构图、测试数据、设计取舍与已知限制
- 新增改写 Diff 截图、静态架构图与社交预览图（`docs/assets/`）
- 批量页全链路 e2e（`apps/web/e2e/batch.spec.ts`，4 例）：提交 → 轮询跑完 → 逐条分数与正文 → 导出 `.txt` → 刷新带 `?job=` 的 URL 进度还在 → 单条复制走轻提示 → 单条超字数上限时列表标红并拦住提交。此前 `/batch` 在 e2e 里只有「页面可达」一条，用户真正走的那段路从没被点过
- 测试计数校准（以实测为准）：后端 197 passed / 1 skipped，前端 77 个 Vitest，e2e 32 例
  （`npx playwright test --list` 为准；`smoke.spec.ts` 里 5 个页面可达用例由 `for` 循环生成）

## [0.2.0] - 2026-11-23

### 新增

- 供应商预设新增「商汤日日新 Token Plan」（`https://token.sensenova.cn/v1`，OpenAI 兼容；该网关同时路由 deepseek/kimi/glm 等模型），预设总数 10 个
- 批量任务 `POST /batch` + `GET /batch/{job_id}`（进度持久化、部分失败、刷新恢复、服务重启对账）
- Web 端 `/batch` 批量页（粘贴多段或选多文件、900ms 轮询、job_id 写进 URL、逐条结果表）
- Playwright e2e 冒烟用例（`apps/web/e2e/`，随版本增长，**当前 31 例**：smoke 11 / editor 6 / rewrite 4 / privacy 3 / lexicon 2 / batch 3 / styles 2），接进 CI 的 `web` job
- e2e 改写链路：`.github/scripts/fake_upstream.py` 假上游（标准库实现，OpenAI 兼容 + SSE），
  覆盖「改写 → 采纳 → Diff → 撤销 → 分数下降」全链路，CI 无需任何模型凭据
- e2e 隐私落库检查：跑真实 `/rewrite` 后断言 `/history` 里 `stored_text` 恒 null、
  响应无 `text` 字段、全文搜不到原文片段，但有 64 位 SHA256 与长度

### 修复

- **编辑器全选删除只删第一段**：光标落入高亮片段时无条件 `setSelectionRange` 把选区改窄
- **编辑器被内容撑高**：左栏用 `min-h` 而非确定高度，textarea 不溢出 → overlay 的滚动条补偿
  与滚动同步全部失效（死代码），长文本时评分面板跟着整页滚走
- **Docker 部署下供应商 API Key 存不住**：`/app` 归 root 不可写，主密钥写盘失败时每次调用
  重新生成随机密钥 → 存入即失效。改为进程内缓存 + 多级落点 + 写 hex + 显式 `DEAIIFY_SECRET_FILE`
- **供应商默认模型未生效**：设置页填了 `default_model` 仍报「未指定模型」
- **`.gitignore` 混入 GBK 字节**导致 hatchling 构建失败（CI 数小时误判，见 docs §14.1）
- 文档与实现对齐：明确限流与批量队列均为进程内实现、Redis 当前只做健康检查；删除未落地的 `packages/api-types` 代码生成声明
- 主界面移除「开发中」标记，替换为「可解释评分 · 本地引擎」
- README 增加界面截图与 GHCR 预构建镜像用法；`docker-compose.yml` 支持直接拉取预构建镜像

## [0.1.0] - 2026-11-04

首个可用版本。核心链路完整：**评分 → 改写 → 重评分验证**。

### 新增

**评分引擎（engine 1.0.0）**
- 八维可解释评分：套话密度、句长均匀度、连接词密度、名词化倾向、结构重复、模板句式、空泛度、个性化信号
- 每条命中给出位置、原因、修改建议；保证 `text[start:end] == matched` 不变式
- 内置词库 961 条（中英双语，四层结构）
- corpus 回归：AI 样本均分 ≥65、人写 ≤35

**文体感知权重（v0.1.0 起）**
- 识别学术 / 公文 / 法律 / 技术文档 / 产品说明 / 新闻 / 口语七类文体
- 按文体重排维度权重，修正反向维度对正式文体的系统性误判
- 实测效果：学术 40.7→30.0、公文 24.5→10.5、法律 24→8.5、人写整体 25.0→19.4；AI 套话样本维持 87 分

**改写管线**
- 三 provider 适配层：OpenAI（含所有兼容端点）、Anthropic、Ollama 原生
- 五风格预设：自然口语 / 简洁直接 / 学术克制 / 商务简报 / 社交媒体
- 质量闸门：事实锚点 100% 召回 + 字数比约束 + Δscore 判定，失败自动重试一次
- SSE 流式输出（`start`/`delta`/`retry`/`version`/`score`/`error`/`done`）

**Web 界面**
- 主编辑器：textarea + 镜像 overlay 高亮（中文 IME 友好），防抖 600ms 自动评分
- 评分面板：总分环 + 八维条 + 命中列表双向联动
- 多版本 Tabs + 质量闸门徽章 + 采纳/撤销
- Diff 视图：双栏 / 内联，中文按字符级、英文按词级
- 字数上限提示（进度条 + 三档配色），上限由后端配置下发
- 模型设置页：9 个供应商预设、表单、连通性测试

**词库与隐私**
- 词库 CRUD、CSV/JSON 导入导出、内置词条停用
- 自定义词条参与评分（支持 exact / regex / contains 三种匹配）
- 隐私模式：默认不保存原文，`optin` 模式才落 `stored_text`，支持 TTL 与一键清除

**多供应商配置**
- 供应商 CRUD + 连通性实测 + 默认切换
- 密钥加密落库，响应只返回掩码
- 解析优先级：请求指定 > DB 默认 > `.env`

**基础设施**
- lite 模式（SQLite + 进程内队列）零配置可用；标准栈支持 PostgreSQL + Redis
- 统一错误体 `{"error": {code, message, request_id}}`
- 可选 API key 鉴权 + 进程内滑动窗口限流
- GitHub Actions CI：python / api-int / web 三个 job

### 修复

- **供应商密钥加密迁移到 `cryptography.Fernet`**（AES-128-CBC + HMAC-SHA256，带认证）。
  原实现是标准库手工拼装的流密码构造，非审计实现；新格式以 `v2:` 标识，
  历史 `v1:` 密文保留只读兼容，下次保存时自动升级。新增篡改检测、旧格式兼容等测试
- `/models` 探测串行阻塞事件循环，导致首屏 `health`/`styles` 被代理掐断（改为并行 + 线程池 + 30s 缓存）
- Ollama 客户端未设 `trust_env=False`，系统代理把 127.0.0.1 请求误路由进代理
- provider 注册表全表 `clear()` 造成启动预热与请求的竞态（改为只淘汰同 provider 旧签名）
- 测试数据写入真实开发库（改为会话级 DB 隔离夹具）
- `health` 的 `providers` 判定误把 ollama 默认地址当已配置

### 已知问题

- 主密钥存于本机（`.deaiify-secret` 或 `DEAIIFY_SECRET_KEY`），因此加密不防本机文件系统攻击者（详见 SECURITY.md 边界说明）
- 英文文本不做文体细分
- 混合文体按优先级取第一个识别结果
- `corpus/` 语料未按文体分层

---

## 版本说明

- `0.x` 阶段：API 与数据表结构可能变动，升级前请备份数据
- `1.0.0` 起：API 契约遵循语义化版本，破坏性变更走 major
