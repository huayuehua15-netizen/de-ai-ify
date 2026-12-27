"""供应商配置测试（M4 扩展）：CRUD、密钥加密、连通性预检、默认切换。"""

import pytest
from fastapi.testclient import TestClient

from conftest import run_async
from deaiify.services import secrets as crypto


def _create(client: TestClient, **overrides) -> dict:
    body = {
        "name": "我的 DeepSeek",
        "kind": "openai",
        "base_url": "https://api.deepseek.com/v1",
        "api_key": "sk-1234567890abcdef",
        "default_model": "deepseek-chat",
    }
    body.update(overrides)
    resp = client.post("/api/v1/providers", json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_presets_listed(db_client: TestClient) -> None:
    resp = db_client.get("/api/v1/providers/presets")
    assert resp.status_code == 200
    ids = {p["id"] for p in resp.json()}
    # 截图里那类常见供应商应齐备
    assert {"openai", "deepseek", "zhipu", "moonshot", "minimax", "dashscope", "ollama"} <= ids
    deepseek = next(p for p in resp.json() if p["id"] == "deepseek")
    assert deepseek["base_url"] == "https://api.deepseek.com/v1"
    assert deepseek["needs_key"] is True


def test_create_never_returns_plain_key(db_client: TestClient) -> None:
    created = _create(db_client)
    assert created["has_key"] is True
    # 明文 key 绝不出现在响应里
    assert "1234567890abcdef" not in str(created)
    assert created["key_mask"].startswith("sk-1")
    assert "*" in created["key_mask"]


def test_key_is_encrypted_at_rest(db_client: TestClient) -> None:
    _create(db_client)
    from sqlalchemy import select

    from deaiify.db.models import ProviderConfig
    from deaiify.db.session import get_session_factory

    async def fetch():
        async with get_session_factory()() as s:
            return (await s.scalars(select(ProviderConfig))).first()

    row = run_async(fetch())
    assert row is not None
    assert row.api_key_enc is not None
    assert row.api_key_enc.startswith("v2:"), "落库应为 Fernet 密文"
    assert "sk-1234567890abcdef" not in row.api_key_enc
    # 解密可还原（服务端自用）
    assert crypto.decrypt(row.api_key_enc) == "sk-1234567890abcdef"


def test_update_and_clear_key(db_client: TestClient) -> None:
    cfg = _create(db_client)
    cid = cfg["id"]

    resp = db_client.patch(f"/api/v1/providers/{cid}", json={"name": "改名后"})
    assert resp.status_code == 200
    assert resp.json()["name"] == "改名后"
    assert resp.json()["has_key"] is True  # 不传 api_key 时保持

    # 传空串 → 清除 key
    resp = db_client.patch(f"/api/v1/providers/{cid}", json={"api_key": ""})
    assert resp.status_code == 200
    assert resp.json()["has_key"] is False
    assert resp.json()["key_mask"] == ""


def test_default_is_exclusive(db_client: TestClient) -> None:
    a = _create(db_client, name="A")
    b = _create(db_client, name="B")
    resp = db_client.post(f"/api/v1/providers/{a['id']}/default")
    assert resp.status_code == 200
    resp = db_client.post(f"/api/v1/providers/{b['id']}/default")
    assert resp.status_code == 200

    rows = db_client.get("/api/v1/providers").json()
    defaults = [r for r in rows if r["is_default"]]
    assert len(defaults) == 1
    assert defaults[0]["id"] == b["id"]


def test_delete(db_client: TestClient) -> None:
    cfg = _create(db_client)
    assert db_client.delete(f"/api/v1/providers/{cfg['id']}").status_code == 204
    assert db_client.get("/api/v1/providers").json() == []


def test_disable_and_reenable(db_client: TestClient) -> None:
    """停用是软开关：配置与密钥都留着，只是不再参与解析。"""
    cfg = _create(db_client)
    cid = cfg["id"]
    assert cfg["enabled"] is True

    resp = db_client.patch(f"/api/v1/providers/{cid}", json={"enabled": False})
    assert resp.status_code == 200
    assert resp.json()["enabled"] is False
    assert resp.json()["has_key"] is True, "停用不该动密钥"

    # 只改 enabled 时其它字段保持不变（exclude_unset 语义）
    assert resp.json()["name"] == cfg["name"]
    assert resp.json()["default_model"] == cfg["default_model"]

    resp = db_client.patch(f"/api/v1/providers/{cid}", json={"enabled": True})
    assert resp.status_code == 200
    assert resp.json()["enabled"] is True


def test_disabled_config_not_used_by_rewrite(db_client: TestClient) -> None:
    """停用的供应商不能被指定给改写——否则前端下拉里点得到、请求必 404。"""
    cfg = _create(db_client, name="A")
    db_client.patch(f"/api/v1/providers/{cfg['id']}", json={"enabled": False})

    resp = db_client.post(
        "/api/v1/rewrite",
        json={
            "text": "这一步很关键。首先，我们要明确目标；其次，要拆解任务。",
            "styles": ["natural"],
            "model": {"provider_config_id": cfg["id"]},
        },
    )
    assert resp.status_code == 404
    body = resp.json()
    assert body["error"]["code"] == "not_found"
    assert "停用" in body["error"]["message"]


def test_disabled_default_falls_back_to_env(db_client: TestClient) -> None:
    """默认项被停用后，未指定 id 的请求不该悄悄用它（应视作没有 DB 配置）。"""
    cfg = _create(db_client)
    db_client.post(f"/api/v1/providers/{cfg['id']}/default")
    db_client.patch(f"/api/v1/providers/{cfg['id']}", json={"enabled": False})

    health = db_client.get("/api/v1/health").json()
    # 只统计启用的行：停用后 count 归零，ready 由 env 兜底决定
    assert health["providers"]["count"] == 0


def test_set_default_reenables(db_client: TestClient) -> None:
    """「设为默认」本身就是一次启用意图，否则会得到一个不可用的默认项。"""
    cfg = _create(db_client)
    db_client.patch(f"/api/v1/providers/{cfg['id']}", json={"enabled": False})
    resp = db_client.post(f"/api/v1/providers/{cfg['id']}/default")
    assert resp.status_code == 200
    assert resp.json()["enabled"] is True
    assert resp.json()["is_default"] is True


def test_invalid_kind_rejected(db_client: TestClient) -> None:
    resp = db_client.post("/api/v1/providers", json={"name": "x", "kind": "nope"})
    assert resp.status_code == 422  # Literal 校验


def test_not_found(db_client: TestClient) -> None:
    assert db_client.get("/api/v1/providers/nope").status_code == 404
    assert db_client.post("/api/v1/providers/nope/default").status_code == 404
    assert db_client.delete("/api/v1/providers/nope").status_code == 404


def test_presave_connectivity_probe(db_client: TestClient) -> None:
    """预检端点必须返回结构化结果（不因上游不可达而 500）。"""
    resp = db_client.post(
        "/api/v1/providers/test",
        json={"kind": "ollama", "base_url": "http://127.0.0.1:11434"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert "ok" in body and "models" in body and "error" in body


def test_secrets_roundtrip() -> None:
    plain = "sk-test-key-abcdefgh"
    token = crypto.encrypt(plain)
    assert token.startswith("v2:"), "新密文应为 Fernet（v2）格式"
    assert crypto.decrypt(token) == plain
    # Fernet 带随机 IV：同一明文两次结果必然不同
    assert crypto.encrypt(plain) != token
    assert crypto.decrypt("") == ""
    assert crypto.decrypt("garbage") == ""


def test_secret_not_plaintext_in_ciphertext() -> None:
    """密文里不得出现明文片段（基本防呆）。"""
    plain = "sk-super-secret-value-123456"
    token = crypto.encrypt(plain)
    assert plain not in token
    assert "super-secret" not in token


def test_fernet_detects_tampering() -> None:
    """Fernet 自带 HMAC：密文被篡改后解密必须失败（返回空串，不抛异常）。"""
    import base64 as b64

    token = crypto.encrypt("sk-tamper-me")
    raw = token[len("v2:") :]
    # 解码 → 翻转最后一个字节 → 重新编码
    data = bytearray(b64.urlsafe_b64decode(raw.encode("ascii")))
    data[-1] ^= 0xFF
    tampered = "v2:" + b64.urlsafe_b64encode(bytes(data)).decode("ascii")
    assert crypto.decrypt(tampered) == ""


def test_legacy_v1_decrypt_compat() -> None:
    """历史 v1 格式仍可解密（平滑迁移，不清空用户已有配置）。"""
    import base64 as b64
    import hashlib

    plain = "sk-legacy-key-999"
    master = crypto._master_secret()

    # 按 v1 算法手工构造一条密文
    salt = b"0123456789abcdef"
    nonce = b"fedcba9876543210"
    key = hashlib.pbkdf2_hmac("sha256", master, salt, crypto._V1_ITERATIONS, dklen=32)
    data = plain.encode("utf-8")
    stream = crypto._v1_keystream(key, nonce, len(data))
    cipher = bytes(a ^ b for a, b in zip(data, stream, strict=False))
    token = "v1:" + b64.urlsafe_b64encode(salt + nonce + cipher).decode("ascii")

    assert crypto.decrypt(token) == plain, "v1 历史密文必须仍能解密"


def test_bare_fernet_token_tolerated() -> None:
    """无前缀的裸 Fernet token 也能解（容错手工写入）。"""
    token = crypto.encrypt("sk-bare-token")
    bare = token[len("v2:") :]
    assert crypto.decrypt(bare) == "sk-bare-token"


def test_mask_helper() -> None:
    assert crypto.mask("sk-1234567890abcdef") == "sk-1***********cdef"  # 16 字符 → 中间 8 个星号
    assert crypto.mask("short") == "*****"
    assert crypto.mask("") == ""


# ------------------------------------------------------------
# 主密钥落点与稳定性（Docker 真实 bug 回归，docs §14.2）
# ------------------------------------------------------------


def test_master_secret_stable_within_process(monkeypatch) -> None:
    """同一进程内多次取主密钥必须一致——否则刚加密的 key 立刻解不开。

    历史 bug：写盘失败时每次 `_master_secret()` 都新生成随机值，
    导致 `encrypt` 之后马上 `decrypt` 都拿不回明文（容器里实测踩过）。
    """
    monkeypatch.delenv("DEAIIFY_SECRET_KEY", raising=False)
    monkeypatch.setattr(crypto, "_cached_secret", None)
    monkeypatch.setattr(crypto, "_SECRET_FILE", _tmp() / "primary")

    first = crypto._master_secret()
    second = crypto._master_secret()
    assert first == second and len(first) == 32

    token = crypto.encrypt("sk-stability")
    assert crypto.decrypt(token) == "sk-stability"


def test_master_secret_falls_back_when_primary_unwritable(monkeypatch) -> None:
    """主路径写不进（容器里 /app 归 root）时必须落到可写备选，且能持久化。"""
    monkeypatch.delenv("DEAIIFY_SECRET_KEY", raising=False)
    monkeypatch.setattr(crypto, "_cached_secret", None)
    monkeypatch.setattr(crypto, "_warned_not_persistent", False)

    base = _tmp()
    # 主路径指向一个"目录"，write_bytes 必然失败（IsADirectoryError ⊂ OSError）
    primary = base / "is-a-dir"
    primary.mkdir()
    monkeypatch.setattr(crypto, "_SECRET_FILE", primary)

    fallback = base / "data" / ".deaiify-secret"
    monkeypatch.setattr(crypto, "_fallback_files", lambda: [fallback])

    secret = crypto._master_secret()
    assert fallback.exists(), "必须真正落盘到备选路径"
    assert crypto._read_secret(fallback) == secret
    # 落盘格式是十六进制，避免二进制密钥末尾恰好是 0x0a 被 strip 吃掉
    assert len(fallback.read_bytes()) == 64

    # 模拟重启：清掉进程内缓存，应能读回同一个密钥（已存 key 仍可解）
    token = crypto.encrypt("sk-survives-restart")
    monkeypatch.setattr(crypto, "_cached_secret", None)
    monkeypatch.setattr(crypto, "_SECRET_FILE", fallback)
    assert crypto._master_secret() == secret
    assert crypto.decrypt(token) == "sk-survives-restart"


def test_master_secret_env_wins(monkeypatch) -> None:
    """显式 DEAIIFY_SECRET_KEY 优先于任何文件（生产部署推荐用法）。"""
    monkeypatch.setenv("DEAIIFY_SECRET_KEY", "env-master-key-0123456789abcdef")
    monkeypatch.setattr(crypto, "_cached_secret", None)
    assert crypto._master_secret() == b"env-master-key-0123456789abcdef"


def test_master_secret_survives_total_failure(monkeypatch) -> None:
    """所有落点都不可写时，进程内仍必须稳定（并打一次告警，绝不静默）。"""
    monkeypatch.delenv("DEAIIFY_SECRET_KEY", raising=False)
    monkeypatch.setattr(crypto, "_cached_secret", None)
    monkeypatch.setattr(crypto, "_warned_not_persistent", False)

    blocked = _tmp() / "blocked-dir"
    blocked.mkdir()
    monkeypatch.setattr(crypto, "_SECRET_FILE", blocked)
    monkeypatch.setattr(crypto, "_fallback_files", lambda: [blocked])

    assert crypto._master_secret() == crypto._master_secret()
    assert crypto._warned_not_persistent is True, "不可持久化时必须告警"
    assert crypto.decrypt(crypto.encrypt("sk-in-memory")) == "sk-in-memory"


def _tmp() -> "object":
    """测试用临时目录。

    不能用 pytest 的 tmp_path —— 受限环境下 tempfile.mkdtemp 产出的目录
    连创建者进程都访问不了（WinError 5），改用普通 mkdir（docs §14 教训）。
    """
    import time
    from pathlib import Path

    path = Path(__file__).parent / "_tmpdata" / "secrets" / f"{time.time_ns()}"
    path.mkdir(parents=True, exist_ok=True)
    return path


# ------------------------------------------------------------
# SSRF 防护与编辑态草稿预检
# ------------------------------------------------------------


def test_ssrf_blocked_on_probe_and_config(db_client: TestClient) -> None:
    """内网/元数据/非 http 端点不得被服务端探测，也不得保存进供应商配置。"""
    from deaiify.services import providers as svc

    bad_urls = [
        "http://169.254.169.254/latest/meta-data",
        "http://10.0.0.1/v1",
        "http://192.168.1.10/v1",
        "http://172.16.0.1/v1",
        "file:///etc/passwd",
        "http://user:pass@api.example.com/v1",
        "https://api.example.com:99999/v1",
    ]
    for url in bad_urls:
        r = db_client.post("/api/v1/providers/test", json={"kind": "openai", "base_url": url})
        assert r.status_code == 200
        assert r.json()["ok"] is False and r.json()["models"] == []
        c = db_client.post(
            "/api/v1/providers", json={"name": "x", "kind": "openai", "base_url": url}
        )
        assert c.status_code == 400, f"{url} 应被拒绝"

    assert svc.validate_endpoint("https://api.openai.com/v1", "openai") is None
    assert svc.validate_endpoint("http://127.0.0.1:11434", "ollama") is None
    assert svc.validate_endpoint("http://169.254.169.254", "ollama") is not None


def test_ssrf_blocks_loopback_in_prod(monkeypatch: pytest.MonkeyPatch) -> None:
    """生产环境（DEAIIFY_ENV=prod）连 loopback 也拒绝；Ollama 是例外。"""
    from deaiify.config import get_settings
    from deaiify.services import providers as svc

    monkeypatch.setenv("DEAIIFY_ENV", "prod")
    get_settings.cache_clear()
    assert svc.validate_endpoint("http://127.0.0.1:8001/v1", "openai") is not None
    assert svc.validate_endpoint("http://127.0.0.1:11434", "ollama") is None


def test_edit_probe_accepts_draft_override(db_client: TestClient) -> None:
    """编辑态预检必须使用表单草稿，而不是已存配置。"""
    cfg = _create(db_client)
    resp = db_client.post(
        f"/api/v1/providers/{cfg['id']}/test",
        json={"base_url": "http://169.254.169.254/latest/meta-data"},
    )
    assert resp.status_code == 200
    assert resp.json()["ok"] is False
    assert "禁止探测内网" in resp.json()["error"]
    # 草稿未覆盖时仍使用已存配置（公网地址，校验放行，可能因无网络返回连接失败）
    resp2 = db_client.post(f"/api/v1/providers/{cfg['id']}/test")
    assert resp2.status_code == 200
    assert "禁止探测内网" not in (resp2.json()["error"] or "")
