"""de-ai-ify CLI（命令规格见 docs/DEVELOPMENT.md §11）。

命令：
    deaiify analyze <file>          评分（--json / --strict）
    deaiify rewrite <file>          改写（--style / --versions / --stream / --out）
    deaiify batch <dir>             批量改写（--out / --concurrency）
    deaiify lex list/add/import/export/disable   词库管理
    deaiify models                  列出各 provider 可达模型
    deaiify serve                   起 API 服务（--api-docs 挂载 OpenAPI 文档）
    deaiify doctor                  环境自检（含 ./deaiify.toml 生效情况）
    deaiify version                 版本

配置优先级：CLI 参数 > 环境变量 > .env > ./deaiify.toml > 默认值；
API key 等敏感项只走环境变量，不读配置文件。

退出码：0 成功 / 1 analyze --strict 且有未处理 findings / 2 配置错误

`--lexicon`（analyze / rewrite / batch）可写词库名或 id，可重复；不给则只用
内置词库，但内置停用清单照常生效——`lex add` / `lex disable` 写进库的东西
对 CLI 自己也必须管用，不能只在 Web 上生效。
"""

import asyncio
import json
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal

import typer

from deaiify import __version__
from deaiify.api.errors import ApiError
from deaiify.cli_output import (
    BAND_COLOR,
    SEVERITY_COLOR,
    C,
    emit_json,
    score_bar,
    table,
    truncate,
)
from deaiify.config import TOML_FILENAME, get_settings
from deaiify.engine import analyze as engine_analyze
from deaiify.engine.version import ENGINE_VERSION

if TYPE_CHECKING:
    from deaiify.engine.lexicon import Term
    from deaiify.services.styles import Style

app = typer.Typer(
    help="de-ai-ify CLI：评分 / 改写 / 词库 / 批量 / 服务（docs/DEVELOPMENT.md §11）",
    no_args_is_help=True,
)
lex_app = typer.Typer(help="词库管理（列出 / 添加 / 导入 / 导出 / 停用）", no_args_is_help=True)
app.add_typer(lex_app, name="lex")

# 配置错误统一用 2
EXIT_CONFIG = 2


def _read_text(path: Path) -> str:
    """读文本文件；不存在或不可读时以配置错误退出。"""
    if not path.exists():
        typer.secho(f"文件不存在：{path}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG)
    try:
        return path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        typer.secho(f"文件不是 UTF-8 编码：{path}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None


def _resolve_style(style_id: str) -> "Style | None":
    """内置风格直接命中；自定义风格（Web/API 创建）从 DB 读取一次。

    CLI 没有请求级会话，这里临时开一个；DB 不可用时返回 None，
    由调用方按「未知风格」处理（内置风格不依赖 DB）。
    """
    from deaiify.services.styles import get_style, resolve_style

    builtin = get_style(style_id)
    if builtin is not None:
        return builtin

    async def _load():
        from deaiify.db.session import get_session_factory

        async with get_session_factory()() as session:
            return await resolve_style(session, style_id)

    try:
        return asyncio.run(_load())
    except Exception:  # noqa: BLE001 - DB 不可用时降级为内置风格
        return None


async def _ensure_schema() -> None:
    """写库命令前保证表存在。

    API 在 lifespan 里建表（`db/schema.py`），CLI 没有 lifespan：用户第一次用
    往往不是先起 API，于是全新机器上 `deaiify lex add` 会直接抛
    `no such table: lexicons`。写库前先跑一次幂等 `create_all` 即可，
    读库命令（`analyze` / 用内置风格的 `rewrite`）不建表，避免顺手造出一个空库文件。
    """
    from deaiify.db.schema import init_schema

    await init_schema()


def _lexicon_context(refs: list[str]) -> "tuple[list[Term], set[str]]":
    """读取自定义词条与内置停用清单，供评分与改写共用。

    与 API 的 `/analyze`、`/rewrite` 走同一个 `load_terms_by_refs`：
    `lex add` / `lex disable` 写进库的东西必须对 CLI 自己也生效，否则
    "写入数据库，Web 与 API 共用"就成了一句只对 Web 成立的承诺。

    DB 不可达时降级为纯内置词库；但用户**显式**点名了 `--lexicon` 却加载
    失败时必须告警——静默降级会让人以为自己加的词条没起作用。
    """
    from deaiify.services.lexicons import load_terms_by_refs

    async def _load() -> "tuple[list[Term], set[str]]":
        from deaiify.db.session import get_session_factory

        async with get_session_factory()() as session:
            return await load_terms_by_refs(session, refs)

    try:
        return asyncio.run(_load())
    except Exception as exc:  # noqa: BLE001 - 词库是增强项，不能挡住评分
        if refs:
            typer.secho(
                f"词库不可用（{type(exc).__name__}: {exc}），本次按内置词库评分",
                fg=typer.colors.YELLOW,
                err=True,
            )
        return [], set()


# ============================================================
# version / doctor
# ============================================================


@app.command()
def version() -> None:
    """显示应用与评分引擎版本。"""
    typer.echo(f"deaiify {__version__} (engine {ENGINE_VERSION})")


@app.command()
def doctor() -> None:
    """环境自检：配置摘要、存储连通性与引擎权重来源（终端侧见 pnpm check:env）。"""
    from deaiify.api.routers.health import check_db, check_redis
    from deaiify.config import toml_keys
    from deaiify.engine.analyze import BUILTIN_WEIGHTS_PATH, load_weights, weights_path

    settings = get_settings()
    typer.echo(f"deaiify {__version__} (engine {ENGINE_VERSION})")
    typer.echo(f"env={settings.env} store={settings.store}")

    toml = settings.toml_path()
    if toml is None:
        typer.echo(f"config=env/.env（未找到 {TOML_FILENAME}）")
    else:
        keys = ", ".join(sorted(toml_keys())) or "（无有效键）"
        typer.echo(f"config=env > .env > {toml}  [{keys}]")

    # 权重文件写错（路径错、维度名打错、不是 JSON）不该等到第一次评分才炸。
    # 覆盖生效时也打出来——用户改完文件最想确认的就是"到底读的哪个"。
    wp = weights_path()
    source = "内置" if wp == BUILTIN_WEIGHTS_PATH else "覆盖"
    try:
        top = sorted(load_weights().items(), key=lambda kv: kv[1], reverse=True)
        summary = " ".join(f"{dim}={weight:.2f}" for dim, weight in top[:3])
        typer.echo(f"weights={source} {wp}  (top3: {summary})")
    except ValueError as exc:
        typer.secho(f"weights=invalid {exc}", fg=typer.colors.RED, err=True)
        raise typer.Exit(code=EXIT_CONFIG) from exc

    db = asyncio.run(check_db())
    redis = asyncio.run(check_redis())
    typer.echo(f"db={db['status']} ({db.get('dialect') or db.get('detail', '-')})")
    typer.echo(f"redis={redis['status']} ({redis.get('detail', '-')})")

    if db["status"] != "ok":
        raise typer.Exit(code=1)


# ============================================================
# analyze
# ============================================================


@app.command()
def analyze(
    path: Annotated[Path, typer.Argument(help="待评分文本文件（UTF-8）")],
    json_out: Annotated[bool, typer.Option("--json", help="输出 JSON（供脚本消费）")] = False,
    strict: Annotated[
        bool, typer.Option("--strict", help="有任何 high severity 命中即以 1 退出")
    ] = False,
    lang: Annotated[Literal["auto", "zh", "en"], typer.Option(help="auto / zh / en")] = "auto",
    top: Annotated[int, typer.Option(help="最多显示多少条 findings")] = 20,
    lexicon: Annotated[
        list[str] | None,
        typer.Option("--lexicon", "-l", help="自定义词库名或 id（可重复）"),
    ] = None,
) -> None:
    """对文本做 AI 味评分与高亮。"""
    text = _read_text(path)
    if not text.strip():
        typer.secho("文件为空", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG)

    extra, disabled = _lexicon_context(list(lexicon or []))
    result = engine_analyze(text, lang=lang, extra_terms=extra, disabled=disabled)

    if json_out:
        emit_json(json.loads(result.model_dump_json()))
        if strict and any(f.severity == "high" for f in result.findings):
            raise typer.Exit(1)
        return

    color = BAND_COLOR.get(result.band, "")
    typer.echo()
    typer.echo(
        f"  {C.BOLD}AI 味{C.RESET}  {color}{C.BOLD}{result.score}{C.RESET}"
        f"  {score_bar(result.score)}  {color}{result.band_label}{C.RESET}"
    )
    if result.text_register != "unknown":
        typer.echo(
            f"  {C.DIM}文体 {result.text_register_label}"
            f"（置信度 {result.text_register_confidence:.0%}，已按文体重排权重）{C.RESET}"
        )
    st = result.stats
    typer.echo(
        f"  {C.DIM}{st.chars} 字 · {st.sentences} 句 · 句长 {st.sent_len_mean}"
        f" ± {st.sent_len_std}（CV {st.sent_len_cv}） · 置信度 {st.confidence}{C.RESET}"
    )

    typer.echo()
    typer.echo(f"  {C.BOLD}八维{C.RESET}")
    rows = [
        [d.name + (" ↻" if d.inverted else ""), str(d.score), score_bar(d.score, 16), d.explanation]
        for d in result.dimensions
    ]
    typer.echo(table(["维度", "分", "分布", "说明"], rows, ["left", "right", "left", "left"]))

    typer.echo()
    shown = min(top, len(result.findings))
    typer.echo(f"  {C.BOLD}命中 {len(result.findings)} 处{C.RESET}（显示前 {shown}）")
    if not result.findings:
        typer.echo(f"  {C.GREEN}未命中任何 AI 味特征，很自然。{C.RESET}")
    else:
        frows = []
        for f in result.findings[:top]:
            sev = SEVERITY_COLOR.get(f.severity, "")
            frows.append(
                [
                    f"{sev}{f.severity}{C.RESET}",
                    f.dimension,
                    truncate(f.matched, 18),
                    truncate(f.reason, 34),
                ]
            )
        typer.echo(table(["严重度", "维度", "命中", "原因"], frows))

    typer.echo()
    high = sum(1 for f in result.findings if f.severity == "high")
    if high:
        typer.secho(f"  {high} 处 high severity", fg=typer.colors.YELLOW)
    typer.echo(f"  {C.DIM}engine {result.engine_version}{C.RESET}")
    typer.echo()

    if strict and high:
        raise typer.Exit(1)


# ============================================================
# rewrite
# ============================================================


@app.command()
def rewrite(
    path: Annotated[Path, typer.Argument(help="待改写文本文件（UTF-8）")],
    style: Annotated[
        str,
        typer.Option(
            "--style",
            "-s",
            help="内置 natural/concise/academic/business/social，或自定义风格 id",
        ),
    ] = "natural",
    versions: Annotated[
        int, typer.Option("--versions", "-n", min=1, max=10, help="生成几个版本（同风格重复采样）")
    ] = 1,
    stream: Annotated[bool, typer.Option("--stream", help="流式输出（打字机效果）")] = False,
    out: Annotated[
        Path | None, typer.Option("--out", "-o", help="输出目录；不给则打印到 stdout")
    ] = None,
    model: Annotated[str | None, typer.Option("--model", help="模型名；默认取配置")] = None,
    provider: Annotated[
        str | None, typer.Option("--provider", help="openai/anthropic/ollama")
    ] = None,
    gate: Annotated[bool, typer.Option("--gate/--no-gate", help="是否启用质量闸门")] = True,
    lexicon: Annotated[
        list[str] | None,
        typer.Option("--lexicon", "-l", help="自定义词库名或 id（可重复）"),
    ] = None,
) -> None:
    """改写文本并（默认）走质量闸门重评分。"""
    from deaiify.providers.base import ProviderError
    from deaiify.providers.registry import get_provider
    from deaiify.services.rewrite import rewrite_one

    text = _read_text(path)
    settings = get_settings()
    if len(text) > settings.max_text_chars:
        typer.secho(
            f"文本超过 {settings.max_text_chars} 字上限（可通过 DEAIIFY_MAX_TEXT_CHARS 调整）",
            fg=typer.colors.RED,
            err=True,
        )
        raise typer.Exit(EXIT_CONFIG)
    st = _resolve_style(style)
    if st is None:
        typer.secho(
            f"未知风格 {style}（内置：natural/concise/academic/business/social；"
            "自定义风格用 `deaiify` Web 界面创建后按其 id 指定）",
            fg=typer.colors.RED,
            err=True,
        )
        raise typer.Exit(EXIT_CONFIG)

    model_name = model or settings.default_model
    if not model_name:
        typer.secho(
            "未指定模型：用 --model 或设置 DEAIIFY_DEFAULT_MODEL",
            fg=typer.colors.RED,
            err=True,
        )
        raise typer.Exit(EXIT_CONFIG)

    try:
        prov = get_provider(provider)
    except ProviderError as exc:
        typer.secho(f"{exc.code}: {exc.message}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None

    extra, disabled = _lexicon_context(list(lexicon or []))
    before = engine_analyze(text, extra_terms=extra, disabled=disabled)

    async def _run_one() -> tuple[str, int, int, str]:
        outcome = await rewrite_one(
            text,
            st,
            before.lang,
            prov,
            model_name,
            score_before=before.score,
            use_gate=gate,
            extra_terms=extra,
            disabled=disabled,
        )
        return outcome.text, outcome.score_after, outcome.delta, outcome.gate

    async def _run_stream() -> tuple[str, int, int, str]:
        from deaiify.services.rewrite import stream_rewrite

        parts: list[str] = []
        last_after, last_delta, last_gate = before.score, 0, "off"
        async for ev in stream_rewrite(
            text,
            st,
            before.lang,
            prov,
            model_name,
            score_before=before.score,
            use_gate=gate,
            extra_terms=extra,
            disabled=disabled,
        ):
            if ev.kind == "delta":
                chunk = ev.data.get("text", "")
                parts.append(chunk)
                if not out:
                    sys.stdout.write(chunk)
                    sys.stdout.flush()
            elif ev.kind == "score":
                last_after = ev.data.get("after", before.score)
                last_delta = ev.data.get("delta", 0)
            elif ev.kind == "version":
                last_gate = ev.data.get("gate", "off")
        return "".join(parts), last_after, last_delta, last_gate

    results: list[tuple[str, int, int, str]] = []
    for i in range(max(1, versions)):
        if out is None and versions > 1:
            typer.echo(f"\n{C.BOLD}--- 版本 {i + 1} ---{C.RESET}")
        res = asyncio.run(_run_stream() if stream else _run_one())
        results.append(res)

    if out is not None:
        out.mkdir(parents=True, exist_ok=True)
        stem = path.stem
        for i, (rewritten, after, delta, gate) in enumerate(results, start=1):
            suffix = "" if versions == 1 else f".v{i}"
            target = out / f"{stem}.{st.id}{suffix}.txt"
            target.write_text(rewritten, encoding="utf-8")
            typer.echo(
                f"已写出 {target}  "
                f"{C.DIM}{before.score} → {after}（{delta:+d}）gate={gate}{C.RESET}"
            )
    elif not stream:
        # 非流式且未指定输出目录：把结果打到 stdout
        for i, (rewritten, after, delta, gate) in enumerate(results, start=1):
            if versions > 1:
                typer.echo(f"\n{C.BOLD}--- 版本 {i} ---{C.RESET}")
            typer.echo(rewritten)
            color = C.GREEN if delta < 0 else C.RED
            typer.echo(
                f"\n{C.DIM}AI 味 {before.score} → {color}{after}{C.RESET}{C.DIM}"
                f"（{delta:+d}）· gate={gate}{C.RESET}"
            )


# ============================================================
# batch
# ============================================================


@app.command()
def batch(
    directory: Annotated[Path, typer.Argument(help="输入目录（处理其中 *.txt / *.md）")],
    out: Annotated[Path, typer.Option("--out", "-o", help="输出目录")],
    style: Annotated[str, typer.Option("--style", "-s")] = "natural",
    concurrency: Annotated[int, typer.Option("--concurrency", "-c", min=1, max=20)] = 3,
    model: Annotated[str | None, typer.Option("--model")] = None,
    provider: Annotated[str | None, typer.Option("--provider")] = None,
    lexicon: Annotated[
        list[str] | None,
        typer.Option("--lexicon", "-l", help="自定义词库名或 id（可重复）"),
    ] = None,
) -> None:
    """批量改写目录下的文本文件；单文件失败不阻塞整批。"""
    from deaiify.providers.base import ProviderError
    from deaiify.providers.registry import get_provider
    from deaiify.services.rewrite import rewrite_one

    if not directory.is_dir():
        typer.secho(f"不是目录：{directory}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG)

    st = _resolve_style(style)
    if st is None:
        typer.secho(f"未知风格 {style}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG)

    settings = get_settings()
    model_name = model or settings.default_model
    if not model_name:
        typer.secho(
            "未指定模型：用 --model 或设置 DEAIIFY_DEFAULT_MODEL", fg=typer.colors.RED, err=True
        )
        raise typer.Exit(EXIT_CONFIG)

    try:
        prov = get_provider(provider)
    except ProviderError as exc:
        typer.secho(f"{exc.code}: {exc.message}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None

    files = sorted(p for p in directory.iterdir() if p.suffix.lower() in {".txt", ".md"})
    if not files:
        typer.secho(f"{directory} 下没有 .txt / .md 文件", fg=typer.colors.YELLOW)
        raise typer.Exit(EXIT_CONFIG)

    out.mkdir(parents=True, exist_ok=True)
    sem = asyncio.Semaphore(max(1, concurrency))
    extra, disabled = _lexicon_context(list(lexicon or []))

    async def _one(p: Path) -> tuple[str, str, str]:
        """返回 (文件名, 状态, 说明)。"""
        async with sem:
            try:
                text = p.read_text(encoding="utf-8")
                if len(text) > settings.max_text_chars:
                    return (p.name, "fail", f"超过 {settings.max_text_chars} 字上限")
                before = engine_analyze(text, extra_terms=extra, disabled=disabled)
                oc = await rewrite_one(
                    text,
                    st,
                    before.lang,
                    prov,
                    model_name,
                    score_before=before.score,
                    use_gate=True,
                    extra_terms=extra,
                    disabled=disabled,
                )
                (out / f"{p.stem}.{st.id}.txt").write_text(oc.text, encoding="utf-8")
                return (p.name, "ok", f"{oc.score_before} → {oc.score_after}（{oc.delta:+d}）")
            except Exception as exc:  # noqa: BLE001 - 单条失败不应中断整批
                return (p.name, "fail", f"{type(exc).__name__}: {exc}")

    async def _all() -> list[tuple[str, str, str]]:
        return list(await asyncio.gather(*(_one(p) for p in files)))

    typer.echo(f"处理 {len(files)} 个文件（并发 {concurrency}，风格 {st.name}）…\n")
    results = asyncio.run(_all())

    rows = []
    for name, status, detail in results:
        mark = f"{C.GREEN}✓{C.RESET}" if status == "ok" else f"{C.RED}✗{C.RESET}"
        rows.append([mark, name, detail])
    typer.echo(table(["", "文件", "结果"], rows))

    ok = sum(1 for _, s, _ in results if s == "ok")
    fail = len(results) - ok
    typer.echo()
    if fail:
        typer.secho(f"完成：{ok} 成功，{fail} 失败", fg=typer.colors.YELLOW)
        raise typer.Exit(1)
    typer.secho(f"完成：{ok} 全部成功 → {out}", fg=typer.colors.GREEN)


# ============================================================
# lex
# ============================================================


@lex_app.command("list")
def lex_list() -> None:
    """列出内置词库统计与当前停用项。"""
    from deaiify.engine.lexicon import LAYERS, _read_entries, built_in_count

    typer.echo(f"内置词条总数：{built_in_count()}\n")
    rows = []
    for layer in LAYERS:
        zh = len(_read_entries(layer, "zh"))
        en = len(_read_entries(layer, "en"))
        rows.append([layer, str(zh), str(en), str(zh + en)])
    typer.echo(table(["层", "中文", "英文", "合计"], rows, ["left", "right", "right", "right"]))


@lex_app.command("add")
def lex_add(
    terms: Annotated[list[str], typer.Argument(help="要添加的词条（可多个）")],
    lexicon: Annotated[
        str | None,
        typer.Option("--lexicon", "-l", help="词库 id 或名称；不给则用/建默认词库 cli"),
    ] = None,
    layer: Annotated[
        str, typer.Option("--layer", help="归属层：cliches/connectives/vague/personal/templates")
    ] = "cliches",
    match_mode: Annotated[
        str, typer.Option("--mode", help="匹配方式：exact / contains / regex")
    ] = "exact",
    weight: Annotated[float, typer.Option("--weight", "-w", help="权重 (0, 10]")] = 1.0,
    replacement: Annotated[
        str | None, typer.Option("--replacement", "-r", help="建议替换词")
    ] = None,
) -> None:
    """向词库添加词条（写入数据库，Web 与 API 共用）。"""
    from deaiify.db.session import get_session_factory
    from deaiify.services.lexicons import add_terms, resolve_lexicon

    payload = [
        {
            "term": t,
            "layer": layer,
            "match_mode": match_mode,
            "weight": weight,
            **({"replacement": replacement} if replacement else {}),
        }
        for t in terms
    ]

    async def _run() -> tuple[str, int]:
        await _ensure_schema()
        async with get_session_factory()() as session:
            lex = await resolve_lexicon(session, lexicon)
            n = await add_terms(session, lex.id, payload)
            return lex.name, n

    try:
        name, n = asyncio.run(_run())
    except ApiError as exc:
        typer.secho(f"{exc.code}: {exc.message}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None
    except Exception as exc:  # noqa: BLE001 - 存储不可用时给配置错误码
        typer.secho(f"存储不可用：{type(exc).__name__}: {exc}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None

    typer.secho(f"已向「{name}」添加 {n} 条（层 {layer}，{match_mode}）", fg=typer.colors.GREEN)


@lex_app.command("import")
def lex_import(
    path: Annotated[Path, typer.Argument(help="CSV 或 JSON 文件")],
    lexicon: Annotated[
        str | None,
        typer.Option("--lexicon", "-l", help="词库 id 或名称；不给则用/建默认词库 cli"),
    ] = None,
) -> None:
    """从 CSV / JSON 导入词条（格式同 API `/lexicons/{id}/import`）。"""
    from deaiify.db.session import get_session_factory
    from deaiify.services.lexicons import add_terms, parse_import, resolve_lexicon

    payload = _read_text(path)
    fmt = "json" if path.suffix.lower() == ".json" else "csv"
    try:
        rows = parse_import(payload, fmt)
    except ApiError as exc:
        typer.secho(f"{exc.code}: {exc.message}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None

    async def _run() -> tuple[str, int]:
        await _ensure_schema()
        async with get_session_factory()() as session:
            lex = await resolve_lexicon(session, lexicon)
            n = await add_terms(session, lex.id, rows)
            return lex.name, n

    try:
        name, n = asyncio.run(_run())
    except ApiError as exc:
        typer.secho(f"{exc.code}: {exc.message}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None
    except Exception as exc:  # noqa: BLE001 - 存储不可用时给配置错误码
        typer.secho(f"存储不可用：{type(exc).__name__}: {exc}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None

    typer.secho(f"已向「{name}」导入 {n} 条（{fmt}）", fg=typer.colors.GREEN)


@lex_app.command("export")
def lex_export(
    out: Annotated[Path, typer.Option("--out", "-o", help="导出文件路径")],
    layer: Annotated[str | None, typer.Option("--layer", help="只导出某一层")] = None,
    lang: Annotated[str, typer.Option("--lang", help="zh / en")] = "zh",
) -> None:
    """导出内置词库为 JSON。"""
    from deaiify.engine.lexicon import LAYERS, _read_entries

    layers = [layer] if layer else list(LAYERS)
    bad = [x for x in layers if x not in LAYERS]
    if bad:
        typer.secho(
            f"未知层：{', '.join(bad)}（可用：{', '.join(LAYERS)}）", fg=typer.colors.RED, err=True
        )
        raise typer.Exit(EXIT_CONFIG)

    data: dict[str, list[str]] = {}
    for lay in layers:
        data[f"{lay}.{lang}"] = list(_read_entries(lay, lang))

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    total = sum(len(v) for v in data.values())
    typer.secho(f"已导出 {total} 条 → {out}", fg=typer.colors.GREEN)


@lex_app.command("disable")
def lex_disable(
    terms: Annotated[list[str], typer.Argument(help="要停用的词条（可多个）")],
    restore: Annotated[bool, typer.Option("--restore", help="改为恢复停用")] = False,
) -> None:
    """停用/恢复内置词条（写入数据库，Web 与 API 共用）。"""
    from deaiify.db.session import get_session_factory
    from deaiify.services.lexicons import set_disabled

    async def _run() -> list[str]:
        await _ensure_schema()
        async with get_session_factory()() as session:
            return await set_disabled(session, list(terms), not restore)

    try:
        remaining = asyncio.run(_run())
    except Exception as exc:  # noqa: BLE001 - 存储不可用时给配置错误码
        typer.secho(f"存储不可用：{type(exc).__name__}: {exc}", fg=typer.colors.RED, err=True)
        raise typer.Exit(EXIT_CONFIG) from None

    action = "恢复" if restore else "停用"
    typer.secho(f"已{action}：{', '.join(terms)}", fg=typer.colors.GREEN)
    typer.echo(f"当前停用清单（{len(remaining)} 条）：{', '.join(remaining) or '（无）'}")


# ============================================================
# models
# ============================================================


@app.command()
def models() -> None:
    """列出各 provider 的可达模型（不可达则显示原因）。"""
    from deaiify.providers.base import ProviderError
    from deaiify.providers.registry import get_provider, known_providers

    async def _probe(name: str) -> list[list[str]]:
        try:
            prov = get_provider(name)
            infos = await prov.list_models()
            return [["✓", name, m.id] for m in infos] or [
                ["✓", name, f"{C.DIM}（无模型）{C.RESET}"]
            ]
        except ProviderError as exc:
            return [["✗", name, f"{C.DIM}{exc.message}{C.RESET}"]]
        except Exception as exc:  # noqa: BLE001
            return [["✗", name, f"{C.DIM}{type(exc).__name__}{C.RESET}"]]

    async def _all() -> list[list[str]]:
        groups = await asyncio.gather(*(_probe(n) for n in known_providers()))
        return [row for g in groups for row in g]

    rows = asyncio.run(_all())
    typer.echo(table(["", "provider", "模型"], rows))


# ============================================================
# serve
# ============================================================


@app.command()
def serve(
    host: Annotated[str | None, typer.Option("--host", help="监听地址")] = None,
    port: Annotated[int | None, typer.Option("--port", help="端口")] = None,
    reload: Annotated[bool, typer.Option("--reload", help="热重载（开发用）")] = False,
    api_docs: Annotated[
        bool,
        typer.Option("--api-docs/--no-api-docs", help="挂载 OpenAPI 文档（/docs、/openapi.json）"),
    ] = False,
) -> None:
    """启动 API 服务（等价于 uvicorn deaiify.main:app）。

    文档页默认关闭：生产实例不该把全部 schema 暴露给匿名访问者。开发期用
    `--api-docs` 打开；`DEAIIFY_API_DOCS=1` 是等价的常驻开关。
    """
    import os

    import uvicorn

    # 必须在 get_settings() 之前落环境变量：get_settings 带 lru_cache，
    # 一旦先读了一次就固化 api_docs=False，--api-docs 将静默失效。
    if api_docs:
        os.environ["DEAIIFY_API_DOCS"] = "1"

    settings = get_settings()
    uvicorn.run(
        "deaiify.main:app",
        host=host or settings.host,
        port=port or settings.port,
        reload=reload,
        forwarded_allow_ips=os.environ.get("FORWARDED_ALLOW_IPS", ""),
    )


if __name__ == "__main__":
    app()
