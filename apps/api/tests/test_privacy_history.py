"""隐私存储测试（M4，docs §4.3、§8.2）：

- 默认 never：历史行落库但 stored_text 恒 NULL，API 响应也不外发原文；
- optin + 请求 store=true：才写 stored_text；
- DELETE /history 一键清除；
- TTL（history_ttl_days）算 expires_at。
"""

import httpx2
import pytest
from fastapi.testclient import TestClient

from conftest import query_all, run_async
from deaiify.config import get_settings
from deaiify.db.models import RewriteHistory
from deaiify.providers import registry
from deaiify.providers.openai_provider import OpenAIProvider

ORIGINAL = (
    "2024年，我们公司的营收增长了35%，这具有重要意义。"
    "总而言之，我们需要进行深入分析，不断提升运营效率，从而实现可持续发展。"
)
GOOD_REWRITE = (
    "2024 年公司营收涨了 35%，这是实打实的成绩。"
    "说白了，钱是真赚到了。接下来要盯的是复购率，明年接着冲。"
)


def _completion(content: str) -> dict:
    return {
        "id": "chatcmpl-test",
        "object": "chat.completion",
        "created": 1,
        "model": "gpt-test",
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": content},
                "finish_reason": "stop",
            }
        ],
        "usage": {"prompt_tokens": 100, "completion_tokens": 80, "total_tokens": 180},
    }


@pytest.fixture()
def rewrite_env(db_client, monkeypatch: pytest.MonkeyPatch):
    """db_client + mock openai provider（返回固定改写）。"""
    monkeypatch.setenv("DEAIIFY_OPENAI_API_KEY", "sk-test")
    get_settings.cache_clear()
    registry._INSTANCES.clear()

    def install(content: str) -> None:
        client = httpx2.AsyncClient(
            transport=httpx2.MockTransport(
                lambda _r: httpx2.Response(200, json=_completion(content))
            )
        )
        registry.install_instance(OpenAIProvider(get_settings(), http_client=client))

    install(GOOD_REWRITE)
    yield db_client
    monkeypatch.delenv("DEAIIFY_OPENAI_API_KEY", raising=False)
    get_settings.cache_clear()
    registry._INSTANCES.clear()


def _rewrite(client: TestClient, **overrides) -> dict:
    body = {
        "text": ORIGINAL,
        "styles": ["natural"],
        "model": {"provider": "openai", "name": "gpt-test"},
    }
    body.update(overrides)
    resp = client.post("/api/v1/rewrite", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_never_mode_history_has_no_text(rewrite_env: TestClient) -> None:
    """默认隐私模式：行入库（分数/哈希），stored_text 恒 NULL。"""
    assert get_settings().store == "never"  # 先确认默认
    _rewrite(rewrite_env, store=True)  # 即便请求勾了 store

    rows = run_async(query_all(RewriteHistory))
    assert len(rows) == 1
    assert rows[0].stored_text is None
    assert rows[0].text_hash and len(rows[0].text_hash) == 64
    assert rows[0].text_len == len(ORIGINAL)
    assert rows[0].score_before > 0 and rows[0].score_after > 0
    # 原文不以任何形式出现在行上
    assert ORIGINAL not in (rows[0].text_hash + str(rows[0].text_len))


def test_never_mode_history_api_hides_text(rewrite_env: TestClient) -> None:
    _rewrite(rewrite_env, store=True)
    resp = rewrite_env.get("/api/v1/history")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) == 1
    assert items[0]["stored_text"] is None
    assert items[0]["delta"] == items[0]["score_after"] - items[0]["score_before"]
    assert ORIGINAL[:20] not in resp.text


def test_optin_mode_stores_text(monkeypatch: pytest.MonkeyPatch, db_client) -> None:
    """optin + 请求 store=true → 落原文；optin 但请求没勾 → 不落。"""
    import httpx2 as hx2

    from deaiify.config import get_settings as gs

    monkeypatch.setenv("DEAIIFY_STORE", "optin")
    monkeypatch.setenv("DEAIIFY_OPENAI_API_KEY", "sk-test")
    gs.cache_clear()
    registry._INSTANCES.clear()
    client = hx2.AsyncClient(
        transport=hx2.MockTransport(lambda _r: hx2.Response(200, json=_completion(GOOD_REWRITE)))
    )
    registry.install_instance(OpenAIProvider(gs(), http_client=client))

    try:
        # 勾选 store → 落原文
        _rewrite(db_client, store=True)
        # 未勾选 → 不落
        _rewrite(db_client, store=False, styles=["concise"])

        rows = run_async(query_all(RewriteHistory))
        assert len(rows) == 2
        by_style = {r.style: r for r in rows}
        assert by_style["natural"].stored_text == ORIGINAL
        assert by_style["concise"].stored_text is None

        # optin 模式下 API 返回 stored_text
        items = db_client.get("/api/v1/history").json()
        texts = {i["style"]: i["stored_text"] for i in items}
        assert texts["natural"] == ORIGINAL
        assert texts["concise"] is None
    finally:
        monkeypatch.delenv("DEAIIFY_STORE", raising=False)
        monkeypatch.delenv("DEAIIFY_OPENAI_API_KEY", raising=False)
        gs.cache_clear()
        registry._INSTANCES.clear()


def test_clear_history_vacuums_sqlite(db_client) -> None:
    """一键清除要连文件里的空闲页一起收掉（SQLite 下补 VACUUM）。

    只断言 freelist 归零：这是「原文是否可能残留在空闲页」的直接指标，
    比对比文件大小稳定（页大小/预分配会让文件大小不线性变化）。
    """
    from sqlalchemy import text

    from deaiify.services.history import clear_history

    async def _fill_and_clear() -> tuple[int, int]:
        from deaiify.db.session import get_session_factory

        async with get_session_factory()() as session:
            for i in range(3):
                session.add(
                    RewriteHistory(
                        id=f"row{i}",
                        text_hash="h" * 64,
                        text_len=1000,
                        lang="zh",
                        style="natural",
                        model="m",
                        score_before=50,
                        score_after=20,
                        stored_text="敏感原文" * 500,
                    )
                )
            await session.commit()
            before = (await session.execute(text("PRAGMA freelist_count"))).scalar()
            await clear_history(session)
            after = (await session.execute(text("PRAGMA freelist_count"))).scalar()
            return int(before or 0), int(after or 0)

    before, after = run_async(_fill_and_clear())
    assert after == 0  # VACUUM 后没有遗留空闲页
    assert run_async(query_all(RewriteHistory)) == []
    _ = before


def test_startup_purges_expired_history(db_client) -> None:
    """启动钩子要把过期历史清掉（optin + TTL 场景承诺的兑现点）。"""
    from datetime import UTC, datetime, timedelta

    from deaiify.main import _purge_expired_history

    async def _seed() -> None:
        from deaiify.db.session import get_session_factory

        async with get_session_factory()() as session:
            session.add(
                RewriteHistory(
                    id="expired1",
                    text_hash="e" * 64,
                    text_len=10,
                    lang="zh",
                    style="natural",
                    model="m",
                    score_before=50,
                    score_after=20,
                    stored_text="过期原文",
                    expires_at=datetime.now(UTC) - timedelta(days=1),
                )
            )
            session.add(
                RewriteHistory(
                    id="fresh1",
                    text_hash="f" * 64,
                    text_len=10,
                    lang="zh",
                    style="natural",
                    model="m",
                    score_before=50,
                    score_after=20,
                    stored_text="未过期原文",
                    expires_at=datetime.now(UTC) + timedelta(days=1),
                )
            )
            await session.commit()

    run_async(_seed())
    run_async(_purge_expired_history())
    rows = run_async(query_all(RewriteHistory))
    assert [r.id for r in rows] == ["fresh1"]


def test_clear_history_endpoint(rewrite_env: TestClient) -> None:
    _rewrite(rewrite_env)
    _rewrite(rewrite_env, styles=["concise"])
    assert len(rewrite_env.get("/api/v1/history").json()) == 2

    resp = rewrite_env.delete("/api/v1/history")
    assert resp.status_code == 200
    assert resp.json()["deleted"] == 2
    assert resp.json()["store_mode"] == "never"
    assert rewrite_env.get("/api/v1/history").json() == []
    assert run_async(query_all(RewriteHistory)) == []


def test_delete_one_history(db_client) -> None:
    """单条删除（docs §4.3 承诺）：删掉指定行、其余不动、不存在返回 404。"""
    from deaiify.services.history import record

    ids = []

    async def _seed() -> None:
        async with _session() as session:
            for i in range(2):
                row = await record(
                    session,
                    text=f"原文{i}",
                    lang="zh",
                    style="natural",
                    model="m",
                    score_before=50,
                    score_after=20,
                    store_text=False,
                )
                ids.append(row.id)

    run_async(_seed())

    resp = db_client.delete(f"/api/v1/history/{ids[0]}")
    assert resp.status_code == 200
    assert resp.json()["deleted"] == 1

    remaining = db_client.get("/api/v1/history").json()
    assert [r["id"] for r in remaining] == [ids[1]]

    # 再删同一 id：已经没了 → 404，且不谎报删除数
    assert db_client.delete(f"/api/v1/history/{ids[0]}").status_code == 404
    assert len(run_async(query_all(RewriteHistory))) == 1


def test_history_pagination_offset(db_client) -> None:
    """`offset` 翻页：每页按时间倒序、互不重叠、拼起来正好是全集。

    这里直接落 5 条记录而不是走改写接口——分页要的是顺序与边界，
    与改写链路无关，省掉 5 次 mock 调用。
    """
    from deaiify.services.history import record

    async def _seed() -> None:
        async with _session() as session:
            for i in range(5):
                await record(
                    session,
                    text=f"原文{i}",
                    lang="zh",
                    style="natural",
                    model="m",
                    score_before=50,
                    score_after=20,
                    store_text=False,
                )

    run_async(_seed())

    full = db_client.get("/api/v1/history?limit=200").json()
    assert len(full) == 5
    full_ids = [r["id"] for r in full]

    # 分两页，每页 2 条：拼起来应该与整页顺序完全一致（无重复、无遗漏）
    p1 = db_client.get("/api/v1/history?limit=2&offset=0").json()
    p2 = db_client.get("/api/v1/history?limit=2&offset=2").json()
    p3 = db_client.get("/api/v1/history?limit=2&offset=4").json()
    assert [r["id"] for r in p1 + p2 + p3] == full_ids
    # offset 超出总数 → 空数组而不是报错（前端「加载更多」按钮的兜底）
    assert db_client.get("/api/v1/history?offset=99").json() == []


def test_history_offset_rejects_negative(db_client) -> None:
    """负数 offset 由 Query(ge=0) 拦成 422，不会变成「从倒数第几条开始」。"""
    assert db_client.get("/api/v1/history?offset=-1").status_code == 422


def test_history_limit_capped(db_client) -> None:
    """limit 上限 200：超过就 422，避免一次把整张表拉爆内存。"""
    assert db_client.get("/api/v1/history?limit=201").status_code == 422
    assert db_client.get("/api/v1/history?limit=0").status_code == 422


def test_history_ttl_expiry(monkeypatch: pytest.MonkeyPatch, db_client) -> None:
    """optin 且落原文时 → expires_at 有值；purge_expired 能清。"""
    import httpx2 as hx2

    from deaiify.config import get_settings as gs
    from deaiify.services.history import purge_expired

    monkeypatch.setenv("DEAIIFY_STORE", "optin")
    monkeypatch.setenv("DEAIIFY_HISTORY_TTL_DAYS", "7")
    monkeypatch.setenv("DEAIIFY_OPENAI_API_KEY", "sk-test")
    gs.cache_clear()
    registry._INSTANCES.clear()
    client = hx2.AsyncClient(
        transport=hx2.MockTransport(lambda _r: hx2.Response(200, json=_completion(GOOD_REWRITE)))
    )
    registry.install_instance(OpenAIProvider(gs(), http_client=client))

    try:
        _rewrite(db_client, store=True)
        rows = run_async(query_all(RewriteHistory))
        assert rows[0].expires_at is not None

        # 未过期 → purge 不清
        assert run_async(purge_expired(_session())) == 0

        # 手动把过期时间改到过去 → 被清
        run_async(_expire_first())
        assert run_async(purge_expired(_session())) == 1
        assert run_async(query_all(RewriteHistory)) == []
    finally:
        monkeypatch.delenv("DEAIIFY_STORE", raising=False)
        monkeypatch.delenv("DEAIIFY_HISTORY_TTL_DAYS", raising=False)
        monkeypatch.delenv("DEAIIFY_OPENAI_API_KEY", raising=False)
        gs.cache_clear()
        registry._INSTANCES.clear()


def test_history_ttl_ignored_in_never_mode(
    monkeypatch: pytest.MonkeyPatch, rewrite_env: TestClient
) -> None:
    """never 模式（默认）不落原文，因此不写 expires_at——元数据行不该被 TTL 清掉。"""
    from deaiify.config import get_settings as gs
    from deaiify.services.history import purge_expired

    monkeypatch.setenv("DEAIIFY_HISTORY_TTL_DAYS", "7")
    gs.cache_clear()
    assert gs().store == "never"

    try:
        _rewrite(rewrite_env, store=True)  # 请求勾了也不算数：never 优先级更高
        rows = run_async(query_all(RewriteHistory))
        assert len(rows) == 1
        assert rows[0].stored_text is None
        assert rows[0].expires_at is None
        # 没有可过期的行 → purge 无事可做
        assert run_async(purge_expired(_session())) == 0
    finally:
        monkeypatch.delenv("DEAIIFY_HISTORY_TTL_DAYS", raising=False)
        gs.cache_clear()


def _session():
    from deaiify.db.session import get_session_factory

    return get_session_factory()()


async def _expire_first() -> None:
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import select

    from deaiify.db.session import get_session_factory

    async with get_session_factory()() as session:
        row = (await session.scalars(select(RewriteHistory))).first()
        assert row is not None
        row.expires_at = datetime.now(UTC) - timedelta(days=1)
        await session.commit()
