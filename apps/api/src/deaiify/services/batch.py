"""批量任务服务（docs §6.5、§8.1 jobs 表）。

状态机：`queued → running → done | failed`。

**进度与正文的分工**——这是本模块最重要的设计取舍：
- 进度、逐条分数、错误摘要 → 落库（`batch_jobs`），刷新页面可恢复；
- 改写正文 → 只留在进程内 `_RESULTS`，**绝不写数据库**。

理由：隐私承诺（§8.2 never 模式不落原文）是全局约束，批量任务不该成为
后门。代价是进程重启后正文拿不回来；这种情况由 `reconcile_interrupted()`
把 `queued/running` 的任务标成 `failed` 并说明原因，而不是让它永远转圈。

并发由 `DEAIIFY_BATCH_CONCURRENCY`（默认 3）控制，单条失败不阻塞整批。
"""

import asyncio
import hashlib
import uuid
from contextlib import suppress
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from deaiify.api.schemas import BatchItemIn, BatchRequest
from deaiify.config import get_settings
from deaiify.db.models import BatchJob
from deaiify.db.session import get_session_factory
from deaiify.engine import analyze
from deaiify.providers.base import ProviderError
from deaiify.services import history as history_svc
from deaiify.services import lexicons as lexicon_svc
from deaiify.services.providers import resolve_model
from deaiify.services.rewrite import rewrite_one
from deaiify.services.styles import Style

_MAX_JOBS = 20  # 保留最近多少个任务（DB 与内存同步裁剪）
MAX_JOBS = _MAX_JOBS  # 对外可读名（health 用）

# 进程内正文缓存：job_id → 逐条结果（含 text）。进程退出即消失，符合隐私约定。
_RESULTS: dict[str, list[dict[str, Any]]] = {}
_RESULT_ORDER: list[str] = []

# 进程内请求上下文：job_id → (原始请求, 风格快照)。
# 「重试失败项」必须能拿到那几条的原文，而原文按隐私约定不落库，所以只能留在
# 内存里——与 _RESULTS 同生共死（一起裁剪、一起随进程消失）。重启后旧任务
# 因此不可重试，接口返回 409 batch_not_retryable 而不是假装能跑。
_REQS: dict[str, tuple[BatchRequest, Style]] = {}

# 正在跑的 job_id：重试接口靠它挡并发重试（DB 状态在 await 间隙里不可靠）。
_RUNNING: set[str] = set()

# 后台任务强引用：asyncio 不持有强引用时任务可能被 GC 掉
_TASKS: set[asyncio.Task[None]] = set()


def _new_id() -> str:
    return uuid.uuid4().hex


def _text_meta(item: BatchItemIn) -> dict[str, Any]:
    """落库的条目元信息：只有长度与哈希，不含正文。"""
    return {
        "title": item.title,
        "len": len(item.text),
        "sha256": hashlib.sha256(item.text.encode("utf-8")).hexdigest()[:16],
    }


def _remember(job_id: str, items: list[dict[str, Any]]) -> None:
    """写入进程内正文缓存，并按创建顺序裁剪到 _MAX_JOBS。

    裁剪必须同时丢掉 `_REQS[job_id]`：两者是一份数据的两种视角，
    只裁一边会让被裁掉的原文永远留在内存里，隐私承诺与内存上限都破了。
    """
    _RESULTS[job_id] = items
    if job_id not in _RESULT_ORDER:
        _RESULT_ORDER.append(job_id)
    while len(_RESULT_ORDER) > _MAX_JOBS:
        dropped = _RESULT_ORDER.pop(0)
        _RESULTS.pop(dropped, None)
        _REQS.pop(dropped, None)


async def _save_results(job_id: str) -> None:
    """把内存里的逐条状态（去掉正文）写回 DB。

    不截断：只存元信息（状态/分数/错误摘要），50 条也就几 KB，
    截断反而让「刷新进度不丢」在大批次上失效。
    """
    import json

    rows = _RESULTS.get(job_id)
    if rows is None:
        return
    payload = [{k: v for k, v in row.items() if k != "text"} for row in rows]
    try:
        async with get_session_factory()() as session:
            job = await session.get(BatchJob, job_id)
            if job is None:
                return
            job.results_json = json.dumps(payload, ensure_ascii=False)
            job.done = sum(1 for r in rows if r["status"] == "ok")
            job.failed = sum(1 for r in rows if r["status"] == "failed")
            await session.commit()
    except Exception as exc:  # noqa: BLE001 - 进度落库失败不得中断整批
        print(f"[deaiify] batch progress save skipped: {type(exc).__name__}: {exc}")


async def _periodic_save(job_id: str) -> None:
    """单协程节流落库：避免 50 条并发各自新建会话写同一行造成锁竞争。"""
    while True:
        await asyncio.sleep(0.5)
        await _save_results(job_id)


async def _set_status(
    job_id: str, status: str, *, error: str | None = None, clear_error: bool = False
) -> None:
    async with get_session_factory()() as session:
        job = await session.get(BatchJob, job_id)
        if job is None:
            return
        job.status = status
        if error is not None:
            job.error = error
        elif clear_error:
            # 重试时要抹掉上次的整批级原因（如「全部 N 条均失败」），
            # 否则任务明明在跑，前端还挂着一条已经过期的失败理由。
            job.error = None
        await session.commit()


async def _set_model(job_id: str, model: str) -> None:
    """回填解析出的真实模型名（建任务时可能还不知道，见 create_job 注释）。"""
    if not model:
        return
    async with get_session_factory()() as session:
        job = await session.get(BatchJob, job_id)
        if job is None or job.model == model:
            return
        job.model = model
        await session.commit()


async def _trim_jobs(session: AsyncSession) -> None:
    """只保留最近 _MAX_JOBS 个任务，避免 DB 无限膨胀。"""
    rows = list(
        await session.scalars(
            select(BatchJob).order_by(BatchJob.created_at.desc()).offset(_MAX_JOBS)
        )
    )
    for stale in rows:
        await session.delete(stale)
    if rows:
        await session.commit()


async def create_job(session: AsyncSession, req: BatchRequest, style: Style) -> BatchJob:
    """建任务 + 落库 + 起后台协程。请求立即返回 job_id（docs §6.5）。

    style 由路由层解析后传入：任务全程使用创建时的快照，即使随后风格被改或删，
    已排队任务的行为也保持确定。
    """
    settings = get_settings()
    # 模型名此刻可能还解析不出来（走 DB 默认供应商时，模型取自该配置），
    # 先记请求里显式给的值，_run_job 解析完再回填真实值。
    requested_model = req.model.name or settings.default_model or ""

    for idx, item in enumerate(req.items):
        if len(item.text) > settings.max_text_chars:
            raise ValueError(
                f"第 {idx + 1} 条超过 {settings.max_text_chars} 字上限"
                f"（可通过 DEAIIFY_MAX_TEXT_CHARS 调整）"
            )

    job_id = _new_id()
    job = BatchJob(
        id=job_id,
        status="queued",
        total=len(req.items),
        done=0,
        failed=0,
        style=style.id,
        model=requested_model,
        payload_json=None,
        results_json=None,
    )
    import json

    job.payload_json = json.dumps([_text_meta(i) for i in req.items], ensure_ascii=False)
    session.add(job)
    await session.commit()
    await _trim_jobs(session)

    _remember(
        job_id,
        [
            {
                "index": idx,
                "title": item.title,
                "status": "pending",
                "text": None,
                "score_before": None,
                "score_after": None,
                "delta": None,
                "gate": None,
                "gate_reason": None,
                "attempts": 0,
                "error": None,
            }
            for idx, item in enumerate(req.items)
        ],
    )
    # 原文留内存供「重试失败项」使用；与 _RESULTS 一起被裁剪、一起随进程消失
    _REQS[job_id] = (req, style)

    task = asyncio.create_task(_run_job(job_id, req, style))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return job


async def _run_job(
    job_id: str,
    req: BatchRequest,
    style: Style,
    targets: list[int] | None = None,
) -> None:
    """后台执行：并发受限地跑完指定条目，逐条落状态，单条失败不中断。

    `targets` 是要跑的条目下标；None 表示全批（正常建任务）。
    重试走同一条路径，只是把下标换成上次失败的那几条——这样进度统计、
    落库、历史记录、闸门行为全部与首次执行一致，不会出现两套语义。
    """
    settings = get_settings()
    rows = _RESULTS.get(job_id, [])
    order = list(range(len(rows))) if targets is None else targets
    _RUNNING.add(job_id)
    await _set_status(job_id, "running", clear_error=targets is not None)

    try:
        async with get_session_factory()() as session:
            provider, model = await resolve_model(
                session,
                provider_config_id=req.model.provider_config_id,
                provider=req.model.provider,
                name=req.model.name,
                settings=settings,
            )
            # 词库上下文整批共用：50 条各查一次没有意义，且必须批内一致
            try:
                extra_terms, disabled = await lexicon_svc.load_terms_by_refs(
                    session, req.lexicon_ids
                )
            except Exception:  # noqa: BLE001 - 目录是增强项，不能阻断整批
                extra_terms, disabled = [], set()
    except Exception as exc:  # noqa: BLE001 - 整批级失败：无 provider 就无从改写
        message = (
            f"{exc.code}: {exc.message}"
            if isinstance(exc, ProviderError)
            else f"{type(exc).__name__}: {exc}"
        )
        for idx in order:
            if rows[idx]["status"] in ("pending", "running"):
                rows[idx]["status"] = "failed"
                rows[idx]["error"] = message
        await _save_results(job_id)
        await _set_status(job_id, "failed", error=message)
        _RUNNING.discard(job_id)
        return

    sem = asyncio.Semaphore(max(1, settings.batch_concurrency))

    # 回填真实模型名（用户看到的是"这次到底用的哪个模型"）
    await _set_model(job_id, model)

    async def _one(idx: int) -> None:
        item = req.items[idx]
        row = rows[idx]
        async with sem:
            row["status"] = "running"
            try:
                before = await asyncio.to_thread(
                    analyze, item.text, extra_terms=extra_terms, disabled=disabled
                )
                outcome = await rewrite_one(
                    item.text,
                    style,
                    before.lang,
                    provider,
                    model,
                    score_before=before.score,
                    use_gate=req.gate,
                    extra_terms=extra_terms,
                    disabled=disabled,
                )
                row.update(
                    status="ok",
                    text=outcome.text,
                    score_before=outcome.score_before,
                    score_after=outcome.score_after,
                    delta=outcome.delta,
                    gate=outcome.gate,
                    gate_reason=outcome.gate_reason,
                    attempts=outcome.attempts,
                    error=None,
                )
                await _record_history(
                    session=None,
                    text=item.text,
                    lang=before.lang,
                    style=style.id,
                    model=outcome.model,
                    score_before=outcome.score_before,
                    score_after=outcome.score_after,
                )
            except ProviderError as exc:
                row.update(status="failed", error=f"{exc.code}: {exc.message}")
            except Exception as exc:  # noqa: BLE001 - 单条失败不得中断整批
                row.update(status="failed", error=f"{type(exc).__name__}: {exc}")

    saver = asyncio.create_task(_periodic_save(job_id))
    try:
        await asyncio.gather(*(_one(i) for i in order))
    finally:
        saver.cancel()
        with suppress(asyncio.CancelledError):
            await saver
        _RUNNING.discard(job_id)

    failed = sum(1 for r in rows if r["status"] == "failed")
    await _save_results(job_id)
    if failed < len(rows):
        await _set_status(job_id, "done")
    else:
        # 全批失败：给一条整批级原因，避免前端只看到「失败」却不知为何
        first = next((r["error"] for r in rows if r.get("error")), None)
        summary = f"全部 {len(rows)} 条均失败"
        await _set_status(job_id, "failed", error=f"{summary}：{first}" if first else summary)


async def _record_history(
    *,
    session: AsyncSession | None,
    text: str,
    lang: str,
    style: str,
    model: str,
    score_before: int,
    score_after: int,
) -> None:
    """批量条目的历史落库：用独立会话，失败不影响任务本身。"""
    try:
        async with get_session_factory()() as own:
            await history_svc.record(
                own,
                text=text,
                lang=lang,
                style=style,
                model=model,
                score_before=score_before,
                score_after=score_after,
                store_text=False,  # 批量任务不提供原文落库选项（§8.2）
            )
    except Exception:  # noqa: BLE001 - 历史是非关键路径
        pass


class RetryNotPossible(Exception):
    """重试前置条件不满足。`code` 直接给到路由层转成错误码。

    分三种情况，都是**用户看得懂、且不是我们的 bug**：
    - 任务还在跑 → busy：不让两个协程同时改同一份 _RESULTS；
    - 原文已不在内存（进程重启/被裁掉）→ unavailable：没有原文就没法重跑；
    - 一条失败的都没有 → nothing：按钮本该是禁用态，直连 API 才撞到。
    """

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def start_retry(job_id: str) -> list[int]:
    """把该 job 里失败的条目重新排进后台执行，返回被重试的下标。

    同步函数（只做内存判断 + create_task）：检查与登记之间不能有 await，
    否则同一瞬间的两个重试请求可能都通过 `_RUNNING` 检查。
    """
    if job_id in _RUNNING:
        raise RetryNotPossible("batch_busy", "该任务仍在运行，请等它结束后再重试")
    ctx = _REQS.get(job_id)
    rows = _RESULTS.get(job_id)
    if ctx is None or rows is None:
        raise RetryNotPossible(
            "batch_not_retryable",
            "该任务的原文已不在内存（服务重启或任务已被更早的任务挤出缓存），"
            "无法只重跑失败项；请重新创建批量任务",
        )
    targets = [i for i, r in enumerate(rows) if r["status"] == "failed"]
    if not targets:
        raise RetryNotPossible("nothing_to_retry", "该任务没有失败的条目")
    # 就地复位成 pending：前端下一次轮询看到的就是「这几条重新排队了」
    for i in targets:
        rows[i].update(status="pending", text=None, error=None, attempts=0)
    req, style = ctx
    _RUNNING.add(job_id)  # 先占位，_run_job 内部会再 add 一次（幂等）
    task = asyncio.create_task(_run_job(job_id, req, style, targets))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    return targets


async def get_job(
    session: AsyncSession, job_id: str
) -> tuple[BatchJob | None, list[dict[str, Any]]]:
    """取任务行 + 合并进程内正文；正文缺失时按 DB 摘要降级。"""
    job = await session.get(BatchJob, job_id)
    if job is None:
        return None, []
    rows = _RESULTS.get(job_id)
    if rows is not None:
        return job, rows
    # 进程重启后的旧任务：只有摘要，没有正文
    import json

    try:
        stored = json.loads(job.results_json) if job.results_json else []
    except ValueError:
        stored = []
    # 返回副本：调用方不得改动进程内状态
    return job, [dict(r) for r in stored]


async def reconcile_interrupted() -> int:
    """启动时把上次进程遗留的 queued/running 任务标成 failed。

    没有这一步，任务会永远停在「运行中」，前端无限轮询。
    """
    async with get_session_factory()() as session:
        rows = list(
            await session.scalars(
                select(BatchJob).where(BatchJob.status.in_(("queued", "running")))
            )
        )
        for job in rows:
            job.status = "failed"
            job.error = "服务重启，任务中断（批量结果仅存于进程内存）"
        if rows:
            await session.commit()
        return len(rows)


def in_memory_jobs() -> int:
    """当前进程内缓存的任务数（health / 调试用）。"""
    return len(_RESULTS)
