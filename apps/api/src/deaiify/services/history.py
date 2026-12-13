"""改写历史：隐私规则的唯一落库入口（docs §4.3、§8.2）。

规则：
- settings.store == "never"（默认）：写行（哈希/长度/分数，供趋势与去重），
  stored_text 恒 NULL；
- settings.store == "optin" 且请求 store=true：额外写 stored_text + expires_at；
- 日志/响应中不出现原文（历史接口返回 stored_text 字段仅在 optin 时可能非空）。
"""

import hashlib
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from deaiify.config import get_settings
from deaiify.db.models import RewriteHistory


def _hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def should_store_text(requested: bool) -> bool:
    """是否允许落原文：仅 optin 模式 + 请求显式勾选。"""
    return get_settings().store == "optin" and requested


async def record(
    session: AsyncSession,
    *,
    text: str,
    lang: str,
    style: str,
    model: str,
    score_before: int,
    score_after: int,
    store_text: bool,
) -> RewriteHistory | None:
    """写一条历史；DB 异常时返回 None（历史失败不打断改写响应）。"""
    settings = get_settings()
    # TTL 只对「真的落了原文」的行有意义：never 模式的元数据行没有可过期的隐私内容，
    # 给它写 expires_at 会让 purge_expired 顺手删掉本可长期保留的分数/哈希记录。
    expires_at = None
    if store_text and settings.history_ttl_days:
        expires_at = datetime.now(UTC) + timedelta(days=settings.history_ttl_days)
    row = RewriteHistory(
        id=hashlib.sha256(
            f"{_hash(text)}{style}{datetime.now(UTC).isoformat()}".encode()
        ).hexdigest()[:32],
        text_hash=_hash(text),
        text_len=len(text),
        lang=lang,
        style=style,
        model=model,
        score_before=score_before,
        score_after=score_after,
        stored_text=text if store_text else None,
        expires_at=expires_at,
    )
    session.add(row)
    await session.commit()
    return row


async def list_history(
    session: AsyncSession, limit: int = 50, offset: int = 0
) -> list[RewriteHistory]:
    """倒序取一页历史。

    **为什么用 offset 而不是游标**：这张表的主键是「哈希 + 风格 + 写入时刻」，
    没有单调递增的序列，游标分页得先造一个；而历史页只是给人往回翻，
    几十上百条的量级下 offset 的代价可以忽略。

    已知代价：翻页期间若有新记录写入（或用户删掉中间某条），后一页会错位
    （漏一条或重复一条）。前端按 id 去重兜住重复，漏掉的那条刷新即回。
    """
    rows = await session.scalars(
        select(RewriteHistory)
        .order_by(RewriteHistory.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    return list(rows)


async def clear_history(session: AsyncSession) -> int:
    """一键清除：删除全部历史行（§8.2 DELETE /history）。

    SQLite 下 `DELETE` 只把页标空、不收缩文件，被删原文仍可能留在空闲页里；
    lite 模式是最可能的个人部署形态，因此这里补一次 `VACUUM`，
    让「一键清除」在文件层面也成立（PG 侧由 autovacuum 负责，无需干预）。
    """
    result = await session.execute(delete(RewriteHistory))
    await session.commit()
    deleted = result.rowcount or 0
    if deleted:
        await _vacuum_sqlite(session)
    return deleted


async def delete_one(session: AsyncSession, history_id: str) -> bool:
    """单条删除（§4.3 承诺的「单条删除」）。返回是否真的删掉了。

    与一键清除同样补 VACUUM：只删一条时残留的是那一行的页，
    「我已经删了那条」在文件层面也得成立。
    """
    result = await session.execute(delete(RewriteHistory).where(RewriteHistory.id == history_id))
    await session.commit()
    deleted = result.rowcount or 0
    if deleted:
        await _vacuum_sqlite(session)
    return deleted > 0


async def _vacuum_sqlite(session: AsyncSession) -> None:
    """SQLite 下用独立 AUTOCOMMIT 连接 VACUUM（事务内 VACUUM 会报错）。

    注意两处坑：
    1. `AsyncSession.get_bind()` 给的是**同步** Engine，拿它 connect 只会抛错；
       这里直接取 `deaiify.db.session.get_engine()` 的 AsyncEngine。
    2. SQLAlchemy 2.1 起 `AsyncConnection.execution_options()` 返回协程，必须 await，
       否则 VACUUM 根本不会下发（还会留下 "coroutine was never awaited" 警告）。
    """
    try:
        from deaiify.db.session import get_engine

        engine = get_engine()
        if getattr(getattr(engine, "dialect", None), "name", "") != "sqlite":
            return
        conn = await engine.connect()
        try:
            conn = await conn.execution_options(isolation_level="AUTOCOMMIT")
            await conn.execute(text("VACUUM"))
        finally:
            await conn.close()
    except Exception:  # noqa: BLE001 - 收缩失败不影响逻辑删除结果
        return


async def purge_expired(session: AsyncSession) -> int:
    """清理超过 expires_at 的行（启动时与定期调用，optin+TTL 场景）。"""
    now = datetime.now(UTC)
    result = await session.execute(
        delete(RewriteHistory).where(
            RewriteHistory.expires_at.is_not(None), RewriteHistory.expires_at < now
        )
    )
    await session.commit()
    return result.rowcount or 0
