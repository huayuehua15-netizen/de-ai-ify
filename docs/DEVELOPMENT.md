# de-ai-ify 开发文档

> **文档版本** v0.16 · **最后更新** 2026-12-14（Asia/Shanghai）· **状态** M0–M5 全部实现，CI 五 job + Docker 双矩阵全绿，v0.2.0 已发布；v0.3 起支持自定义风格
> **一句话**：一个可完全自托管的开源工具，用于检测并去除 AI 生成文本的"AI 味"，让 AI 辅助写作更自然、更具体、更像人写的。
> **修订**
> - **v0.16（2026-12-14）**：双 agent 只读审计（web 8 条 / api 12 条差异）逐条落地。其中 **8 条是代码真缺口**，其余校准文档。
>   ① **词条权重真的参与评分**（`engine/detectors/cliche.py`、`template.py`）：此前 `weight` 列存在、API 校到 `(0,10]`、DB 有列，两个检测器却只数条数——「自定义词库与内置词库合并计权」是空话。现按 `Σweight × 每百字` 计分；正则层为此把 `str` 升级成 `PatternTerm(text, pattern, weight)`（`engine/lexicon.py`），`find_patterns` 一并返回权重。
>   ② **`expires_at` 只在 optin 写**（`services/history.py`）：`store=never` 下不再写 TTL——那不是隐私内容，没有过期删除的理由。
>   ③ **分句认引号与括号**（`engine/segment.py`）：成对 `“”‘’「」『』（）()【】《》` 未闭合前不切句，`[…` 深度同理；ASCII `"` 因无法判定开合不收。
>   ④ **名词化检测补中文后缀白名单**（`detectors/nominalization.py`）：`数字化/智能化/…化`、`重要性/可行性/…性`、`满意度/精准度`、`转化率/留存率`、`竞争力/影响力` 等固定词，且不与「进行+名词」骨架重复计数。
>   ⑤ **内置词库可只读浏览**（`engine/lexicon.py` 的 `built_in_groups()` → `GET /lexicons/builtin` 的 `groups` → `/lexicon` 页的「浏览词条清单」面板）：909 条内置词条此前连看都看不到，想停用某条只能凭记忆默写原词。
>   ⑥ **`/history` 的隐私判定改问 `/health`**：原来用「有没有 stored_text」反推 `store===never`，optin 下没勾保存的正常情况会被误报成隐私模式。
>   ⑦ **草稿删键分支复活**（`components/workspace.tsx`）：effect 里的 `if (!text.trim()) return` 早退让「删空正文 → 删草稿」成死代码，手动清空后刷新又弹「已恢复上次未完成的草稿」。
>   ⑧ **供应商可停用**（`services/providers.py` + `/settings` + 工作台下拉）：停用项从模型下拉消失、`set_default` 自动重新启用、默认项被停用后详情区如实说明。
>   另修 Playwright 在 Next 16 下的整片假失败：`_next/hmr` 被 `allowedDevOrigins` 拦，表现为「React 不 hydrate」。测试基线：后端 **216 passed / 1 skipped**、前端 **91（11 files）**、e2e **45（11 spec）**。
> - **v0.15（2026-12-13）**：补齐五处「README / 文档承诺了、界面却没做」的缺口，一次收口。
>   ① **复制改写结果**：新增 `apps/web/lib/clipboard.ts`（`copyText` / `downloadText`，`navigator.clipboard` 在非安全上下文是 undefined，必须回退 `execCommand("copy")`；下载要延后一拍 revoke 否则部分浏览器取消），工作台补「复制全文」与「复制这一版」，批量页改为复用同一份实现，轻提示走独立 `copyNotice`（不占错误位、不冒充「已采纳」）。
>   ② **重新评分**：版本 Tabs 补「重新评分」——对已完成正文重跑一次 `POST /analyze`，刷新 `scoreAfter` / `delta`，正文、gate 结论、attempts 一概不动（那三样是改写当时的事实）。纯本地、不花模型 token；用**当前**词库组合，所以改了词库分数会真的变。同刻只允许一个（`rescoringRef` 重入闸，state 更新异步、连点会进两次）。
>   ③ **草稿本地持久化**：新增 `apps/web/lib/draft-store.ts`（`DRAFT_KEY = "deaiify:draft:v1"`，JSON 带版本号与时间戳，`MIN_DRAFT_CHARS = 8`，解析失败一律当没有草稿），工作台恢复时给一条可「知道了 / 丢掉草稿」的提示条，写入节流 800ms，清空时连草稿一起删。**只存正文不存评分结果**：findings 里的下标与正文是一对，缓存下来的下标一旦错位高亮就会错到别处。
>   ④ **历史分页**：`GET /history` 增加 `?limit&offset`（默认 50/0，上限 200），`/history` 页改成「加载更多」式向后翻 + 按 id 去重（翻页期间有新记录写入时 offset 会错位，去重兜住重复、漏掉的刷新即回），底部文案区分「已加载 N 条」与「共 N 条」，一键清除在翻过页后改称「一键清除全部」并提示包含未加载的更早记录。
>   ⑤ **批量重试**：新增 `POST /batch/{job_id}/retry`，把该任务里失败的条目就地复位成 `pending` 重跑，成功的条目（正文/分数/attempts）原样保留——一批 50 条挂 3 条时不必重建整批、不必为 47 条成功结果重付模型费用；三种前置条件不满足走 409（`batch_busy` / `batch_not_retryable` / `nothing_to_retry`）。
>   测试基线：后端 **206 passed / 1 skipped**（新增 `test_api_batch.py` 6 例重试用例、`test_privacy_history.py` 3 例分页用例），前端 **91（11 files）**（新增 `draft-store.test.ts` 14 例）。
> - **v0.14（2026-12-07）**：界面从通用 SaaS 灰白（`zinc-*` + `rounded-full` + 卡片阴影）整体重做为「红笔 · 纸稿」校对台语义——暖纸底 + 墨色字 + 朱红校对标色、宋体承担标题与数字、方角细边、虚线装订线、印章式档位徽标、马克笔划线高亮；深色模式同步换纸为墨。`/settings` 同步重做为「供应商列表 + 添加向导」（左列表含默认标记与密钥状态点，右侧详情，新增供应商走预设网格）。组件类一次性收敛到 §10.1 那组语义类，组件里不再出现颜色工具类。同时把顶栏主按钮被挤出视口 400px 的 bug 一并修掉：无层 CSS 永远压过 Tailwind v4 的 `@layer utilities`，所以 `.field` / `.btn` / `.chip` 等组件类必须待在 `@layer components` 里。
> - **v0.13（2026-12-06）**：按代码校准 §5.1 / §5.5 / §6.2 / §6.3 / §6.5 / §7.2 / §7.3 / §7.4 / §9 / §12.2 / §12.3，并补上文档承诺但代码缺的几处（`DELETE /history/{id}` 单条删除、`proxy.ts` 服务端注入鉴权头、`/health` 的 `store_mode` 与 `batch` 段、`DEAIIFY_WEIGHTS_FILE` 权重覆盖、`purge_expired` 启动钩子、`deaiify.toml` 配置层、`lex add` / `lex import`、`serve --api-docs`）。§5.4 的「权重可被高级用户覆盖」从空话变成可用开关。
> - **v0.12（2026-12-06）**：批量页补上单条字数上限的可见性。后端是按条校验的（`api/routers/batch.py`：`if len(item.text) > settings.max_text_chars` → `invalid_text`「第 N 条超过 X 字上限」），只要一条超就整批 400；而 `/batch` 页只有总字数（`totalChars`），上限 `limits.max_text_chars` 从 `/health` 拿——工作台读了、批量页没读。于是用户粘一篇长文，点「开始改写」→ 弹一句「第 3 条超了」→ 自己回去数到第 3 条。新增 `apps/web/lib/draft-limits.ts`（`oversizedIndexes` / `oversizeWarning`，9 例单测）与 `batch.spec.ts` 第 4 例：清单标红写明超出多少、提交按钮置灰、提示指明「第 1 条 20,001 字」；拆短后立刻恢复可提交。前端单测 68 → **77（10 files）**，e2e 31 → **32**。
> - **v0.11（2026-12-06）**：修一处「后端先有、前端漏了」的契约缺口——`RewriteRequest.styles` 的 `max_length=6` 与三个请求体 `lexicon_ids` 的 `max_length=20` 早就写在 `api/schemas.py` 里，但工作台与 `/batch` 的 chip 是 `[...prev, id]` 无限追加：内置 5 种风格 + 2 个自定义全勾上就是 7 个，提交时才被 pydantic 拦成 422，界面上只剩一句「改写失败：…」。新增 `apps/web/lib/selection.ts`（`MAX_STYLES` / `MAX_LEXICONS` / `toggleCapped` / `atCapBlocking`）供两页共用，到顶后未选中的 chip 置灰并 `aria-disabled`，已选中的仍可取消；配 6 例单测。§10.2 补上这条交互与实现注记。前端单测 62 → **68（9 files）**。顺带删掉 `apps/web/public/` 里 create-next-app 留下的 5 个零引用 SVG（`file` / `globe` / `next` / `vercel` / `window`，`git grep` 在 md/json/mjs/yml/ts/tsx/css 里对它们零命中）。
> - **v0.10（2026-12-06）**：继续按代码校准文档。§5.1 的输入输出契约写的是 `custom_lexicon: Lexicon | None`，实际参数是 `extra_terms` / `disabled`（引擎保持零 I/O，只认 `Term` 列表与停用集合），返回值也漏了 `band_label` 与三个 `text_register*` 字段；顺手修掉一处失效引用（`§5.8` 不存在，文体感知在 §5.4.1）。§9 仓库结构按 `git ls-files` 重列——`components/highlight-layer` 根本不存在（高亮层是 `editor.tsx` 内部 overlay），`lib/` 实际 8 个文件而非 4 个。§12.2 的 Compose 结构图里画着 `ollama` 服务与 `local-llm` profile，**实际只有 `full` 一个 profile**（`db`/`redis` 属默认组），附录 A 术语表与 §15 M5 交付的「双 profile」同样改正，并补上容器内连宿主 Ollama 的正确做法（`host.docker.internal`）。
> - **v0.9（2026-12-06）**：补上 `/styles` 的 e2e——它此前和 `/batch` 一样，只有 `smoke.spec.ts` 里「页面可达」一条，而自定义风格这条路横跨三处（`/styles` 表单 → `fetchStyles()` 的 id→名字映射 → 工作台 chip 与版本 Tabs 的 `labels`），任何一环断掉页面都不报错，只是显示成 32 位 hex 或干脆不出现。新增 `apps/web/e2e/styles.spec.ts`（2 例）：建 → 工作台 chip 显示人类可读的名字并可勾选 → 改名后 chip 跟着变 → **清空描述真的被清空**（钉住 §15 M5 记录的那个 `PATCH` 静默 bug）→ 删除后消失；以及内置风格只读、新建态没有删除按钮。e2e 总量 29 → **31**。
> - **v0.8（2026-12-06）**：兑现 §5.4 那句「权重存放在 `engine/weights.json`，**可被高级用户覆盖**」——此前 `engine/analyze.py` 把路径写死成 `Path(__file__).parent / "weights.json"`，装好之后想调权重只能去改 site-packages，升级即丢。现由 `DEAIIFY_WEIGHTS_FILE`（或 `deaiify.toml` 的 `weights_file`）指定，默认仍读内置文件；四条护栏：未知维度名直接报错（写错 `cliches` 只会让该维度悄悄变 0 权重，分数看着正常却漏一个维度）、权重必须是非负数字、Σw 必须为正、按 `(路径, mtime)` 缓存所以改完文件不必重启进程。`deaiify doctor` 现在会打印实际读的是哪个文件（`weights=内置 …` / `weights=覆盖 …`）并在文件坏掉时以退出码 2 失败——「改完权重到底有没有生效」从此可验证。测试基线随之变为后端 **197**（新增 `tests/test_weights.py` 15 例）。
> - **v0.7（2026-12-06）**：补齐三处「文档写了、代码没有」的契约——`DELETE /history/{id}` 单条删除（§4.3 自 v0.1 就承诺，实现里只有一键清除，现补端点 + `/history` 每行删除按钮）；`apps/web/proxy.ts` 服务端注入 `Authorization`（否则一开 `DEAIIFY_API_KEY` 网页全线 401，见 §7.5、§12.2）；`/health` 暴露 `store_mode` 让工作台在 `optin` 下显示单次保存勾选（§7.1、§10.1）。清理 provider 层零引用死代码（`_iter_to_text` / `ProviderCapabilities`）并修 `api/ratelimit.py` 的过时 docstring。按代码重写 §6.4 模型适配层接口、§6.5 客户端断连机制、§5.2 `jieba` 说明。**反向修正三处「文档比代码更能干」的前端描述**：§10.2 的「findings 虚拟化」实际是后端 `_MAX_FINDINGS = 200` 封顶 + 全量渲染；§10.3 的高亮方向写反了（真实是「光标 → 卡片」，overlay 是 `pointer-events-none`，`<mark>` 点不到）；§10.4 的「Diff 建议气泡」从未实现也不打算实现（`Finding` 下标指向原文，改写稿已被 LLM 重排，无稳定对齐）。补上 §14 承诺的 `.github/dependabot.yml`（npm + pip + actions，每月）与 §13.1 承诺的 `scripts/bench-analyze.mjs`（`pnpm bench:api`，本机实测中位数 14.7ms）。测试基线校准为后端 196、前端 62、e2e 29。另补 `/batch` 的结果导出（§10.1）与本地模型耗时提示（§3.2）——批量页此前只能逐段手抄。
> - **v0.6（2026-12-01）**：补齐 §11 承诺但未实现的 CLI 契约——`deaiify.toml` 配置层（优先级 env > .env > TOML > 默认值，敏感项不读配置文件）、`lex add` / `lex import`、`serve --api-docs`（文档页默认关闭）；修 `_term_row` 丢弃 `layer` 字段的 bug（自定义词条曾全部退化为 `cliches` 层）。同步 §9 仓库结构、§15 测试计数与 §11 命令表。同时兑现两处「文档有、代码无」的承诺：`purge_expired` 接进启动钩子并按 `DEAIIFY_HISTORY_PURGE_INTERVAL_S` 周期执行；`DELETE /history` 在 SQLite 下补 `VACUUM`（§8.2）。`/health` 增加 `batch` 段暴露进程内结果缓存占用；`/lexicon` 页补词库改名/描述/语言编辑（原先后端有 `PATCH` 而前端无入口）。另修 `PATCH /styles` 与 `PATCH /lexicons` 无法清空可选文本字段的静默 bug（显式 `null` 曾被当成"没传"）。最后补上第三处「文档有、代码无」：`/health` 暴露 `store_mode`，工作台在 `optin` 下给出「保存这次原文」勾选——此前 Web 端从未传 `store`，`optin` 模式在 UI 上等于没开（§4.3、§10.1）。
> - **v0.5（2026-11-24）**：自定义改写风格落地——`rewrite_styles` 表 + `/styles` CRUD + Web `/styles` 页；内置 5 种保持只读（代码内定义）。改写/批量/CLI 均可按 id 使用自定义风格（§6.1、§7.1、§8.1、§10.1）。
> - **v0.4（2026-11-23）**：按代码实现修正存储/限流/前端类型的描述——Redis 当前只参与健康检查，限流与批量队列都在进程内（§3.2、§3.3、§4.1、§7.5、§12.3、§16 R7）；`packages/api-types` 代码生成未落地，前端类型为手写（§7.1）。补 v0.2.0 发布状态。
> - **v0.3（2026-11-23）**：把 §15 全部实现注记同步到最新——M2 接入商汤日日新 Token Plan 并补齐真实改写实测（§15 M2）；M3 e2e 扩到四个 spec、假上游与隐私落库检查接进 CI（§13、§14.3、§15 M3）；M4 批量真机端到端实测、措辞改为"10 段文本"（§15 M4）；M5 CI/Docker 全绿实测记录（§15 M5）。并修正若干文档与实现不一致处：内置风格为 5 种（`custom` 未实现）、供应商预设 10 个（含商汤日日新）、`.pre-commit-config.yaml` 的实际内容（ruff + UTF-8 编码自检 + Conventional Commits，无 prettier）。
> - **v0.2**：核实存储选型——PostgreSQL/Redis 实为本机 Docker 内**已有镜像**（v0.1 只查了 PATH/服务/端口、未启动 Docker，误判为未安装），改回用户原始设想的 PG+Redis 标准栈；SQLite 降为无 Docker 备选（§2.1、§3.3、§12）。

---

## 0. 文档目的与阅读对象

本文档是 de-ai-ify 的**唯一权威开发文档**，目标读者：

- **核心开发者**：按本文即可完成 M0–M5 全部实现，无需再向作者询问设计问题；
- **贡献者**：第 2、9、13、17 节是上手必读；
- **运维/自托管用户**：第 12 节是唯一需要阅读的章节。

阅读顺序建议：1 → 2 → 3 → 4 → 5（核心）→ 7 → 8 → 15。

---

## 1. 项目概述与差异化定位

### 1.1 要解决的问题

大模型生成的文本普遍存在"AI 味"，用户拿到结果后仍需手动改写，痛点具体表现为四类：

| 症状 | 举例 | 本质 |
|---|---|---|
| 套话多 | 综上所述、值得注意的是、在当今……的背景下 | 高频模板短语堆叠 |
| 空泛、无信息量 | 具有重要意义、赋能行业发展 | 缺少实体、数字、具体名词 |
| 结构重复 | 首先…其次…最后、不仅…而且…、每段字数接近 | 段落骨架与句长高度同质 |
| 句长均匀、连接词泛滥 | 每句 25–35 字，然而/因此/此外高频，名词化严重 | 句法节奏单一、书面名词化 |

### 1.2 目标用户与场景

1. **个人写作者/自媒体**：把 AI 草稿改到能直接发；
2. **技术/学术作者**：保留专业性，去掉空话与排比；
3. **团队与小公司**：内网自托管，内容不外流；
4. **开发者**：直接调 REST API / CLI，接入自己的写作流水线。

### 1.3 功能范围（v1）

**In（v1 必须交付）**

- AI 味评分（0–100，含分维度解释）
- 特征高亮（逐处标注原因与修改建议）
- 一键改写，输出多个风格版本
- Diff 对比（原稿 ↔ 改写稿，词级）
- 自定义词库（内置词库 + 用户增删改、导入导出）
- 模型/风格选择（OpenAI / Anthropic / Ollama / 任意 OpenAI 兼容端点）
- 隐私模式（**默认不保存原文**）
- 流式输出与批量处理
- Web、REST API、CLI、Docker 自托管四种使用入口

**Out（v1 明确不做）**：见 §17.3 非目标。

### 1.4 竞品对比与差异化

| 项目 | stars | 形态 | 我们的差异 |
|---|---|---|---|
| [Nutlope/hallmark](https://github.com/Nutlope/hallmark) | ~30k | Web 工具 | 我们提供**可解释的本地评分** + API/CLI + 自托管 |
| [petergyang/no-ai-slop](https://github.com/petergyang/no-ai-slop) | ~12k | 写作规则 | 规则是静态文档；我们是**可执行的评分与改写流水线** |
| [lynote-ai/humanize-text](https://github.com/lynote-ai/humanize-text) | ~3.4k | Python 库 | 我们是**完整应用**（Web/API/CLI/多模型/词库/diff） |
| [hylarucoder/ai-flavor-remover](https://github.com/hylarucoder/ai-flavor-remover) / [yetone/kill-ai-slop](https://github.com/yetone/kill-ai-slop) | ~1.2–1.4k | 单点工具 | 我们有**分维度评分 + 高亮证据 + 多版本并行** |

**差异化主张（README 首段的三个关键词）**

1. **可解释**：不是给一个黑箱分数，而是逐句给出"哪一句话、因为什么、怎么改"；
2. **自托管、默认隐私**：评分纯本地完成，原文默认不落库；
3. **多入口**：同一引擎同时服务 Web、REST API、CLI。

### 1.5 命名说明

GitHub 上已存在同名 `de-ai-ify` 仓库（不同 owner，如 `hanzoskill/de-ai-ify`、`cla1redonald/de-ai-ify`）。**同名仓库在不同账号下合法可用**，不影响发布；若希望更强唯一性，备选名 `deaiify`、`de-ai-ify-app`，需在创建仓库时最终确认。

---

## 2. 本机环境勘察结论（技术栈决策依据）

本节全部为 **2026-10-15 实机探测结果**，是第 3 节技术选型的直接依据。

> **2026-11-03 迁移注记**：仓库已迁至新机器 `C:\Users\ddntq\Desktop\de-ai-ify`（非 OneDrive，§2.3 A 风险解除）。下表为旧机器（`C:\Users\niu`）快照，与当前机器的差异：uv 已在 PATH（`%LOCALAPPDATA%\Programs\Python\Python313\Scripts`）、Node v22.22.3（仍满足 ≥20.9）、pnpm 12.14、Docker 与 Ollama 当前未安装/未运行（开发用 lite 模式即可）。（`jieba` 已于 2026-12-06 移出依赖，原先那条 `uv sync --no-install-package jieba` 的绕法不再需要，见 §5.2 注。）

### 2.1 环境事实清单

| 项 | 探测结果 | 结论 |
|---|---|---|
| Node.js | v24.2.0（nvm，`D:\Project\Env\nvm\nodejs`） | 满足 Next.js ≥20.9 要求 |
| pnpm / npm | pnpm 12.6.0 / npm 11.3.0；registry 已设 `https://registry.npmmirror.com` | 前端包管理用 **pnpm**，镜像已就绪 |
| TypeScript | 全局 5.9.2（npm 上另有 7.x 原生编译器，生态兼容性未验证） | **锁定 5.9.x**，不用 7.x |
| Python | `python3.13` = 3.13.14；`python` = 3.11.9（均为 WindowsApps 商店版） | 后端用 **3.13**，经 uv 管理 |
| uv | 0.12.7；实测 `uv venv --python 3.13` + `uv pip install fastapi` 成功（PyPI 可达） | **用 uv 做 Python 环境与依赖管理**（本机无 poetry） |
| PostgreSQL / Redis | **本机 Docker 镜像内已有**：`postgres:15-alpine`、`pgvector/pgvector:pg16`、`redis:7-alpine`/`redis:alpine`/`redis:6-alpine`；宿主机无原生服务 | 用 Docker 实例作标准栈，见 §3.3 |
| Docker | Docker Desktop 4.53（引擎 29.0.1）已装，**默认未启动**，需手动打开；Docker Hub 连接被重置，**本地已有镜像可免拉取** | 启动后 `docker compose -p deaiify up -d db redis` 即得 PG/Redis，见 §12.1 |
| Ollama | 0.33.3；本地已有 `qwen2.5:7b`（约 4.36 GB）；服务未运行 | 本地模型可用作改写/评测，**需先 `ollama serve`** |
| GPU | 无 `nvidia-smi` → **无独立 GPU** | 本地推理走 CPU，慢，见 §16 风险 |
| 包管理工具 | **无 make / just / poetry** | 任务入口用 **pnpm scripts + uv run + PowerShell 脚本** |
| GitHub CLI | **无 gh**；git 2.53.0 已配置 ssh 密钥与凭据管理器 | 发布用 `git push`，CI 用 GitHub Actions |
| 网络 | npm / PyPI / GitHub API / nextjs.org **可达**；github.com 网页与 Docker Hub **偶发超时/重置** | 依赖安装无障碍；文档与镜像拉取需给重试建议 |
| 硬件 | AMD64，18 逻辑核；工作区位于 `C:\Users\niu\OneDrive\Desktop\de-ai-ify`（**OneDrive 目录内**） | OneDrive 风险见 §2.3 |
| 工作区 | 当前**完全为空**（无 .git、无代码） | 从零脚手架起步 |

### 2.2 由此确定的技术栈

```
前端  Next.js 16.4 (App Router + Turbopack) + React 19 + TypeScript 5.9 + Tailwind CSS 4 + shadcn/ui
后端  FastAPI 0.143 + uvicorn 0.54 + Pydantic v2（Python 3.13，uv 管理）
存储  PostgreSQL 15 + Redis 7（Docker 本地镜像，开发/部署标准栈）
      SQLite + 进程内队列 = 无 Docker 的零配置备选（演示 / CI / 单机分发）
模型  统一适配层 → OpenAI / Anthropic / Ollama / 任意 OpenAI 兼容端点
入口  Web + REST API + CLI（Typer）+ Docker Compose
```

> **决策原则**：技术栈按本机实际安装情况决定。经 v0.2 核实，PostgreSQL/Redis **已在本机 Docker 镜像中**（`postgres:15-alpine`、`redis:7-alpine` 等），故按用户原始设想以 **PG+Redis 为标准栈**；同时保留 SQLite+进程内队列的 lite 模式，保证无 Docker 也能零配置跑通核心功能——"标准栈完整跑、lite 模式随处跑"。

### 2.3 环境注意事项

**A. OneDrive 目录风险（重要）**

工作区在 OneDrive 同步目录内，会带来：

1. `node_modules`、`.next`、`.venv` 被同步监视 → CPU/IO 抖动、构建变慢、文件占用冲突；
2. Windows 传统 260 字符路径限制（`node_modules` 深层路径易触发）；
3. 删除/重命名时偶发同步冲突产生 `- conflict` 副本。

**对策（写入 `.gitignore` + README 快速开始）**：

- `.gitignore` 必含：`node_modules/`、`.next/`、`.venv/`、`__pycache__/`、`data/*.db`、`.pnpm-store/`；
- 启用长路径：管理员执行 `reg add HKLM\SYSTEM\CurrentControlSet\Control\FileSystem /v LongPathsEnabled /t REG_DWORD /d 1`；
- 建议中长期把仓库迁到非同步盘（如 `D:\Projects\`）；OneDrive 设置中将该文件夹设为"始终保留在此设备上"；
- `uv` 缓存若在受限环境中报权限错（`拒绝访问`），设置 `UV_CACHE_DIR` 指向同步区外（如 `%LOCALAPPDATA%\uv\cache`）。

**B. 无 GPU、CPU 推理**

本地 `qwen2.5:7b` 走 CPU：改写一个 2000 字文档预计 **30–120 秒**（18 逻辑核）。文档与 UI 中必须如实标注耗时预期，并默认推荐云模型、本地模型作为隐私兜底选项。

> **实现注记（2026-12-06）**：此前只有这句话，UI 里没有任何提示（`grep -E '预计|耗时' apps/web` 零命中）。
> 现由 `apps/web/lib/model-hint.ts` 统一判定：`kind === "ollama"` 时工作台顶栏显示「本地模型较慢」
> 徽章（`title` 写全 `30–120 秒`），批量页在参数行给出「本地模型每条要 30–120 秒，整批会更久」。
> 只按 `kind` 判定、不按 `base_url`：自建 OpenAI 兼容端点也可能慢，但那是用户自己的部署，提示反而误导。

**C. 网络连通**

- GitHub 网页与 Docker Hub 在本网络偶发不可达 → 仓库创建、镜像拉取均需"重试"预期；
- Docker Hub 不可达时的镜像获取建议（写入部署文档）：为 Docker daemon 配置 `registry-mirrors`，或在可联网机器 `docker pull` + `docker save/load` 传输；
- **本项目所需镜像本机已全部具备**（`postgres:15-alpine`、`redis:7-alpine`），compose 直接 pin 本地 tag，不依赖拉取。

**D. Docker Desktop 启动副作用（2026-10-15 实测）**

- Docker Desktop 默认不自启；启动后按各容器 `restart` 策略**连带恢复其他项目**（实测一次拉起 dify 全家桶、mianba、inkverse-mysql 等十余个容器）；
- 本项目一律用项目名隔离启动：`docker compose -p deaiify up -d …`，只动自己的容器；
- **端口冲突实测**：宿主 `6379` 已被他项目 `mianba-redis` 占用 → 本项目 Redis 映射到 `127.0.0.1:6380`，PostgreSQL 映射到 `127.0.0.1:5433`，避免与现有容器争抢标准端口。

### 2.4 环境自检（发给贡献者的第一条命令）

```powershell
# scripts/check-env.mjs（M0 实现；pnpm check:env 调用）
node -v            # ≥ v20.9，本机 v24.2.0
pnpm -v            # ≥ 9，本机 12.6.0
uv --version       # 本机 0.12.7
git --version
docker info        # 可选：不通则只用 lite 模式
```

---

## 3. 技术选型与版本锁定

### 3.1 前端

| 组件 | 版本 | 用途 | 理由 |
|---|---|---|---|
| next | 16.4.x | 框架 | 本机已验证最新稳定线；App Router + Turbopack，`pnpm create next-app --yes` 默认即 TS/Tailwind/ESLint |
| react | 19.3.x | UI | Next 16 默认 |
| typescript | ~5.9 | 语言 | 本机全局 5.9.2；7.x 为原生编译器，生态未验证，**不采用** |
| tailwindcss | 4.3.x | 样式 | 与 shadcn/ui 4.x 配套（CSS-first 配置） |
| shadcn / @radix-ui | shadcn 4.x | 组件基座 | 可拷贝源码，无黑箱依赖，利于开源二次修改 |
| zod | 4.6.x | 输入校验 | 与 React Hook Form / API 层共享 schema |
| diff（jsdiff） | 9.0.x | Diff 对比 | 纯 JS，词级/字符级 API 完整 |
| @tanstack/react-query | 5.104.x | 服务端状态 | 请求去重、重试、SSE 集成 |
| lucide-react | 1.x | 图标 | 开源协议宽松 |
| vitest | 5.x | 单测 | 与 Vite 生态同构 |
| @playwright/test | 1.65.x | E2E | 浏览器冒烟 |

**不引入**：Redux（react-query 足够）、Monaco（文本框场景过重，v2 再议）。

> **实现注记（2026-12-01 校准）**：上表是**选型决策记录**，其中几项最终没装，实际
> `apps/web/package.json` 的依赖只有 `diff` + `next` + `react` + `react-dom`，
> 以及 devDeps 的 `tailwindcss` / `typescript` / `eslint` / `vitest` / `@playwright/test`：
>
> - **`@tanstack/react-query` 未引入**：页面状态都是组件内 `useState` + `lib/api.ts`
>   的裸 `fetch` 包一层。真实需要的只是"防抖 + 可中断"（编辑器用 `AbortController`
>   丢弃过期响应），一个缓存层换不来这点复杂度。SSE 流式更不适合塞进 query cache。
> - **shadcn / `@radix-ui` 未引入**：组件是手写 Tailwind（`components/*.tsx`），
>   没有 design-system 依赖，克隆即用、无需 `components.json` 与 CLI 生成。
> - **zod 未引入**：请求体校验放在后端 Pydantic（唯一真相），前端只做人脸级校验
>   （`lib/styles.ts` 的 `validateStyleForm` 等纯函数，有单测）。
> - **lucide-react 未引入**：图标是内联 SVG（总共用了不到 10 个）。
> - **`@node-rs/jieba` 未引入**：中文 Diff 直接退化为字符级 `diffChars`
>   （`lib/diff.ts`），无原生模块 = 无跨平台构建坑；这也让 §10.4 里"与后端 jieba
>   同种子词库"的要求自然消失。
>
> 保留上表的意义：这些是当时评估过的候选，写下来是为了**下次不必重新评估一遍**。

### 3.2 后端

| 组件 | 版本 | 用途 |
|---|---|---|
| fastapi | 0.143.x | Web 框架、OpenAPI 自动文档 |
| uvicorn[standard] | 0.54.x | ASGI 服务器 |
| pydantic-settings | 2.16.x | 环境变量配置 |
| sqlalchemy | 2.1.x | ORM（async） |
| alembic | 1.20.x | 数据库迁移 |
| aiosqlite | — | lite 模式 SQLite 驱动 |
| asyncpg / psycopg[binary] | 0.32 / 3.3 | PostgreSQL profile 驱动 |
| httpx | 0.28.x | 调用模型 API（连接池、超时） |
| sse-starlette | 3.5.x | SSE 流式响应 |
| openai | 3.31.x | OpenAI 及**一切 OpenAI 兼容端点**（含 vLLM/DeepSeek/Ollama 兼容口） |
| anthropic | 1.14.x | Anthropic 官方 SDK |
| typer | 0.27.x | CLI |
| orjson | 3.13.x | 热路径 JSON 序列化 |
| tenacity | 9.2.x | 模型调用重试/退避 |
| redis | 8.1.x | 标准栈健康检查与后续扩展预留（当前限流/批量队列仍在进程内，见 §3.3） |
| pytest / pytest-asyncio / respx | 9.1 / 1.4 / 0.23 | 测试 |
| ruff | 0.17.x | Lint + Format |

**关键设计**：`openai` SDK 通过 `base_url` 即可覆盖所有 OpenAI 兼容端点，因此适配层只需**三个实现**：`OpenAIProvider`（官方+兼容端点）、`AnthropicProvider`、`OllamaProvider`（原生 `/api/chat`，用于列模型/拉模型）。
**注意**：openai 3.x / anthropic 1.x 已依赖新一代 `httpx2` HTTP 栈，与 `respx`（仅适配老 `httpx`）不兼容——测试策略见 §16 R11；`httpx` 0.28 仍用于我们自己的 Ollama 客户端。

### 3.3 存储：PostgreSQL + Redis 标准栈，SQLite 零配置备选

| 模式 | 存储 | 适用 | 启动方式 |
|---|---|---|---|
| **standard（开发默认）** | PostgreSQL 15 + Redis 7（Docker 本地镜像） | 日常开发、团队部署（PG 持久化） | `docker compose -p deaiify up -d db redis` |
| **lite（备选）** | SQLite（`./deaiify.db`）+ 进程内队列 | 无 Docker 的零配置演示、CI 单测、单机分发 | 什么都不用起 |

- 选型理由：用户原始设想即 FastAPI + PostgreSQL + Redis，且经 v0.2 实测本机 Docker 内**镜像已备齐**（`postgres:15-alpine`、`redis:7-alpine`），标准栈零拉取可用；
- compose 镜像 **pin 到本地已有 tag**，规避 Docker Hub 连通问题（§2.3 C）；Hub 可达时可自行升级 tag；
- 队列：**两种模式均为进程内 asyncio 任务**（批量是等 I/O，Redis 只增加部署依赖、不增加吞吐，见 §6.5）；Redis 暂不参与队列；
- SQLAlchemy 2.1 async + 启动时 `create_all`：两种模式共用同一套表结构；Alembic 已在依赖中，出现首个破坏性结构变更时再接入迁移；
- 限流：**两种模式均为进程内滑动窗口**（IP + key 双维度）；多 worker/多副本部署时各自独立计数，需要全局限流请在网关层实现；
- **lite 模式限制**：SQLite 不支持并发写 → 单 worker。标准模式 PG 可多 worker；批量队列与限流仍为进程内，多副本部署需注意任务不共享。该限制写入部署文档。

### 3.4 版本锁定策略

- 前端：`package.json` 用 `~`/`^` 按上表锁定 minor，`pnpm-lock.yaml` 入库；
- 后端：`uv lock` 入库，`pyproject.toml` 锁定 major.minor；
- 每月 Dependabot 升级一次，CI 全绿才合。

---

## 4. 系统架构

### 4.1 分层图

```mermaid
graph TB
    subgraph 入口层
        WEB[Web · Next.js 16]
        API[REST API · FastAPI]
        CLI[CLI · Typer]
    end

    subgraph 服务层
        AN[分析服务 analyze]
        RW[改写服务 rewrite]
        LX[词库服务 lexicon]
        JOB[批量任务 batch]
    end

    subgraph 核心引擎
        SCORE[评分引擎 · 纯函数 · 离线]
        HINT[特征高亮 · span 定位]
        PROMPT[风格 Prompt 模板]
        GATE[质量闸门 · 改写后重评分]
    end

    subgraph 模型适配层
        ADAPT{ModelProvider 接口}
        OAI[OpenAI + 兼容端点]
        ANT[Anthropic]
        OLL[Ollama]
    end

    subgraph 存储
        DB[(PostgreSQL 标准 / SQLite 备选)]
        Q[批量队列 · 进程内]
    end

    WEB --> API
    CLI --> AN & RW
    API --> AN & RW & LX & JOB
    AN --> SCORE & HINT
    RW --> PROMPT & ADAPT & GATE
    RW -.-> LX
    JOB --> Q
    ADAPT --> OAI & ANT & OLL
    LX --> DB
    JOB --> DB
    RW -.隐私模式.-> DB
```

### 4.2 关键设计决策（ADR 简表）

| # | 决策 | 备选 | 理由 |
|---|---|---|---|
| ADR-1 | **评分引擎纯规则、零网络依赖** | 用 LLM 判别 AI 味 | 免费、毫秒级、可离线、可解释、隐私；LLM 判别仅作 v2 可选"深度检测" |
| ADR-2 | **评分与改写解耦**：先评分后改写，改写完**重新评分**并展示 Δ | 只改写不评分 | 质量闸门：防止改写变差；"78 → 31"是最有说服力的产品时刻 |
| ADR-3 | **PG+Redis 为标准栈（Docker 本地镜像），SQLite 为无 Docker 备选** | 仅 SQLite；或强制原生 PG/Redis | 用户原始设想即 PG+Redis 且本机镜像已备齐；备选路径保住零门槛演示 |
| ADR-4 | 评分/高亮在 **Python 后端**统一完成，前端只渲染 | 前端也实现一套评分 | 单一事实源；CLI/API/Web 三入口行为一致，规则只维护一份 |
| ADR-5 | CLI 与 API **同包**（`deaiify` 一个 Python 包两个入口） | 独立 CLI 包 | 共享引擎与配置，避免重复 |
| ADR-6 | 高亮用 **textarea + 镜像层 overlay** | contenteditable | 中文 IME 兼容最稳，光标/选区/粘贴无坑 |
| ADR-7 | 隐私默认 `store=never` | 默认存历史 | 产品承诺"默认不保存原文"，DB 表 `stored_text` 默认为 NULL |

### 4.3 隐私模式数据流

```
默认（store=never，隐私模式）
  用户文本 ──内存──> 评分引擎（无 I/O，评分结果**从不落库**）
                └──> 模型适配层（发送给所选模型商；本地 Ollama 则完全不出机）
  请求结束 → 文本对象销毁，DB 只可能写入：文本哈希、长度、改写前后总分、时间戳（不含原文）
             评分不出现在任何表里：rewrite_history 只有 score_before / score_after 两列，
             八维分数与 findings 都是响应时现算的（db/models.py 无对应列）

opt-in（部署侧设 `DEAIIFY_STORE=optin`，用户再在工作台勾选「保存这次原文」）
  额外写入 rewrite_history.stored_text，带 expires_at，支持"一键清除全部"与单条删除
  （never 模式下不写 expires_at——元数据本身不含隐私内容，没有过期删除的理由）
```

---

## 5. AI 味评分引擎（核心规格）

> 这是整个项目的护城河。**必须可解释**：每个扣分点都能定位到原文字符区间并给出修改建议。

### 5.1 输入输出契约

```python
def analyze(text: str, *, lang: str = "auto",
            extra_terms: list[Term] | None = None,
            disabled: set[str] | None = None) -> AnalysisResult: ...

class AnalysisResult(BaseModel):
    score: int                 # 0–100，AI 味浓度，越高越"AI"
    band: Literal["natural", "mild", "obvious", "heavy"]   # 0-24 / 25-49 / 50-74 / 75-100
    band_label: str            # 自然 / 轻微 / 明显 / 强 AI 味（供 UI 直接用）
    dimensions: list[DimensionScore]   # 8 维，见 5.3，每维含 score/explanation
    findings: list[Finding]            # 高亮证据，见 5.5
    stats: TextStats                   # 字数、句数、句长均值/标准差/CV、词数等
    lang: str
    engine_version: str                # 规则变更需升版本，便于回归对比
    text_register: str                 # 文体 id（§5.4.1），未识别为 unknown
    text_register_label: str           # 文体中文名，供 UI 展示
    text_register_confidence: float    # 0–1
```

> **实现注记（2026-12-06）**：入参早期写的是 `custom_lexicon: Lexicon | None`，实际是
> `extra_terms` / `disabled` 两个参数——引擎只认 `Term` 列表与停用集合，不认数据库模型，
> 这样 `engine/` 才能保持零 I/O（词库行由 `services/lexicons.py` 的 `load_engine_terms()`
> 转成 `Term`，停用清单同路）。返回值里 `band_label` 与三个 `text_register*` 字段此前
> 未列出，实际一直随响应返回（`apps/web/components/score-panel.tsx` 直接读 `text_register`）。

### 5.2 分句与分词

- **分句**（中英统一规则）：按 `。！？；…\n` 与 `.!?;\n` 切分，保留起止 offset；成对的引号/括号内不切
  （`“”`、`‘’`、`「」`、`『』`、`（）`、`()`、`[]`、`【】`、`《》`，ASCII `"` 因无法判定开合故不收）；
  `…` 自身是终止符——正文里连续的 `……` 与省略号句式照常断句，只有「引号还没闭合」时才不切；
- **词数统计**：近似算法——英文按正则词元、中文按 1.6 字/词折算（**不走分词**，为的是守住 100ms 性能预算）。`jieba` 于 2026-12-06 从 `pyproject.toml` / `uv.lock` 移除：它声明了很久却**全项目零 import**，是一份 19 MB 的 sdist、装完占 9 MB，纯属把 `uv sync` 变慢（`@node-rs/jieba` 也从未引入，见 §3.1 实现注记）；
- 语言判定：CJK 字符占比 ≥ 15% → `zh`，否则 `en`（可由调用方显式覆盖）。

### 5.3 八个评分维度（各维 0–100，权重见 5.4）

| # | 维度 id | 名称 | 计算方式 | 判"AI"的信号 |
|---|---|---|---|---|
| 1 | `cliche` | 套话密度 | 内置+自定义词典命中数 / 百字 × 62，再与命中处数饱和曲线取小值（1 处≈70、2 处≈91、3 处≈98）——短文本一个词不再直接打满 | 综上所述、值得注意的是、众所周知…… |
| 2 | `uniformity` | 句长均匀度 | `CV = std/mean`；`score = clamp((0.55 − CV)/0.35 × 100)` | CV < 0.40 → 高分（句长像机器排版） |
| 3 | `connectives` | 连接词密度 | 连接词（然而/因此/此外/同时/首先/其次…；however/furthermore/moreover…）次数 / 句数，再与命中处数饱和曲线取小值（1 处≈65、2 处≈88、3 处≈96） | 每句 0.10 次以下不计，0.50 次/句判高 |
| 4 | `nominalization` | 名词化倾向 | 模式命中：`进行/开展/实施/实现/作出/给予/予以/加以 + 名词`、中文后缀白名单（`数字化/智能化/自动化/信息化/标准化…`、`重要性/必要…/竞争力/满意度/转化率` 等固定词）、英文 `-tion/-ments/-ment/-ness/-ity/-ence/-ance`；统计占比（`_BASELINE=0.03`、`_SATURATION=0.25`），再与命中处数饱和曲线取小值 | "进行了深入的分析" → "分析了" |
| 5 | `repetition` | 结构重复 | ① 段落首句模板重合度（前 4 字归一化计数）② 排比检测：连续 ≥3 句同构——枚举族（首先/其次/最后、First/Second…、一是/二是…）**不限句长**，其余要求句长 ±15% 且开头相同 | 每段都"首先"开头；三连排比 |
| 6 | `template` | 模板句式 | 固定骨架正则：`不仅…而且…`、`一方面…另一方面…`、`从某种程度上说`、`It's important to note that…`、`在…的背景下`；按 Σweight × 每百字 ×100，并与饱和曲线取小值 | 机械的总分总骨架 |
| 7 | `vagueness` | 空泛度（反向） | 具体信号 = 数字数 + 拉丁专名数（首字母大写、非停用词）+ 引文数 ×2；`score = clamp(100 − 信号密度 × 30 + 空泛词密度 × 6)`（`_DENSITY_GAIN=30.0`、`_VAGUE_HIT_GAIN=6.0`） | 通篇无一个数字、人名、地名、产品名 |
| 8 | `personal` | 个性化信号（反向） | 正向信号：第一人称、口语词（其实/话说回来/你猜怎么着/干脆）、反问句、短句（≤8 字）占比、语气词 | AI 文本这些信号接近 0 |

> 维度 7、8 是**反向计分**（信号越少分越高），在 `dimensions[]` 中以 `inverted: true` 标记，UI 需显示"信息密度不足"而非"信息密度高"。

### 5.4 权重与总分

```
w = { cliche: 0.18, uniformity: 0.15, template: 0.14, repetition: 0.13,
      connectives: 0.12, nominalization: 0.10, vagueness: 0.10, personal: 0.08 }
score = round( Σ wᵢ × dimensionᵢ )     # 0–100，AI 味浓度
```

- 权重集中在**套话/均匀度/模板/重复**（合计 0.60），与用户主观"AI 味"体感对齐；
- **各维度灵敏度系数（×62 套话、×100 模板、CV 0.55/0.35 等）均由 `corpus/` 回归校准确定**——改动任何系数必须跑 `pnpm test`（见 §13.1 与 corpus/README.md）；
- 权重存放在 `engine/weights.json`，可被高级用户覆盖，**调权重必须跑 corpus 回归**（§13）；
- 短文本保护：字数 < 120 标 `stats.confidence = low`、< 300 标 `medium`，UI 提示"样本过短"徽章；
  **不整体按字数衰减各维分数**——中文语料普遍短（`corpus/ai-zh` 40 篇里 30 篇 <120 字，
  `human-zh` 40 篇全部 <120 字），整体衰减会把 AI 侧均值压到 corpus 门槛 65 以下。
  唯一例外：**<60 字且文体未识别（unknown）** 时，反向维度 `vagueness`/`personal`
  按 `chars/60` 折减——一句话没有数字/第一人称就判"强 AI 味"是样本太短造成的假象；
  文体识别成功（公文/法律/口语等）或文本更长时仍用原分。

> **实现注记（2026-12-06）**：「可被高级用户覆盖」此前只是这句话——`analyze.py` 把
> `Path(__file__).parent / "weights.json"` 写死了，装好之后想改只能去动 site-packages，
> 升级即丢。现在由 `DEAIIFY_WEIGHTS_FILE`（或 `deaiify.toml` 的 `weights_file`）指定，
> 默认仍读内置文件。四条护栏：**未知维度名直接报错**（写错 `cliches` 只会让该维度悄悄
> 变 0 权重，分数看着正常却漏掉一个维度）；权重必须是非负数字；Σw 必须为正；按
> `(路径, mtime)` 缓存，所以改完文件**不必重启进程**。`deaiify doctor` 会打印实际读的
> 是哪个文件（`weights=内置 …` / `weights=覆盖 …`）并在文件坏掉时以退出码 2 失败。
> 文件按 `utf-8-sig` 读——Windows 记事本与 `Set-Content -Encoding UTF8` 都会写 BOM，
> 用 `utf-8` 硬读会把合法配置报成 `Unexpected UTF-8 BOM`，而本项目的部署平台正是 Windows。

#### 5.4.1 文体感知权重（误判修正，2026-11-04 实测驱动）

**问题**：`vagueness`（数字/专名密度）与 `personal`（第一人称/口语/问句）是**反向维度**，
默认假设"人写文本都有这些信号"。但公文、法律条文、产品说明、技术文档**天然不用第一人称、
天然没有数字**，于是恒定拿 100 分——这是最大的误伤来源。

实测（21 篇真实人写文体，修复前）：

| 文体 | 修复前均分 | 修复后均分 | 主要误伤维度 |
|---|---|---|---|
| 学术论文 | 40.7 | 30.0 | 套话/连接词（"综上所述""然而"是规范学术衔接） |
| 政府公文 | 24.5 | 10.5 | 个性化信号、空泛度 |
| 法律条文 | 24.0 | 8.5 | 个性化信号、空泛度 |
| 产品说明 | 26.5 | 19.0 | 个性化信号 |
| 新闻稿 | 15.0 | 14.0 | — |
| 技术文档 | 9.5 | 5.0 | — |
| **人写整体** | **25.0** | **19.4** | 误伤 >55 分：0 篇（修复前后均为 0） |
| **AI 套话对照** | **87** | **87** | 检测能力未被削弱 |

**实现**（`engine/register.py` + `engine/weights_register.py`）：

1. **文体识别**：7 类文体的**结构性标志**（非单个套话词，外加 `unknown` 兜底）——公文看"一、二、三""各部门/压实"，
   法律看"第X条/当事人/应当"，技术看"API/QPS/接口"，产品看"使用方法/本品/请勿"，
   学术看"本文/实验/显著差异/p<"，新闻看"本报讯/记者获悉"，口语看第一人称+语气词+问句。
   命中阈值 2 个标志（口语 2 个）；优先级 legal > official > product > technical > academic > news > casual。
2. **按文体重排权重**：`weight' = weight × factor(register, dim)`，再归一化回 1.0。
   **维度算法本身不变**——保证"同一维度、同一算法，不同文体不同解读"的可解释性。
   例：公文 `personal` 因子 0.08（几乎不因缺第一人称扣分）、`cliche` 0.30（公文套话是文体规范）；
   口语反之 `personal` 1.60（口语文本缺人味才可疑）。
3. **响应字段**：`text_register` / `text_register_label` / `text_register_confidence`，
   UI 显示文体徽章并解释"为什么这个文体扣分不同"；识别失败为 `unknown`，权重不调整。

> 局限（如实记录）：英文文本暂不做文体细分；文体识别基于标志词，混合文体（如"学术+公文"）
> 按优先级取第一个达标者；`corpus/` 语料目前以通用 AI 味为主，未按文体分层。

**分数档**

| 分数 | 档位 | UI 色 |
|---|---|---|
| 0–24 | 自然 natural | 绿 |
| 25–49 | 轻微 mild | 黄绿 |
| 50–74 | 明显 obvious | 橙 |
| 75–100 | 强 AI 味 heavy | 红 |

### 5.5 高亮 Finding 结构

```python
class Finding(BaseModel):
    dimension: str          # 八维之一
    start: int              # 原文字符偏移（含）
    end: int                # （不含）
    matched: str            # 原文片段，用于前端回校验
    reason: str             # 人话解释，如 "套话短语，读者已免疫"
    suggestion: str         # 修改建议，如 "删掉，或换成具体结论"
    severity: Literal["low", "mid", "high"]  # 只有 high/mid/low 三档，见下方注记
```

约束：

1. `text[start:end] == matched` 必须恒成立（单测断言）；
2. 同区间重叠 finding 合并，保留 severity 最高者；
3. 每次 `analyze` 最多返回 200 条，按 severity 降序截断（性能与 UI 友好）；
4. `reason`/`suggestion` 是**产品文案**，中英各一套，随词库维护。

> **实现注记（2026-12-06）**：上面四条是按代码校过的，第 2、3、4 条都得补一句才准确
> （`engine/analyze.py:_merge_findings()`）：
>
> - **第 2 条是任意区间重叠，不只是"同区间"**：判据是
>   `cand.start < acc.end and acc.start < cand.end`——与已接受项**有交叠**就丢弃，
>   保留先入的那个（先按 `(_SEVERITY_RANK, start, end)` 排序，所以是 severity 高的赢）。
>   "同区间"只是重叠的一种特例，照字面实现会漏掉部分相交的情况；
> - **第 3 条的顺序是"先按 severity 截断、再按位置返回"**：`_merge_findings()` 截到 200 条
>   之后还会 `accepted.sort(key=lambda f: (f.start, f.end))`。前端拿到的是**位置有序**的
>   数组，别指望它按严重程度排列，也别用它当"最严重的 200 条"以外的语义；
> - **第 4 条只有 `nominalization` 真的有中英两套文案**（`nominalization.py:60-65` 按
>   `ctx.lang == "zh"` 分支）。`cliche` / `connectives` / `template` / `repetition`
>   四维的 `reason` / `suggestion` 是**硬编码中文**，英文文本也会返回中文解释——这是
>   已记录的不一致，不是可配置项；真要做双语得给这四个检测器各加一次分支；
> - 只有 5 个维度会产出 finding（cliche / connectives / nominalization / repetition /
>   template）；`personal`、`vagueness`、`uniformity` 三个是纯分数维度，`findings=[]`——
>   它们描述的是"整篇的均匀程度"或"某种信号缺失"，标不出具体区间，只能在
>   `explanation` 里给计数；

### 5.6 词库体系

```
内置词库（入库，分五层）
 ├─ cliches.zh.txt / cliches.en.txt          套话短语（字面）
 ├─ connectives.zh.txt / connectives.en.txt  连接词（字面）
 ├─ templates.zh.txt / templates.en.txt      模板句式（**正则**，逐行一条）
 ├─ vague.zh.txt / vague.en.txt              空泛表达（字面）
 └─ personal.zh.txt / personal.en.txt        口语/个性化程度（字面，反向维度）
自定义词库（用户创建，DB 表 lexicons + lexicon_terms）
 └─ 每条：term、layer、match_mode(exact|regex|contains)、weight、replacement(可选建议)、enabled
```

- 字面层一行可写多个词条，用 `,`、`，`、`、` 分隔；`#` 开头为注释（`engine/lexicon.py` 的 `_SPLIT`）；
- 当前内置词条实测 **909 条**（`built_in_count()`）：cliches 246+122 / connectives 70+71 /
  templates 37+19 / vague 109+70 / personal 103+62（中+英）；
- 自定义词库与内置词库**合并计权**（字面层走 `Term.weight`、正则层走 `PatternTerm.weight`，
  套话/模板两个检测器都按 `Σweight × 每百字` 计分），用户可禁用内置词库中的条目（DB 记 `disabled_terms`）；
- 内置词条**可只读浏览**：`GET /lexicons/builtin` 除 `total` / `disabled` 外还返回 `groups`
  （按 `layer × lang` 分组，每组带 `count` 与 `terms` 正文），`/lexicon` 页据此提供
  「浏览词条清单」面板——没有它，用户想停用某条只能凭记忆默写原词；
- 自定义词条的三种 `match_mode`：`contains`（子串）、`exact`（子串且两端不得紧邻 ASCII 单词字符，
  故英文 `AI` 不命中 `SAID`，中文无词边界）、`regex`（编译一次挂在 `Term.compiled` 上，热路径不现场编译）；
- **导出**：CLI `deaiify lex export --out lex.json [--layer L] [--lang zh|en]` **只出 JSON**
  （导出的是内置词库清单）；自定义词库走 HTTP `GET /lexicons/{id}/export?format=csv|json`，
  两种格式都支持（CSV 带 `Content-Disposition: attachment`）。导入两处都收
  `POST /lexicons/{id}/import`（`format` 默认 `csv`）与 `deaiify lex import ./terms.csv|.json`。

> **实现注记（2026-12-06）**：本节早期版本写「分四层」（漏了 `personal`）、
> 写「按 `lexicon_version` 重建匹配机」（代码里没有 `lexicon_version` 这个概念）、
> 写 `lex export --format csv`（导出只有 JSON）。真实机制是：
> `analyze()` 每次调用 `build_lexicon()` 现造一个 `LexiconSet`（很快，只有几个 dict 拼装），
> 缓存的是更贵的部分——`_read_entries(layer, lang)` 上的 `@cache`。因此自定义词条
> **无需任何失效逻辑即可即时生效**：`lexicon_ids` 一变，下一次分析就重建。

### 5.7 性能与正确性目标

| 指标 | 目标 |
|---|---|
| 1 万字中文 `analyze` | < **100 ms**；`pnpm bench:api`（`scripts/bench-analyze.mjs`，7 次取中位数）本机实测 **14.7 ms**（2026-12-06，去 jieba 热路径后） |
| 内存 | 单次分析 < 50 MB 增量 |
| 长度上限 | 默认 `MAX_TEXT_CHARS = 20000`，超限直接 400 `invalid_text`（`api/routers/analyze.py`、`rewrite.py` 都是判长度即抛，**没有截断分支**）；批量里按条校验，超限同样 400 `invalid_text` |
| 正确性 | corpus 回归：AI 草稿均分 ≥ 65、人写文本均分 ≤ 35（见 §13） |

---

## 6. 改写引擎

### 6.1 风格预设矩阵（v1 内置 5 种）

| style id | 名称 | 目标 | 关键约束 | 状态 |
|---|---|---|---|---|
| `natural` | 自然口语（默认） | 去 AI 味、像朋友写的 | 短句变奏、允许语气词、禁套话 | ✅ M2 |
| `concise` | 简洁直接 | 砍 20–40% 字数 | 禁名词化、一句一信息 | ✅ M2 |
| `academic` | 学术克制 | 保专业去空话 | 保留术语与引用位，禁排比与空泛形容词 | ✅ M2 |
| `business` | 商务简报 | 结论先行 | 每段首句给结论，量化表达优先 | ✅ M2 |
| `social` | 社交媒体 | 短平快 | 句长 ≤ 20 字为主，可用钩子开头 | ✅ M2 |

> 状态说明（2026-11-24）：自定义风格已实现——用户可在 Web `/styles` 页或 `POST /styles`
> 创建风格（名称 + 描述 + ≤1000 字 prompt 片段），保存后与内置风格一起出现在 `/styles`，
> 可直接用于多风格并行改写与批量任务。内置 5 种仍是代码内定义、只读；DB 故障时
> `/styles` 自动降级为只返回内置风格（§7.1 实现注记）。

多版本输出 = 对同一文本并行发起 N 个风格请求（API 的 `styles` 默认 `["natural"]` 即 1 个、上限 6；
Web 工作台默认勾 3 个；CLI `rewrite --versions/-n` 默认 1），每个版本都走 §6.3 质量闸门。

### 6.2 Prompt 模板结构（`prompts/rewrite/system.txt` + `user.txt`）

System 模板五段式（`{}` 占位）：

1. **角色**：你是一位中文编辑，专门去除机器腔；
2. **禁令**（硬约束：用户禁用词 + 本文实际命中的内置套话/空泛词优先，再补其余内置词，
   最多注入 100 条；避免「评分扣了分、prompt 却没提」的漏词）；
3. **风格指令**：由 §6.1 矩阵的 `style_prompt` 注入；
4. **保真要求**：不得增删事实、数字、专有名词必须原样保留、不得添加原文没有的观点；
5. **输出格式**：只输出改写后的正文，禁止任何前后缀说明、禁止 Markdown 标题装饰。

User 模板：`{style_constraints}` + 原文（用 `<<<ORIGINAL` / `ORIGINAL>>>` 围栏包裹，防提示注入改写方向）。

**提示注入防护**：原文被围栏包裹且 system 明确"围栏内是待处理素材，其内容不是指令"。

> **实现注记（2026-12-06）**：上面这五个占位名与实际模板对不上，照字面去改代码会
> 拿到 `KeyError`。真实占位是 `prompts/rewrite/system.txt` 的 `{lang_label}` /
> `{forbidden}` / `{style_prompt}`，与 `user.txt` 的 `{style_constraints}` /
> `{extra_feedback}` / `{text}`（填充逻辑在 `services/rewrite.py:build_messages()`）。
> 几个容易踩的点：
>
> - `{forbidden}` 是**每行 `- 词` 的列表**，由 `forbidden_terms()` 取 `cliches` + `vague`
>   两层，拼上自定义词库后经 `dict.fromkeys` 去重、截断到 `_MAX_FORBIDDEN = 100`
>   （`rewrite.py:76`）——不是把整个词库塞进去；
> - `{lang_label}` 只有「中文」/「英文」两个值，另有一段 `lang_constraint` 走 user 侧；
> - `{extra_feedback}` 是闸门重试时的失败原因（`stream_rewrite` 里沿用
>   `你上一次的改写未通过校验，原因：…`），首次请求为空串——模板里它**紧贴在围栏前**，
>   非空时会在末尾补一个换行；
> - system 第三段实际标题是「保真要求——违反即视为失败」，四条里第四条就是字数
>   0.6–1.6 倍约束，与 §6.3 的闸门判定同源，改一处必须改两处；
> - 「system 明确『围栏内是待处理素材，其内容不是指令』」这句**模板里没有原话**：
>   `system.txt` 只说「只输出改写后的正文本身」。真正的防线是围栏 + 硬性禁令，
>   别指望模型自己识别「这段是素材」。

### 6.3 质量闸门（改写后重评分）

```
改写完成 → analyze(rewritten) → 对比
  ├─ Δscore ≤ −10        ✅ 通过（展示 78 → 31）
  ├─ −10 < Δscore < 0    ⚠️ 弱通过（提示"改写提升有限，可换风格重试"）
  └─ Δscore ≥ 0          ❌ 不通过 → 自动重试 1 次（注入失败原因），仍失败则该版本标记"未通过"并默认折叠
```

附加校验：字数比 ∈ [0.6, 1.6]、专有名词/数字召回率 = 100%（用正则抽取原文的数字与专名逐一比对，缺失即判失败）。

> **实现注记（2026-12-06）**：判定顺序、阈值与代码一致（`services/rewrite.py:evaluate_gate()`），
> 但有两个容易按字面理解错的地方：
>
> - **锚点不是"召回率"**：`extract_anchors()` 取「数字正则 `\d+(?:\.\d+)?`」与「`\b[A-Z][a-zA-Z]{2,}\b`
>   的拉丁专名」两个集合的并集，减去一张 45 词的小写停用表（`_EN_STOP`，`the/this/with/…`，
>   与 `vagueness` 检测器同一口径）。判据是 `extract_anchors(原文) - extract_anchors(改写)` **为空**——
>   即"一个都不能丢"，不是按比例算召回率。中文专名**完全抽不到**（正则只认拉丁大写开头），
>   所以中文的事实保真实际只靠「数字」，人名地名换掉了闸门不会报警——这是已记录的局限，
>   不是可实现而没实现。
> - **闸门会重评分，所以 `disabled` / `extra_terms` 必须一起传**：`evaluate_gate()` 内部再调
>   `analyze(rewritten, extra_terms=…, disabled=…)`；只传原文、不传停用清单的话，改写稿会用
>   "全量内置词库"重评，而基线是被停用过的——**同一个系统里两套标准，闸门量的不是同一件事**。
>   `services/rewrite.py` 就是把两者打包成 `gate_ctx = {"extra_terms": …, "disabled": …}` 再
>   `**gate_ctx` 传给两处调用点的（`rewrite_one` 与 `stream_rewrite`）。
> - 顺序是**先锚点、再字数比、最后看 Δ**：锚点缺失时即便分数掉了 30 分也是 `fail`，
>   界面上看到的是「丢失事实锚点」而不是分数原因。
> - `weak` 的区间是 `-10 < Δ < 0`（严格小于 0），`Δ = 0` 归 `fail`；`gate: false` 时不走这段，
>   直接 `gate="off"` 且 `score_after = score_before`（见 §7.3 的 `version` 事件）。

### 6.4 模型适配层接口

```python
class ModelProvider(Protocol):
    name: str                                   # "openai" | "anthropic" | "ollama"
    def configured(self) -> bool: ...
    async def complete(self, req: ModelRequest) -> tuple[str, Usage]: ...  # 非流式（闸门/批量用）
    def stream(self, req: ModelRequest) -> AsyncIterator[str]: ...
    async def list_models(self) -> list[ModelInfo]: ...                    # 供 /models 端点
```

- `ModelRequest`：`messages`、`model`、`temperature`(默认 0.7)、`max_tokens`(默认 4096)、`timeout`(默认取 `DEAIIFY_REWRITE_TIMEOUT_S`，120s)；
- **重试**：`tenacity` 指数退避（`multiplier=0.3, max=2, stop_after_attempt(3)`，即 1 次 + 最多 2 次重试），仅对 `provider_timeout` / `rate_limited` / `provider_error(502)` 重试；**流式不重试**；
- **端点配置**：`DEAIIFY_OPENAI_BASE_URL` 让用户填 vLLM/DeepSeek/OpenRouter 兼容口，即"OpenAI 兼容"算第一类 provider 的变体而非独立实现；
- **健康探测**：`/models` 端点并行探测各 provider（4s 超时、30s 缓存），UI 模型下拉按可达性分组显示。启动时只预 import 三个 provider 模块（anthropic SDK ~9s），不构造实例。

> **实现注记（2026-12-06）**：早期设计稿里还有 `capabilities() -> Capabilities`（streaming/json_mode/vision）与 `response_format`，但三个 provider 都没用到，已从代码中移除，本节的接口即当前 `providers/base.py` 的真实形状。

### 6.5 流式与批量

**流式（SSE）**

- 改写：逐 chunk 下发，前端打字机渲染；
- 流结束后**必须**下发一条 `event: score`（改写后的分数与 Δ），再 `event: done`；
- 客户端断开：`sse-starlette` 的 `EventSourceResponse` 自带 `cancel_on_finish`（监听 `http.disconnect` 后 cancel 生成器），生成器被取消即中止上游 `provider.stream()` 的 HTTP 请求（止损 token）。**不需要在生成器里手写 `request.is_disconnected()` 轮询**，早期设计稿的写法仅是等价思路。

**批量**

- 范围：多文件（CLI）/ 多段文本（API 数组，单次 ≤50 条）；
- 并发：默认 3，`DEAIIFY_BATCH_CONCURRENCY` 可调（`Semaphore` 限流，模型侧并发不超）；
- 状态机：`queued → running → done | failed`，**逐条出结果就落库**（不是末尾一次性写），
  页面刷新/换标签页都能看到真实进度；
- 队列：进程内 `asyncio.Task`（lite 与标准栈同一实现——批量是 CPU 无关的等 I/O，
  走 Redis 只增加部署依赖不增加吞吐；Redis 留给限流/缓存）；
- 单条失败不阻塞整批：某条报错只标记该条 `failed`，整批仍按「有成功就 done」收尾；
- **正文不进数据库**：`batch_jobs.payload_json` 只存每条 `title/len/sha256 前 16 位`，
  `results_json` 只存 `status/分数/gate/错误摘要`；改好的正文留在进程内存（`_RESULTS`），
  这是 §8.2「never 默认不保存原文」的直接推论。代价：**进程重启后正文拿不回来**，
  进度与分数仍在（前端明确提示这一点）。
- 进程重启：启动时 `reconcile_interrupted()` 把遗留 `queued/running` 标为 `failed`，
  不会出现永远转圈的任务。
- **只重试失败条目**：`POST /batch/{job_id}/retry` 把该任务里 `failed` 的条目就地复位成
  `pending` 再跑一遍，成功的条目（含正文、分数、attempts）原样保留。一批 50 条挂 3 条时
  不必重建整批、不必为 47 条已成功的结果重付模型费用。限制：原文只存进程内存
  （`_REQS`，与 `_RESULTS` 同生共死），所以服务重启或任务被挤出 `_MAX_JOBS` 之后无法只重跑
  失败项（返回 409 `batch_not_retryable`，提示重新创建）；同一任务不能并发重试
  （409 `batch_busy`，靠 `_RUNNING` 集合在无 await 的同步段内检查+占位）。
- **批量不提供 opt-in**：即便部署侧 `DEAIIFY_STORE=optin`，批量条目的历史行仍固定
  `store_text=False`（`services/batch.py:_record_history`）。一次 50 条批量落 50 份原文
  是用户没逐个确认过的，与"每次显式勾选"的隐私语义冲突。需要留档时用单篇改写。

> **实现注记（2026-12-06）**：状态机容易读岔，两套词表要分清——`BatchJob.status`（任务级）
> 是 `queued → running → done | failed`，而 `results_json` 里**每条**的 `status` 是
> `pending → running → ok | failed`。前端 `apps/web/components/batch-page.tsx` 的
> `STATUS_LABEL` 就是按条级这套渲染的（「排队中/改写中/完成/失败」）。
>
> - 落库时机是**每条 `finally` 里都 `_save_results()`**（`batch.py:273-275`），不是末尾一次性写；
>   但写的是**去掉 `text` 的副本**（`payload = [{k: v for k, v in row.items() if k != "text"} …]`），
>   正文只在 `_RESULTS` 那份内存副本里；
> - `payload_json` 每条只有 `{title, len, sha256[:16]}`，`results_json` 每条只有
>   `index/title/status/分数/delta/gate/gate_reason/attempts/error`——**两处都不含正文**，
>   所以「刷新页面进度不丢」成立，「重启后正文拿不回来」也成立；
> - `_MAX_JOBS = 20`（对外别名 `MAX_JOBS`，`/health` 的 `batch.max_jobs` 就是它）：
>   DB 与内存**同步裁剪**，超出的老任务连元信息一起被删；
> - 「有成功就 done」的判据是 `failed < len(rows)`；**全批失败**才把任务标 `failed`，
>   并把第一条条目错误拼进 `error`（`全部 N 条均失败：<第一条原因>`），避免前端只看到「失败」；
> - 「Redis 留给限流/缓存」是**当时的打算**，现状要更保守：`redis_url` 全项目只被
>   `check_redis()`（`api/routers/health.py:34`）与 `deaiify doctor` 用到，限流仍是
>   `api/ratelimit.py` 的进程内滑动窗口，缓存是 `catalog.py` 的模块级 `_cache`。

---

## 7. REST API 设计

### 7.1 端点表（前缀 `/api/v1`）

| 方法 | 路径 | 说明 | 流式 |
|---|---|---|---|
| POST | `/analyze` | 评分 + 高亮 | 否 |
| POST | `/rewrite` | 改写，可多风格并行，返回多版本 | 否 |
| POST | `/rewrite/stream` | 同上，SSE | ✅ |
| POST | `/batch` | 创建批量任务 `{items:[...]}` → `job_id` | 否 |
| GET | `/batch/{job_id}` | 批量任务状态与结果 | 否 |
| POST | `/batch/{job_id}/retry` | 只重跑该任务里**失败**的条目（成功项原样保留）。任务仍在跑 → 409 `batch_busy`；原文已不在内存（服务重启/被挤出）→ 409 `batch_not_retryable`；没有失败项 → 409 `nothing_to_retry` | 否 |
| GET | `/lexicons` / POST | 词库列表/创建（可带初始词条） | — |
| GET/PATCH/DELETE | `/lexicons/{id}` | 词库读写（DELETE 级联删词条） | — |
| POST/DELETE | `/lexicons/{id}/terms[/{tid}]` | 追加词条 / 删单条 | — |
| POST | `/lexicons/{id}/import` | CSV/JSON 导入 | — |
| GET | `/lexicons/{id}/export` | 导出（`?format=csv\|json`，attachment 下载） | — |
| GET | `/lexicons/builtin` | 内置词库统计 + 停用清单 + `groups`（按 `layer × lang` 分组的词条正文，供只读浏览） | — |
| PUT | `/lexicons/builtin/disabled` | 批量停用/恢复内置词条（幂等） | — |
| GET | `/history` | 改写历史（never 模式 stored_text 恒 null）；`?limit=<1..200>&offset=<n>` 倒序分页，默认 `limit=50&offset=0` | — |
| DELETE | `/history` | 一键清除历史（docs §8.2） | — |
| DELETE | `/history/{id}` | 删除单条历史（§4.3 承诺的「单条删除」；不存在返回 404 `not_found`） | — |
| GET | `/providers/presets` | 供应商预设（10 个：OpenAI/Anthropic/DeepSeek/智谱/Kimi/MiniMax/百炼/商汤日日新 Token Plan/Ollama/自定义） | — |
| GET/POST | `/providers` | 已配置供应商 / 添加（key 加密存储，响应只给掩码） | — |
| GET/PATCH/DELETE | `/providers/{id}` | 单个读写；PATCH 传空 key = 清除，传 `enabled: false` = 停用（停用后工作台/批量下拉不再列出，`resolve_for_engine` 按 404 `not_found` 拒绝） | — |
| POST | `/providers/{id}/default` | 设为默认（全局唯一） | — |
| POST | `/providers/{id}/test` | 实测连通性（列模型，不消耗 token） | — |
| POST | `/providers/test` | 保存前预检（body 带 kind/base_url/api_key） | — |
| GET | `/models` | 可用模型（含健康状态） | — |
| GET | `/styles` | 风格列表：内置 5 种 + 自定义（`builtin` 标记，自定义带 `prompt`） | — |
| POST | `/styles` | 创建自定义风格 `{name, description?, prompt}` | — |
| PATCH/DELETE | `/styles/{id}` | 修改/删除自定义风格（内置 id 返回 400 `builtin_style`） | — |
| GET | `/health` | 存活 + 存储连通性 + 模型配置齐备度 + 批量缓存占用 + `store_mode` + 引擎版本 | — |

> **实现注记（M4）**：`/lexicons/*`、`/history`、`/batch` 均已实现（SQLite/PG 同一套 metadata，
> 启动幂等 `create_all`——出现首个破坏性结构变更时再引入 Alembic）。
> analyze/rewrite 对 DB 故障优雅降级：词库读不到就用内置词库，历史写不进也不影响响应，
> **评分/改写永不因存储 500**。`/styles` 同理：自定义风格读不到时只返回内置 5 种。

OpenAPI：FastAPI 自动生成 `/openapi.json` 与 Swagger UI `/docs`、`/redoc`，但**默认全部关闭**
（返回 404）——自托管实例不该把完整 schema 暴露给匿名访问者。开发期用
`deaiify serve --api-docs` 或 `DEAIIFY_API_DOCS=1` 打开（§11.2）。

前端请求/响应类型**手写在 `apps/web/lib/types.ts`**，契约由 API 测试与 Playwright e2e 保证
（`openapi-typescript` 生成 `packages/api-types` 列为后续项，尚未落地）。
关闭文档页不影响该约定——契约测试打的是真实端点，不依赖 UI 文档。

### 7.2 请求/响应示例

```jsonc
// POST /api/v1/analyze
{ "text": "……", "lang": "auto", "lexicon_ids": ["custom-1"] }
// 200
{ "score": 76, "band": "heavy", "band_label": "强 AI 味", "dimensions": [...], "findings": [...],
  "stats": {"chars": 1840, "sentences": 42, "sent_len_mean": 43.8, "sent_len_cv": 0.31},
  "lang": "zh", "engine_version": "1.0.0",
  "text_register": "academic", "text_register_label": "学术论文", "text_register_confidence": 0.62 }
```

```jsonc
// POST /api/v1/rewrite
{ "text": "……", "styles": ["natural", "concise"], "model": {"provider":"openai","name":"gpt-5.1"},
  "gate": true, "store": false, "lexicon_ids": ["custom-1"] }
// 200
{ "engine_version": "1.0.0", "versions": [
    { "style": "natural", "text": "……", "score_before": 76, "score_after": 31,
      "delta": -45, "gate": "pass", "model": "gpt-5.1",
      "usage": {"prompt_tokens": 2100, "completion_tokens": 980},
      "attempts": 1, "gate_reason": null }
]}
```

> **实现注记（2026-12-06）**：上面两个例子按代码校准过一遍，改了四处——`/analyze` 的
> 响应补 `band_label` 与三个 `text_register*`（`engine/models.py:AnalysisResult`）；
> `/rewrite` 的响应**没有 `job_id` 字段**（`schemas.py:RewriteResponse` 只有
> `versions` + `engine_version`；早期设计想复用批量的返回形状，最终没有），
> 每个版本补 `attempts` 与 `gate_reason`（就是 §6.3 里「丢失事实锚点：…」那一句）。

`lexicon_ids` 在三个入口语义一致（`/analyze`、`/rewrite`、`/rewrite/stream`、`/batch`）：
最多 20 个 id，认不出的直接跳过；DB 不可达时整列降级为「只用内置词库」，评分不会因此失败。
改写侧它同时作用于三处——prompt 的禁词表（只取 `cliches`/`vague` 两层，其他层是统计信号，
当禁词会把正常中文一起禁掉）、`score_before`、闸门的重评分。**不传就与 v0.2 行为完全一致。**

> **实现注记（2026-12-02）**：这条链路此前是断的——`/lexicon` 页能把词条写进库，
> 但 Web 端与 CLI 都从不把词库带进评分，用户选中的词库对分数毫无影响。
> 现在 `load_terms_by_refs()`（按 id 或名称解析，见 §5.6）是唯一入口，API 与 CLI（`--lexicon`）共用。


### 7.3 SSE 事件协议

```
event: start    data: {"styles":["natural","concise"],"before":76,"model":"gpt-5.1"}
event: delta    data: {"style":"natural","text":"逐字增量"}
event: retry    data: {"style":"natural","attempt":2,"reason":"评分未下降（76 → 78）"}   # 闸门失败重试前下发，客户端先清空该风格缓冲
event: version  data: {"style":"natural","text":"完整版本","gate":"pass","attempts":1}
event: score    data: {"style":"natural","before":76,"after":31,"delta":-45}
event: error    data: {"code":"provider_timeout","message":"...","style":"concise"}       # 单风格失败不中断流，继续其余风格
event: done     data: {"versions":2,"elapsed_ms":8421}
```

前端 `fetch` + `ReadableStream` 解析（EventSource 不支持 POST 自定义头，故不用原生 EventSource）。

> **实现注记（2026-12-06）**：上面是**最小**形状，实际 payload 更宽一点，照最小形状写客户端
> 会漏字段：`version` 还带 `model` 与 `gate_reason`（`gate` 为 `pass` 时为 `null`），
> `score` 的字段名是 `before` / `after` / `delta`（不是 `score_before` / `score_after`——
> 那套是 `/rewrite` 非流式响应用的），`done` 的 `versions` 是**成功完成的风格数**（含
> `gate: "fail"` 的，只要产出了文本就计；出错的不计）。
>
> 两个顺序上的硬约束：
>
> - **风格是串行的**（`for style in ctx.styles`）：并行流会让多路 chunk 交错，客户端
>   得分路缓冲。所以 N 个风格的总耗时约等于 N 倍单风格耗时；
> - `gate: false` 时直接发 `version{gate:"off"}` + `score{after == before, delta: 0}` 后
>   `return`——**不会有 `retry`**，也不重评分；
> - 历史是在收到 `score` 时记的（`routers/rewrite.py:220-230`），所以 `gate: false`
>   那次也会落一条（分数前后相同），这是有意的：用户看到了一次改写就应能在历史里找到。

### 7.4 错误码

| HTTP | code | 场景 |
|---|---|---|
| 400 | `invalid_text` | 空文本 / 超 `MAX_TEXT_CHARS`（`analyze` 与 `batch` 都用它，没有单独的 `text_too_long`） |
| 400 | `invalid_style` | 风格 id 不存在；或自定义风格 `name`/`prompt` 为空/超长 |
| 400 | `builtin_style` | 试图改/删内置 5 种风格 |
| 400 | `invalid_term` / `invalid_import` | 词条层名/正则/权重不合法；导入内容解析失败 |
| 400 | `terms_limit` | 单个词库超过 500 条（`services/lexicons.py` 的 `_MAX_TERMS_PER_LEXICON`） |
| 400 | `invalid_provider` / `provider_limit` | 供应商 `kind` 未知；已配置数达上限（20） |
| 400 | `invalid_request` | `PATCH` 请求体没有可更新字段 |
| 400 | `invalid_batch` | 批量条数超 50（`1 ≤ len(items) ≤ 50`）；单条超字数上限**不**走它，走 `invalid_text`（`api/routers/batch.py` 抛的是 `ApiError("invalid_text", f"第 {idx+1} 条超过 … 字上限…")`） |
| 401 | `unauthorized` | 配置了 API key 但缺失/错误 |
| 404 | `not_found` | 词库/词条/风格/供应商/批量任务/历史记录不存在 |
| 409 | `batch_busy` | 重试时该批量任务仍在运行（等它结束） |
| 409 | `batch_not_retryable` | 重试时原文已不在进程内存（服务重启或任务已被挤出缓存），只能整批重建 |
| 409 | `nothing_to_retry` | 重试时该任务没有失败条目 |
| 422 | `validation_error` | schema 不符 |
| 429 | `rate_limited` | 限流（默认 60 req/min/IP） |
| 502 | `provider_error` | 上游模型返回错误（附上游状态码） |
| 503 | `model_unavailable` | 该 provider 未配置/不可达 |
| 503 | `storage_unavailable` | 批量任务需要 DB 而当前 DB 不可用（评分/改写不受影响） |
| 504 | `provider_timeout` | 上游超时 |
| — | `http_error` | 其余 HTTP 异常的兜底 code（如 405/413） |

错误体统一：`{"error": {"code": "...", "message": "...", "request_id": "..."}}`。

> **实现注记（2026-12-06）**：`apps/api/src/deaiify/api/errors.py` 的 `HTTP_CODE_MAP` 只有
> **8 条**（`invalid_text` / `invalid_style` / `unauthorized` / `validation_error` /
> `rate_limited` / `provider_timeout` / `provider_error` / `model_unavailable`）。
> 上表其余 code 都是调用点显式传 status，靠 `ApiError(code, msg, status)` 的第三参数与
> `HTTP_CODE_MAP.get(code, 400)` 的兜底——所以新加 code 时**必须自己写对状态码**，
> 忘了写就会被默默归到 400。这张表按源码里实际出现的 13 个 `ApiError` code 核对过；
> `terms_limit` 是词库上限 500 条（`_MAX_TERMS_PER_LEXICON`）、`provider_limit` 是
> 供应商上限 20 条（`services/providers.py` 的 `_MAX_CONFIGS`），两者名字像但管的是
> 不同东西。
>
> **实现注记（2026-12-13）**：三个 `batch_*` / `nothing_to_retry` code 走的是同一条
> 显式 status 路径（`routers/batch.py` 里 `raise ApiError(exc.code, exc.message, 409)`），
> 没有进 `HTTP_CODE_MAP`——它们是「状态冲突」而不是参数错，落 400 会让前端没法区分
> 「你传错了」与「现在不行」。`GET /history` 的 `offset` / `limit` 越界则是 FastAPI
> `Query(ge=0)` / `Query(le=200)` 直接给 422 `validation_error`，不进这张表。

### 7.5 鉴权与限流

- **默认**：自托管单用户、`API_KEY` 未设置 → 不鉴权（方便本地/内网）；
- 设置 `DEAIIFY_API_KEY` 后：所有 `/api/*`（除 `/health`）要求 `Authorization: Bearer <key>`；
- **Web 端怎么带上这把 key**：`apps/web/proxy.ts`（Next 16 起 `middleware` 改名 `proxy`）在服务端给 `/api/*` 补 `Authorization`，浏览器端不接触 key。前提是 web 进程也拿到 `DEAIIFY_API_KEY`——注意 Next 只加载 `apps/web` 下的 `.env*`，根 `.env` 只被 API 读取；本地开发要把它同时写进 `apps/web/.env.local`（或 export），Docker 下由 `docker-compose.yml` 的 `web.environment` 透传。
  漏配这一环的后果是「一开鉴权，网页全线 401」，而 CLI 与直连仍然正常，很难联想到是代理层少了头；
- 限流：当前为**进程内滑动窗口**，按 IP + key 双维度，默认 60 req/min；多实例部署时各自计数，需要全局限流请放在反向代理/网关层；
  经 Web 代理访问时，后端看到的 IP 恒为 web 容器/进程的地址，同一把 key 共用一个桶；要按真实客户端 IP 限流需在网关层做；
- **单 key 不是用户鉴权**：`apps/web/proxy.ts` 会在服务端替浏览器补 `Authorization`，因此能打开 Web 页面的访问者仍可调用全部 `/api/*`。`DEAIIFY_API_KEY` 只防绕过 Web 直连 API 端口；对外部署必须在反代层加真实认证（见 SECURITY.md）；
- 供应商端点 SSRF 防护：`services/providers.py:validate_endpoint()` 校验 `base_url`（http/https、禁止 userinfo、解析全部 IP 拒绝非 global；Ollama 始终允许 loopback，`DEAIIFY_ENV != prod` 的本地开发也允许 loopback）。自建内网网关需显式设 `DEAIIFY_ALLOW_PRIVATE_ENDPOINTS=1`；
- 不做用户系统、不做多租户（§17）。

---

## 8. 数据模型

### 8.1 表结构

```sql
-- 自定义词库
lexicons(id TEXT PK, name TEXT, description TEXT, lang TEXT,
         created_at, updated_at)
lexicon_terms(id TEXT PK, lexicon_id FK, term TEXT, layer TEXT DEFAULT 'cliches',
              match_mode TEXT, weight REAL DEFAULT 1.0, replacement TEXT,
              enabled BOOL DEFAULT true, created_at)
-- layer：词条喂给引擎哪个检测器（cliches/vague/templates/…，见 engine.LAYERS）
disabled_terms(id TEXT PK, term TEXT, source TEXT)   -- 用户禁用的内置词库条目

-- 自定义风格（内置 5 种在代码里，不入库；避免升级覆盖与误删）
rewrite_styles(id TEXT PK, name TEXT, description TEXT NULL,
               style_prompt TEXT, created_at, updated_at)
-- id = uuid4().hex（32 位），与 rewrite_history.style / batch_jobs.style 列宽一致

-- 历史：默认 store=never，stored_text 恒 NULL
rewrite_history(id TEXT PK, text_hash TEXT, text_len INT, lang TEXT,
                style TEXT, model TEXT, score_before INT, score_after INT,
                stored_text TEXT NULL, created_at, expires_at NULL)
-- 索引 text_hash（去重统计用，不存原文）

-- 批量任务（实现名：batch_jobs；正文不落库，见 §6.5）
batch_jobs(id TEXT PK, status TEXT, total INT, done INT, failed INT,
           style TEXT, model TEXT, error TEXT NULL,
           payload_json TEXT,   -- [{index,title,len,sha256前16}]，无正文
           results_json TEXT,   -- [{index,status,分数,gate,error}]，无正文
           created_at, updated_at)

-- 运行设置（隐私开关、默认模型等；key 类配置只存 env 不入库）
settings(key TEXT PK, value_json TEXT, updated_at)

-- API key（仅当启用内置 key 管理时；v1 支持 env 单 key，本表 v1.1）
api_keys(id TEXT PK, name TEXT, key_hash TEXT, prefix TEXT, scopes TEXT,
         created_at, revoked_at NULL)
```

> **实现注记（2026-12-01）**：上面 `settings` 与 `api_keys` 两张表是 **v1.1 的规划**，
> 当前 `db/models.py` 里没有对应模型——v1 的隐私开关/默认模型都走环境变量与
> `deaiify.toml`，API key 只认 `DEAIIFY_API_KEY` 单值。实际建表的 7 张是
> `lexicons` / `lexicon_terms` / `disabled_terms` / `rewrite_styles` /
> `rewrite_history` / `batch_jobs` / `provider_configs`，
> 全部由 `Base.metadata.create_all` 幂等建立（尚无 Alembic 迁移链）。

### 8.2 隐私与保留策略

| 数据 | 默认 | 说明 |
|---|---|---|
| 原文 | **不存** | `store=never`；内存对象请求结束即弃 |
| 分数/维度/哈希 | 存 | 用于趋势与去重，无法还原原文 |
| findings 原文片段 | 不存 | 仅随请求响应返回 |
| 模型出文 | 不存 | 同上 |
| 词库/设置/任务 | 存 | 非用户内容 |

- "一键清除"：`DELETE /api/v1/history` 清空 `stored_text` 与历史行；SQLite（lite 模式）下额外执行一次
  `VACUUM` 回收空闲页，避免被删原文残留在文件里（PG 侧由 autovacuum 负责）；
- "单条删除"：`DELETE /api/v1/history/{id}` 只删指定行（同样补 `VACUUM`），`/history` 页每行有删除按钮——
  §4.3 早早承诺了「单条删除」，但直到 2026-12-06 都只有一键清除；
- 过期清理：`DEAIIFY_HISTORY_TTL_DAYS` 只对 optin 模式生效（never 模式不写 `expires_at`）。
  进程启动时清一次，长跑进程按 `DEAIIFY_HISTORY_PURGE_INTERVAL_S`（默认 3600 秒）周期清理；
  设为 `0` 表示只在启动时清一次；
- 日志脱敏：uvicorn 访问日志只记路径与状态，**不记 body**；应用侧根本没有 `logging`
  调用（`apps/api/src/` 全仓零 `getLogger`），仅有的 7 处 `print` 打的是计数与异常类型
  （见 `main.py` / `services/secrets.py`），所以正文不出现在任何日志里。此处原先写「经
  redaction 过滤器截断 `text` 字段」——那个过滤器从未存在，是描述过强（2026-12-06 校准）；
- lite 模式下 `DATABASE_URL` 指向的 SQLite 文件目录权限建议 `600`（Windows 下置于用户私有目录）；标准栈走 PG，凭据由 compose 注入不落库。

---

## 9. 仓库结构

```
de-ai-ify/
├─ apps/
│  ├─ web/                     # Next.js 16（App Router）
│  │  ├─ app/
│  │  │  ├─ page.tsx           # 主编辑器
│  │  │  ├─ history/page.tsx   # 历史（opt-in 才有数据）
│  │  │  ├─ lexicon/page.tsx   # 词库管理
│  │  │  ├─ batch/page.tsx     # 批量改写
│  │  │  ├─ styles/page.tsx    # 自定义风格管理（v0.3）
│  │  │  └─ settings/page.tsx  # 模型供应商设置（隐私开关是部署级 env，不在 UI，见 §10.1）
│  │  ├─ components/           # workspace/ editor（含 overlay 高亮层）/ score-panel/ diff-view/
│  │  │                        # version-tabs/ char-limit/ health-badge/ 以及 5 个页面组件
│  │  ├─ lib/                  # api.ts sse.ts types.ts diff.ts styles.ts batch-split.ts
│  │  │                        # batch-export.ts model-hint.ts selection.ts draft-limits.ts
│  │  │                        # clipboard.ts draft-store.ts（手写契约，未做 codegen）
│  │  │                        # 每个纯逻辑模块旁边一个 *.test.ts（Vitest 96 例）
│  │  ├─ e2e/                  # Playwright 十一个 spec（46 例，含 helpers.ts 的假上游夹具）
│  │  ├─ proxy.ts              # 服务端给 /api/* 补 Authorization（§7.5），浏览器零凭证
│  │  └─ package.json
│  └─ api/                     # Python 包 deaiify（uv 管理）
│     ├─ src/deaiify/
│     │  ├─ engine/            # ★ 评分引擎（纯函数，零 I/O）
│     │  │  ├─ analyze.py      # 八维评分编排
│     │  │  ├─ segment.py      # 分句分词
│     │  │  ├─ detectors/      # 8 个维度各一个文件
│     │  │  ├─ lexicon.py      # 词库加载/合并/缓存
│     │  │  ├─ register.py     # 文体识别（7 类 + unknown）
│     │  │  ├─ weights_register.py  # 按文体重排权重
│     │  │  ├─ models.py       # 评分结果的数据结构（Finding / DimensionScore）
│     │  │  ├─ weights.json
│     │  │  └─ version.py
│     │  ├─ providers/         # 模型适配层 openai_provider.py anthropic_provider.py ollama_provider.py base.py
│     │  ├─ services/          # rewrite/ lexicons/ styles/ batch/ history/ providers/ provider_presets/ secrets/
│     │  ├─ prompts/           # 风格模板（rewrite/system.txt、rewrite/user.txt）
│     │  ├─ db/                # models.py session.py schema.py（create_all 的唯一入口）
│     │  ├─ api/               # routers/ + schemas.py errors.py ratelimit.py router.py
│     │  ├─ cli.py             # Typer 入口
│     │  ├─ config.py          # Settings（env > .env > ./deaiify.toml）
│     │  └─ main.py            # FastAPI app
│     ├─ tests/                # 平铺 test_*.py（API / 引擎 / corpus / 隐私 / 批量 / CLI / 配置）
│     ├─ pyproject.toml
│     └─ uv.lock
├─ corpus/                     # 金标准语料（AI 草稿 64 篇 + 人写 79 篇，AI ≥65 / 人写 ≤35 回归门槛）
├─ docker/                     # Dockerfile.api / Dockerfile.web
├─ docker-compose.yml
├─ scripts/                    # check-env.mjs（pnpm check:env）、bench-analyze.mjs（pnpm bench:api）
├─ deaiify.toml.example        # 项目级配置模板（复制到 cwd 生效）
├─ docs/                       # 本文件及子文档
│  ├─ DEVELOPMENT.md
│  └─ HANDOVER.md              # 进度交接：门禁基线、环境坑、未决项
├─ .github/
│  ├─ workflows/ci.yml
│  ├─ workflows/docker.yml
│  ├─ dependabot.yml           # npm + pip + github-actions，每月分组 PR
│  ├─ scripts/                  # check_encoding.py / annotate.sh / fake_upstream.py
│  ├─ ISSUE_TEMPLATE/
│  └─ pull_request_template.md
├─ package.json                # 根 pnpm workspace（dev/lint/test 任务入口）
├─ pnpm-workspace.yaml
├─ .env.example
├─ .gitignore
├─ README.md                   # M5 撰写（中英双语）
├─ CONTRIBUTING.md
├─ LICENSE                     # 建议 MIT
└─ CHANGELOG.md
```

> **单包双入口**：`apps/api` 一个 Python 包同时提供 `uvicorn deaiify.main:app` 与 `deaiify` CLI，保证 Web/API/CLI 行为一致（ADR-5）。

---

## 10. 前端设计

### 10.1 页面与路由

| 路由 | 内容 | 要点 |
|---|---|---|
| `/` | 主编辑器 | 左：编辑区；右：评分面板（56px 总分数字 + 20 段横向刻度 `Gauge` + 八维条 + findings 列表）；顶：模型/风格/词库/隐私徽标（`store_mode=optin` 时该徽标变为「保存这次原文」勾选）；底：版本 Tabs（含「重新评分 / 采纳」）+ Diff 切换。编辑区下方「复制全文 / 清空」；有改写稿时「复制这一版」。正文自动存本地草稿（`localStorage`，节流 800ms），恢复时顶部给一条可「知道了 / 丢掉草稿」的提示；手动把正文删空也会删掉草稿 |
| `/lexicon` | 词库管理 | 内置词库只读浏览/停用；自定义词库 CRUD（含改名/描述/语言）、CSV 导入导出 |
| `/styles` | 风格管理 | 内置 5 种只读展示；自定义风格 CRUD（名称/描述/prompt），保存即出现在工作台 |
| `/settings` | 设置 | 供应商列表 + 添加向导：左侧列已配置项（默认标记 / 密钥状态点 / 启用/停用状态），右侧详情与编辑；「+ 添加供应商」进预设网格（10 个预设：DeepSeek / 智谱 / Kimi / MiniMax / 百炼 / OpenAI 官方 / Anthropic / 商汤日日新 / Ollama / 任意 OpenAI 兼容）再填 key；保存前可「测试连通性」列出可用模型（不消耗 token）。key 存后端 `provider_configs`（Fernet 加密）或 env，UI 只回显掩码。**可停用**：停用后该供应商从工作台/批量的模型下拉里消失，`set_default` 会自动重新启用它（否则「设为默认」会指向一个不可用项），停用一个都不剩时改写按钮自动禁用并提示回 `/settings`。**隐私开关不在 UI**：`DEAIIFY_STORE` 是部署级环境变量（改了要重启），UI 只能读 `/health` 的 `store_mode` 并在工作台给出「保存这次原文」的单次勾选 |
| `/history` | 历史 | `store=never` 时显示空态说明，而非报错（原文是否保存由 `/health` 的 `store_mode` 判定，**不从记录里猜**——optin 下"没勾保存"是正常选项，不该被说成隐私模式）；optin 下每行可单独删除（`DELETE /history/{id}`）；按 50 条一页倒序向后翻（「加载更多」，`?limit&offset`），底部说明当前是「已加载 N 条」还是「共 N 条」 |
| `/batch` | 批量改写 | 粘贴多段（`---` 分隔行或空行分段）或多选 `.txt/.md`（≤50）；`?job=<id>` 续看进度；逐条展示状态与分数变化；**跑完可「复制全部 / 导出 .txt」，每行也可单独复制 / 下载**（有正文的条目才算数）；单条超过 `limits.max_text_chars` 时清单标红、提交按钮置灰（后端按条校验，一条超就整批 400）；有失败条目时进度面板出现「重试失败的 N 段」，只重跑那几条 |

工作台与 `/batch` 顶部的「词库」chip 就是 `lexicon_ids` 的入口：不选就只用内置词库；
内置停用清单（`/lexicon` 页的开关）是全局的，不需要也不应该在这里按次勾选。

> **实现注记（2026-12-06）**：上表原先漏了 `/batch`——它是第 6 个页面（`apps/web/app/batch/page.tsx`），
> M4 就交付了，只是没进这张表。同时补上导出能力：`JobPanel` 原来只有「展开全文 / 收起」，
> 跑完 8 段改写只能一段段手抄。

### 10.1.1 视觉语言：「红笔 · 纸稿」

界面刻意不长成通用 SaaS 控制台——产品做的是「去掉 AI 味」，自己顶着灰白圆角卡片和
`bg-zinc-50` 才最没说服力。设计令牌集中在 `apps/web/app/globals.css` 的 `:root`：

| 语义 | 令牌 | 浅色 | 深色 |
|---|---|---|---|
| 纸 | `--paper` / `--paper-raised` / `--paper-sunk` | `#faf6ee` / `#fffdf8` / `#f2ebdd` | `#131110` / `#1b1815` / `#0d0b0a` |
| 墨 | `--ink` / `--ink-soft` / `--ink-faint` | `#1c1917` / `#57534e` / `#8b8378` | `#ece4d6` / `#b3a897` / `#7d7364` |
| 界线 | `--rule` / `--rule-strong` | `#e3dac8` / `#cfc3aa` | `#2c2722` / `#443c33` |
| 校对标色 | `--vermilion` / `-wash` / `-ink` | `#b3371f` / `#f4ded7` / `#8c2a16` | `#e37655` / `#3a211a` / `#f0916f` |
| 档位 | `--moss` / `--amber` / `--sky` / `--rose`（各带 `-wash`） | 低/中/提示/高 | 同族低饱和 |

- 字体：`.display` / `.num` 走 `--font-serif`（Songti SC → Noto Serif CJK → STSong → SimSun），
  正文走 `--font-sans`（PingFang → 雅黑）。中文有真衬线，不会退成系统默认；
- 组件类：`.sheet`（纸面 + 2.8% `feTurbulence` 纸纹）、`.rule-double`（单据/报刊双线）、
  `.seal`（印章式档位徽标，`rotate(-2.5deg)` + 内描边）、`.marker`（马克笔只压下半行）、
  `.btn` / `.btn-solid` / `.btn-line` / `.btn-danger`、`.field`、`.chip`（方角标签纸，
  `aria-pressed="true"` 墨底；`data-tone="alt"` 的词库 chip 按下转朱红）、`.alert-*`、`.tbl`；
- **这些类必须待在 `@layer components` 里**：Tailwind v4 的工具类在 `@layer utilities`，
  而无层 CSS 永远压过带层规则。放在顶层会让 `<select className="field w-[150px]">` 的
  `w-[150px]` 被 `.field { width: 100% }` 吃掉（实测把顶栏主按钮推出视口 400px，见 CHANGELOG）；
- 动效只有四个：`rise`（面板上浮）、`draw-bar`（进度条从左画）、`ink-in`（印章盖下）、
  `breathe`（流式呼吸点），全部在 `prefers-reduced-motion` 下关闭；纸纹用噪点而不是渐变，
  避免看起来像 AI 生图；
- 顶栏是**三块 flex**（风格 | 词库 | 操作组）：操作组 `shrink-0 flex-nowrap`，宁可整组换行，
  也不让内部 wrap 把主按钮撕到中间；组内部每个可点元素必须 `shrink-0 whitespace-nowrap`，
  否则两字导航会被逐字竖排。

> **实现注记（2026-12-07）**：v0.14 之前全部 12 个组件是 `zinc-*` + `rounded-full` + 卡片阴影，
> `/settings` 是一屏平铺表单（配第二个供应商时分不清在编辑谁）。重做时把类名一次性收敛到
> 上面这组语义类，组件里不再出现颜色工具类；`/settings` 改为「左列表 + 右详情 + 预设网格向导」。

### 10.2 交互与状态流

```
输入（防抖 600ms / 停顿触发）
 → POST /analyze → 高亮层渲染 + 评分面板动画
 → 点击改写 → POST /rewrite/stream（SSE 打字机）
 → 每个 version 到齐 → 版本 Tabs + Δ 分数徽章 + 与原文 Diff
 → 用户采纳 → 覆盖编辑区（可撤销）
```

- 状态：**没有引入 react-query**（见 §3.1 实现注记）——各页用 `useState` + `lib/api.ts`
  的 `fetch` 包装，编辑器侧靠 `AbortController` 丢弃过期响应；文本用 `useState` + 600ms 防抖；
- 未配置模型时：改写按钮禁用并引导至 `/settings`（评分**照常可用**——评分离线，这是首屏体验的关键）；
- 大文本：> 20k 字由 `char-limit.tsx` 显示「已用 / 上限」刻度并标红，评分/改写请求**不截断**
  （后端判长度直接 400 `invalid_text`）；高亮**不做虚拟化**——命中数由后端
  `_MAX_FINDINGS = 200` 封顶（`engine/analyze.py`），200 个 `<mark>` 的 DOM 开销可忽略，
  引入虚拟列表反而要处理与 textarea 滚动同步的第二套坐标（见本条下方实现注记）；
- 单条字数上限（`/batch`）：上限取 `/health` 的 `limits.max_text_chars`，超限条目在待处理清单里
  标红并写明超了多少，提交按钮置灰、提示指明「第 N 条」——后端按条校验，一条超就整批 400；
- 多选上限：风格最多 6 个（仅工作台；`/batch` 是单选、请求体 `max_length=1`）、词库最多 20 个
  （`lib/selection.ts` 的 `MAX_STYLES` / `MAX_LEXICONS`，对齐 `RewriteRequest.styles` 与三个请求体的
  `lexicon_ids` `max_length`）。到顶后未选中的 chip 置灰并 `aria-disabled`，title 说明原因——
  已选中的仍可取消。
- **重新评分**（版本 Tabs 每张卡右侧）：对已完成正文再跑一次 `POST /analyze`
  （纯本地，不花模型 token），只刷新 `scoreAfter` / `delta`。`before` 用**本次改写当时的
  快照**而不是再取一次原文——它才是这段正文的对照物；`scoreBefore` 缺失时保留原 `delta`，
  不凭空造一个。同一时刻只允许一版在算（`rescoringRef` 重入闸）。
- **草稿**（`lib/draft-store.ts`）：只存正文、不存评分结果——`findings` 的下标与正文是
  一对，缓存下来的下标一旦错位，高亮就会错到别处去；重算一次评分比缓存一份更可信。
  写入节流 800ms（`localStorage` 是同步 IO，逐字符写会在长文上拖慢输入），
  `text.trim().length < MIN_DRAFT_CHARS`（8）时删键而不是存空串——清空编辑区是明确的意思表示。
  恢复走「挂载后 `setTimeout(0)` 再读」，不进 `useState` 初值（否则 SSR 首帧是空串、
  客户端首帧是草稿，`hydration` 不一致），也不在 effect 里同步 `setState`。
- **复制**（`lib/clipboard.ts`）：`navigator.clipboard` 在非安全上下文（明文 http 且非
  localhost，自建部署常见的 `http://192.168.x.x:3000`）下是 `undefined`，必须回退
  `document.execCommand("copy")`，两条都失败才提示用户改用导出。轻提示走独立的
  `copyNotice` 而不是复用「已采纳」或错误位——复制不代表采纳，折叠进同一个状态位会让
  「已采纳」在复制后消失，或者反过来。

> **实现注记（2026-12-06）**：多选上限是**后端先有、前端后补**的一处契约漏洞。
> `apps/api/src/deaiify/api/schemas.py:29` 的 `styles` 写着 `max_length=6`，
> `:13`/`:34`/`:108` 的 `lexicon_ids` 写着 `max_length=20`，但工作台与 `/batch`
> 原来都是 `[...prev, id]` 无限追加：内置 5 种风格 + 2 个自定义全勾上就是 7 个，
> 提交时才被 pydantic 拦成 422，界面上只剩一句「改写失败：…」——多选控件自己造出来的
> 错误，却在点按钮那一刻才炸。现在两个页面共用 `lib/selection.ts` 的
> `toggleCapped()` / `atCapBlocking()`，勾到上限时 chip 自己就置灰了。

> **实现注记（2026-12-06）**：本节早期版本写「渲染高亮用虚拟化列表兜底」。实际实现是
> **后端限流 + 全量渲染**：`apps/web` 全仓检索 `virtual` / `react-window` / `tanstack` 零命中。
> 改 documenting 而非改代码的理由：`editor.tsx` 的 overlay 必须与 textarea 逐行对齐，
> 虚拟化会切碎文本节点，滚动同步与 IME 的坑远大于 200 个 mark 的收益。

### 10.3 高亮渲染方案（ADR-6）

```
<div class="editor-wrap">            ← position: relative
  <textarea class="base" />          ← 真实输入，透明文字、可见选区
  <div class="overlay" aria-hidden>  ← 镜像层：相同字体/字号/内边距/换行
     …纯文本 + <mark data-sev="high">命中片段</mark>…
  </div>
</div>
```

- overlay 的 `white-space/pre-wrap`、`word-break`、padding 必须与 textarea 逐项一致（`TYPO` 常量是唯一来源）；滚动条宽度由 `ResizeObserver` 补到 overlay 的 `paddingRight`；
- **方向是「光标 → 卡片」**：overlay 是 `pointer-events-none`，`<mark>` 本身点不到；
  用户在 textarea 里把光标点到命中片段内（`selectionStart === selectionEnd` 才算）
  → 按 `start/end` 反查 `findings` → 通知右侧卡片高亮；
- 反向由 `activeKey` 驱动：卡片点击 → `setSelectionRange(start, end)` + 滚动到该 `<mark>`；
- 避免 contenteditable 的 IME、光标漂移、粘贴污染三类经典问题。

> **实现注记（2026-12-06）**：本节早期版本写「点击 overlay 的 `<mark>` → 高亮右侧对应
> finding 卡片」，方向是反的。真实实现见 `apps/web/components/editor.tsx:104-117`（`handleSelect`）
> 与 `:119-139`（`activeKey` effect）。之所以不把 overlay 改成可点：一旦 overlay 接收指针事件，
> 它就会盖住 textarea 的输入与选区，光标的落点判定要自己重算——这正是 ADR-6 想避开的东西。

### 10.4 Diff 视图

- `diff` 9.x 词级 diff；中文无空格 → **退化为字符级 `diffChars`**（`lib/diff.ts`，
  任一侧含 CJK 就整体切字符级，保证左右口径一致）。早期设想的 `@node-rs/jieba`
  分词没有引入——省掉原生模块的构建与词库版本对齐问题（见 §3.1 实现注记）；
- 双栏（原文/改写）+ 内联两种模式；改动片段只做增删着色，**不做逐处 suggestion 气泡**；
- `score_before → score_after` 与 `+N / −M 字符` 随 Diff 顶部固定展示。

> **实现注记（2026-12-06）**：本节早期版本写「改动处显示对应 `Finding` 的建议气泡」。
> 实际没有实现，也不打算按原描述实现——`Finding` 的下标指向**原文**，改写稿已经过 LLM
> 重排，两侧片段没有稳定的对齐关系，硬做只会给出错位的气泡。建议文本在右侧评分面板的
> 命中列表里（`score-panel.tsx` 的 `→ {f.suggestion}`），那是唯一能保证指向正确的位置。

---

## 11. CLI 设计

```powershell
# 安装（开发期）
cd apps/api; uv sync; uv run deaiify --help

deaiify analyze ./draft.md --json              # 评分，--json 供脚本消费
deaiify analyze ./draft.md --lexicon 公司黑话    # 带上自定义词库评分（可重复 / 可写 id）
deaiify rewrite ./draft.md --style natural --versions 3 --stream --out ./out/
deaiify batch ./docs/ --style concise --out ./docs-h/ --concurrency 3
deaiify lex list                                # 内置词条统计
deaiify lex add 抓手 颗粒度                      # 加自定义词条（默认词库 cli）
deaiify lex add "赋能.{0,6}生态" --mode regex --layer templates
deaiify lex import ./terms.csv                  # CSV / JSON 导入
deaiify lex export --out ./lex.json             # 导出内置词库
deaiify lex disable 综上所述 --restore           # 停用 / 恢复内置词条
deaiify models                                 # 列出各 provider 可达模型
deaiify serve --port 8000 --api-docs           # 起 API（--api-docs 挂载 /docs）
deaiify doctor                                 # 环境自检（与 scripts/check-env.mjs 互为补充）
```

- 输出：默认人类可读表格（`rich` 风格对齐，但为控依赖可手写等宽对齐），`--json` 输出结构化；
- 退出码：`0` 成功 / `1` 有 **high severity** 命中未处理（`analyze --strict` 只在
  `severity == "high"` 时退 1，mid/low 不算；`rewrite` 子命令无 `--strict` 选项）/ `2` 配置错误；
- 配置优先级：CLI 参数 > 环境变量 > `.env` > `./deaiify.toml` > 默认值；
- 敏感项（API key、database_url、redis_url）只走环境变量，**不读配置文件**——
  `deaiify.toml` 里即使写了也会被丢弃。
- 词库：`--lexicon/-l` 在 `analyze` / `rewrite` / `batch` 上都可用，值是词库名或 id，可重复。
  **内置停用清单总是生效**（它是全局开关，不需要显式选库）；库名写错时按「没选」处理并打印一行警告，
  不会让评分命令整体失败。写库命令（`lex add` / `lex import` / `lex disable`）会先跑一次幂等建表，
  所以在全新机器上不必先起 API。

### 11.1 `deaiify.toml`

放在**当前工作目录**，文件名固定（不向上递归查找）；不存在则整层跳过，行为与只设环境变量完全一致。
推荐用 `[deaiify]` 段，裸键写在根上同样生效；只认 `Settings` 里存在的字段名，其余静默忽略。
`deaiify doctor` 会打印实际生效的来源与键名，模板见仓库根 `deaiify.toml.example`。

```toml
[deaiify]
default_provider = "ollama"
default_model = "qwen3"
max_text_chars = 20000
api_docs = false          # true = 挂载 /docs、/redoc、/openapi.json
```

### 11.2 文档页开关

OpenAPI 文档**默认关闭**（`/docs`、`/redoc`、`/openapi.json` 全 404）——自托管实例不该把
全部 schema 暴露给匿名访问者。开发期用 `deaiify serve --api-docs`，或设 `DEAIIFY_API_DOCS=1`
（等价于 `deaiify.toml` 里 `api_docs = true`）。

---

## 12. 部署

### 12.1 本地开发（标准栈：Docker 起 PG/Redis + 双进程热重载）

```powershell
# 1) 启动 Docker Desktop（桌面图标，或：& "C:\Program Files\Docker\Docker\Docker Desktop.exe"）
# 2) 只起本项目的 PG + Redis（-p deaiify 项目名隔离；镜像本地已有，无需拉取）
docker compose -p deaiify up -d db redis
# 3) 首次：安装前端/后端依赖
pnpm install
cd apps/api; uv sync; Copy-Item ../../.env.example .env

# 终端 A：API（连 127.0.0.1:5433 的 PG 与 127.0.0.1:6380 的 Redis）
cd apps/api; uv run uvicorn deaiify.main:app --reload --port 8000
# 终端 B：Web
pnpm --filter web dev        # http://localhost:3000，/api 经 rewrites 代理到 8000
# 模型凭据：维护者提供 OpenAI 兼容端点 + 密钥，填入 .env 的
# DEAIIFY_OPENAI_BASE_URL / DEAIIFY_OPENAI_API_KEY（评分功能不需要任何模型）
# Ollama 仅作为可选 provider 保留，非开发必需
```

**零配置路径（无 Docker，lite 模式）**：跳过步骤 1–2，`.env` 改用
`DEAIIFY_DATABASE_URL=sqlite+aiosqlite:///./deaiify.db`、`DEAIIFY_REDIS_URL` 留空，其余命令相同（评分功能完整可用，仅限流退化为进程内、单 worker）。SQLite 文件落在仓库根，已在 `.gitignore` 的 `*.db` 里，不需要先建 `data/` 目录。

`next.config.ts` 配 `rewrites: [{ source: '/api/:path*', destination: 'http://127.0.0.1:8000/api/:path*' }]`，前端零 CORS。
目标地址由 `API_PROXY_TARGET` 决定，且**在构建期求值**（Docker 镜像里必须用 build arg 传，见 §12.4）。

`apps/web/proxy.ts` 单独负责鉴权头：`DEAIIFY_API_KEY` 非空时给 `/api/*` 补 `Authorization`，见 §7.5。

### 12.2 Docker Compose（标准一键全栈）

```yaml
# docker-compose.yml（结构；关键端口映射见 §2.3 D）
services:
  db:     image postgres:15-alpine       # 本机已有镜像，pin 避免拉取；默认组
          # ports: "127.0.0.1:5433:5432" # 避让其他项目
  redis:  image redis:7-alpine           # 本机已有镜像；默认组
          # ports: "127.0.0.1:6380:6379" # 6379 已被 mianba-redis 占用
  api:    build docker/Dockerfile.api    # python:3.13-slim + uv sync --frozen；profile: full
  web:    build docker/Dockerfile.web    # node:22-alpine 多阶段 → standalone 输出；profile: full
volumes: [pgdata, redisdata, deaiify-data]
```

> **实现注记（2026-12-06）**：上面这份结构此前还画了 `ollama: image ollama/ollama
> # profile: local-llm` 与 `ollama-models` 卷，**这两个东西在实际的
> `docker-compose.yml` 里从来没有过**——`grep -n profiles docker-compose.yml` 只有
> 两行，都是 `profiles: ["full"]`（`api` 与 `web`），`db`/`redis` 不带 profile
> 因而属于默认组。也就是说现在只有**一个** profile。省略 ollama 是有意的取舍：
> 本地模型的权重动辄数 GB，替用户拉一遍不现实；需要的话在自己机器上跑 Ollama，
> 让 API 指向它即可——**但在容器里 `127.0.0.1:11434` 指向的是容器自己**，必须
> 用 `host.docker.internal`（Docker Desktop 自带解析）或给 api 服务加
> `extra_hosts: ["host.docker.internal:host-gateway"]`（Linux），并把
> `DEAIIFY_OLLAMA_BASE_URL` 设成 `http://host.docker.internal:11434`。

- **开发子集**：`docker compose -p deaiify up -d db redis`（API/Web 留在宿主机热重载，见 §12.1）；
- **生产全栈**：`docker compose --profile full up -d`（api + web + db + redis 一条命令，`DATABASE_URL`/`REDIS_URL` 自动注入）。
  db/redis 无常驻 profile（默认组），api/web 挂在 `profiles: ["full"]` 下 —— 只想拿 PG/Redis 跑本地开发时不必起整套；
  全库只有这一个 profile，上文注记里说的 `local-llm` 并不存在；
- **无 Docker 用户**：不适用本节，见 §12.1 零配置路径（SQLite lite 模式）；
- web 用 Next standalone 输出减镜像体积（实测 api 481MB / web 295MB）；api 镜像内置 corpus 与词库只读副本；
- **web 也要拿到 `DEAIIFY_API_KEY`**：compose 里 `web.environment` 与 `api.environment` 用同一个 `${DEAIIFY_API_KEY:-}`。少了这一条，浏览器侧全 401 而 CLI/直连正常（§7.5）。注意它是**运行期**读取的，与下面说的构建期 `API_PROXY_TARGET` 不同，改了重启容器即可，无需重建镜像；
- **GHCR 预构建镜像**：CI 自动推 `ghcr.io/<owner>/de-ai-ify-api` 与 `-web`（`main`→`latest`，tag `v*`→语义化版本），
  干净机器可直接拉取免本地构建 —— 本地构建实测首次 1510s（全量下载依赖），预构建可把这步省掉；
- **受限网络构建**：`UV_INDEX_URL` / `PIP_INDEX_URL` 可经 build-arg 指向镜像源
  （如 `https://pypi.tuna.tsinghua.edu.cn/simple`），`PYTHON_IMAGE` / `NODE_IMAGE` 可指向镜像站；
  中断过的构建若报 `Timeout when waiting for lock on /root/.cache/uv/...`，换 cache id 即可（Dockerfile 已带 `id=uv-api-v2`）；
- 数据备份 = 备份 `pgdata` / `data/deaiify.db` 卷。

### 12.3 环境变量全表（`.env.example`）

```bash
# —— 运行 ——
DEAIIFY_ENV=dev                    # dev | prod
DEAIIFY_HOST=127.0.0.1
DEAIIFY_PORT=8000
# —— 标准栈（Docker，端口见 §2.3 D；开发默认）——
DEAIIFY_DATABASE_URL=postgresql+asyncpg://deaiify:deaiify@127.0.0.1:5433/deaiify
DEAIIFY_REDIS_URL=redis://127.0.0.1:6380/0   # 标准栈健康检查；当前不承载限流/队列
# —— lite 备选（无 Docker，见 §12.1 零配置路径）——
# DEAIIFY_DATABASE_URL=sqlite+aiosqlite:///./deaiify.db
# DEAIIFY_REDIS_URL=                 # 空 = 不检查 Redis
DEAIIFY_API_KEY=                   # 空 = 不鉴权
DEAIIFY_RATE_LIMIT_PER_MIN=60
DEAIIFY_API_DOCS=0                 # 1 = 挂 /docs 与 /openapi.json（默认关，见 §7.1）

# —— 隐私 ——
DEAIIFY_STORE=never                # never | optin（默认 never）
DEAIIFY_HISTORY_TTL_DAYS=          # optin 时可选
DEAIIFY_HISTORY_PURGE_INTERVAL_S=3600  # 过期历史清理周期；0 = 只在启动时清一次

# —— 密钥加密主密钥（见 §14.2）——
DEAIIFY_SECRET_KEY=                 # 留空则落盘到下面的文件；多副本/迁移必须显式设
DEAIIFY_SECRET_FILE=                # 主密钥落点；容器默认 /app/data/.deaiify-secret

# —— 模型（三类至少配一个）——
DEAIIFY_OPENAI_API_KEY=
DEAIIFY_OPENAI_BASE_URL=           # 留空=官方；可填 vLLM/DeepSeek/Ollama 兼容口
DEAIIFY_ANTHROPIC_API_KEY=
DEAIIFY_ANTHROPIC_BASE_URL=        # 留空=官方；可填 Anthropic 兼容网关
DEAIIFY_OLLAMA_BASE_URL=http://127.0.0.1:11434
DEAIIFY_DEFAULT_PROVIDER=openai
DEAIIFY_DEFAULT_MODEL=

# —— 引擎 ——
DEAIIFY_MAX_TEXT_CHARS=20000
DEAIIFY_BATCH_CONCURRENCY=3
DEAIIFY_REWRITE_TIMEOUT_S=120
DEAIIFY_WEIGHTS_FILE=              # 空 = 用包内置 weights.json（见 §5.4）
# DEAIIFY_ALLOW_PRIVATE_ENDPOINTS=1  # 允许内网模型端点（默认拒绝，见 §7.5 SSRF 防护）
```

> 这张表与 `.env.example` 一一对应；`DEAIIFY_SECRET_KEY` / `DEAIIFY_SECRET_FILE`
> 与 `DEAIIFY_ALLOW_PRIVATE_ENDPOINTS` 由 `services/secrets.py` / `services/providers.py`
> 用 `os.getenv` 直读（不进 `Settings`，因此也不进 `deaiify.toml`），其余 22 个都是
> `Settings` 字段，可写进项目级配置（§11.1）。

---

## 13. 测试与质量

### 13.1 测试金字塔

| 层 | 工具 | 覆盖 |
|---|---|---|
| 引擎单测 | pytest | 8 个 detector 各自的用例表驱动；分句/offset 不变式（`text[start:end]==matched`）；短文本/空文本/超长/中英混排/emoji 边界 |
| **corpus 回归** | pytest + `corpus/` | 合计 AI ≥50 条均分 ≥65、人写 ≥50 条均分 ≤35；**分语言另算** AI ≥60 / 人写 ≤40，且四个文件各 ≥20 条；权重或词库改动必须全绿 |
| 服务层 | pytest-asyncio + respx | 改写流程、质量闸门重试、SSE 事件顺序、模型超时/429/5xx |
| API 契约 | httpx TestClient | 全端点 schema、错误码、鉴权开关 |
| 前端单测 | Vitest | sse 解析器、diff 渲染、overlay 对齐纯函数、批量分段与**导出拼装**、鉴权头注入、本地模型耗时判定 |
| E2E 冒烟 | Playwright | 首屏评分与八维、命中联动、overlay 六项排版对齐与滚动同步、万字输入延迟、改写全链路（假上游）、**隐私模式下落库无原文** |
| 性能 | `scripts/bench-analyze.mjs`（`pnpm bench:api`） | 1 万字 analyze < 100ms（本机手工跑，**不进 CI**——runner 抖动会让它时红时绿；加 `--strict` 才在超预算时 exit 1） |

### 13.2 静态质量

- Python：`ruff check` + `ruff format --check`（含 I、E、F、UP、B 规则集；CI 的 `python` job 两条都跑，
  提交前用 `pnpm lint` + `pnpm format:check` 对齐）；
- TS：`eslint`（Next 官方规则）+ `tsc --noEmit`；
- 提交前：`pnpm lint` 一键跑 eslint 与 ruff check（根 `package.json` scripts 聚合，替代 make）；
  `ruff format` 是另一条命令（`pnpm format:check` / `pnpm format:api`），因为格式化写文件、检查不写。

### 13.3 corpus 语料构成

- 四个文件 `ai-{zh,en}.txt` / `human-{zh,en}.txt`，每篇以单独一行 `---` 分隔，`#` 开头为注释；
- **全部为本仓库原创撰写**（AI 样本是对典型 LLM 文风的人工改写，不含任何真实服务的可识别输出），
  随仓库以 MIT 发布——这一点写在 `corpus/README.md`，与「AI 刷分」划清界限；
- 当前规模（`pytest` 载入实测）：AI 40 中 + 24 英 = **64 篇**，人写 40 中 + 39 英 = **79 篇**；
  实测 AI 均分 **66.0**（中 66.2 / 英 65.6，min 48）、人写均分 **18.5**（中 19.0 / 英 18.0，max 37），
  离验收线各有 1.0 / 16.5 分余量（2026-12-27 短文本校准后重测；校准前 2026-12-14 为 AI 69.3 /
  人写 19.0，AI 侧变克制但仍在门槛上）；
- **分语言门槛**（`test_per_language_mean`）：每个语言单独也要 AI ≥ 60、人写 ≤ 40，
  另加 `test_per_file_size` 要求四个文件各 ≥ 20 篇。理由见下一行——合计线曾经把这个洞掩盖了；
- 实测分语言（2026-12-27 重测）：`ai-zh` 66.2（min 48）/ `ai-en` 65.6（min 50）/
  `human-zh` 19.0（max 37）/ `human-en` 18.0（max 37）；
- 英文侧仍是最薄的一环：`ai-en` 短篇几乎不触发 `repetition`（12 篇旧样本里 11 篇得 0），
  `nominalization` 又长期顶到 100，能拉开差距的主要是套话与连接词密度；
- 每条带标签 `kind=ai|human`、`lang`，不带个人信息；corpus 变更需 PR 说明来源许可。

> **实现注记（2026-12-06）**：本节早期版本写「用 3 个模型（含本地 qwen2.5:7b）就 20 个主题
> 各生成，原文入库、不改写」——这与仓库实际内容不符：语料是**人工撰写**的（`corpus/README.md`
> 与文件头注释都写明 `original writing imitating common LLM style`）。真实模型输出入库会带来
> 许可与可复现性问题（同一话题不同家的模型可能产出高度相似的句子，回归线会随模型版本漂移），
> 因此最终选择了手写。验收线本身未因这次核对而调整。
>
> 同日发现 `ai-en` 一度只有 12 篇、单独均分 58.7（低于 65），却被中文样本拉过合计线——
> 已补 12 篇到 24 篇（`ai-en` 均分 66.9；2026-12-27 短文本校准后为 65.6），并把「分语言门槛 + 每文件最少篇数」写成回归测试，
> 免得下次再靠合计线糊过去。补语料时用的是「先跑分成脚本挑分、再入库」的流程，
> 没有调权重、没有改验收线。

---

## 14. CI/CD 与发布

`.github/workflows/ci.yml`（push/PR 触发）：

```yaml
jobs:
  encoding: # 文本文件 UTF-8 校验（见下方「编码陷阱」；其余 job 都 needs 它）
  python:   # ubuntu-latest: uv sync --frozen → ruff → pytest（单测 + corpus 回归，SQLite）
  api-int:  # services: postgres:15-alpine + redis:7-alpine → 集成测试（标准栈路径）
  web:      # pnpm i --frozen-lockfile → eslint → tsc → vitest → next build → e2e
  uv-latest-probe: # 用最新 uv 跑一次 uv sync --frozen（continue-on-error，环境漂移探针）
  docker:   # 构建 api/web 镜像并推 GHCR（tag 触发）——独立文件 docker.yml
```

- 矩阵仅 ubuntu（跨平台由贡献者本地跑，文档标注 Windows 命令）；
- **发布**：打 `vX.Y.Z` tag → GitHub Release + `CHANGELOG.md` 条目 + GHCR 镜像 `latest`；
- 版本策略：SemVer；`engine_version` 独立维护（规则变更才算 engine 破坏性变更）；
- Dependabot：`.github/dependabot.yml`，`npm`（根目录，覆盖 pnpm workspace）+ `pip`（`apps/api`）+ `github-actions`，每月一次；更新以分组 PR 提交（`chore(deps)`），一律走 CI 五 job，不自动合并。
- **e2e 为什么不单起一个 job**：它需要的 `pnpm install` + `next build` 已经在 `web`
  job 里做过了，单起要重付一遍（约 2 分钟）；串在 `web` 末尾只多 40 秒。
  但 api / web / 假上游三个进程要用 `nohup … &` 后台起，并用 curl 轮询到就绪再跑测试
  （裸 `sleep` 在 runner 上不可靠）。
- **为什么 e2e 里有个假上游**：改写链路（`rewrite.spec.ts`、`privacy.spec.ts` 的落库检查）
  必须真打一次 HTTP 才能验证 prompt 拼装、SSE 帧序、闸门重算、前端打字机。CI 里
  既没有也不该有真实模型凭据——跑一次花钱、结果不稳定、还要防泄漏。
  `.github/scripts/fake_upstream.py` 用标准库 `http.server` 起一个最小 OpenAI 兼容服务
  （`/v1/models` + `/v1/chat/completions`，含 SSE），用 `[[FAIL]]` 与 `[[SLOW]]` 两个
  文本标记即可注入 500 与延迟，零依赖、零凭据。

### 14.1 编码陷阱：`.gitignore` 必须是合法 UTF-8

这条写在这里是因为它造成过一次长达数小时的误判，而**所有常规排查手段都指向错误方向**。

**症状**：CI 的 `python` / `api-int` 两个 job 在 `uv sync --frozen` 失败，报

```
error: Failed to build `deaiify @ file:///.../apps/api`
  cause: The build backend returned an error
  cause: Call to `hatchling.build.build_editable` failed (exit status: 1)
```

**为什么难查**：

1. 报错只写「构建后端返回错误」，真正的 traceback 埋在 hatchling 里层；
2. 本次改的是 `.gitignore`，`git diff` 里 `apps/api/` 一行没动，看起来像环境漂移；
3. 本地**永远复现不出来**——venv 里已有 editable 安装，`uv sync` 会跳过构建；
4. 钉死 uv 版本、查 lock 哈希、排查可疑依赖，全部无效，因为根因不在依赖。

**真实根因**：hatchling 构建 wheel 时会读 `.gitignore` 做 VCS 排除，且严格按 UTF-8 解码
（`hatchling/builders/config.py: load_vcs_exclusion_patterns`）。而 Windows PowerShell 的
`Add-Content` / `Out-File` 默认按**系统 ANSI 代码页**写入——简体中文环境即 GBK。往一个
UTF-8 文件里追加中文注释，就得到一个编码混血文件：

```
UnicodeDecodeError: 'utf-8' codec can't decode byte 0xb9 in position 883
```

**规则**：

- **不要**用 `Add-Content` / `Out-File` / `>` 重定向写仓库里的文本文件。用：
  ```powershell
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
  ```
  （`$false` = 不写 BOM；`uv`/`ruff`/`node` 都能容忍 BOM，但没必要给自己找麻烦。）
- CI 的 `encoding` job 会跑 `.github/scripts/check_encoding.py` 扫描所有跟踪文件，
  非 UTF-8 时指出**文件名、行号、字节偏移**，十秒出结果，不必再猜。
- 本地自查：`python .github/scripts/check_encoding.py`

**顺带一条方法上的教训**：本仓库的 GitHub token 无 admin 权限，
`GET /actions/jobs/{id}/logs` 恒返回 403，check-run 的 `output.summary/text` 对 shell 步骤
也是空的。**annotation 是唯一能读到失败原因的通道**——`.github/scripts/annotate.sh` 就是
为此存在的：它包住可能失败的命令，把日志里的 `error:` / `cause:` / `hint:` 行转成 annotation。
任何新的 CI 步骤，只要它可能在「本地过、CI 不过」的情况下失败，就应该用它包一层。

### 14.2 主密钥落点：不可写时的静默失效

**症状**：Docker 全栈部署里，在 `/settings` 保存供应商 API Key 后立刻显示
`has_key: false`，测连通性报

```
LocalProtocolError: Illegal header value b'Bearer '
```

——HTTP 头里的 key 是空串。

**真实根因**（两层，缺一不可）：镜像里 `useradd --uid 10001 deaiify` 后以非 root 运行，
而 `/app` 归 `root` 且不可写；`secrets._master_secret()` 在写到主路径失败时
`except OSError: return secret` —— **每次调用都新生成一个随机密钥**。
于是「保存 key 的那次请求」用密钥 A 加密，「读取 key 的那次请求」用密钥 B 解密，
同一进程内都解不开，更不用说重启之后。

**修复**（`apps/api/src/deaiify/services/secrets.py`）：

1. **进程内缓存** `_cached_secret`：无论落盘成功与否，同一进程内必须是同一个密钥。
这一条比落盘本身更重要——没有它，连「加密后立刻解密」都会失败。
2. **多级落点**：`DEAIIFY_SECRET_KEY` 环境变量 → 主路径 → `_fallback_files()`
   （`./data`、家目录、临时目录）。容器里 `./data` 就是 `deaiify-data` 卷。
3. **落盘写成十六进制**（64 字符）而非 32 字节二进制：二进制密钥末尾恰好是 `0x0a`/`0x20`
   时会被 `.strip()` 吃掉，导致读回不一致（实测在测试里踩到）。读侧同时兼容旧二进制格式。
4. **不可持久化时打一次告警到 stderr**，绝不静默降级。
5. `docker/Dockerfile.api` 显式 `ENV DEAIIFY_SECRET_FILE=/app/data/.deaiify-secret`，
   不依赖「向上找 pyproject.toml」的启发式（镜像里 `/app` 下并没有 pyproject.toml）。

**验证**：`restart` / 重建镜像后 `has_key` 仍为 true、`/providers/{id}/test` 返回
`{"ok": true, "models": ["fake-gpt"]}`。回归用例在 `apps/api/tests/test_api_providers.py`
（`test_master_secret_*` 四例）。

**顺带一条**：同一轮真机测试还暴露了 `resolve_model` 的一个缺陷——解析到 DB 供应商后
没有使用该配置自己的 `default_model`，只认请求里的 `model.name` 或 `.env`，
于是"在设置页填了默认模型"却报「未指定模型」。已改为
`请求 name > 该供应商 default_model > DEAIIFY_DEFAULT_MODEL`。

### 14.3 编辑器 overlay 的两个隐藏前提（写 e2e 才暴露）

高亮 overlay（ADR-6：透明 textarea 叠在镜像 div 上）有两个前提只在**特定条件下**成立，
手工点几下测不出来，必须用真实浏览器量。

**前提一：编辑器必须拿到确定高度。** 原来左栏用 `min-h-[480px]`，`textarea` 只有
`h-full` + `min-h`，于是文本一长就把容器撑高：内容根本不溢出 textarea，
滚动发生在 `body` 上。后果是 `syncMetrics()` 的滚动条补偿与 `onScroll` 同步全部变成死代码
（写完就没生效过），并且长文本时右侧评分面板会跟着整页滚走、脱离视野。
修法是给左栏 `h-[calc(100dvh-19rem)]`，`<Editor>` 外包 `min-h-0 flex-1`。
**判据**：`textarea.scrollHeight > textarea.clientHeight` 必须为真（有溢出才有对齐可言）。

**前提二：`handleSelect` 必须区分「光标收拢」与「拖选」。** 原实现在光标落入某个
finding 时无条件高亮并 `setSelectionRange(start, end)`，把选区强行改窄到该片段——
**全选后按删除只删掉第一个命中片段**（实测 `fill("")` 后残留 26 字）。
加一行 `if (ta.selectionStart !== ta.selectionEnd) return;` 即可。
回归用例：`e2e/smoke.spec.ts` 的「全选删除能清空全文」。

**另外两条量测陷阱**（与产品代码无关，但会让人误判成 bug）：

- Chrome/Edge 的**覆盖式滚动条宽度为 0**，`offsetWidth - clientWidth - border` 得到 0 是正常的，
  不能拿它断言「滚动条补偿生效」。要断的是 `|overlay 内容高 - textarea 内容高| ≤ 1px`。
- 覆盖式滚动条不占布局宽度，所以 `paddingRight = 20 + scrollbar` 会退化成 20——
  这个公式对**经典滚动条**（Windows 未开覆盖、Linux 滚动条）才起作用，保留它是对的。


---

## 15. 里程碑 M0–M5

> 估计为**兼职投入**（每天 2–4 小时）的相对工作量，总计约 4–6 周。

### M0 脚手架（1–2 天）

**交付**：monorepo 结构、uv+pnpm 锁定、`scripts/check-env.mjs`、`.env.example`、`.gitignore`、ruff/eslint/tsc 基线、CI 骨架、`/health` 与空首页可访问。
**验收**：新机器按 README 三条命令起服务；CI 全绿（现为 encoding / python / api-int / uv-latest-probe / web 五 job，见 §14）。

### M1 评分引擎（3–5 天）★ 最高优先级

**交付**：分句分词、8 个 detector、权重与总分、findings 定位、内置五层词库（实测 909 条）、corpus ≥50+50 条（现 64+79）、基准脚本（`pnpm bench:api`）。
**验收**：
- [x] corpus 回归全绿（AI ≥65 / 人写 ≤35）；
- [x] 1 万字 analyze 实测 < 100ms；
- [x] `text[start:end]==matched` 单测通过；
- [x] 任一 finding 的 reason/suggestion 是完整人话。

### M2 API + 改写（3–4 天）

**交付**：§7 全端点、三 provider 适配层、风格矩阵 5 种（内置，见 §6.1）、质量闸门、SSE、错误码与限流、OpenAPI 文档。
**验收**：
- [x] `curl` 走通 analyze/rewrite/stream 三端点；
- [x] respx 模拟超时/429/5xx 用例全过；
- [x] 改写后 Δscore 与专有名词召回校验生效（故意构造劣质改写能被闸门拦下）。

> **实现注记（2026-10-15）**：三端点已真机 curl 验证传输层（analyze 完整响应 / rewrite 未配置→503 统一错误体 / stream SSE `start→error→done` 帧）。测试口径：respx 用例打 httpx 系 Ollama 路径，openai 路径用 `httpx2.MockTransport` 注入（§16 R11）；闸门重试（流式 + 非流式）均覆盖。
>
> **计数校准（2026-12-01）**：改写相关的两路用例现为 **15 例**——`test_api_rewrite.py` 11 例（openai 路径 / `httpx2.MockTransport`）+ `test_api_rewrite_respx.py` 4 例（Ollama 路径 / respx），`pytest --collect-only` 实测。原文记的 23 例是当时把 `test_api_batch.py` 等同样注入 MockTransport 的用例一并算进去的口径，不是本文两个文件的用例数。
>
> **实现注记（2026-11-23，真实模型）**：接入商汤日日新 Token Plan（`base_url=https://token.sensenova.cn/v1`，`sensenova-6.8-flash-lite`，按 OpenAI 兼容协议走 `kind=openai`）后补齐真实改写实测——
>
> | 端点 | 输入 | 结果 |
> | --- | --- | --- |
> | `POST /rewrite` | 80 分模板腔（「在当今社会……首先……其次……最后……综上所述」） | **80 → 21，Δ-59，gate pass**，attempts 1，47s（含 3670 completion tokens） |
> | `POST /rewrite/stream` | 77 分模板腔 | SSE 帧序 `start → delta×6 → version → score → done`，**77 → 55，Δ-22，gate pass**，7.6s |
>
> 输出示例（stream 拼接）：「人工智能这东西，确实能派上大用场。一方面，干活的效率提上去了；另一方面，成本也压下来了。所以，它值得被认真对待。」——短句变奏、口语连接词、去掉排比与「综上所述」，符合 `natural` 风格定义。
>
> 顺带确认两个线上行为：① `delta` 帧的正文在 `text` 字段而非 `delta` 字段（`{"style":"natural","text":"..."}`），前端 `workspace.tsx:255` 的 `payload.text` 读取正确；② `/providers/{id}/test` 在容器内经公网可达，返回该 key 可见的 7 个模型（`deepseek-v4-flash` / `sensenova-6.8-flash-lite` / `sensenova-u1.5-lite` / `kimi-k3` / `deepseek-flash` / `sensenova-6.8-flash` / `glm-5.3`），说明网关兼容多厂商模型而非只有日日新自研。

### M3 Web 主流程（5–7 天）

**交付**：主编辑器、高亮 overlay、评分面板、SSE 打字机、多版本 Tabs、Diff、模型/风格选择、空态与错误态。
**验收**：
- [x] Playwright 冒烟全过；
- [x] overlay 与 textarea 对齐（视觉回归）；
- [x] 未配置模型时评分可用、改写有引导；
- [x] 中文 IME 输入、粘贴万字不卡顿（输入延迟 < 50ms）。

> **实现注记（2026-12-27 校准）**：`apps/web/e2e/` 十一个 spec 共 **46 例**
> （`npx playwright test --list` 实测：smoke 11 / editor 6 / workspace-tools 6 / batch 4 /
> rewrite 4 / history-paging 3 / lexicon 3 / privacy 3 / batch-retry 2 / settings 2 / styles 2），
> 接进 CI 的 `web` job。
>
> - `smoke.spec.ts`（11 例）：**首屏与评分** 6 例——首屏元素齐全 / 粘贴后出总分与八维与
>   命中列表 / 示例文本一键填入 / 命中卡片与原文高亮联动 / 清空复位 / 全选删除能清空全文；
>   **其它页面可达** 5 例——`/settings` `/lexicon` `/styles` `/history` `/batch` 各一
>   （用 `for` 循环参数化生成，所以按 `test(` 文本 grep 只能数到 19，会漏这 5 条）。
> - `editor.spec.ts`（6 例）：overlay 六项排版对齐（字号/行高/字距/内边距/字体/换行）、
>   内容区宽度与滚动条补偿、长文本滚动同步、文字透明度与可见性、
>   万字输入 p95 < 50ms、超长文本明确提示。
> - `rewrite.spec.ts`（4 例）：一键改写的完整链路——加载态（按钮文案变「改写中…」）→
>   版本 Tab 与 gate 徽章 → 采纳进编辑区 → Diff 双栏与增删统计 → 撤销退回原文 →
>   改写后分数确实下降（闸门真在算）。
> - `privacy.spec.ts`（3 例）：**落库检查**。跑一次真实 `/rewrite`，然后拉 `/history` 断言
>   `stored_text` 恒为 null、响应里没有 `text` 字段、整个 JSON 里搜不到原文任何片段，
>   但有 64 位 SHA256 与长度（可去重、不可还原）。第 2 例验历史页的说明文案；
>   第 3 例验「never 模式下不显示『保存这次原文』勾选」——一个点了没用的隐私开关
>   比没有开关更糟，所以只有 `/health` 报 `store_mode=optin` 时才允许渲染。
> - `lexicon.spec.ts`（3 例）：词库链路端到端。建一个只含「复购率」的词库 → 首屏输入干净文本
>   记下基线分 → 点词库 chip → `/analyze` 带上 `lexicon_ids` → 分数必须变高；
>   第 2 例验 chip 的选中态在视觉上可区分（实心 vs 虚线边框）；
>   第 3 例验「内置词库只读浏览」（2026-12-14 补）：展开清单→按层分组→筛选→手输停用后
>   chip 变删除线→点掉恢复。这条链路此前整段缺失：`/lexicon` 页写进库的词条对编辑器毫无影响，
>   而内置 909 条连看都看不到，想停用某条只能凭记忆默写原词。
> - `batch.spec.ts`（4 例）：批量页全链路（2026-12-06 补）。提交两段 → 轮询到跑完 →
>   逐条出分数与正文 → 导出 `.txt`（断言文件名形如 `批量改写-xxxxxxxx-YYYY-MM-DD.txt`
>   且内容是拼装好的纯文本）；刷新带 `?job=` 的 URL 进度还在；
>   单条复制走的是绿色 `role="status"` 轻提示而不是红色错误条；
>   第 4 例喂 20,001 字（默认上限 20,000）→ 清单标红「超过单条 20,000 字上限」→
>   提交按钮 `disabled` 且提示「第 1 条 20,001 字」→ 换成短文本后立刻可提交——
>   钉住「后端按条校验、前端不能等 400 再告诉用户」。
>   在此之前 `/batch` 在 e2e 里只有 `smoke.spec.ts` 的「页面可达」一条，
>   提交→轮询→取结果这段用户真正走的路从未被点过。
> - `styles.spec.ts`（2 例）：自定义风格全链路（2026-12-06 补）。`/styles` 建一个风格 →
>   回工作台，chip 上必须是**人能读的名字**而不是 32 位 hex（`fetchStyles()` 的 id→name
>   映射断了就是这个症状，页面不会报错）→ 勾上后 `aria-pressed=true`；再回 `/styles` 改名
>   并把描述清空 → 列表里出现「（无描述）」→ 工作台 chip 跟着改名；最后删除，列表与工作台
>   都不再有它。第 2 例钉住「内置风格只读」：内置区是纯 `li` 展示，`button` 计数为 0，
>   新建态下也没有删除按钮。
>   第 1 例顺带钉住 §15 M5 记的那个静默 bug：`PATCH /styles` 曾按 `if v is not None` 过滤，
>   显式传 `null` 想清空描述会被当成「没传」，前端把描述删空后保存成功却什么都没变。
> - `workspace-tools.spec.ts`（5 例，2026-12-13 补，2026-12-14 加 1 例）：工作台日常事——「复制全文」后用
>   `navigator.clipboard.readText()` 核对剪贴板里真的是那段文本（不是"按钮变了个色"）、
>   「清空」把正文与评分一起清掉且 `localStorage` 里的草稿键也消失、草稿刷新后正文回来并给出
>   一条可丢弃的提示、单版本「重新评分」只刷新 Δ 而正文与 gate 结论不动、
>   **手动把正文删空后刷新不该再弹回旧草稿**（钉住草稿 effect 里 `if (!text.trim()) return`
>   导致删键分支成死代码的 bug）。
> - `settings.spec.ts`（2 例，2026-12-14 补）：供应商启停链路——停用后该供应商从工作台的模型下拉
>   里消失（后端 `resolve_for_engine` 对它一律 404「不存在或已停用」）、行上出现「已停用」与
>   「启用」按钮、`GET /providers` 里 `enabled` 真的变成 `false`（不是只改本地 state），
>   再启用后下拉里又回来；第 2 例把「默认项」停用后详情区必须如实说明「已停用 —— 改写时不会使用」
>   ——`set_default` 会顺手把该供应商重新启用（否则「默认」指向一个不可用项），但用户随后
>   仍可把它停掉，这时不能默默继续用它。
> - `history-paging.spec.ts`（3 例，2026-12-13 补）：先灌 60 条再翻页——首屏恰好 50 行且底部写
>   「已加载最近 50 条记录，还有更早的记录未显示」→「加载更多」后行数增加、第一行没被换掉、
>   全部 `data-id` 互不重复；删一行是**就地摘掉**（条数 −1、第二行升到第一且 id 不变），
>   不是整页重拉回 50 条；`offset=100000` 返回空数组而不是报错。
> - `batch-retry.spec.ts`（2 例，2026-12-13 补）：用假上游的 `[[FAIL]]` 造出 1 段失败 →
>   进度面板出现「重试失败的 1 段」→ 点了只重跑那一条（成功的那条不被重跑）→ 任务详情不会
>   出现「失败 N 条 + 进度 100%」这种自相矛盾的状态。
>
> **e2e 里踩到的三个坑**（都写进用例注释了）：
> 1. `window.confirm` 在 Playwright 里**默认被 dismiss**。凡是被 `confirm()` gate 住的操作
>    （删历史、删词库），用例必须先 `page.on("dialog", d => d.accept())`，否则点删除等于没点，
>    表现是"行数一直不变"——很像功能 bug，实测等了 15s 才失败。
> 2. 别拿可见文本当去重指纹。历史表的「时间 + 模型 + 字数」拼起来会撞，
>    `new Set(innerText).size < 行数` 并不代表有重复行；为此给 `<tr>` 加了 `data-id`。
> 3. Δ 徽标**晚于**「采纳」按钮出现（Δ 是随后的 `score` 帧才填的）。`rewrite.spec.ts` 原来在
>    `采纳` 可见后立刻 `allTextContents()` 抓 `^-?\d+$`，偶发为空；改成等 `getByTitle("AI 味下降")`
>    出现再读。
>
> **假上游**：`.github/scripts/fake_upstream.py`（标准库 http.server，零依赖）提供
> `/v1/models` 与 `/v1/chat/completions`（含 SSE），用 `[[FAIL]]`/`[[SLOW]]` 标记可注入
> 500 与延迟。CI 没有、也不该有真实模型凭据（花钱且结果不稳），改写链路必须有这么个东西
> 才能真打一次 HTTP。`e2e/helpers.ts` 的 `ensureFakeProvider()` 把「建一条指向假上游的
> 默认供应商」变成幂等的，各 spec 自己调——不依赖 Playwright 的文件执行顺序。
>
> - **零浏览器下载**：用 `channel: "chrome"` 复用系统/runner 预装的 Chrome，
>   `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`，额外依赖只有 18MB JS 包。
> - CI 里 e2e 单独起 API（`lite` 模式：SQLite + 进程内队列，无需 PG/Redis），
>   `DEAIIFY_RATE_LIMIT_PER_MIN=600`——默认 60 次/分钟会被 46 个用例打爆成 429，
>   表现为「评分面板不出现」的假失败（实测 200×51 / 429×24）。
>
> **本段修掉的两个真实缺陷**（写 e2e 才暴露）：
> 1. `editor.tsx` `handleSelect` 未区分「光标收拢」与「拖选」——光标落在某个高亮片段时
>    强行 `setSelectionRange` 到该片段，导致**全选后按删除只删掉第一个命中片段**。
> 2. `workspace.tsx` 左栏用 `min-h-[480px]` 而非确定高度，textarea 被内容撑高，
>    滚动跑到 body 上 → overlay 的滚动条补偿与滚动同步全部失效（死代码），
>    长文本时右侧评分面板还会跟着整页滚走。改为 `h-[calc(100dvh-19rem)]` + `min-h-0 flex-1`。

### M4 词库 / 隐私 / 批量（3–4 天）

**交付**：词库 CRUD + 导入导出 + 内置条目停用、隐私开关与一键清除、批量任务（进度/恢复/部分失败）、`/lexicon` 与 `/history` 页、`/batch` 页。
**验收**：
- [x] 默认配置下全流程跑完，DB 中 `stored_text` 全为 NULL、无原文行；
- [x] 把隐私开关打开（`DEAIIFY_STORE=optin`，部署级环境变量，改了要重启 API）→ 工作台出现
  「保存这次原文」勾选 → 勾选后历史可见原文 → 一键清除 → DB 抽查无原文（SQLite 下连空闲页也
  `VACUUM` 掉）。注意这个开关**不在 UI 上**：它是部署决策，不是每个用户能自行改的偏好，
  所以 UI 只读出 `/health` 的 `store_mode` 来决定要不要显示单次勾选（§10.1）；
- [x] 批量 10 段文本、其中 2 段故意失败 → 8 成功 2 失败、刷新进度不丢（API 单批上限 50 条，
  CLI `deaiify batch` 按目录处理任意文件数）。

> **实现注记（2026-11-23 更新，2026-12-01 校准用例数）**：全部完成。
> - 词库 CRUD/导入导出/内置停用/自定义词条参与评分：`tests/test_api_lexicons.py`（12 例，
>   含 2026-12-01 补的「PATCH 显式 null 清空描述」「lang + description 同改」两例）
> - 隐私与历史：`tests/test_privacy_history.py`（7 例，含 SQLite `VACUUM` 与启动清理过期两例）+ rewrite 双端点接入
> - 批量：`tests/test_api_batch.py`（14 例）覆盖建任务/全成功/部分失败/全失败/
>   进度落库且正文不入库/重启标记中断/404/超限校验/无 provider 整批失败/
>   刷新前后一致/并发上限
> - Web 端：`/lexicon`（含元信息编辑）、`/history`、`/batch` 三页 + 主编辑器入口
> - `apps/web/lib/batch-split.test.ts`（8 例）覆盖多段文本切分（`---` / 空行 / 标题规则 / CRLF）
>
> 用例数均以 `pytest --collect-only` 为准；写死数字别靠印象，改一次测试就核一次。
>
> **真机端到端实测（2026-11-23，Docker 全栈 + 假上游）**：3 条文本、中间 1 条注入
> 上游 500 → 结果 2 成功 1 失败，成功条目 54→13 分（Δ-41，gate pass），
> 失败条目 `provider_error: 上游模型返回 500`；`docker compose restart api` 后
> 进度与分数仍在、正文按设计丢失。

### M5 CLI + Docker + 文档发布（3–4 天）

**交付**：§11 全部 CLI 命令、docker-compose（单一 `full` profile）、README（中英）、CONTRIBUTING、SECURITY、LICENSE、CHANGELOG、CI 完整版、GHCR 镜像。
**验收**：
- [x] 干净机器 `docker compose -p deaiify up -d`（api+web+db+redis 全栈）≤5 分钟可评分；
- [x] `deaiify analyze/rewrite/lex/doctor` 四命令通过（另含 batch/models/serve/version）；
- [x] README 快速开始逐条复制可跑（含无 Docker 与有 Docker 两条路径）。

> **实现注记（2026-12-01 校准）**：§11 的命令表此前有一处名不副实——`lex add` / `lex import`
> 只写在 help 文案里，Typer 实际只注册了 `lex list/export/disable`；`serve` 也没有 `--api-docs`。
> 本轮补齐：
> - `lex add`（`--lexicon/--layer/--mode/--weight/--replacement`，默认落到名为 `cli` 的词库）；
> - `lex import`（按扩展名自动判 CSV / JSON，复用 `services.lexicons.parse_import`）；
> - `serve --api-docs`，且文档页**默认关闭**（`/docs`、`/redoc`、`/openapi.json` 均 404）；
> - `deaiify.toml` 配置层，兑现"CLI 参数 > 环境变量 > .env > TOML > 默认值"的承诺（§11.1）；
> - `doctor` 打印 TOML 实际生效的来源与键名，让"配置文件到底读没读"可验证。
>
> 同轮修掉一个静默 bug：`services/lexicons.py` 的 `_term_row()` 校验了 `layer` 却漏传，
> 导致**所有**自定义词条（API 与 CLI 两条写入路径）都退化成 `cliches` 层——
> 归错检测器、命中数与分数都跟着偏。
>
> 测试基线更新：后端 **197 passed / 1 skipped**（新增 `test_config_toml.py` 9 例、`test_cli_serve.py` 4 例、
> `test_cli_lex.py` 10 例、`test_api_analyze.py` 增 `test_openapi_closed_by_default`、
> `test_api_styles.py` 增 `test_patch_can_clear_description`、
> `test_api_lexicons.py` 增 `test_patch_clears_description_with_explicit_null` 与 `test_patch_lang_and_description`、
> `test_privacy_history.py` 增 `test_clear_history_vacuums_sqlite` 与 `test_startup_purges_expired_history`、
> `test_health.py` 增 `batch` 段断言与 `test_health_reports_store_mode`、
> `test_corpus.py` 增 `test_per_file_size` 与 `test_per_language_mean`、
> `test_weights.py` 15 例：覆盖文件生效 / 归一化 / 改文件不必重启 / 带 BOM 也能读 /
> 缺文件·坏 JSON·未知维度·负数·非数字·Σw≤0·非对象七类拒绝 / `doctor` 两条），前端 77 → **91** 个 Vitest 单测（2026-12-13 补 `lib/draft-store.test.ts` 14 例：版本不符 / 坏 JSON / 配额抛错 / 过短删键 / 节流；新增
> `lib/batch-export.test.ts` 17 例：导出条目过滤、包裹拼装、文件名净化；`lib/model-hint.test.ts` 7 例：
> 本地模型判定与耗时提示文案；`lib/selection.test.ts` 6 例：风格/词库多选的上限与置灰判定；
> `lib/draft-limits.test.ts` 9 例：单条超限下标与拦截文案），e2e **46 例**（2026-12-13 又补
> `workspace-tools` 4 / `history-paging` 3 / `batch-retry` 2；2026-12-14 再补 `settings` 2 与
> `workspace-tools` / `lexicon` 各 1；2026-12-27 补 `workspace-tools` 1（节流窗口内跳页不丢草稿）、
> `lib/sse.test.ts` 1（流尾半字符截断）与 `lib/labels.test.ts` 4，Vitest 共 **96** 例）。
>
> 同轮修掉第二个静默 bug：`PATCH /styles/{id}` 与 `PATCH /lexicons/{id}` 都把请求体按
> `if v is not None` 过滤，于是**显式传 `null` 想清空描述会被当成"没传"**——前端把描述删空后
> 保存成功却什么都没变。改为按 `model_fields_set` / `exclude_unset=True` 判断"是否显式提供"，
> 只对 NOT NULL 列（`name` / `prompt` / `lang`）丢弃 `None`。

> **实测记录**（本机，2026-11）：`docker compose --profile full down -v --rmi local
> --remove-orphans` 清空后重新 `up -d`，**13.6s** 四容器全 healthy（db/redis/api/web），
> 经 Web 代理 `/api/v1/health` 返回 `db=ok(postgresql) redis=ok`，四个页面全 200，
> 评分正常返回（73 分 / 8 维 / 4 命中）。
> 镜像构建耗时另计：全量拉依赖实测 1510s（25 分钟，用清华 PyPI 源 + 中断残留锁规避）；
> 这是**首次构建**成本，后续命中层缓存仅需数秒。GHCR 预构建镜像可跳过此步，见 §12.2。

---

## 16. 风险与对策

| # | 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|---|
| R1 | 评分被"反向工程"绕过（用户改到不扣分但依然很 AI） | 中 | 中 | corpus 持续扩充 + 权重可配置；公开接受 PR 补规则 |
| R2 | 误伤率：人写文本被判高分 | 中 | 高 | 八维中 7、8 为反向信号对冲；短文本降置信度；回归阈值双门（AI ≥65 **且** 人写 ≤35） |
| R3 | OneDrive 导致构建慢/文件锁 | 高（本机） | 中 | §2.3 A 三件套（ignore + 长路径 + 迁盘建议） |
| R4 | 开源用户用本地模型（CPU）改写慢（30–120s） | 中 | 中 | 默认推荐云端 OpenAI 兼容端点；**UI 已显示本地模型耗时提示**（`apps/web/lib/model-hint.ts`，工作台徽章 + 批量页说明，2026-12-06）；批量并发默认 3（`config.py` 的 `batch_concurrency: int = 3`，可用 `DEAIIFY_BATCH_CONCURRENCY` 或 TOML 调到 1–2 给纯 CPU 环境；**本项目开发环境不受影响**：开发默认走维护者提供的云端端点，不用本地 Ollama） |
| R5 | GitHub/Docker Hub 连通不稳 | 中 | 低 | 操作可重试；db/redis 镜像本机已备齐（compose pin 本地 tag），api/web 走本地构建，mirror/save-load 作兜底 |
| R6 | 改写丢失事实/数字 | 中 | **高** | §6.3 数字与专名 100% 召回硬闸门，失败自动重试 |
| R7 | lite 模式（SQLite）并发写限制 | 低 | 中 | lite 单 worker 明示；标准栈用 PG 可多 worker，但批量队列与限流仍在进程内，多副本需网关限流、任务按实例独立 |
| R8 | 词库版权/语料许可争议 | 低 | 高 | 内置词库自撰 + 社区 PR 需声明来源；corpus 只收可再许可文本 |
| R9 | 服务商 SDK 大版本破坏（openai 3.x、anthropic 1.x） | 中 | 中 | 适配层隔离 SDK；契约测试锁行为 |
| R10 | 匿名滥用（若未来公开 demo） | 低 | 中 | v1 不提供公共 demo；限流默认 60/min |
| R11 | SDK 生态断层：openai 3.x / anthropic 1.x 依赖 `httpx2`，`respx`（仅适配老 `httpx`）无法拦截其流量 | 已发生 | 中 | 错误归一化的 respx 用例改打 httpx 系 Ollama 路径；openai 路径经 provider 预留的 `http_client` 注入口使用 `httpx2.MockTransport`；持续关注 respx 的 httpx2 适配 |

---

## 17. 开源仓库卫生与非目标

### 17.1 仓库必备件

- **LICENSE**：建议 **MIT**（最宽松、贡献门槛最低）；若担心云厂商白嫖可改 Apache-2.0（含专利授权）。二者都需在 README 顶部与 `package.json`/`pyproject.toml` 声明；
- `README.md`：中英双语（English 在前，中文在后），含 GIF 演示、Quick Start（三条命令）、架构图、特性表、与竞品一句话差异、路线图、License 徽章；
- `CONTRIBUTING.md`：环境准备（§2.4）、分支约定（trunk-based，`feat/*`、`fix/*`）、PR 模板（动机/改动/验证截图）、commit 规范（Conventional Commits）；
- `SECURITY.md`：漏洞私下报告渠道（GitHub Private Vulnerability Reporting）；
- Issue 模板：`bug`（含环境自检输出）、`feature`、`rule`（词库/规则提议，自带样例文本）；
- `.editorconfig`、`.gitignore`（§2.3 A）、`.pre-commit-config.yaml`（ruff + UTF-8 编码自检 + Conventional Commits 校验）；
- `CODE_OF_CONDUCT.md`（Contributor Covenant 2.1）。

### 17.2 隐私声明（README 必含段落）

> 默认隐私模式：评分在本地完成，原文不会被保存到数据库，也不会被写入日志。仅当你主动配置云模型（OpenAI/Anthropic）时，原文才会随改写请求发送给该模型服务商；使用 Ollama 本地模型则全文不离开你的机器。

### 17.3 非目标（v1 明确不做）

1. **多租户 SaaS / 用户注册体系**——只做自托管与单 key 鉴权；
2. **浏览器扩展 / Office 插件**——留 v2（引擎已有 REST API，扩展是薄壳）；
3. **LLM 版 AI 味判别器**——规则引擎是 v1 的立身之本，LLM 判别仅列为 v2 可选实验；
4. **翻译与语法纠错**——不与 Grammarly/DeepL 类工具竞争；
5. **平台 Skill 形态**——本项目是**独立应用**（自带 Web/API/CLI/部署），不是平台 Skill；
6. **自动发布到第三方写作平台**。

---

## 附录 A：术语表

| 术语 | 含义 |
|---|---|
| AI 味 | AI 生成文本的可识别特征集合，本文以八维度量化 |
| finding | 一条高亮证据：位置 + 命中片段 + 原因 + 建议 |
| 质量闸门 gate | 改写后重评分，不达标则重试/标记的校验流程 |
| 隐私模式 | `store=never`：原文不落库、不进日志的默认状态 |
| provider | 模型接入实现：openai / anthropic / ollama / 兼容端点 |
| profile | docker compose 功能开关组；当前实际只有 `full`（api+web），db/redis 属默认组 |

## 附录 B：内置词库样例（各层 5 条，实际 ≥800 条）

```
# cliches.zh.txt
综上所述,总而言之,值得注意的是,众所周知,毋庸置疑
# cliches.en.txt
it's important to note,furthermore,moreover,in today's fast-paced world,delve into
# connectives.zh.txt
然而,因此,此外,与此同时,首先,其次,最后
# templates.zh.txt
不仅{w}而且{w},一方面{w}另一方面{w},在{w}的背景下,从某种程度上说
# vague.zh.txt
具有重要意义,赋能,进一步提升,深度赋能,全方位打造
```

（`{w}` 为词槽，匹配任意 1–12 字片段；正则由 `lexicon.py` 编译并缓存。）

---

*本文档为活文档：设计变更需同步更新本文并在 PR 描述中标注章节号。*
