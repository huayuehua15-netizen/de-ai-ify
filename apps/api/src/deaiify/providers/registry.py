"""Provider 注册表：按配置解析实例（openai 同时覆盖所有兼容端点）。

SDK（openai/anthropic）在首次解析时才导入——它们的 import 各需约 1 秒，
延迟加载让 CLI/测试的冷启动不吃这笔开销。
"""

from collections import OrderedDict

from deaiify.config import get_settings
from deaiify.providers.base import BaseProvider, ModelProvider, ProviderError

# (provider 名, 配置签名) → 实例缓存，避免每次请求重建 HTTP 客户端
_INSTANCES: dict[tuple[str, str, str], BaseProvider] = {}


def _signature(provider: str, settings) -> tuple[str, str, str]:
    if provider == "openai":
        return ("openai", settings.openai_api_key or "", settings.openai_base_url or "")
    if provider == "anthropic":
        return ("anthropic", settings.anthropic_api_key or "", "")
    return ("ollama", "", settings.ollama_base_url)


def get_provider(name: str | None = None) -> ModelProvider:
    """解析 provider；未配置凭据 → 503 model_unavailable（docs §7.4）。"""
    settings = get_settings()
    provider = (name or settings.default_provider).lower()
    if provider not in {"openai", "anthropic", "ollama"}:
        raise ProviderError(
            "model_unavailable", f"未知 provider：{name}（可选 openai/anthropic/ollama）"
        )

    sig = _signature(provider, settings)
    instance = _INSTANCES.get(sig)
    if instance is None:
        if provider == "openai":
            from deaiify.providers.openai_provider import OpenAIProvider

            instance = OpenAIProvider(settings)
        elif provider == "anthropic":
            from deaiify.providers.anthropic_provider import AnthropicProvider

            instance = AnthropicProvider(settings)
        else:
            from deaiify.providers.ollama_provider import OllamaProvider

            instance = OllamaProvider(settings)
        # 配置变化（如测试换 key）只淘汰同 provider 的旧签名实例——
        # 全表 clear 会抹掉其他 provider 已注入/已缓存的实例（启动预热线程
        # 与请求并发时造成过 mock 被清、请求打到真实上游的竞态）
        for key in [k for k in _INSTANCES if k[0] == provider and k != sig]:
            _INSTANCES.pop(key, None)
        _INSTANCES[sig] = instance

    if not instance.configured():
        raise ProviderError(
            "model_unavailable",
            f"provider {provider} 未配置凭据（见 .env.example 对应变量）",
        )
    return instance


def known_providers() -> list[str]:
    return ["openai", "anthropic", "ollama"]


_DB_INSTANCES: OrderedDict[tuple[str, str, str], BaseProvider] = OrderedDict()
_MAX_DB_INSTANCES = 32


def _schedule_close(instance: BaseProvider) -> None:
    """尽力关闭被淘汰实例持有的底层 HTTP 客户端，避免连接池/FD 泄漏。

    OpenAI / Anthropic 的底层 `AsyncClient.close()` 是协程；本函数可能在事件循环内
    也可能在线程池无运行中循环时被调用，两种情况分别调度或同步跑完。
    """
    import asyncio

    client = getattr(instance, "_client", None)
    close = getattr(client, "close", None) if client is not None else None
    if close is None or not asyncio.iscoroutinefunction(close):
        return

    async def _do_close() -> None:
        try:
            await close()
        except Exception:  # noqa: BLE001 - 淘汰关闭失败不影响主流程
            pass

    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        try:
            asyncio.run(_do_close())
        except Exception:  # noqa: BLE001
            pass
    else:
        loop.create_task(_do_close())


def build_from_config(kind: str, api_key: str | None, base_url: str | None, settings=None):
    """按 DB 供应商配置构造实例（UI 添加的供应商走这条路径）。

    按 (kind, api_key, base_url) 做有界 LRU 缓存：UI 配置改动会换签名自动失效，
    而同一配置反复请求可复用底层 HTTP 连接池，避免每请求新建 client 造成 FD 泄漏。
    """
    settings = settings or get_settings()
    key = (kind, api_key or "", base_url or "")
    cached = _DB_INSTANCES.get(key)
    if cached is not None:
        _DB_INSTANCES.move_to_end(key)
        return cached
    # 用 Settings 的副本承载 DB 值：适配器签名统一，内部逻辑无需改动
    overridden = settings.model_copy(
        update={
            "openai_api_key": api_key if kind == "openai" else settings.openai_api_key,
            "openai_base_url": base_url if kind == "openai" else settings.openai_base_url,
            "anthropic_api_key": api_key if kind == "anthropic" else settings.anthropic_api_key,
            "anthropic_base_url": base_url if kind == "anthropic" else settings.anthropic_base_url,
            "ollama_base_url": (base_url or settings.ollama_base_url)
            if kind == "ollama"
            else settings.ollama_base_url,
        }
    )
    if kind == "openai":
        from deaiify.providers.openai_provider import OpenAIProvider

        instance = OpenAIProvider(overridden)
    elif kind == "anthropic":
        from deaiify.providers.anthropic_provider import AnthropicProvider

        instance = AnthropicProvider(overridden)
    else:
        from deaiify.providers.ollama_provider import OllamaProvider

        instance = OllamaProvider(overridden)
    _DB_INSTANCES[key] = instance
    while len(_DB_INSTANCES) > _MAX_DB_INSTANCES:
        _, evicted = _DB_INSTANCES.popitem(last=False)
        _schedule_close(evicted)
    return instance


def install_instance(provider: ModelProvider) -> None:
    """测试注入口：把预构造的 provider 实例挂进注册表（含 MockTransport 客户端）。"""
    settings = get_settings()
    name = getattr(provider, "name", "")
    _INSTANCES[_signature(name, settings)] = provider  # type: ignore[arg-type]
