"""FastAPI 应用工厂（接口设计见 docs/DEVELOPMENT.md §7）。"""

import asyncio
import hmac
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request

from deaiify import __version__
from deaiify.api.errors import error_response, register_error_handlers
from deaiify.api.ratelimit import SlidingWindowLimiter
from deaiify.api.router import api_router
from deaiify.config import get_settings
from deaiify.db.session import dispose_engine


def _warm_providers() -> None:
    """后台预 import 三个 provider 实现模块（SDK 各需秒级，anthropic ~9s）。

    只 import、不 get_provider 构造实例：构造会读 settings 并写注册表，
    在启动早期与测试注入/配置变更产生竞态；import 本身才是这笔开销的大头。
    """
    import deaiify.providers.anthropic_provider  # noqa: F401
    import deaiify.providers.ollama_provider  # noqa: F401
    import deaiify.providers.openai_provider  # noqa: F401


async def _init_schema() -> None:
    """启动建表（幂等 create_all，实现在 `db/schema.py`，CLI 共用同一处）。

    存储不可用时不阻塞启动（health 会如实报告 unavailable）。
    """
    try:
        from deaiify.db.schema import init_schema

        await init_schema()
    except Exception as exc:  # noqa: BLE001 - 存储故障降级启动
        print(f"[deaiify] schema init skipped: {type(exc).__name__}: {exc}")


async def _purge_expired_history() -> None:
    """启动时清理过期历史（optin + DEAIIFY_HISTORY_TTL_DAYS 场景）。

    never 模式（默认）不写 expires_at，因此这里通常一次空转；
    保留这一步是为了让 TTL 承诺在进程重启后立刻生效，而不是等下个周期。
    """
    try:
        from deaiify.db.session import get_session_factory
        from deaiify.services import history as history_svc

        async with get_session_factory()() as session:
            n = await history_svc.purge_expired(session)
        if n:
            print(f"[deaiify] 清理过期历史 {n} 条")
    except Exception as exc:  # noqa: BLE001 - 清理失败不阻塞启动
        print(f"[deaiify] history purge skipped: {type(exc).__name__}: {exc}")


async def _purge_loop(interval_s: float) -> None:
    """周期性清理过期历史（长跑进程靠它兑现 TTL，而非只在重启时）。"""
    while True:
        await asyncio.sleep(interval_s)
        await _purge_expired_history()


async def _reconcile_batch() -> None:
    """把上次进程遗留的 queued/running 批量任务标成 failed（docs §6.5）。

    不做这一步，中断的任务会永远显示「运行中」，前端无限轮询。
    """
    try:
        from deaiify.services import batch as batch_svc

        n = await batch_svc.reconcile_interrupted()
        if n:
            print(f"[deaiify] 清理中断的批量任务 {n} 个（进程重启，结果不保留）")
    except Exception as exc:  # noqa: BLE001 - 清理失败不阻塞启动
        print(f"[deaiify] batch reconcile skipped: {type(exc).__name__}: {exc}")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    # health 惰性探测不阻塞启动；建表失败仅告警
    await _init_schema()
    await _reconcile_batch()
    await _purge_expired_history()
    warm = asyncio.create_task(asyncio.to_thread(_warm_providers))
    # TTL 清理周期任务：0 表示只在启动时清一次（lite / 测试场景）
    interval = get_settings().history_purge_interval_s
    purger = asyncio.create_task(_purge_loop(interval)) if interval > 0 else None
    yield
    warm.cancel()
    if purger is not None:
        purger.cancel()
    await dispose_engine()


def create_app() -> FastAPI:
    settings = get_settings()
    # 文档页默认关闭（docs §11 `serve --api-docs`）；关闭时 /docs 直接 404，
    # 不暴露任何 schema。开发期由 CLI 打开或设 DEAIIFY_API_DOCS=1。
    docs = {} if settings.api_docs else {"docs_url": None, "redoc_url": None, "openapi_url": None}
    app = FastAPI(
        title="de-ai-ify API",
        version=__version__,
        description="去 AI 味：可解释的 AI 文本评分与改写（接口设计见 docs/DEVELOPMENT.md §7）",
        lifespan=lifespan,
        **docs,
    )
    app.state.limiter = SlidingWindowLimiter(settings.rate_limit_per_min)
    register_error_handlers(app)

    @app.middleware("http")
    async def guards(request: Request, call_next):
        # 请求 ID：透传入站或生成，响应头回写（错误体同用）
        request.state.request_id = request.headers.get("x-request-id") or uuid.uuid4().hex
        path = request.url.path
        if path.startswith("/api/") and path != "/api/v1/health":
            # 1) 可选 API key 鉴权（DEAIIFY_API_KEY 未设置则不鉴权）
            if settings.api_key:
                auth = request.headers.get("authorization", "")
                # 常量时间比较，避免通过响应时间逐字节猜 key
                if not hmac.compare_digest(auth, f"Bearer {settings.api_key}"):
                    return error_response(request, "unauthorized", "缺少或无效的 API Key", 401)
            # 2) 限流：IP + 所提供 key 双维度（docs §7.5）
            host = request.client.host if request.client else "unknown"
            suffix = auth.split()[-1][-4:] if settings.api_key else ""
            if not app.state.limiter.allow(f"{host}|{suffix}"):
                return error_response(request, "rate_limited", "请求过于频繁，请稍后再试", 429)
        response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        return response

    app.include_router(api_router, prefix="/api/v1")
    return app


app = create_app()
