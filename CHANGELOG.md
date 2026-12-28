# 变更日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。
`engine_version` 独立维护——评分规则变更才算 engine 的破坏性变更。

## [Unreleased]

### 文档（2026-12-27）

- **README 中英双语重做**：新增 30 秒体验、适用/不适用场景、评分维度与权重表、
  真实模型改写对比、FAQ、Roadmap 与克制的 Star 引导；工作台 / Diff / 架构图
  全部换成当前生产界面（架构图同步 909 条词库）。英文 README 与中文结构对齐。
- **README 新增「界面一览」6 张截图**：改写历史、批量改写、词库管理、风格管理、
  模型设置、移动端工作台；截图由真实生产构建渲染，使用本地假上游演示数据。
  GitHub 仓库 description 同步扩写为完整功能概述。

### 修复 / 安全（2026-12-27）

- **Docker 环境变量透传补齐**：`docker-compose.yml` 现在把 Anthropic base URL、Ollama base URL、
  `ALLOW_PRIVATE_ENDPOINTS`、限流、字数上限、批量并发、改写超时、历史清理周期、默认 provider
  等传给 api；新增 `host.docker.internal:host-gateway`，方便 Linux 上连宿主机 Ollama
- **本地 lite 模式文档修正**：SQLite 路径改为仓库根 `./deaiify.db`（原 `./data/` 未创建会直接
  “unable to open database file”）；README 补 `.env` 复制、lite 两行配置、API key 在
  `apps/web/.env.local` 的说明
- **API key 常量时间比较**：`main.py` 的 Bearer 校验改用 `hmac.compare_digest`，避免时间侧信道
- **Web 安全响应头**：`X-Frame-Options: DENY`、`CSP frame-ancestors 'none'`、`nosniff`、
  `Referrer-Policy`、`Permissions-Policy`，降低点击劫持/嗅探面
- **安全文档补齐**：`optin` 原文明文落库、主密钥备份/换机、HTTPS 传输边界、Docker 默认数据库口令
- **自定义正则超时用例改为确定性验证**：旧用例在全量负载下期待“超时后继续匹配后面的合法串”，
  与实现契约“超时该条整条跳过”冲突，偶发失败；现把 timeout 临时压到 `1e-9` 强制走超时分支，
  断言 fail-closed、同词库普通词条仍命中、HTTP 不阻塞（`test_review_fixes.py`）
- **CI `api-int` 标准栈红灯**：`openai_env` / `ollama_env` 直接 `yield TestClient(...)` 没进 lifespan，
  每个请求各起一个 event loop，而 asyncpg 连接池绑在第一个 loop 上；第二次查词库报
  `'NoneType' object has no attribute 'send'`，被降级逻辑吞掉，表现为带不带自定义词库分数一样。
  改为 `with TestClient(...)`，PG 标准栈 238 passed，SQLite 237 passed / 1 skipped

### 新增（2026-12-14）

- **内置词库可只读浏览**：`GET /api/v1/lexicons/builtin` 除 `total` / `disabled` 外新增 `groups`
  （按 `layer × lang` 分组，每组带 `count` 与词条正文），`/lexicon` 页据此提供「浏览词条清单」面板
  （语种/层筛选 + 关键词筛选 + 点击停用/恢复）。此前 961 条内置词条在界面上完全不可见，
  用户想停用「综上所述」只能凭记忆把原词默写进输入框
- **供应商可停用/启用**：`PATCH /api/v1/providers/{id}` 支持 `enabled`；停用后该供应商从工作台与
  批量的模型下拉里消失（`resolve_for_engine` 对它一律 404「不存在或已停用」），`/settings` 行上
  显示「已停用」并可一键恢复；`set_default` 会顺手重新启用（否则「默认」指向一个不可用项），
  默认项被停用后详情区如实说明「已停用 —— 改写时不会使用」
- **`/health` 的 `store_mode` 有了第二个消费者**：`/history` 页不再用「有没有 stored_text」反推隐私模式

### 修复（2026-12-14）

- **词条 `weight` 从未参与评分**：`weight` 列存在、API 校到 `(0,10]`、DB 有列，
  `detectors/cliche.py` 却只 `len(hits) * ctx.per100`，`template.py` 同理——docs §5.6 承诺的
  「自定义词库与内置词库合并计权」是空话，一个重要词条和一个顺带词条等价。现两个检测器都按
  `Σweight × 每百字` 计分；正则层为此把 `str` 升级成 `PatternTerm(text, pattern, weight)`
  （`engine/lexicon.py`），`find_patterns` 一并返回权重。corpus AI 均分 67.9 → 69.3、人写 19.0 不变
- **手动清空正文后草稿还留着**：`components/workspace.tsx` 的草稿 effect 开头是
  `if (!text.trim()) return`——它在挂定时器**之前**就返回，于是 `draft-store` 里
  「`text.trim().length < MIN_DRAFT_CHARS` → `removeItem`」那条分支永远走不到。手动删空正文再刷新，
  顶部仍弹「已恢复上次未完成的草稿」。去掉早退，让节流定时器照常跑，删键路径复活
- **`/history` 在 optin 部署里谎报隐私模式**：`hasAnyText = items.some(i => i.stored_text)` 一个布尔
  同时当「是否 optin」和「是否有记录」，而说明条的条件又把「没有原文」挂在「有记录」上——
  optin 下用户从没勾过保存时，页头会说他处在隐私模式。改为按 `/health` 的 `store_mode` 判定，
  并区分「never 部署」与「optin 但这批没勾保存」两种空态文案
- **`store=never` 也写 `expires_at`**：`services/history.py` 的 `if settings.history_ttl_days:` 不看
  `settings.store`，而 never 模式下根本不存原文、TTL 没有清理对象（docs §8.2 只对 optin 承诺 TTL）。
  补 `and settings.store == "optin"`
- **分句把成对引号/括号里的内容切断**：`engine/segment.py` 只合并收尾引号与连续终止符，没有配对
  深度判断，`「他点点头。」她说。` 会被切成三段。现补成对 `“”‘’「」『』（）()【】《》` 与 `[…`
  的深度跟踪（ASCII `"` 无法判定开合故不收）；`…` 自身仍是终止符，`……` 照常断句
- **名词化检测漏掉「-化/-性/-度/-率/-力」这一整类**：docs §5.3 承诺的中文后缀一条都没实现，
  只有「进行+名词」骨架与英文 `-tion/-ment/-ness/-ity`。补 `_ZH_SUFFIX_PAT` 固定词白名单
  （`数字化/智能化/…化`、`重要性/可行性/…性`、`满意度/精准度`、`转化率/留存率`、`竞争力/影响力`），
  并与骨架做重叠去重，避免「进行数字化转型」被算两次
- **Playwright 在 Next 16 下整片假失败**：日志里是
  `Blocked cross-origin request to Next.js dev resource /_next/hmr from "127.0.0.1"`，
  表现为「React 不 hydrate、所有交互用例超时」。`next.config.ts` 补
  `allowedDevOrigins: ["127.0.0.1", "localhost", "::1"]`（生产构建不受影响）

### 新增（历史）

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
- **工作台补上「复制」**：`apps/web/lib/clipboard.ts` 导出 `copyText()` / `downloadText()`，编辑区下方
  「复制全文」、版本 Tabs 旁「复制这一版」（批量页原有的一套实现抽出来两处共用）。`navigator.clipboard`
  在非安全上下文（自建部署常见的 `http://192.168.x.x:3000`）下是 `undefined`，直接用会静默失败，
  所以补了 `document.execCommand("copy")` 兜底，两条都失败才提示「改用导出」。提示走独立的
  `copyNotice`（绿色 `role="status"`，2.6s 自散）——**复制不代表采纳**，塞进 `adoptedFrom` 会让
  「已采纳」在复制后消失
- **单版本「重新评分」**：对已完成正文再跑一次 `POST /analyze`。SSE 里的 `score` 帧是服务端在闸门
  那一刻、用**当次请求的词库**算出来的，用户在页面上改了词库它不会变；重评分用**当前**词库组合，
  所以分数会真的动，而且纯本地、不花模型 token。只刷新 `scoreAfter` / `delta`，正文、gate 结论、
  `attempts` 一概不动；`scoreBefore` 缺失时保留原 `delta`，不凭空造一个。同一时刻只允许一版在算
  （`rescoringRef` 做重入闸——state 更新是异步的，连点会同时进两次）
- **本地草稿持久化**（`apps/web/lib/draft-store.ts`，`DRAFT_KEY = "deaiify:draft:v1"`）：刷新页面正文
  还在。只存正文不存评分结果（评分本地算的，重算比缓存可信；`findings` 的下标与正文是一对，
  缓存后错位会让高亮标到别处）；写入节流 800ms（`localStorage` 是同步 IO），`text.trim().length < 8`
  时删键而不是存空串；恢复走「挂载后 `setTimeout(0)` 再读」避免 hydration 不一致，恢复后给一条可
  「知道了 / 丢掉草稿」的提示条
- **历史页可以往回翻**：`GET /history` 新增 `offset`（`Query(ge=0)`，契约仍是裸数组），前端改成
  「加载更多」：拿满一页就认为可能还有下一页，`offsetRef` 记已加载条数（`ref` 而不是读 `items.length`，
  `await` 之后要的是**发请求那一刻**的 offset），追加时按 `id` 去重（翻页期间有新记录写入时 offset 会
  错位）；删单条时**就地摘掉这一行**而不是 `reload()`——整页重拉会把已翻到的后几页一起丢掉。
  翻过页后「一键清除」改称「一键清除全部」并说明包含未加载的更早记录
- **批量只重跑失败的那几条**：`POST /batch/{job_id}/retry`，失败的条目就地复位成 `pending` 走同一条
  `_run_job` 路径（所以进度统计、落库、历史、闸门行为与首次执行完全一致），成功条目原样保留——
  一批 50 条挂 3 条时不必重建整批、不必为 47 条重付模型费用。原文按隐私约定不落库，重试所需的
  `req` 留在进程内存（`_REQS[job_id]`）并与 `_RESULTS` **同生共死**（`_remember()` 裁剪时一起 `pop`，
  否则被裁掉的原文会永远留在内存里）。三种前置条件不满足都走 409：`batch_busy` / `batch_not_retryable`
  / `nothing_to_retry`；并发检查放在同步函数 `start_retry()` 里（检查与 `_RUNNING.add()` 之间不能有
  `await`，否则同一瞬间的两个重试请求可能都通过检查）
- **e2e 从 32 例扩到 41 例**（10 个 spec）：新增 `workspace-tools.spec.ts`（4，复制真的进剪贴板 /
  重新评分 / 草稿刷新恢复与丢弃）、`history-paging.spec.ts`（3，首屏 50 行、翻页去重、删一行不丢后几页）、
  `batch-retry.spec.ts`（2，`[[FAIL]]` 造失败后只重跑失败段、任务详情不会「失败 N 条 + 100%」）；
  2026-12-14 再补 4 例到 **45 例 / 11 spec**（`settings.spec.ts` 2 + `workspace-tools` 的「清空即删草稿」
  1 + `lexicon.spec.ts` 的内置词条浏览 1）

- **界面整体重做：「红笔 · 纸稿」**（`apps/web/app/globals.css` + 全部 12 个组件）。原来的界面是
  一套通用 SaaS 灰白圆角（`zinc-*` + `rounded-full` + 卡片阴影），而产品做的事恰恰是「去掉 AI 味」——
  界面自己长成了模板，说服力是负的。改为校对台语义：暖纸底 + 墨色字 + 朱红校对标色、宋体承担
  标题与数字、方角细边、虚线装订线、印章式档位徽标、马克笔划线高亮；深色模式同步换纸为墨。
- **`/settings` 重做成「供应商列表 + 添加向导」**：原来是一屏平铺的表单，配置第二个供应商时
  分不清正在编辑谁。左侧列出已配置项（含默认标记与密钥状态点），右侧详情；「+ 添加供应商」
  进预设网格（DeepSeek / 智谱 / Kimi / MiniMax / 百炼 / OpenAI 官方 / Anthropic / 商汤日日新 /
  Ollama / 任意 OpenAI 兼容，共 10 个预设），点一个再填 key。保存前可「测试连通性」列出可用模型，不消耗 token

### 修复

- **词库列表一次瞬断就永久消失**：工作台的词库组是 `useEffect([])` 里一次 `fetchLexicons()` 拉回来的，
  `catch` 里只有一行注释。这条请求与改写流共用同一条 Next→FastAPI 代理，代理重启 / 限流 429 /
  SSE 长时间占住连接，任何一次瞬断都会让**整个词库组从顶栏消失**（`lexicons.length > 0` 才渲染），
  用户看到的是"我刚建的词库没了"。改为失败后隔 1.2s 补发一次，两次都失败才按"没有词库"处理
  （仍不弹错——词库是增强项，不该挡住评分与改写）；清理函数同时 `clearTimeout`，避免组件卸载后
  补发的那一次把结果 `setState` 到已卸掉的树上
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
- 测试计数校准（以实测为准）：后端 206 passed / 1 skipped，前端 91 个 Vitest（11 files），e2e 41 例
  （`npx playwright test --list` 为准；`smoke.spec.ts` 里 5 个页面可达用例由 `for` 循环生成）
- 交接文档补 §2.19（词库列表瞬断）、§4.4（e2e 三个坑：`window.confirm` 默认 dismiss、别拿可见文本
  当去重指纹、Δ 徽标晚于「采纳」出现）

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
