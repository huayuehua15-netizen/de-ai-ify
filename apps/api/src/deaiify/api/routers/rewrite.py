"""POST /api/v1/rewrite 与 /rewrite/stream：多风格改写（docs §6、§7.2、§7.3）。"""

import asyncio
import json
import time
from typing import Any, NamedTuple

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from deaiify.api.errors import ApiError
from deaiify.api.schemas import RewriteRequest, RewriteResponse, RewriteVersionOut
from deaiify.config import get_settings
from deaiify.db.session import get_session, get_session_factory
from deaiify.engine import analyze
from deaiify.engine.lexicon import Term
from deaiify.providers.base import ProviderError
from deaiify.services import history as history_svc
from deaiify.services import lexicons as lexicon_svc
from deaiify.services.providers import resolve_model
from deaiify.services.rewrite import rewrite_one, stream_rewrite
from deaiify.services.styles import Style, resolve_style

router = APIRouter()


class Prepared(NamedTuple):
    """一次改写请求解析后的全部上下文。"""

    styles: list[Style]
    before_score: int
    lang: str
    model: str
    provider: Any
    extra_terms: list[Term]
    disabled: set[str]
    engine_version: str


async def _record_history(
    req: RewriteRequest,
    *,
    lang: str,
    model: str,
    style: str,
    score_before: int,
    score_after: int,
) -> None:
    """历史落库：用独立短会话，失败不打断响应（never 模式只写哈希/分数，docs §8.2）。

    SSE 流可能持续数分钟；若复用请求级 session（或长持有依赖会话），会一直占着
    数据库连接池。这里每次写历史临时开一个会话用完即关。
    """
    try:
        async with get_session_factory()() as session:
            await history_svc.record(
                session,
                text=req.text,
                lang=lang,
                style=style,
                model=model,
                score_before=score_before,
                score_after=score_after,
                store_text=history_svc.should_store_text(req.store),
            )
    except Exception:  # noqa: BLE001 - 历史是非关键路径
        pass


async def _lexicon_context(
    session: AsyncSession | None, refs: list[str]
) -> tuple[list[Term], set[str]]:
    """自定义词库 + 内置停用清单；存储故障时降级为纯内置（评分永不因存储 500）。"""
    if session is None:
        return [], set()
    try:
        return await lexicon_svc.load_terms_by_refs(session, refs)
    except Exception:  # noqa: BLE001 - 目录是增强项，不能阻断改写
        return [], set()


async def _prepare(req: RewriteRequest, session: AsyncSession | None = None) -> Prepared:
    """公共校验：文本/风格/provider/模型/词库；返回解析好的上下文。

    风格解析：内置优先，其次查自定义风格表（DB 不可用时只剩内置）。
    供应商解析优先级（docs §6.4 扩展）：请求指定的 DB 配置 > DB 默认配置 > .env。
    词库解析：`lexicon_ids` 同时决定 before 分数、prompt 禁词与闸门重评分——
    三处必须用同一套词，否则用户看到的「优化后分数」和闸门判的不是一回事。
    """
    settings = get_settings()
    if len(req.text) > settings.max_text_chars:
        raise ApiError(
            "invalid_text",
            f"文本超过 {settings.max_text_chars} 字上限（可通过 DEAIIFY_MAX_TEXT_CHARS 调整）",
        )
    # 去重且保序；自定义风格需要查库，因此逐项解析而不是查静态字典
    styles: list[Style] = []
    for sid in dict.fromkeys(req.styles):
        resolved = await resolve_style(session, sid)
        if resolved is None:
            raise ApiError(
                "invalid_style",
                f"未知风格 {sid}（内置：natural/concise/academic/business/social；"
                "自定义风格见 GET /styles）",
            )
        styles.append(resolved)

    provider, model = await resolve_model(
        session,
        provider_config_id=req.model.provider_config_id,
        provider=req.model.provider,
        name=req.model.name,
        settings=settings,
    )
    extra, disabled = await _lexicon_context(session, req.lexicon_ids)
    before = await asyncio.to_thread(analyze, req.text, extra_terms=extra, disabled=disabled)
    return Prepared(
        styles=styles,
        before_score=before.score,
        lang=before.lang,
        model=model,
        provider=provider,
        extra_terms=extra,
        disabled=disabled,
        engine_version=before.engine_version,
    )


def _outcomes_to_versions(outcomes) -> list[RewriteVersionOut]:
    return [
        RewriteVersionOut(
            style=o.style,
            text=o.text,
            score_before=o.score_before,
            score_after=o.score_after,
            delta=o.delta,
            gate=o.gate,  # type: ignore[arg-type]
            model=o.model,
            usage=o.usage,
            attempts=o.attempts,
            gate_reason=o.gate_reason,
        )
        for o in outcomes
    ]


@router.post("/rewrite", response_model=RewriteResponse, summary="多风格改写")
async def rewrite_endpoint(
    req: RewriteRequest,
    session: AsyncSession | None = Depends(get_session),
) -> RewriteResponse:
    ctx = await _prepare(req, session)
    outcomes = await asyncio.gather(
        *(
            rewrite_one(
                req.text,
                style,
                ctx.lang,
                ctx.provider,
                ctx.model,
                score_before=ctx.before_score,
                use_gate=req.gate,
                extra_terms=ctx.extra_terms,
                disabled=ctx.disabled,
            )
            for style in ctx.styles
        )
    )
    for outcome in outcomes:
        await _record_history(
            req,
            lang=ctx.lang,
            model=outcome.model,
            style=outcome.style,
            score_before=outcome.score_before,
            score_after=outcome.score_after,
        )
    return RewriteResponse(
        versions=_outcomes_to_versions(outcomes),
        engine_version=ctx.engine_version,
    )


def _sse(event: str, data: dict) -> dict[str, str]:
    return {"event": event, "data": json.dumps(data, ensure_ascii=False)}


@router.post("/rewrite/stream", summary="流式改写（SSE，docs §7.3 事件协议）")
async def rewrite_stream_endpoint(req: RewriteRequest) -> EventSourceResponse:
    # 准备阶段用完即关会话：SSE 流可能持续数分钟，绝不能长持有连接池。
    async with get_session_factory()() as session:
        ctx = await _prepare(req, session)

    async def generator():
        started = time.perf_counter()
        yield _sse(
            "start",
            {"styles": [s.id for s in ctx.styles], "before": ctx.before_score, "model": ctx.model},
        )
        finished = 0
        # 流式按风格顺序执行：并行流会让多路 chunk 交错，客户端解析复杂化（docs §6.1 说明）
        for style in ctx.styles:
            sid = style.id
            try:
                async for ev in stream_rewrite(
                    req.text,
                    style,
                    ctx.lang,
                    ctx.provider,
                    ctx.model,
                    score_before=ctx.before_score,
                    use_gate=req.gate,
                    extra_terms=ctx.extra_terms,
                    disabled=ctx.disabled,
                ):
                    yield _sse(ev.kind, ev.data)
                    if ev.kind == "version":
                        finished += 1
                    elif ev.kind == "score":
                        # 每风格拿到最终分后记历史（独立短会话，不占流期间连接池）
                        await _record_history(
                            req,
                            lang=ctx.lang,
                            model=ev.data.get("model") or ctx.model,
                            style=sid,
                            score_before=ev.data.get("before", ctx.before_score),
                            score_after=ev.data.get("after", ctx.before_score),
                        )
            except ProviderError as exc:
                yield _sse("error", {"code": exc.code, "message": exc.message, "style": sid})
            except Exception as exc:  # noqa: BLE001 - 流已开始，必须转为事件而非断连
                yield _sse(
                    "error",
                    {
                        "code": "provider_error",
                        "message": f"{type(exc).__name__}: {exc}",
                        "style": sid,
                    },
                )
        yield _sse(
            "done",
            {
                "versions": finished,
                "elapsed_ms": int((time.perf_counter() - started) * 1000),
            },
        )

    return EventSourceResponse(generator())
