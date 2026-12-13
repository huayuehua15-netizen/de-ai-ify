"""批量任务端点（docs §6.5、§7.1）。

`POST /batch` 立即返回 job_id，任务在后台跑；`GET /batch/{job_id}` 读进度。
进度落库（刷新页面可恢复），改写正文只留在进程内（隐私，见 services/batch）。
"""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from deaiify.api.errors import ApiError
from deaiify.api.schemas import (
    BatchItemOut,
    BatchJobOut,
    BatchRequest,
)
from deaiify.config import get_settings
from deaiify.db.session import get_session
from deaiify.services import batch as batch_svc
from deaiify.services.styles import resolve_style

router = APIRouter()


def _effective_status(job, rows: list[dict]) -> str:
    """DB 状态与逐条状态打架时，以逐条为准。

    只在重试后的一小段竞态里发生：`start_retry()` 已经把失败条目就地复位成
    pending，而 `_run_job` 还没来得及把 `job.status` 从 `failed` 改成
    `running` 并提交。此时若照 DB 报 "failed"，前端会立刻停止轮询，
    用户就看不到重试的结果了 —— 所以这里宁可报 running。
    """
    db_status = job.status
    if db_status in ("done", "failed") and any(
        r.get("status") in ("pending", "running") for r in rows
    ):
        return "running"
    return db_status


def _to_out(job, rows: list[dict]) -> BatchJobOut:
    settled = sum(1 for r in rows if r.get("status") in ("ok", "failed"))
    total = job.total or len(rows) or 1
    status = _effective_status(job, rows)
    # 计数从 rows 现算而不是读 job.done/job.failed：重试把失败条目复位成
    # pending 之后、_save_results 落库之前，DB 里的 done/failed 是上一轮的旧值，
    # 直接透出会出现「失败 3 条 + 进度 100%」这种自相矛盾的响应。
    done = sum(1 for r in rows if r.get("status") == "ok")
    failed = sum(1 for r in rows if r.get("status") == "failed")
    items = [
        BatchItemOut(
            index=row.get("index", i),
            title=row.get("title"),
            status=row.get("status", "pending"),
            text=row.get("text"),
            score_before=row.get("score_before"),
            score_after=row.get("score_after"),
            delta=row.get("delta"),
            gate=row.get("gate"),
            gate_reason=row.get("gate_reason"),
            attempts=row.get("attempts") or 0,
            error=row.get("error"),
        )
        for i, row in enumerate(rows)
    ]
    return BatchJobOut(
        job_id=job.id,
        status=status,  # type: ignore[arg-type]
        total=job.total,
        done=done,
        failed=failed,
        pending=max(0, job.total - settled),
        progress=round(settled / total, 4),
        style=job.style,
        model=job.model,
        error=job.error,
        created_at=job.created_at.isoformat() if job.created_at else None,
        updated_at=job.updated_at.isoformat() if job.updated_at else None,
        items=items,
    )


@router.post("/batch", response_model=BatchJobOut, summary="创建批量改写任务")
async def create_batch(
    req: BatchRequest,
    session: AsyncSession | None = Depends(get_session),
) -> BatchJobOut:
    """建任务并立即返回（状态 queued），客户端轮询 GET /batch/{job_id}。"""
    settings = get_settings()
    if session is None:
        raise ApiError("storage_unavailable", "批量任务需要可用存储；当前无法建任务", 503)
    style = await resolve_style(session, req.styles[0])
    if style is None:
        raise ApiError(
            "invalid_style",
            f"未知风格 {req.styles[0]}（内置：natural/concise/academic/business/social；"
            "自定义风格见 GET /styles）",
        )
    if len(req.items) > 50:
        raise ApiError("invalid_batch", "单次批量上限 50 条（docs §6.5）")
    for idx, item in enumerate(req.items):
        if len(item.text) > settings.max_text_chars:
            raise ApiError(
                "invalid_text",
                f"第 {idx + 1} 条超过 {settings.max_text_chars} 字上限"
                f"（可通过 DEAIIFY_MAX_TEXT_CHARS 调整）",
            )

    try:
        job = await batch_svc.create_job(session, req, style)
    except ValueError as exc:
        raise ApiError("invalid_batch", str(exc)) from exc
    rows = await _rows(job.id)
    return _to_out(job, rows)


@router.get("/batch/{job_id}", response_model=BatchJobOut, summary="批量任务状态与结果")
async def get_batch(
    job_id: str,
    session: AsyncSession | None = Depends(get_session),
) -> BatchJobOut:
    if session is None:
        raise ApiError("storage_unavailable", "读取批量任务需要可用存储", 503)
    job, rows = await batch_svc.get_job(session, job_id)
    if job is None:
        raise ApiError("not_found", f"批量任务 {job_id} 不存在", 404)
    return _to_out(job, rows)


@router.post("/batch/{job_id}/retry", response_model=BatchJobOut, summary="重试失败的条目")
async def retry_batch(
    job_id: str,
    session: AsyncSession | None = Depends(get_session),
) -> BatchJobOut:
    """只重跑该任务里失败的条目，成功的保持原样。

    为什么需要它：一批 50 条里挂了 3 条（上游超时、限流），
    现在只能整批重建——等于让用户为 3 条的失败重付 47 次的模型费用。
    """
    if session is None:
        raise ApiError("storage_unavailable", "重试批量任务需要可用存储", 503)
    job, rows = await batch_svc.get_job(session, job_id)
    if job is None:
        raise ApiError("not_found", f"批量任务 {job_id} 不存在", 404)
    try:
        batch_svc.start_retry(job_id)
    except batch_svc.RetryNotPossible as exc:
        # 409：目标状态与请求冲突（正在跑 / 原文没了），不是参数错也不是服务挂了
        raise ApiError(exc.code, exc.message, 409) from exc
    job, rows = await batch_svc.get_job(session, job_id)
    return _to_out(job, rows)


async def _rows(job_id: str) -> list[dict]:
    """建任务后立即回读一次，让响应带上每条 pending 的空壳。"""
    from deaiify.db.session import get_session_factory

    async with get_session_factory()() as session:
        _job, rows = await batch_svc.get_job(session, job_id)
    return rows
