<div align="center">

# de-ai-ify

**把 AI 草稿，改成人写的。**

一个可解释、可验证、可自托管的 AI 文本评分与改写工具。<br>
先评分解释，再按风格改写，最后重新评分验证——不是凭感觉判断“像不像 AI”。

[![CI](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/ci.yml/badge.svg)](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/ci.yml)
[![Docker](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/docker.yml/badge.svg)](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/docker.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Python 3.13](https://img.shields.io/badge/python-3.13-blue.svg)](https://www.python.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black.svg)](https://nextjs.org/)
[![self-hosted](https://img.shields.io/badge/self--hosted-yes-2f6f4e)](#快速开始)
[![telemetry](https://img.shields.io/badge/telemetry-none-2f6f4e)](#隐私与安全)

[30 秒体验](#30-秒体验) · [效果示例](#效果示例) · [评分怎么算](#评分怎么算) · [架构](#架构) · [界面](#界面) · [API 与 CLI](#api-与-cli) · [FAQ](#faq) · [English](README.en.md)

<img src="docs/assets/workspace.png" alt="de-ai-ify 工作台：68 分的示例文本，八维评分、命中位置与修改建议" width="100%" />

<sub>工作台：八维评分、命中位置与修改建议。示例文本 68 分，评分完全在本地完成。</sub>

</div>

---

## 30 秒体验

```bash
git clone https://github.com/huayuehua15-netizen/de-ai-ify.git
cd de-ai-ify
docker compose --profile full pull
docker compose --profile full up -d --no-build
```

打开 <http://localhost:3000>，粘贴一段文字即可评分。

- **评分不需要任何模型 key**：八维检测器是纯本地规则引擎，毫秒级、可离线。
- **改写才需要模型**：在「模型设置」里添加 OpenAI 兼容端点、Anthropic 或 Ollama 即可。
- **默认不留原文**：历史只存哈希、字数与分数，`stored_text` 恒为 NULL。

> 不想用 Docker？本地开发只需要 Node ≥ 20.9、pnpm、uv；见[本地开发](#方式二本地开发)。
> API 文档默认关闭，需要时给 api 容器加 `DEAIIFY_API_DOCS=1`，或运行 `deaiify serve --api-docs`。

## 它解决什么问题

大模型写出来的中文有一套很固定的毛病：什么都能“具有重要意义”，凡事都要“首先、其次、最后”，句子长度整齐得像排版过的，正文里全是“进行/实现/提升”这类名词化表达，读完整篇却记不住一个具体事实。

这些特征**是可测量的**。de-ai-ify 把它们拆成八个维度逐条打分，指出具体位置和原因，再改写成更自然的表达，最后重新评分验证改写是否真的有效。

它适合：

- 写公众号、周报、汇报、产品文案，想让文字更像“人写的”，而不是 AI 模板；
- 编辑/审校，需要快速找出稿件里的套话、排比和名词化；
- 把“去 AI 味”接进自己的流程：REST API、CLI、Docker 自托管都行；
- 想研究“AI 文风”到底由哪些可测量特征构成。

它不适合：

- 把它当“AI 检测器”做学术不端判定——规则评分不是概率判别，也不承诺 100% 准确；
- 把它当“洗稿/规避检测”工具——它优化的是可读性，不是骗过某个检测器；
- 需要事实核查、采访、深度评论的写作——改写只能改善表达，不能替你补齐事实。

## 效果示例

真实模型改写（`deepseek-v4.1-flash`，2026-12-27，原文 73 分 → 改写 30 分，gate pass）：

<table>
<tr><th width="50%">原文 · 73 / 100 · 明显</th><th width="50%">改写 · 30 / 100 · 轻微</th></tr>
<tr><td>

在当今社会，人工智能技术正在快速发展。首先，它提升了工作效率；其次，它降低了运营成本；最后，它改善了用户体验。综上所述，人工智能具有重要意义，值得我们进行深入探讨与研究。

</td><td>

人工智能这几年确实在改变不少事情。它能提升工作效率，也能降低运营成本，还能优化用户体验。这几点放在一起看，值得深入探讨和研究。

</td></tr>
</table>

| 维度 | 原文 | 改写 | 说明 |
|---|---:|---:|---|
| **AI 味总分** | **73 明显** | **30 轻微** | Δ −43，质量闸门通过 |
| 套话密度 | 97 | 0 | “在当今社会 / 综上所述 / 具有重要意义”被清掉 |
| 连接词密度 | 99 | 0 | 不再“首先/其次/最后”三段式 |
| 句长均匀度 | 39 | 98 | 改写后句长反而更整齐——分数不是唯一目标 |
| 空泛度（反向） | 100 | 100 | 仍然缺少数字、案例、专名；需要人来补事实 |

> 这张表想说明一件事：**分数下降不等于文章变好**。改写稿更自然，但“空泛度”仍然 100，因为模型没有替原文补事实。
> de-ai-ify 把这个问题明确指出来，而不是假装改完就完美了。

<img src="docs/assets/rewrite-diff.png" alt="改写 Diff：三个风格并行改写，质量闸门通过，双栏对比原稿与改写稿" width="100%" />

<sub>三个风格并行改写 → 质量闸门 → 采纳 → Diff。截图使用 CI 假上游的固定输出，便于复现。</sub>

### 真实模型实测

| 模型 | 日期 | 输入 → 输出 | 结果 |
|---|---|---:|---|
| SenseNova `sensenova-6.8-flash-lite` | 2026-11-23 | 80 → 21 | Δ −59，gate pass，attempts 1 |
| DeepSeek `deepseek-v4.1-flash` | 2026-12-27 | 73 → 30 | Δ −43，gate pass，attempts 1 |

流式输出同样可用：SSE 逐字推送，完成后再发 `version` 与 `score` 帧；前端打字机、版本切换、重新评分都走同一套协议。

## 核心能力

| 能力 | 说明 |
|---|---|
| **8 维可解释评分** | 套话 / 句长均匀度 / 连接词 / 名词化 / 结构重复 / 模板句式 / 空泛度 / 个性化信号；每条命中返回原文区间、原因与修改建议 |
| **文体感知** | 自动识别学术 / 公文 / 法律 / 技术 / 产品 / 新闻 / 口语 7 类文体，按文体重排维度权重，避免把公文“一、二、三”误判成 AI 套话 |
| **改写质量闸门** | 5 种内置风格 + 自定义风格并行改写；按事实锚点召回、字数比区间、分数下降三重校验，不达标自动重试并明确标记 |
| **Diff 与多版本** | 词级 / 字符级对比，双栏与内联两种视图；多版本 Tabs 可采纳、撤销、重新评分 |
| **隐私默认** | 评分纯本地完成，原文默认不落库；历史只保存哈希、字数与分数 |
| **多入口** | 同一引擎同时服务 Web、REST API、CLI 与 Docker 自托管 |
| **多供应商** | OpenAI 兼容端点 / Anthropic / Ollama 三类适配器，内置 10 个供应商预设，密钥 Fernet 加密存储 |

评分开箱即用，不需要任何模型 key。改写需要配置一个供应商（Web「模型设置」页或 `.env`）。

## 评分怎么算

八个维度各自 0–100，按权重加权成总分。权重集中在套话、句长均匀度、模板与结构重复，和用户对“AI 味”的体感对齐。

| 维度 | 权重 | 看什么 | 典型信号 |
|---|---:|---|---|
| `cliche` 套话密度 | 0.18 | 套话短语命中数 / 百字，命中处数做饱和 | 综上所述、值得注意的是、在当今社会 |
| `uniformity` 句长均匀度 | 0.15 | 句长变异系数 CV；CV 越低越像机器排版 | 每句都 20–30 字，长短几乎没有起伏 |
| `template` 模板句式 | 0.14 | 固定骨架正则 + 自定义模板 | 不仅……而且……、一方面……另一方面…… |
| `repetition` 结构重复 | 0.13 | 段首复读 + 连续同构句覆盖 | 每段“首先”开头；三连排比 |
| `connectives` 连接词密度 | 0.12 | 连接词次数 / 句数 | 然而、因此、此外、同时、首先 |
| `nominalization` 名词化 | 0.10 | “进行/开展/实现 + 名词”与后缀白名单 | 进行了深入的分析 → 分析了 |
| `vagueness` 空泛度（反向） | 0.10 | 数字、专名、引文等具体信号越少分越高 | 通篇没有一个数字、人名、地名 |
| `personal` 个性化（反向） | 0.08 | 第一人称、口语、问句、短句越少分越高 | 全篇没有“我”，也没有一句口语 |

**档位**：`0–24 自然` / `25–49 轻微` / `50–74 明显` / `75–100 强 AI 味`。

几条刻意的设计：

- **评分不用 LLM**：规则可解释、毫秒级、可离线、默认隐私；LLM 判别只作为 v2 可选实验。
- **短文本保护**：<120 字标低置信度，<60 字且文体未识别时对反向维度按长度折减——一句话没有数字/第一人称，不该直接判“强 AI 味”。
- **文体感知**：先识别文体再重排权重，保证“同一维度、同一算法，不同文体不同解读”。
- **词库可覆盖**：909 条中英双语内置词条，支持自定义词库、停用内置条目、导入导出；自定义词条权重真的参与计分。

## 架构

<img src="docs/assets/architecture.png" alt="架构：Web / API / CLI → 8 维评分引擎 → 改写管线 → 质量闸门 → 模型供应商；PostgreSQL / SQLite 持久化" width="100%" />

```text
Web (Next.js) ─┐
REST API ──────┼─→ 评分引擎（8 维 · 规则 · 本地）─→ 解释 / 命中区间
CLI ───────────┘                    │
                                    ├─→ 改写管线（风格 prompt · 流式 SSE）
                                    │        │
                                    │        └─→ 质量闸门（锚点 / 字数比 / Δ 分）
                                    │                 │
                                    └─────────────────┴─→ 重新评分 → Diff / 版本
```

技术栈：Next.js 16 / React 19 / TypeScript / Tailwind CSS 4；FastAPI / SQLAlchemy 2 / Python 3.13；PostgreSQL 15 + Redis 7（标准栈）或 SQLite（lite 模式）；Docker Compose + GitHub Actions + GHCR。

## 界面

工作台把“评分—解释—改写—验证”放在一屏里：

- 左侧编辑器：命中位置直接在原文高亮，点击命中卡片可定位；
- 右侧评分单：总分、档位尺、八维刻度、命中列表；
- 底部版本 Tabs：每个风格一张“小样张”，带闸门结论与 Δ 分；
- Diff：双栏 / 内联切换，改写前后逐词对比。

所有页面共享同一套“红笔校对·纸稿”视觉语言：宋体、方角、朱红印章、纸色底。不是套模板的 SaaS 控制台。

### 界面一览

**改写历史** — 默认只存分数、字数与哈希，不存原文；支持分页、单条删除和一键清空。

<img src="docs/assets/history.png" alt="改写历史页：6 条记录，显示风格、模型、原文/改写分、Δ 分与字数，默认不存原文" width="100%" />

**批量改写** — 最多 50 段，逐条显示分数变化与闸门结论，可导出 `.txt`，失败条目单独重试。

<img src="docs/assets/batch.png" alt="批量改写页：4 个条目全部完成，显示原文分、改写分、Δ 分与质量闸门结论" width="100%" />

**词库管理** — 自定义词库参与评分；内置 909 条可浏览、停用、导入导出，停用对全站生效。

<img src="docs/assets/lexicon.png" alt="词库管理页：自定义词库「财报黑话」的词条列表，右侧内置词库可浏览与停用" width="100%" />

**风格管理** — 5 种内置风格 + 自定义 prompt；保存后直接出现在工作台顶部，与内置风格一起并行改写。

<img src="docs/assets/styles.png" alt="风格管理页：内置风格只读列表，以及自定义风格「公众号口播」的 prompt 表单" width="100%" />

**模型设置** — OpenAI 兼容 / Anthropic / Ollama；密钥 Fernet 加密，界面只显示掩码，默认供应商可切换。

<img src="docs/assets/settings.png" alt="模型设置页：两个供应商，一个默认、一个已停用，API key 只显示掩码" width="100%" />

**移动端** — 工作台在窄屏下纵向堆叠，编辑器、评分单和命中卡片保持完整可读。

<img src="docs/assets/mobile-workspace.png" alt="移动端工作台：390px 宽度下编辑器、评分单与命中卡片纵向排列" width="100%" />

<sub>以上截图使用本地假上游的演示数据，界面由真实生产构建渲染；真实模型样例见上文。</sub>

## 快速开始

### 方式一：Docker（推荐，无需本地装 Python / Node）

> 需要 Docker Engine/Desktop（含 Compose v2）。Windows/macOS 安装 Docker Desktop 即可。

**用预构建镜像（最快，首次不用等构建）**

```bash
git clone https://github.com/huayuehua15-netizen/de-ai-ify.git
cd de-ai-ify
docker compose --profile full pull
docker compose --profile full up -d --no-build
```

**或本地构建镜像**

```bash
docker compose --profile full up -d --build
```

打开 <http://localhost:3000> 即可评分。

> **API 文档默认关闭**：`/docs`、`/redoc`、`/openapi.json` 在自托管实例上一律 404，免得把完整 schema 暴露给匿名访问者。需要时给 api 容器加 `DEAIIFY_API_DOCS=1` 重启，或用 CLI 起服务：`uv run --project apps/api deaiify serve --api-docs`。
>
> **对外部署注意**：`DEAIIFY_API_KEY` 只防绕过 Web 直连 API 端口，Web 代理会自动替浏览器补上这把 key，因此单 key 不构成用户鉴权。公网访问必须在反向代理层加真实用户认证并限制来源 IP，详见 [SECURITY.md](SECURITY.md)。

镜像与端口：`deaiify-api`（127.0.0.1:8000）、`deaiify-web`（127.0.0.1:3000）、`deaiify-db`（PostgreSQL 15，127.0.0.1:5433）、`deaiify-redis`（Redis 7，127.0.0.1:6380）。

> 镜像发布在 GHCR：`ghcr.io/huayuehua15-netizen/de-ai-ify-api` / `-web`，支持 amd64 / arm64。
> 如果 `pull` 返回 `unauthorized`，说明镜像包尚未公开或本机未登录：在仓库 Packages 页面把两个包设为 public，
> 或先 `docker login ghcr.io`；也可以直接走上面的 `--build` 本地构建。
> 只想要存储、应用在宿主机热重载：`docker compose up -d db redis`。

> **生产部署务必改数据库口令**：compose 默认 `DEAIIFY_POSTGRES_PASSWORD=deaiify`，只适合本机；
> 公网或共享主机请设为强口令。若口令含 `@`、`:` 等字符，需要 URL 编码，或直接覆盖
> `DEAIIFY_DATABASE_URL`。

### 方式二：本地开发

前置：Node ≥ 20.9、[pnpm](https://pnpm.io)、[uv](https://docs.astral.sh/uv/)；标准栈还需 Docker。

```bash
pnpm install
cp .env.example .env             # Windows: Copy-Item .env.example .env
docker compose up -d db redis   # 无 Docker 可跳过，用 lite 模式（SQLite）
pnpm dev                        # 同时启动 API :8000 与 Web :3000
```

首次会自动用 uv 创建 Python 3.13 虚拟环境并安装依赖。

**无 Docker（SQLite lite 模式）**：把 `.env` 里这两行取消注释即可，不需要先建 `data/` 目录：

```dotenv
DEAIIFY_DATABASE_URL=sqlite+aiosqlite:///./deaiify.db
DEAIIFY_REDIS_URL=
```

SQLite 文件落在仓库根（已 gitignore），评分功能完整；限流与批量队列退化为进程内、单 worker。

> **本地启用 API key 时**：根 `.env` 会被 API 读取，但 Next 只加载 `apps/web` 下的 `.env*`。
> 如果设置了 `DEAIIFY_API_KEY`，请在 `apps/web/.env.local` 再写一份同名变量（或直接 `export`），
> 否则 Web 代理不会带鉴权头，浏览器侧会 401。Docker 部署已自动同时注入 api/web，无需两份。

### 安装后的功能差异

同一套代码、同一个评分引擎，安装方式不会改变评分结果；差异只在运行配置：

| 项目 | Docker 全栈 | 本地源码 |
|---|---|---|
| 存储 | PostgreSQL 15 + Redis 7 | 标准栈同上；无 Docker 时 SQLite + 进程内队列 |
| `DEAIIFY_ENV` | `prod`：SSRF 默认拒绝私网/回环 | `dev`：允许 loopback，方便本机 vLLM / 假上游 |
| 代码版本 | `latest` 镜像 = CI 最近一次 main；要当前源码请 `--build` | 始终是工作区源码 |
| 改写能力 | 取决于你在「模型设置」配置的供应商 | 同上；评分都不需要模型 |
| 可调参数 | compose 已透传常用环境变量；自定义权重需把文件挂进容器 | 直接改 `.env` / `deaiify.toml` |

> Docker 里连宿主机 Ollama：把 `DEAIIFY_OLLAMA_BASE_URL` 设为 `http://host.docker.internal:11434`，
> 并设 `DEAIIFY_ALLOW_PRIVATE_ENDPOINTS=1`（生产默认拒绝私网；这是有意的 SSRF 防护）。
> Linux 下 compose 已加 `host-gateway` 映射。

```powershell
pnpm check:env    # 环境自检
pnpm lint         # ruff + eslint
pnpm test         # pytest + vitest
pnpm build        # next build
pnpm bench:api    # 1 万字 analyze 性能基准（预算 100ms）
uv run --project apps/api deaiify doctor   # 存储连通性 + 引擎版本
```

## API 与 CLI

```bash
# 评分：纯本地，不需要任何模型 key
curl -s http://127.0.0.1:8000/api/v1/analyze \
  -H "Content-Type: application/json" \
  -d '{"text":"综上所述，人工智能具有重要意义。首先，它提升效率；其次，它降低成本。"}'

# 改写：需先配置供应商
curl -s http://127.0.0.1:8000/api/v1/rewrite \
  -H "Content-Type: application/json" \
  -d '{"text":"……原文……","styles":["natural","concise"],"model":{"name":"你的模型名"}}'
```

```bash
# CLI：评分 / 批量 / 词库 / 诊断
deaiify analyze 文稿.md              # 八维表格 + 命中详情
deaiify analyze 文稿.md --strict     # 有 high severity 命中时退出码 1（CI 用）
deaiify analyze 文稿.md --lexicon 黑话  # 带上自定义词库评分（也可写词库 id）
deaiify batch ./文稿目录/ --style natural --out ./改写结果/
deaiify lex list                     # 各层中英词条数
deaiify lex add 抓手 赋能 --lexicon 黑话   # 追加自定义词条（--layer/--mode/--weight）
deaiify lex import ./词表.csv --lexicon 黑话  # CSV / JSON 导入
deaiify doctor                       # 存储连通性 + 引擎版本 + 生效配置来源
deaiify models                       # 三个 provider 并行探测
deaiify serve --port 8000            # 起 API（加 --api-docs 才挂 /docs）
```

`deaiify analyze` 的实际输出：

```text
  AI 味  81  ████████████████░░░░  强 AI 味
  71 字 · 5 句 · 句长 14.2 ± 2.9（CV 0.201） · 置信度 low

  八维
套话密度                   97  命中套话 3 处（每百字 4.2）
句长均匀度                100  句长均值 14 字、变异系数 0.20
连接词密度                 99  连接词 5 处 / 5 句（1.00 次/句）
名词化倾向                  0  名词化表达 0 处（每句 0.00）
结构重复                   78  段首重复 0 处（1 段）；连续同构句覆盖 3/5 句
模板句式                   63  命中模板句式 1 处（每百字 1.4）
空泛度（具体信息不足）     100  具体信号 0 处、空泛词 2 处
个性化信号缺失度           100  人称 0、口语 0、问句 0、短句 0

  命中 6 处
mid     cliche       在当今社会         套话短语“在当今社会”，读者已对这类表达免疫
low     connectives  首先               连接词“首先”，此处未必需要显式过渡
high    repetition   其次，它降低了运…  与前句结构雷同（连续 3 句长度接近）
...
```

退出码契约：`0` 成功 · `1` `analyze --strict` 有 high severity 或 `batch` 有失败 · `2` 配置错误。

自定义词库在三个入口一致：Web 工作台/批量页的「词库」chip、API 的 `lexicon_ids`、CLI 的 `--lexicon`。不选就只用内置词库；内置停用清单是全局开关，始终生效。完整端点与 SSE 协议见 [docs/DEVELOPMENT.md §7](docs/DEVELOPMENT.md)。

**配置优先级**：CLI 参数 > 环境变量 > `.env` > `./deaiify.toml` > 默认值。项目级配置放在工作目录的 `deaiify.toml`（模板见 [`deaiify.toml.example`](deaiify.toml.example)，`deaiify doctor` 会打印实际生效的键）；API key、DSN 等敏感项只从环境变量 / `.env` 读取，不读配置文件。

## 隐私与安全

| 数据 | 默认行为 |
|---|---|
| 评分 | 纯本地规则引擎，不联网、不调模型 |
| 原文 | 默认不落库；历史只存哈希、字数与分数。仅 `optin` 且请求显式勾选时，原文以**明文**写入数据库 |
| 批量正文 | 只存在服务进程内存，重启后正文丢失（进度与分数仍在） |
| 供应商密钥 | Fernet 加密存储，浏览器与 API 响应只看到掩码；主密钥与数据库同机，防数据库泄露，不防本机文件系统攻击者 |
| 主密钥 | `DEAIIFY_SECRET_KEY` 或 `.deaiify-secret` / Docker `deaiify-data` 卷；换机器或删卷前先备份，否则旧 key 解不开 |
| 传输 | 浏览器 → Web → API → 你配置的模型供应商；公网部署必须 HTTPS，否则密钥/原文可能在链路上被截获 |
| 遥测 | 无 |
| API 鉴权 | 默认无鉴权，只绑 127.0.0.1；`DEAIIFY_API_KEY` 只防直连 API，公网部署必须在反向代理层加真实用户认证 |
| 数据库 | Docker 默认口令 `deaiify`，仅适合本机；共享/公网部署必须改强口令，端口保持 127.0.0.1 |
| SSRF | 供应商端点默认拒绝内网/回环地址；Ollama 允许 loopback，生产需显式放开私网并自行限制出站 |

漏洞报告请走 [SECURITY.md](SECURITY.md)，不要公开提 Issue。

## 工程化与测试

| 项目 | 现状 |
|---|---|
| 评分引擎 | 8 维、909 条中英双语词库、7 类文体；1 万字分析目标 < 100ms（实测约 30ms） |
| 后端测试 | `237 passed, 1 skipped`（本地 SQLite；CI 标准栈 238 passed，pytest 含 API / 引擎 / corpus / 隐私 / 批量 / CLI / 配置 / 权重 / 安全与审查回归） |
| 前端测试 | 96 个 Vitest 单测 + 46 例 Playwright e2e（评分、改写、Diff、隐私落库、批量导出与单条字数上限、批量失败重试、历史分页、草稿恢复与复制、自定义风格与多选上限、供应商启停、内置词库浏览） |
| CI | 5 个 job：编码检查、ruff + pytest、PostgreSQL + Redis 集成、前端 lint/build/单测/e2e、uv 漂移探针 |
| 回归门槛 | AI 样本均分 ≥ 65，人写样本均分 ≤ 35；不为凑分修改验收线 |
| 交付 | Docker Compose 全栈、GHCR 多架构镜像、REST API、CLI、pre-commit 自检 |

```bash
pnpm lint && pnpm test && pnpm build   # 本地一次跑完
```

## 设计取舍

- **评分与改写解耦**：改写后必须重新评分并展示 Δ，质量闸门防止“改完更差”。
- **默认不存原文**：历史只存哈希、长度与分数；批量任务正文只留在内存，重启后正文丢失是有意取舍。
- **单实例优先**：批量队列与限流都在进程内，明确不做多租户 SaaS；需要多副本时应在网关层限流并引入共享队列。
- **密钥加密但不神化**：供应商密钥使用 Fernet 加密；主密钥与数据库同机，能防数据库泄露，不防本机文件系统攻击者。
- **规则不是万能**：短文本、引用套话、反讽、文体混排都会误判；评分是“可解释的线索”，不是判决书。

## 已知限制

- 批量改写结果在服务重启后不保留正文（进度与分数仍在）。
- 自定义风格是一段 prompt 片段，不同模型的效果差异较大，建议先用示例文本对比几个版本。
- 英文文本可用，但暂不做文体细分；corpus 未按文体分层。
- 限流与批量队列为进程内实现，多实例部署时各自独立。
- 规则评分无法理解语义，引用套话、反讽、跨段指代仍可能误判；欢迎用 Issue 里的「规则建议」模板带样例反馈。

## FAQ

**评分需要模型 key 吗？**<br>
不需要。评分引擎是本地规则，开箱即用；只有改写需要配置供应商。

**能保证骗过 AI 检测器吗？**<br>
不能，也不做这个承诺。de-ai-ify 的目标是让文字更自然、更可读；检测器是另一套不可控的黑箱。

**为什么改写后分数还是不够低？**<br>
常见原因是原文缺少具体事实（数字、案例、专名）。分数只是线索，真正让文章“像人写的”是补事实、换视角、改结构。

**支持英文吗？**<br>
支持评分与改写；文体识别目前只做中文，英文按 `unknown` 处理。

**为什么不用 LLM 评分？**<br>
规则引擎可解释、毫秒级、可离线、默认隐私；LLM 判别会引入成本、延迟和不可复现。LLM 辅助解释是 v2 的探索方向。

**原文会被上传吗？**<br>
评分不会；改写只会把文本发给你自己配置的模型供应商，不经过本项目的中转服务。

**模型密钥会不会泄露？**<br>
不会出现在 API 响应、历史记录或前端页面里：服务端用 Fernet 加密后落库，列表只返回 `has_key` 与掩码。它只在调用你配置的上游模型时作为请求头发给该供应商；如果 Web 以公网 HTTP 暴露，浏览器到 Web 这段仍可能被截获，所以请上 HTTPS。能读取本机文件系统或能打开 Web 管理页的人，仍然可以使用/替换这把 key——这是自托管单用户应用的边界，详见 [SECURITY.md](SECURITY.md)。

**能商用吗？**<br>
代码是 MIT；模型调用受你使用的供应商条款约束。自托管部署请按 [SECURITY.md](SECURITY.md) 做好鉴权与限流。

## Roadmap

- [x] 8 维评分、7 类文体、质量闸门、Diff、多版本
- [x] Web / REST API / CLI / Docker 四种入口
- [x] 自定义词库、内置词条只读浏览、导入导出
- [ ] 英文文体识别与英文语料分层
- [ ] VS Code 插件 / GitHub Action（PR 里直接标 AI 味）
- [ ] 词库社区包与误报样本库
- [ ] LLM 辅助的“补事实”建议（不是自动编造）
- [ ] 团队共享词库与审计日志（企业版方向，暂不做 SaaS）

## 参与贡献

欢迎 Issue 和 PR。开始之前请先读：

- [CONTRIBUTING.md](CONTRIBUTING.md) — 环境搭建、提交约定、PR 要求
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 权威开发文档（架构、引擎规格、API 契约）
- [docs/HANDOVER.md](docs/HANDOVER.md) — 当前状态、门禁基线、环境坑、未决项与每轮进度（接手先看这份）
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — 社区行为准则
- [SECURITY.md](SECURITY.md) — 漏洞报告渠道（请勿公开提 Issue）
- [CHANGELOG.md](CHANGELOG.md) — 变更记录

适合第一次贡献的方向：补英文文体标志词、扩充误报样本、给词库加来源说明、写一个编辑器插件、把 README 翻译成更多语言。改动评分规则前请先跑 `corpus/` 回归，并保持 `text[start:end] == matched` 不变式。

如果这个项目帮你省下了一点改稿时间，欢迎点一个 **Star**——这是对独立项目最直接的鼓励。

## License

[MIT](LICENSE)
