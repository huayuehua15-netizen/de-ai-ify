"""Ollama 原生 /api/chat 适配（可选 provider，非开发必需）。"""

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx

from deaiify.config import Settings
from deaiify.providers.base import (
    BaseProvider,
    ModelInfo,
    ModelRequest,
    ProviderError,
    Usage,
)


class OllamaProvider(BaseProvider):
    name = "ollama"

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._base = settings.ollama_base_url.rstrip("/")

    def configured(self) -> bool:
        # 本地服务默认地址即视为"已配置"，可达性由调用时探测
        return bool(self._settings.ollama_base_url)

    def _wrap(self, exc: Exception) -> ProviderError:
        if isinstance(exc, httpx.TimeoutException):
            return ProviderError("provider_timeout", "本地 Ollama 超时（CPU 推理较慢属正常）")
        if isinstance(exc, httpx.ConnectError):
            return ProviderError("model_unavailable", "Ollama 服务未启动（ollama serve）")
        if isinstance(exc, httpx.HTTPStatusError):
            code = exc.response.status_code
            if code == 429:
                return ProviderError(
                    "rate_limited", "上游模型限流，请稍后重试", upstream_status=code
                )
            return ProviderError("provider_error", f"Ollama 返回 {code}", upstream_status=code)
        return ProviderError("provider_error", f"Ollama 调用失败：{type(exc).__name__}")

    def _payload(self, req: ModelRequest, *, stream: bool) -> dict[str, Any]:
        return {
            "model": req.model,
            "messages": req.messages,
            "stream": stream,
            "options": {"temperature": req.temperature},
        }

    def _client(self, timeout: float) -> httpx.AsyncClient:
        """本地服务客户端，两项关键设置：

        - trust_env=False：否则系统代理（注册表 WinINET 配置，如
          http://127.0.0.1:7897）会把 127.0.0.1 的请求也路由进代理，
          表现为莫名 502；
        - connect 独立收紧到 1s：本地拒连应是毫秒级，慢即不可达（httpx
          对 IPv4/IPv6 各试一次，connect 预算会被乘 2），不该占满整体
          超时预算（影响 /models 冷启动探测）。
        """
        return httpx.AsyncClient(timeout=httpx.Timeout(timeout, connect=1.0), trust_env=False)

    async def _complete(self, req: ModelRequest) -> tuple[str, Usage]:
        timeout = req.timeout or self._settings.rewrite_timeout_s
        try:
            async with self._client(timeout) as client:
                resp = await client.post(
                    f"{self._base}/api/chat", json=self._payload(req, stream=False)
                )
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:  # noqa: BLE001
            raise self._wrap(exc) from exc
        text = data.get("message", {}).get("content", "")
        usage = Usage(
            prompt_tokens=data.get("prompt_eval_count"),
            completion_tokens=data.get("eval_count"),
        )
        return text, usage

    async def stream(self, req: ModelRequest) -> AsyncIterator[str]:
        timeout = req.timeout or self._settings.rewrite_timeout_s
        try:
            async with self._client(timeout) as client:
                async with client.stream(
                    "POST", f"{self._base}/api/chat", json=self._payload(req, stream=True)
                ) as resp:
                    resp.raise_for_status()
                    async for line in resp.aiter_lines():
                        if not line.strip():
                            continue
                        try:
                            data = json.loads(line)
                        except ValueError:
                            continue
                        chunk = data.get("message", {}).get("content", "")
                        if chunk:
                            yield chunk
        except Exception as exc:  # noqa: BLE001
            raise self._wrap(exc) from exc

    async def list_models(self) -> list[ModelInfo]:
        try:
            async with self._client(5) as client:
                resp = await client.get(f"{self._base}/api/tags")
                resp.raise_for_status()
                data = resp.json()
        except Exception as exc:  # noqa: BLE001
            raise self._wrap(exc) from exc
        return [ModelInfo(id=m.get("name", ""), provider=self.name) for m in data.get("models", [])]
