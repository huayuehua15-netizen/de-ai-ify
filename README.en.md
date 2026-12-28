<div align="center">

# de-ai-ify

**Turn AI drafts into human writing.**

An explainable, verifiable, self-hostable AI-text scorer and rewriter.<br>
Score → explain → rewrite → score again. Not another “does this feel like AI?” guess.

[![CI](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/ci.yml/badge.svg)](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/ci.yml)
[![Docker](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/docker.yml/badge.svg)](https://github.com/huayuehua15-netizen/de-ai-ify/actions/workflows/docker.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Python 3.13](https://img.shields.io/badge/python-3.13-blue.svg)](https://www.python.org/)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black.svg)](https://nextjs.org/)
[![self-hosted](https://img.shields.io/badge/self--hosted-yes-2f6f4e)](#quick-start)
[![telemetry](https://img.shields.io/badge/telemetry-none-2f6f4e)](#privacy-and-security)

[Quick start](#30-second-demo) · [Example](#example) · [How scoring works](#how-scoring-works) · [Architecture](#architecture) · [Screens](#screens) · [API & CLI](#api-and-cli) · [FAQ](#faq) · [中文](README.md)

<img src="docs/assets/workspace.png" alt="de-ai-ify workspace: a 68-point sample with eight dimensions, highlighted spans and suggestions" width="100%" />

<sub>The workspace: eight-dimension score, highlighted spans and rewrite suggestions. Sample text scores 68; scoring is fully local.</sub>

</div>

---

## 30-second demo

```bash
git clone https://github.com/huayuehua15-netizen/de-ai-ify.git
cd de-ai-ify
docker compose --profile full pull
docker compose --profile full up -d --no-build
```

Open <http://localhost:3000> and paste any text.

- **Scoring needs no model key**: eight rule-based detectors run locally in milliseconds.
- **Rewriting needs a model**: add an OpenAI-compatible endpoint, Anthropic or Ollama in Settings.
- **No source text by default**: history stores only a hash, length and scores; `stored_text` stays NULL.

> Prefer local development? You only need Node ≥ 20.9, pnpm and uv; see [Local development](#option-2-local-development).
> API docs are off by default. Set `DEAIIFY_API_DOCS=1` on the api container, or run `deaiify serve --api-docs`.

## Why

LLM-generated Chinese (and a lot of English) has a recognizable texture: everything “is of great significance”, every argument follows “first, second, finally”, sentences are suspiciously uniform, and the prose is full of nominalizations (“conduct”, “implement”, “improve”) while saying very little that is concrete.

Those traits are measurable. de-ai-ify scores them across eight dimensions, points to the exact spans and reasons, rewrites the text in a chosen style, then scores the result again to prove the rewrite actually helped.

Good fit:

- writers and editors polishing newsletters, reports, product copy or emails;
- teams that want a repeatable “de-AI-ify” step in their workflow (REST API, CLI, Docker);
- researchers who want to study which textual features make writing feel machine-generated.

Not a good fit:

- an “AI detector” for academic-integrity decisions — rule scores are signals, not verdicts;
- a plagiarism/evasion tool — the goal is readability, not beating a detector;
- fact-checking or reporting — rewriting can improve expression, not invent facts.

## Example

Real-model run (`deepseek-v4.1-flash`, 2026-12-27; 73 → 30, gate pass). The actual sample is Chinese; an English gloss follows the table for readability.

<table>
<tr><th width="50%">Original · 73 / 100 · obvious</th><th width="50%">Rewrite · 30 / 100 · mild</th></tr>
<tr><td>

在当今社会，人工智能技术正在快速发展。首先，它提升了工作效率；其次，它降低了运营成本；最后，它改善了用户体验。综上所述，人工智能具有重要意义，值得我们进行深入探讨与研究。

</td><td>

人工智能这几年确实在改变不少事情。它能提升工作效率，也能降低运营成本，还能优化用户体验。这几点放在一起看，值得深入探讨和研究。

</td></tr>
</table>

> Gloss: “AI is changing a lot these days. It can improve efficiency, lower operating costs and improve UX. Taken together, it is worth a serious discussion.”

| Dimension | Original | Rewrite | Note |
|---|---:|---:|---|
| **Overall** | **73 obvious** | **30 mild** | Δ −43, quality gate passed |
| Clichés | 97 | 0 | “in today’s society / in conclusion / great significance” removed |
| Connectives | 99 | 0 | no more “first / second / finally” scaffolding |
| Sentence uniformity | 39 | 98 | the rewrite is *more* uniform — score is not the only goal |
| Vagueness (inverse) | 100 | 100 | still no numbers, cases or names; a human must add facts |

> The point: **a lower score does not automatically mean better writing**. The rewrite reads more naturally, but vagueness stays at 100 because the model did not add facts. de-ai-ify surfaces that trade-off instead of pretending the job is done.

<img src="docs/assets/rewrite-diff.png" alt="Rewrite diff: three styles in parallel, quality gate passed, original and rewrite side by side" width="100%" />

<sub>Three styles in parallel → quality gate → adopt → diff. The screenshot uses the CI fake upstream for reproducible output.</sub>

### Real-model measurements

| Model | Date | Input → output | Result |
|---|---|---:|---|
| SenseNova `sensenova-6.8-flash-lite` | 2026-11-23 | 80 → 21 | Δ −59, gate pass, attempts 1 |
| DeepSeek `deepseek-v4.1-flash` | 2026-12-27 | 73 → 30 | Δ −43, gate pass, attempts 1 |

Streaming works too: SSE deltas, then `version` and `score` frames; the typewriter, version tabs and rescore all use the same protocol.

## Features

| Feature | Detail |
|---|---|
| **Explainable 8-dimension score** | Clichés, sentence-length uniformity, connectives, nominalization, structural repetition, template phrases, vagueness, personalization; every hit returns span, reason and suggestion |
| **Register-aware weighting** | Detects academic / official / legal / technical / product / news / colloquial Chinese and reweights dimensions so formal documents are not flagged incorrectly |
| **Rewrite quality gate** | Five built-in styles plus custom styles in parallel; fact-anchor recall, length-ratio bounds and score-drop validation; retries when a rewrite fails the gate |
| **Diff and versions** | Word/character-level diff, side-by-side and inline views; multi-version tabs with adopt, undo and rescore |
| **Privacy by default** | Scoring is fully local; source text is not stored (`stored_text` stays NULL), history keeps only hash, length and scores |
| **Multiple entry points** | Web UI, REST API, CLI and Docker self-hosting on one engine |
| **Multiple providers** | OpenAI-compatible, Anthropic and Ollama adapters; 10 provider presets; API keys encrypted with Fernet |

Scoring works without any model key. Rewriting requires a provider configured in Settings or `.env`.

## How scoring works

Eight dimensions, each 0–100, weighted into the final score. Most weight sits on clichés, sentence uniformity, templates and repetition — the features readers notice first.

| Dimension | Weight | What it looks at | Typical signal |
|---|---:|---|---|
| `cliche` | 0.18 | cliché hits per 100 chars, saturated by hit count | “in today’s society”, “in conclusion” |
| `uniformity` | 0.15 | sentence-length CV; lower CV looks machine-set | every sentence 20–30 words |
| `template` | 0.14 | fixed skeleton regex + custom templates | “not only … but also”, “on the one hand … on the other” |
| `repetition` | 0.13 | repeated paragraph openings + runs of isomorphic sentences | every paragraph starts with “first” |
| `connectives` | 0.12 | connectives per sentence | however, therefore, moreover, firstly |
| `nominalization` | 0.10 | “conduct/implement + noun” and suffix whitelist | “conduct an in-depth analysis” → “analyze” |
| `vagueness` (inverse) | 0.10 | fewer numbers, names, quotes → higher score | no concrete fact anywhere |
| `personal` (inverse) | 0.08 | fewer first-person / colloquial / questions / short sentences → higher score | no “I”, no spoken rhythm |

**Bands**: `0–24 natural` / `25–49 mild` / `50–74 obvious` / `75–100 strong`.

A few deliberate choices:

- **No LLM in scoring**: explainable, millisecond-fast, offline, private; LLM judging is a v2 experiment only.
- **Short-text protection**: below 120 chars confidence is low; below 60 chars with unknown register, inverse dimensions are scaled down — a one-line note without numbers should not be labelled “strong AI”.
- **Register awareness**: detect the register first, then reweight, so the same dimension means different things in a legal memo and a personal essay.
- **Overridable lexicon**: 909 bilingual built-in terms, custom lexicons, disabling built-in entries and CSV/JSON import; custom term weights really count.

## Architecture

<img src="docs/assets/architecture.png" alt="Architecture: Web / API / CLI to 8-dimension scoring, rewrite pipeline, quality gate and model providers; PostgreSQL / SQLite persistence" width="100%" />

```text
Web (Next.js) ─┐
REST API ──────┼─→ scoring engine (8 dimensions · rules · local) ─→ explanations / spans
CLI ───────────┘                    │
                                    ├─→ rewrite pipeline (style prompt · SSE)
                                    │        │
                                    │        └─→ quality gate (anchors / length ratio / Δ score)
                                    │                 │
                                    └─────────────────┴─→ rescore → diff / versions
```

Stack: Next.js 16 / React 19 / TypeScript / Tailwind CSS 4; FastAPI / SQLAlchemy 2 / Python 3.13; PostgreSQL 15 + Redis 7 (standard) or SQLite (lite); Docker Compose, GitHub Actions and GHCR.

## Screens

All pages share one visual language: red-pen proofing, squared corners, vermilion seals and paper-toned surfaces — not a stock SaaS dashboard.

**Rewrite history** — stores scores, lengths and hashes by default, never the source text; supports paging, single-row delete and clear-all.

<img src="docs/assets/history.png" alt="History page: six records with style, model, before/after scores, delta and text length; no source text stored by default" width="100%" />

**Batch rewrite** — up to 50 items, per-item score deltas and quality-gate verdicts, `.txt` export and retry for failed items only.

<img src="docs/assets/batch.png" alt="Batch page: four completed items with before/after scores, deltas and quality-gate results" width="100%" />

**Lexicons** — custom lexicons feed scoring; 909 built-in terms are browsable, disable-able, importable and exportable.

<img src="docs/assets/lexicon.png" alt="Lexicon page: terms in the custom Finance jargon lexicon, with the built-in browser on the right" width="100%" />

**Styles** — five built-in styles plus custom prompt styles; a saved style appears in the workspace and rewrites in parallel.

<img src="docs/assets/styles.png" alt="Styles page: read-only built-in styles and the custom prompt form for a public-account voice" width="100%" />

**Model settings** — OpenAI-compatible, Anthropic and Ollama; keys are Fernet-encrypted and only masked values are shown.

<img src="docs/assets/settings.png" alt="Model settings: two providers, one default and one disabled; API keys are shown as masks only" width="100%" />

**Mobile** — the workspace stacks vertically at 390px while keeping the editor, score sheet and findings readable.

<img src="docs/assets/mobile-workspace.png" alt="Mobile workspace: editor, score sheet and findings stacked at 390px width" width="100%" />

<sub>These screenshots use demo data from a local fake upstream; the UI is rendered by the real production build. See the real-model example above.</sub>

## Quick start

### Option 1: Docker (nothing to install locally)

> Requires Docker Engine/Desktop with Compose v2. Docker Desktop covers Windows and macOS.

**Prebuilt images (fastest)**

```bash
git clone https://github.com/huayuehua15-netizen/de-ai-ify.git
cd de-ai-ify
docker compose --profile full pull
docker compose --profile full up -d --no-build
```

**Or build locally**

```bash
docker compose --profile full up -d --build
```

Open <http://localhost:3000>.

> **API docs are off by default**: `/docs`, `/redoc` and `/openapi.json` return 404 on a self-hosted instance — a full schema should not be handed to anonymous visitors. Add `DEAIIFY_API_DOCS=1` to the api container and restart, or run `uv run --project apps/api deaiify serve --api-docs`.
>
> **Public deployments**: `DEAIIFY_API_KEY` only protects direct API access; the web proxy injects it for the browser, so a single key is not user authentication. Put real auth and IP limits in front of it. See [SECURITY.md](SECURITY.md).

Images live in GHCR as `ghcr.io/huayuehua15-netizen/de-ai-ify-api` and `-web`, for amd64 and arm64.
If `pull` returns `unauthorized`, the packages are not public or you are not logged in: make both packages public in the repo's Packages page, or `docker login ghcr.io`, or use the `--build` path above.

> **Change the database password in production**: the compose default `DEAIIFY_POSTGRES_PASSWORD=deaiify` is for a local machine only. Use a strong value for shared/public hosts; URL-encode special characters or override `DEAIIFY_DATABASE_URL` directly.

### Option 2: Local development

Requirements: Node ≥ 20.9, [pnpm](https://pnpm.io), [uv](https://docs.astral.sh/uv/); Docker for the standard stack.

```bash
pnpm install
cp .env.example .env            # Windows: Copy-Item .env.example .env
docker compose up -d db redis   # skip for lite mode (SQLite)
pnpm dev                        # API on :8000 and web on :3000
```

**No Docker (SQLite lite mode)**: uncomment these two lines in `.env`; no `data/` directory is needed:

```dotenv
DEAIIFY_DATABASE_URL=sqlite+aiosqlite:///./deaiify.db
DEAIIFY_REDIS_URL=
```

The SQLite file lands in the repo root (gitignored); scoring is complete, while rate limiting and the batch queue become in-process and single-worker.

> **If you enable `DEAIIFY_API_KEY` locally**: the root `.env` is read by the API, but Next only loads `.env*` under `apps/web`. Put the same variable in `apps/web/.env.local` (or export it), otherwise the web proxy sends no auth header and the browser gets 401. Docker injects it into both api and web automatically.

### Feature parity

Same code and same scoring engine; the installation method does not change scores. Only runtime configuration differs:

| Item | Docker full stack | Local source |
|---|---|---|
| Storage | PostgreSQL 15 + Redis 7 | Same standard stack; SQLite + in-process queue without Docker |
| `DEAIIFY_ENV` | `prod`: SSRF rejects private/loopback by default | `dev`: loopback allowed for local vLLM / fake upstream |
| Code version | `latest` = latest CI build of main; use `--build` for the current tree | Always the working tree |
| Rewriting | Depends on the provider configured in Settings | Same; scoring needs no model in either case |
| Tuning | Common env vars are passed through; custom weights need a bind mount | Edit `.env` / `deaiify.toml` directly |

> Host Ollama from Docker: set `DEAIIFY_OLLAMA_BASE_URL=http://host.docker.internal:11434` and `DEAIIFY_ALLOW_PRIVATE_ENDPOINTS=1` (prod rejects private addresses by default; this is deliberate SSRF protection). The compose file already maps `host-gateway` on Linux.

```bash
pnpm check:env
pnpm lint
pnpm test
pnpm build
pnpm bench:api    # analyze benchmark on 10k chars (100ms budget)
uv run --project apps/api deaiify doctor
```

## API and CLI

```bash
# Scoring: fully local, no model key needed
curl -s http://127.0.0.1:8000/api/v1/analyze \
  -H "Content-Type: application/json" \
  -d '{"text":"In conclusion, AI is of great significance. First, it improves efficiency."}'

# Rewriting: configure a provider first
curl -s http://127.0.0.1:8000/api/v1/rewrite \
  -H "Content-Type: application/json" \
  -d '{"text":"...","styles":["natural","concise"],"model":{"name":"your-model"}}'
```

```bash
deaiify analyze draft.md              # eight-dimension table + hits
deaiify analyze draft.md --strict     # exit 1 on any high-severity hit (CI)
deaiify analyze draft.md --lexicon jargon
deaiify batch ./drafts/ --style natural --out ./rewrites/
deaiify lex list
deaiify lex add jargon --lexicon mine
deaiify lex import terms.csv --lexicon mine
deaiify doctor
deaiify models
deaiify serve --port 8000
```

Exit codes: `0` success · `1` high-severity hit in `analyze --strict`, or a failed batch · `2` configuration error.

Custom lexicons work the same way everywhere: the “lexicon” chips in the web UI, `lexicon_ids` in the API, `--lexicon` in the CLI. The disabled-built-in list is global and always applies. Full endpoints and the SSE protocol are in [docs/DEVELOPMENT.md §7](docs/DEVELOPMENT.md).

**Config precedence**: CLI flags > environment variables > `.env` > `./deaiify.toml` > defaults. API keys and DSNs are read only from env/.env, never from the TOML file.

## Privacy and security

| Data | Default |
|---|---|
| Scoring | local rule engine; no network, no model call |
| Source text | not stored; history keeps hash, length and scores. In `optin` mode with explicit consent, the text is stored **in plaintext** |
| Batch bodies | process memory only; lost on restart (progress and scores remain) |
| Provider keys | Fernet-encrypted; the browser/API only see a mask. The master key lives on the same host, so this protects against DB leaks, not a compromised filesystem |
| Master key | `DEAIIFY_SECRET_KEY` or `.deaiify-secret` / the Docker `deaiify-data` volume; back it up before moving hosts or deleting the volume, or existing keys become undecryptable |
| Transit | Browser → web → API → your provider; use HTTPS in public deployments or keys/text can be intercepted |
| Telemetry | none |
| API auth | No auth by default, bound to 127.0.0.1; `DEAIIFY_API_KEY` only protects direct API access — put real auth in front for public deployments |
| Database | Compose default password `deaiify` is local-only; change it for shared/public hosts and keep ports on 127.0.0.1 |
| SSRF | provider endpoints reject private/loopback by default; Ollama may use loopback; prod needs an explicit opt-in for private networks |

Please report vulnerabilities through [SECURITY.md](SECURITY.md), not a public issue.

## Engineering and tests

| Item | Status |
|---|---|
| Engine | 8 dimensions, 909 bilingual terms, 7 registers; 10k-char analysis target < 100 ms (about 30 ms measured) |
| Backend | `237 passed, 1 skipped` locally on SQLite; 238 passed on the CI standard stack (pytest: API, engine, corpus, privacy, batch, CLI, config, weights, security regressions) |
| Frontend | 96 Vitest unit tests + 46 Playwright e2e tests (scoring, rewrite, diff, privacy, batch export and limits, retries, history paging, draft restore/copy, custom styles, provider toggles, lexicon browsing) |
| CI | 5 jobs: encoding, ruff + pytest, PostgreSQL + Redis integration, frontend lint/build/unit/e2e, uv drift probe |
| Corpus gate | AI mean ≥ 65, human mean ≤ 35; thresholds are not adjusted to make tests pass |
| Delivery | Docker Compose, multi-arch GHCR images, REST API, CLI, pre-commit hooks |

```bash
pnpm lint && pnpm test && pnpm build
```

## Design trade-offs

- **Scoring and rewriting are decoupled**: every rewrite is rescored and its Δ shown; the gate prevents “worse after rewrite”.
- **No source text by default**: history stores hash/length/score; batch bodies live in memory and disappear on restart.
- **Single instance first**: the batch queue and rate limiter are in-process; no multi-tenant SaaS. Multi-replica deployments need gateway limits and a shared queue.
- **Encrypted keys, not magic**: Fernet protects against DB leaks, not a compromised host.
- **Rules are not omniscient**: short text, quoted clichés, irony and mixed registers can be misread; scores are explainable signals, not verdicts.

## Known limitations

- Batch rewrite bodies are not persisted across restarts (progress and scores are).
- A custom style is a prompt fragment; results vary by model.
- English scoring works, but register detection is Chinese-only; the corpus is not split by register.
- Rate limiting and the batch queue are in-process; multiple replicas are independent.
- Rule scoring cannot understand semantics; quoted clichés, irony and cross-paragraph references can still be misread. Use the rule-suggestion issue template with a sample.

## FAQ

**Do I need a model key?**<br>
No. Scoring is a local rule engine; only rewriting needs a provider.

**Can it beat AI detectors?**<br>
No, and that is not the goal. de-ai-ify makes writing more natural and readable; detectors are a separate, opaque game.

**Why is the rewritten score still not low?**<br>
Often the source lacks concrete facts (numbers, cases, names). The score is a signal; adding facts and changing structure matters more.

**Does it support English?**<br>
Yes for scoring and rewriting; register detection is Chinese-only, so English is treated as `unknown`.

**Why not use an LLM for scoring?**<br>
Rules are explainable, fast, offline and reproducible. LLM judging adds cost, latency and variance; LLM-assisted explanation is a v2 exploration.

**Is my text uploaded?**<br>
Scoring never uploads it. Rewriting sends it only to the provider you configure, not through a de-ai-ify relay.

**Can the model key leak?**<br>
It is never returned by the API, history or frontend: it is Fernet-encrypted at rest and list responses contain only `has_key` and a mask. It is sent only to the provider you configure. If the web UI is exposed over plain HTTP, the browser-to-web leg can still be intercepted, so use HTTPS. Anyone who can read the host filesystem or open the web admin page can still use or replace the key — that is the boundary of a single-user self-hosted app; see [SECURITY.md](SECURITY.md).

**Can I use it commercially?**<br>
The code is MIT; model usage is governed by your provider’s terms. Secure self-hosted deployments per [SECURITY.md](SECURITY.md).

## Roadmap

- [x] 8-dimension scoring, 7 registers, quality gate, diff, versions
- [x] Web / REST API / CLI / Docker
- [x] Custom lexicons, built-in browsing, import/export
- [ ] English register detection and English corpus layers
- [ ] VS Code extension / GitHub Action (flag AI-ish text in PRs)
- [ ] Community lexicon packs and false-positive samples
- [ ] LLM-assisted “add facts” suggestions (not auto-fabrication)
- [ ] Shared team lexicons and audit logs (enterprise direction; not SaaS)

## Contributing

Issues and PRs are welcome. Start with:

- [CONTRIBUTING.md](CONTRIBUTING.md) — environment, commit conventions, PR requirements
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — architecture, engine spec, API contract
- [docs/HANDOVER.md](docs/HANDOVER.md) — current state, gates, environment gotchas, open items, and per-round progress
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- [SECURITY.md](SECURITY.md) — private vulnerability reports
- [CHANGELOG.md](CHANGELOG.md)

Good first contributions: English register signals, false-positive samples, lexicon provenance, an editor plugin, or translating the README. If you touch scoring, run the `corpus/` gate and keep `text[start:end] == matched` intact.

If this saves you a round of editing, a **Star** is the most direct way to support an independent project.

## License

[MIT](LICENSE)
