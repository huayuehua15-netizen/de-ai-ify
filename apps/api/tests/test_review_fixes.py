"""回归测试：代码审查发现的高风险问题修复验证。"""

import time
from datetime import UTC, datetime, timedelta

import httpx
import httpx2
import pytest
import respx
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from deaiify.api.errors import ApiError
from deaiify.cli import app as cli_app
from deaiify.config import Settings, get_settings
from deaiify.engine import lexicon as lexicon_mod
from deaiify.engine.lexicon import Term, compile_safe_regex, compile_user_regex
from deaiify.main import create_app
from deaiify.providers import registry
from deaiify.providers.anthropic_provider import AnthropicProvider
from deaiify.providers.base import ModelRequest, normalize_anthropic_base_url
from deaiify.services import providers as provider_svc

# ---------------------------------------------------------------- 自定义正则与词库


def test_safe_regex_static_precheck_boundary() -> None:
    # 不相交字符集的分支不是指数回溯，不应被误杀
    assert compile_safe_regex(r"(a|b)+c").pattern == r"(a|b)+c"
    assert compile_safe_regex(r"^第[一二三四五六七八九十]+章$")

    # 花括号嵌套量词 `(a+){2,}b` 原先漏放
    for pat in [r"(a+){2,}b", r"(a+)+$", r"((a|aa))+$"]:
        with pytest.raises(ValueError):
            compile_safe_regex(pat)


def test_user_regex_runtime_timeout_keeps_event_loop_alive(
    db_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """静态预检放行的平级量词正则在运行时超时后整条跳过，不阻塞事件循环。

    - `a*`×12+`b` 没有嵌套量词，AST 静态规则放行，但标准库 `re` 的回溯
      不释放 GIL，放在 `asyncio.to_thread` 里也会卡住整个进程；
    - 热路径改用带 timeout 的 `regex`；测试把 timeout 临时压到 1e-9
      强制触发超时分支，验证该词条 fail-closed，而不是继续逐位置扫描；
    - 同一词库里的普通词条仍照常命中，HTTP 请求整体快速返回。
    """
    pat = "a*" * 12 + "b"
    compile_safe_regex(pat)  # 无嵌套量词，确认它能穿过静态预检

    monkeypatch.setattr(lexicon_mod, "_USER_REGEX_TIMEOUT_S", 1e-9)
    wrapped = compile_user_regex(pat)
    t0 = time.perf_counter()
    hits = list(wrapped.finditer("a" * 30 + "。示例：aaaaab。"))
    assert time.perf_counter() - t0 < 1.0
    # 超时后整条跳过：不继续逐位置扫描，避免长文本把 50ms 超时放大 N 倍
    assert hits == []

    # 2) 走真实 HTTP analyze 路径（内部跑 asyncio.to_thread）：请求整体秒回且其他词条仍命中
    created = db_client.post(
        "/api/v1/lexicons",
        json={
            "name": "运行时兜底验证",
            "terms": [
                {"term": pat, "layer": "cliches", "match_mode": "regex"},
                {"term": "卡死验证词", "layer": "cliches", "match_mode": "contains", "weight": 5},
            ],
        },
    )
    assert created.status_code == 201, created.text
    lid = created.json()["id"]

    t1 = time.perf_counter()
    text = ("a" * 30) + "。这里有一句卡死验证词。例如 aaaaab。"
    resp = db_client.post("/api/v1/analyze", json={"text": text, "lexicon_ids": [lid]})
    elapsed = time.perf_counter() - t1
    assert resp.status_code == 200, resp.text
    assert elapsed < 5.0, f"请求耗时 {elapsed:.2f}s，疑似回溯阻塞"
    assert any(f["matched"] == "卡死验证词" for f in resp.json()["findings"])
    # 超时的正则词条不应产出命中；同请求的普通词条不受影响
    assert not any(f["matched"] == "aaaaab" for f in resp.json()["findings"])


def test_templates_layer_non_regex_term_takes_effect(db_client: TestClient) -> None:
    text = "我们要打造闭环抓手，把复盘沉淀为方法论。"
    base = db_client.post("/api/v1/analyze", json={"text": text}).json()
    created = db_client.post(
        "/api/v1/lexicons",
        json={
            "name": "模板短语",
            "terms": [
                {"term": "闭环抓手", "layer": "templates", "match_mode": "contains", "weight": 4}
            ],
        },
    )
    assert created.status_code == 201, created.text
    lid = created.json()["id"]
    after = db_client.post("/api/v1/analyze", json={"text": text, "lexicon_ids": [lid]}).json()
    assert after["score"] > base["score"]
    assert any(f["matched"] == "闭环抓手" for f in after["findings"])


def test_regex_term_in_literal_layer_uses_timeout_engine() -> None:
    """personal/cliche 等字面层的 regex 词条应带 compiled 包装而不是裸 re.Pattern。"""
    from deaiify.engine.lexicon import build_lexicon

    ls = build_lexicon("zh", extra_terms=[Term(r"第\d+步", "cliches", match_mode="regex")])
    custom = [t for t in ls.hit_terms("cliches") if t.match_mode == "regex"]
    assert len(custom) == 1
    assert isinstance(custom[0].compiled, type(compile_user_regex(r"x")))
    assert list(custom[0].compiled.finditer("请按第3步执行"))[0].group() == "第3步"


# ---------------------------------------------------------------- 质量闸门关闭时的分数


def test_gate_off_still_recomputes_after_score(monkeypatch: pytest.MonkeyPatch) -> None:

    from deaiify.providers.openai_provider import OpenAIProvider

    original = (
        "2024年，我们公司的营收增长了35%，这具有重要意义。"
        "总而言之，我们需要进行深入分析，不断提升运营效率，从而实现可持续发展。"
    )
    better = "2024 年公司营收涨了 35%，这是实打实的成绩。接下来盯复购率，明年接着干。"

    monkeypatch.setenv("DEAIIFY_OPENAI_API_KEY", "sk-test")
    get_settings.cache_clear()
    registry._INSTANCES.clear()
    try:
        client = httpx2.AsyncClient(
            transport=httpx2.MockTransport(
                lambda _req: httpx2.Response(
                    200,
                    json={
                        "id": "x",
                        "object": "chat.completion",
                        "created": 1,
                        "model": "gpt-test",
                        "choices": [
                            {
                                "index": 0,
                                "message": {"role": "assistant", "content": better},
                                "finish_reason": "stop",
                            }
                        ],
                    },
                )
            )
        )
        registry.install_instance(OpenAIProvider(get_settings(), http_client=client))

        from fastapi.testclient import TestClient as _TC

        with _TC(create_app()) as c:
            resp = c.post(
                "/api/v1/rewrite",
                json={
                    "text": original,
                    "styles": ["natural"],
                    "gate": False,
                    "model": {"name": "gpt-test"},
                },
            )
        assert resp.status_code == 200, resp.text
        v = resp.json()["versions"][0]
        assert v["gate"] == "off"
        assert v["score_after"] < v["score_before"], "gate=False 也必须按真实改写文本重算分数"
        assert v["delta"] == v["score_after"] - v["score_before"] < 0
    finally:
        registry._INSTANCES.clear()
        monkeypatch.delenv("DEAIIFY_OPENAI_API_KEY", raising=False)
        get_settings.cache_clear()


# ---------------------------------------------------------------- SSRF 合并校验与绕过


def test_patch_kind_cannot_bypass_ssrf(
    db_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DEAIIFY_ENV", "prod")
    monkeypatch.delenv("DEAIIFY_ALLOW_PRIVATE_ENDPOINTS", raising=False)
    get_settings.cache_clear()
    try:
        created = db_client.post(
            "/api/v1/providers",
            json={"name": "local-ollama", "kind": "ollama", "base_url": "http://127.0.0.1:11434"},
        )
        assert created.status_code == 201, created.text
        cid = created.json()["id"]

        # 只改 kind 为 openai（loopback 对非 ollama 在 prod 下禁止），必须被拦截
        resp = db_client.patch(f"/api/v1/providers/{cid}", json={"kind": "openai"})
        assert resp.status_code == 400, resp.text
        assert resp.json()["error"]["code"] == "invalid_provider"

        # 只改 base_url 到链路本地元数据地址同样拒绝
        resp2 = db_client.patch(
            f"/api/v1/providers/{cid}", json={"base_url": "http://169.254.169.254/latest"}
        )
        assert resp2.status_code == 400
        # IPv4-mapped IPv6 在 openai 类型下同样按内嵌 IPv4 属性判定
        resp3 = db_client.patch(
            f"/api/v1/providers/{cid}",
            json={"kind": "openai", "base_url": "http://[::ffff:127.0.0.1]:8000"},
        )
        assert resp3.status_code == 400, resp3.text
        assert validate_is_private("http://[::ffff:169.254.169.254]/", "openai")
    finally:
        monkeypatch.setenv("DEAIIFY_ENV", "dev")
        get_settings.cache_clear()


def validate_is_private(url: str, kind: str) -> bool:
    return provider_svc.validate_endpoint(url, kind) is not None


def test_resolve_for_engine_rechecks_stored_endpoint(db_client: TestClient) -> None:
    """即使历史脏数据已在库里是内网 openai 地址，resolve_for_engine 也要拒绝发起请求。"""
    import asyncio

    from sqlalchemy import update

    from deaiify.db.models import ProviderConfig
    from deaiify.db.session import get_session_factory

    created = db_client.post(
        "/api/v1/providers",
        json={"name": "ok", "kind": "openai", "base_url": "https://api.openai.com/v1"},
    )
    cid = created.json()["id"]

    async def poison_and_resolve() -> None:
        async with get_session_factory()() as s:
            await s.execute(
                update(ProviderConfig)
                .where(ProviderConfig.id == cid)
                .values(base_url="http://169.254.169.254/latest", is_default=True, enabled=True)
            )
            await s.commit()
        async with get_session_factory()() as s:
            with pytest.raises(ApiError, match="禁止探测内网"):
                await provider_svc.resolve_for_engine(s, None)

    asyncio.run(poison_and_resolve())


# ---------------------------------------------------------------- 时间戳时区


def test_timestamps_include_utc_offset(db_client: TestClient) -> None:
    lex = db_client.post("/api/v1/lexicons", json={"name": "时间验证", "terms": []}).json()
    prov = db_client.post("/api/v1/providers", json={"name": "时间验证", "kind": "openai"}).json()
    for iso in (lex["created_at"], lex["updated_at"], prov["created_at"], prov["updated_at"]):
        assert iso is not None and (iso.endswith("+00:00") or iso.endswith("Z")), iso
        dt = datetime.fromisoformat(iso)
        assert dt.utcoffset() == timedelta(0)
        assert abs((datetime.now(UTC) - dt).total_seconds()) < 60


# ---------------------------------------------------------------- Anthropic base_url / 预检


def test_anthropic_base_url_normalization() -> None:
    assert normalize_anthropic_base_url("https://gw.example.com/v1") == "https://gw.example.com"
    assert normalize_anthropic_base_url("https://gw.example.com/v1/") == "https://gw.example.com"
    assert normalize_anthropic_base_url("https://gw.example.com") == "https://gw.example.com"
    assert normalize_anthropic_base_url(None) is None
    assert normalize_anthropic_base_url("") is None


@pytest.mark.asyncio
async def test_anthropic_provider_complete_and_stream() -> None:
    captured: list[str] = []
    bodies: list[dict] = []
    versions: list[str | None] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        import json

        captured.append(str(request.url))
        body = json.loads(request.content.decode())
        bodies.append(body)
        versions.append(request.headers.get("anthropic-version"))
        if body.get("stream"):
            raw = (
                'event: content_block_delta\ndata: {"type":"content_block_delta",'
                '"index":0,"delta":{"type":"text_delta","text":"你好"}}\n\n'
                'event: content_block_delta\ndata: {"type":"content_block_delta",'
                '"index":0,"delta":{"type":"text_delta","text":"呀"}}\n\n'
                'event: message_stop\ndata: {"type":"message_stop"}\n\n'
            )
            return httpx2.Response(
                200, content=raw.encode(), headers={"content-type": "text/event-stream"}
            )
        return httpx2.Response(
            200,
            json={
                "id": "msg_1",
                "type": "message",
                "role": "assistant",
                "model": "claude-test",
                "content": [{"type": "text", "text": "你好"}],
                "stop_reason": "end_turn",
                "stop_sequence": None,
                "usage": {"input_tokens": 5, "output_tokens": 3},
            },
        )

    settings = Settings(
        anthropic_api_key="sk-ant-test", anthropic_base_url="https://gw.example.com/v1"
    )
    provider = AnthropicProvider(
        settings,
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
    )
    text, _ = await provider.complete(
        ModelRequest(model="claude-test", messages=[{"role": "user", "content": "hi"}])
    )
    assert text == "你好"
    assert captured[0] == "https://gw.example.com/v1/messages"
    assert bodies[0]["temperature"] == 0.7
    assert versions[0] == "2023-06-01"

    chunks = [
        c
        async for c in provider.stream(
            ModelRequest(model="claude-test", messages=[{"role": "user", "content": "hi"}])
        )
    ]
    assert "".join(chunks) == "你好呀"
    assert bodies[1]["stream"] is True
    assert bodies[1]["temperature"] == 0.7
    assert versions[1] == "2023-06-01"
    await provider._client.close()


@respx.mock
@pytest.mark.asyncio
async def test_test_connection_anthropic_url_and_env_proxy(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:1")  # 不可达代理，若 trust_env=True 必失败
    route = respx.get("https://api.anthropic.com/v1/models").mock(
        return_value=httpx.Response(200, json={"data": [{"id": "claude-x"}]})
    )
    out = await provider_svc.test_connection("anthropic", "https://api.anthropic.com/v1", "sk-test")
    assert route.called
    assert out == {"ok": True, "models": ["claude-x"], "error": None}


# ---------------------------------------------------------------- 错误提示与限流启动参数


def test_422_validation_error_message_is_friendly(db_client: TestClient) -> None:
    resp = db_client.post("/api/v1/analyze", json={"text": ""})
    assert resp.status_code in (400, 422)
    body = resp.json()["error"]
    if resp.status_code == 422:
        assert "Input should" not in body["message"]
        assert "body" not in body["message"].split(":")[0]


def test_cli_serve_does_not_trust_forwarded_for_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    import uvicorn

    captured: dict = {}
    monkeypatch.setattr(uvicorn, "run", lambda target, **kw: captured.update(kw))
    monkeypatch.delenv("FORWARDED_ALLOW_IPS", raising=False)
    runner = CliRunner()
    assert runner.invoke(cli_app, ["serve"]).exit_code == 0
    assert captured["forwarded_allow_ips"] == ""

    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "127.0.0.1")
    assert runner.invoke(cli_app, ["serve"]).exit_code == 0
    assert captured["forwarded_allow_ips"] == "127.0.0.1"
