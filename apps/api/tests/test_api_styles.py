"""自定义风格 CRUD 与改写注入（docs §6.1，临时 SQLite）。

覆盖：列表契约（内置只读 + 自定义）、CRUD、内置保护、参数校验，
以及自定义风格真的把 prompt 送进 system 消息。
"""

import pytest
from fastapi.testclient import TestClient

from deaiify.providers.base import Usage

BUILTIN_IDS = ["natural", "concise", "academic", "business", "social"]
PROMPT = "每段不超过三句，先给结论；禁止使用“首先/其次”这类过渡词。"
TEXT = (
    "在当今社会，人工智能技术正在快速发展。首先，它提升了工作效率；"
    "其次，它降低了运营成本。综上所述，人工智能具有重要意义。"
)


def _create(client: TestClient, **overrides) -> dict:
    body = {
        "name": "钉钉周报体",
        "description": "短句、结论先行",
        "prompt": PROMPT,
    }
    body.update(overrides)
    resp = client.post("/api/v1/styles", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_list_styles_builtin_first(db_client: TestClient) -> None:
    resp = db_client.get("/api/v1/styles")
    assert resp.status_code == 200
    styles = resp.json()
    assert [s["id"] for s in styles] == BUILTIN_IDS
    assert all(s["builtin"] is True for s in styles)
    # 内置 prompt 在代码里，不通过列表外泄
    assert all(s["prompt"] is None for s in styles)


def test_custom_style_crud(db_client: TestClient) -> None:
    created = _create(db_client)
    assert created["id"]
    assert created["builtin"] is False
    assert created["prompt"] == PROMPT

    listed = db_client.get("/api/v1/styles").json()
    assert [s["id"] for s in listed] == [*BUILTIN_IDS, created["id"]]
    assert listed[-1]["name"] == "钉钉周报体"

    resp = db_client.patch(
        f"/api/v1/styles/{created['id']}",
        json={"name": "周报体（改）", "prompt": "一句话说清一件事。"},
    )
    assert resp.status_code == 200, resp.text
    patched = resp.json()
    assert patched["name"] == "周报体（改）"
    assert patched["prompt"] == "一句话说清一件事。"
    # 未传的字段保持原值
    assert patched["description"] == "短句、结论先行"

    resp = db_client.delete(f"/api/v1/styles/{created['id']}")
    assert resp.status_code == 204
    assert [s["id"] for s in db_client.get("/api/v1/styles").json()] == BUILTIN_IDS


def test_patch_can_clear_description(db_client: TestClient) -> None:
    created = _create(db_client)
    assert created["description"] == "短句、结论先行"

    # 显式 null = 清空；不能被当成「没传」而静默保留旧值
    # （Style.description 在 service 层是 str，清空后对外是空串）
    resp = db_client.patch(f"/api/v1/styles/{created['id']}", json={"description": None})
    assert resp.status_code == 200, resp.text
    assert resp.json()["description"] == ""

    # name / prompt 传 null 无意义（NOT NULL），视为没传 → 无字段可更新
    resp = db_client.patch(f"/api/v1/styles/{created['id']}", json={"name": None})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_request"


def test_builtin_style_is_readonly(db_client: TestClient) -> None:
    resp = db_client.patch("/api/v1/styles/natural", json={"name": "改掉"})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "builtin_style"

    resp = db_client.delete("/api/v1/styles/social")
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "builtin_style"
    assert "social" in [s["id"] for s in db_client.get("/api/v1/styles").json()]


def test_unknown_style_404(db_client: TestClient) -> None:
    resp = db_client.patch("/api/v1/styles/nope", json={"name": "x"})
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "not_found"

    resp = db_client.delete("/api/v1/styles/nope")
    assert resp.status_code == 404


def test_style_validation(db_client: TestClient) -> None:
    # 空名称 / 空指令 → 422（Pydantic）
    resp = db_client.post("/api/v1/styles", json={"name": "", "prompt": PROMPT})
    assert resp.status_code == 422
    resp = db_client.post("/api/v1/styles", json={"name": "x", "prompt": ""})
    assert resp.status_code == 422

    # 超长指令 → 422
    resp = db_client.post("/api/v1/styles", json={"name": "x", "prompt": "长" * 1001})
    assert resp.status_code == 422

    # 空 PATCH → 400
    created = _create(db_client)
    resp = db_client.patch(f"/api/v1/styles/{created['id']}", json={})
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_request"


def test_custom_style_prompt_reaches_provider(
    db_client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """自定义风格参与改写：prompt 出现在 system 消息里，版本沿用自定义 id。"""
    created = _create(db_client)

    class StubProvider:
        def __init__(self) -> None:
            self.requests = []

        async def complete(self, req):  # noqa: ANN001, ANN202 - 测试替身
            self.requests.append(req)
            return "这是改写后的结果。", Usage(prompt_tokens=1, completion_tokens=1)

    stub = StubProvider()

    async def fake_resolve_model(*_args, **_kwargs):  # noqa: ANN002, ANN003, ANN202
        return stub, "stub-model"

    monkeypatch.setattr("deaiify.api.routers.rewrite.resolve_model", fake_resolve_model)

    resp = db_client.post(
        "/api/v1/rewrite",
        json={"text": TEXT, "styles": [created["id"]], "gate": False},
    )
    assert resp.status_code == 200, resp.text
    version = resp.json()["versions"][0]
    assert version["style"] == created["id"]
    assert version["text"] == "这是改写后的结果。"

    assert len(stub.requests) == 1
    system = stub.requests[0].messages[0]
    assert system["role"] == "system"
    assert PROMPT in system["content"]


def test_invalid_style_still_rejected(db_client: TestClient) -> None:
    resp = db_client.post(
        "/api/v1/rewrite",
        json={"text": TEXT, "styles": ["klingon"], "gate": False},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "invalid_style"
