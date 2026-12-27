"""供应商配置服务：DB 里的供应商 ↔ 运行期 provider 实例。

解析优先级（用户直觉）：DB 配置（UI 添加的）> .env（传统配置）。
这样 UI 里配好就能直接用，不用改 .env 重启；env 仍作为无 UI 时的兜底。
"""

import ipaddress
import os
import socket
import uuid
from typing import Any, NamedTuple
from urllib.parse import urlparse

import httpx
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from deaiify.api.errors import ApiError
from deaiify.config import get_settings
from deaiify.db.models import ProviderConfig, iso_utc
from deaiify.providers.base import normalize_anthropic_base_url
from deaiify.services import secrets as crypto

_MAX_CONFIGS = 20
_MAX_BASE_URL_LEN = 500


def validate_endpoint(base_url: str | None, kind: str) -> str | None:
    """校验用户提供的上游端点，返回拒绝原因（None = 允许）。

    防 SSRF：`POST /providers/test` 与 `POST /providers/{id}/test` 会让服务端
    按用户填的 base_url 发 HTTP 请求。若不校验，本机/内网服务（如云元数据
    169.254.169.254、数据库管理口）会被探测。规则：

    - 仅允许 http/https，禁止 userinfo 与超长 URL；
    - 解析主机名对应的**全部** IP（含 DNS 解析），任一 IP 非 global 即拒绝；
    - Ollama 是本地 provider，始终允许 loopback；`DEAIIFY_ENV != prod` 的本地开发
      也允许 loopback（本机 vLLM / 假上游 / e2e），生产（compose 默认 `prod`）拒绝；
    - 自托管内网网关（vLLM / OneAPI）可显式设 `DEAIIFY_ALLOW_PRIVATE_ENDPOINTS=1`
      放开私网限制，默认拒绝。

    注意：这是校验层的第一道门，不替代部署侧的网关出口策略（DNS rebinding /
    HTTP 代理仍可能绕过，见 SECURITY.md）。
    """
    raw = (base_url or "").strip()
    if not raw:
        return None  # 走各 provider 的默认端点，无需校验
    if len(raw) > _MAX_BASE_URL_LEN:
        return "端点地址过长"
    try:
        parsed = urlparse(raw)
    except ValueError:
        return "端点地址格式不合法"
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return "端点只支持 http/https URL"
    if parsed.username or parsed.password:
        return "端点 URL 不允许携带用户名或密码"
    host = parsed.hostname
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError:
        return "端点地址端口不合法"
    try:
        ips = [ipaddress.ip_address(host.strip("[]"))]
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError:
            return "无法解析端点主机名"
        ips = []
        for info in infos:
            try:
                ips.append(ipaddress.ip_address(info[4][0]))
            except ValueError:
                continue
        if not ips:
            return "无法解析端点主机名"

    allow_private = os.getenv("DEAIIFY_ALLOW_PRIVATE_ENDPOINTS") == "1"
    allow_loopback = kind == "ollama" or get_settings().env != "prod" or allow_private
    for ip in ips:
        mapped = getattr(ip, "ipv4_mapped", None)
        if mapped is not None:
            ip = mapped
        if ip.is_global:
            continue
        if ip.is_loopback and allow_loopback:
            continue
        if allow_private:
            continue
        return (
            "出于安全考虑，禁止探测内网/本地地址；"
            "自建内网网关请显式设置 DEAIIFY_ALLOW_PRIVATE_ENDPOINTS=1"
        )
    return None


def _new_id() -> str:
    return uuid.uuid4().hex


def public_view(cfg: ProviderConfig) -> dict[str, Any]:
    """对外视图：永不返回明文 key，只给 has_key + 掩码。"""
    plain = crypto.decrypt(cfg.api_key_enc or "")
    return {
        "id": cfg.id,
        "name": cfg.name,
        "kind": cfg.kind,
        "base_url": cfg.base_url or "",
        "default_model": cfg.default_model or "",
        "has_key": bool(plain),
        "key_mask": crypto.mask(plain),
        "is_default": cfg.is_default,
        "enabled": cfg.enabled,
        "created_at": iso_utc(cfg.created_at),
        "updated_at": iso_utc(cfg.updated_at),
    }


async def list_configs(session: AsyncSession) -> list[dict[str, Any]]:
    import asyncio

    rows = await session.scalars(
        select(ProviderConfig).order_by(ProviderConfig.is_default.desc(), ProviderConfig.created_at)
    )
    # v1 历史密文需 12 万次 PBKDF2（约数十 ms/条），放线程池避免阻塞事件循环
    return [
        await asyncio.to_thread(public_view, c)
        if (c.api_key_enc or "").startswith("v1:")
        else public_view(c)
        for c in rows
    ]


async def get_config(session: AsyncSession, cfg_id: str) -> ProviderConfig:
    cfg = await session.get(ProviderConfig, cfg_id)
    if cfg is None:
        raise ApiError("not_found", f"供应商配置 {cfg_id} 不存在", 404)
    return cfg


async def create_config(
    session: AsyncSession,
    *,
    name: str,
    kind: str,
    base_url: str | None,
    api_key: str | None,
    default_model: str | None,
    is_default: bool = False,
) -> dict[str, Any]:
    count = len(list(await session.scalars(select(ProviderConfig))))
    if count >= _MAX_CONFIGS:
        raise ApiError("provider_limit", f"最多配置 {_MAX_CONFIGS} 个供应商（当前 {count}）", 400)
    if kind not in {"openai", "anthropic", "ollama"}:
        raise ApiError(
            "invalid_provider", f"未知供应商类型 {kind}（可用 openai/anthropic/ollama）", 400
        )
    rejected = validate_endpoint(base_url, kind)
    if rejected:
        raise ApiError("invalid_provider", rejected, 400)
    cfg = ProviderConfig(
        id=_new_id(),
        name=name.strip(),
        kind=kind,
        base_url=(base_url or "").strip() or None,
        api_key_enc=crypto.encrypt(api_key) if api_key else None,
        default_model=(default_model or "").strip() or None,
        is_default=False,
        enabled=True,
    )
    session.add(cfg)
    await session.commit()
    if is_default:
        await set_default(session, cfg.id)
        await session.refresh(cfg)
    return public_view(cfg)


async def update_config(
    session: AsyncSession, cfg_id: str, patch: dict[str, Any]
) -> dict[str, Any]:
    cfg = await get_config(session, cfg_id)
    if "name" in patch and patch["name"]:
        cfg.name = str(patch["name"]).strip()
    next_kind = cfg.kind
    next_base = cfg.base_url
    if "kind" in patch and patch["kind"]:
        if patch["kind"] not in {"openai", "anthropic", "ollama"}:
            raise ApiError("invalid_provider", f"未知供应商类型 {patch['kind']}", 400)
        next_kind = patch["kind"]
    if "base_url" in patch:
        new_base = (patch["base_url"] or "").strip() or None
        next_base = new_base
    # 合并校验：只改 kind（如把允许 loopback 的 ollama 改成 openai）或只改 base_url
    # 都必须用最终生效的 (kind, base_url) 组合做 SSRF 检查，不能只校验被改的那个字段。
    if "kind" in patch or "base_url" in patch:
        rejected = validate_endpoint(next_base, next_kind)
        if rejected:
            raise ApiError("invalid_provider", rejected, 400)
    cfg.kind = next_kind
    cfg.base_url = next_base
    if "default_model" in patch:
        cfg.default_model = (patch["default_model"] or "").strip() or None
    if "enabled" in patch:
        cfg.enabled = bool(patch["enabled"])
    # api_key：显式 null/空串 = 清除；非空 = 覆写
    if "api_key" in patch:
        raw = patch["api_key"]
        cfg.api_key_enc = crypto.encrypt(str(raw)) if raw else None
    await session.commit()
    await session.refresh(cfg)
    return public_view(cfg)


async def delete_config(session: AsyncSession, cfg_id: str) -> None:
    cfg = await get_config(session, cfg_id)
    await session.delete(cfg)
    await session.commit()


async def set_default(session: AsyncSession, cfg_id: str) -> dict[str, Any]:
    """把某个配置设为默认（全局唯一）。"""
    cfg = await get_config(session, cfg_id)
    await session.execute(update(ProviderConfig).values(is_default=False))
    cfg.is_default = True
    cfg.enabled = True
    await session.commit()
    await session.refresh(cfg)
    return public_view(cfg)


async def resolve_for_engine(
    session: AsyncSession, cfg_id: str | None
) -> "ResolvedProvider | None":
    """解析为引擎可用配置；无 DB 配置时返回 None。

    引擎侧（registry）优先用这个；返回 None 表示回落到 .env 配置。
    """

    def _checked(row: ProviderConfig) -> ResolvedProvider:
        # 使用侧二次校验：覆盖历史已入库但安全规则后来收紧的配置，防止绕过 SSRF 防护发起请求
        rejected = validate_endpoint(row.base_url, row.kind)
        if rejected:
            raise ApiError("invalid_provider", rejected, 400)
        return _resolved(row)

    if cfg_id:
        cfg = await session.get(ProviderConfig, cfg_id)
        if cfg is None or not cfg.enabled:
            raise ApiError("not_found", f"供应商配置 {cfg_id} 不存在或已停用", 404)
        return _checked(cfg)
    # 未指定：取默认配置
    cfg = await session.scalars(
        select(ProviderConfig)
        .where(ProviderConfig.is_default.is_(True), ProviderConfig.enabled.is_(True))
        .limit(1)
    )
    first = cfg.first()
    if first is None:
        return None
    return _checked(first)


class ResolvedProvider(NamedTuple):
    """DB 供应商配置解析结果（含该配置自己的默认模型名）。"""

    kind: str
    api_key: str
    base_url: str | None
    default_model: str | None
    name: str


def _resolved(cfg: ProviderConfig) -> ResolvedProvider:
    return ResolvedProvider(
        kind=cfg.kind,
        api_key=crypto.decrypt(cfg.api_key_enc or ""),
        base_url=cfg.base_url,
        default_model=cfg.default_model,
        name=cfg.name,
    )


async def resolve_model(
    session: AsyncSession | None,
    *,
    provider_config_id: str | None,
    provider: str | None,
    name: str | None,
    settings: Any,
) -> tuple[Any, str]:
    """解析 (provider 实例, 模型名)；rewrite 与 batch 共用同一条优先级链。

    优先级（docs §6.4 扩展）：请求指定的 DB 配置 > DB 默认配置 > .env。
    DB 不可用时静默回落 .env——存储故障不该让改写整体不可用。

    模型名的优先级：请求 `model.name` > 该供应商配置的 `default_model` >
    `DEAIIFY_DEFAULT_MODEL`。第二级不可省——用户在「模型设置」里填了默认模型，
    却没在每次请求里手动指定时，否则会报"未指定模型"（真机实测踩过）。

    注意 provider 的构造在 asyncio.to_thread 里做：三个 SDK 首次 import 各需
    秒级（anthropic ~9s），直接在事件循环里构造会卡住整个 worker（见 §13 R8）。
    """
    import asyncio

    from deaiify.providers import registry
    from deaiify.providers.registry import get_provider

    if session is not None:
        try:
            resolved = await resolve_for_engine(session, provider_config_id)
        except ApiError:
            raise
        except Exception:  # noqa: BLE001 - DB 故障回落 .env，不阻塞改写
            resolved = None
        if resolved is not None:
            built = await asyncio.to_thread(
                registry.build_from_config, resolved.kind, resolved.api_key, resolved.base_url
            )
            model = name or resolved.default_model or settings.default_model
            if not model:
                raise ApiError(
                    "model_unavailable",
                    f"未指定模型：供应商「{resolved.name}」没有默认模型，"
                    "请在请求 model.name 或模型设置里补上",
                )
            return built, model

    # 回落到 .env 配置（传统路径）
    prov = await asyncio.to_thread(get_provider, provider)
    model = name or settings.default_model
    if not model:
        raise ApiError(
            "model_unavailable",
            "未指定模型：在请求 model.name 或环境变量 DEAIIFY_DEFAULT_MODEL 中设置",
        )
    return prov, model


async def test_connection(
    kind: str, base_url: str | None, api_key: str | None, timeout: float = 8.0
) -> dict[str, Any]:
    """实测连通性：列模型（不消耗 token）。返回 {ok, models, error}。"""
    rejected = validate_endpoint(base_url, kind)
    if rejected:
        return {"ok": False, "models": [], "error": rejected}
    base = (base_url or "").rstrip("/")
    if kind == "ollama":
        url = f"{base or 'http://127.0.0.1:11434'}/api/tags"
        try:
            async with httpx.AsyncClient(
                timeout=timeout, trust_env=False, follow_redirects=False
            ) as client:
                resp = await client.get(url)
                resp.raise_for_status()
                data = resp.json()
            return {
                "ok": True,
                "models": [m.get("name", "") for m in data.get("models", [])],
                "error": None,
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "models": [], "error": f"{type(exc).__name__}: {exc}"}

    if kind == "anthropic":
        norm_base = normalize_anthropic_base_url(base) or "https://api.anthropic.com"
        url = f"{norm_base}/v1/models"
        headers = {"x-api-key": api_key or "", "anthropic-version": "2023-06-01"}
        try:
            async with httpx.AsyncClient(
                timeout=timeout, trust_env=False, follow_redirects=False
            ) as client:
                resp = await client.get(url, headers=headers)
                resp.raise_for_status()
                data = resp.json()
            return {
                "ok": True,
                "models": [m.get("id", "") for m in data.get("data", [])],
                "error": None,
            }
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "models": [], "error": f"{type(exc).__name__}: {exc}"}

    # openai 兼容：GET /models
    url = f"{base or 'https://api.openai.com/v1'}/models"
    headers = {"Authorization": f"Bearer {api_key or ''}"}
    try:
        async with httpx.AsyncClient(
            timeout=timeout, trust_env=False, follow_redirects=False
        ) as client:
            resp = await client.get(url, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        return {
            "ok": True,
            "models": [m.get("id", "") for m in data.get("data", [])],
            "error": None,
        }
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "models": [], "error": f"{type(exc).__name__}: {exc}"}
