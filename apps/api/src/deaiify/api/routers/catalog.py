"""模型与风格目录：
- GET /models：三 provider 并行可达性探测（短 TTL 进程内缓存）；
- GET /styles：内置 5 种 + 用户自定义风格；
- POST/PATCH/DELETE /styles[/{id}]：自定义风格 CRUD（内置只读）。

三 provider 并行探测（串行时最慢端点会叠加，实测 8.5s 拖垮首屏代理），
并带短 TTL 进程内缓存：同一浏览器会话反复拉目录时不再重复打上游。
"""

import asyncio
import time

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from deaiify.api.errors import ApiError
from deaiify.api.schemas import ModelOut, ProviderOut, StyleOut
from deaiify.db.session import get_session
from deaiify.providers.base import ProviderError
from deaiify.providers.registry import get_provider, known_providers
from deaiify.services import styles as style_svc
from deaiify.services.styles import DESC_MAX, NAME_MAX, PROMPT_MAX, Style

router = APIRouter()

_PROBE_TIMEOUT_S = 4.0  # 单 provider 探测上限（list_models 内部 5s/2s connect）
_CACHE_TTL_S = 30.0
_cache: tuple[float, list[ProviderOut]] | None = None


class StyleCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=NAME_MAX)
    description: str | None = Field(default=None, max_length=DESC_MAX)
    prompt: str = Field(
        min_length=1,
        max_length=PROMPT_MAX,
        description="注入改写 system prompt 的风格指令，如「每段不超过三句，结论先行」",
    )


class StylePatchIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=NAME_MAX)
    description: str | None = Field(default=None, max_length=DESC_MAX)
    prompt: str | None = Field(default=None, min_length=1, max_length=PROMPT_MAX)


def _style_out(style: Style) -> StyleOut:
    return StyleOut(
        id=style.id,
        name=style.name,
        description=style.description,
        builtin=style.builtin,
        prompt=None if style.builtin else style.style_prompt,
    )


async def _probe(name: str) -> ProviderOut:
    try:
        # get_provider 首次会同步 import openai/anthropic SDK（各需秒级），
        # 必须放线程池，否则阻塞事件循环、拖断同批次的 health/styles 请求
        provider = await asyncio.to_thread(get_provider, name)
        infos = await asyncio.wait_for(provider.list_models(), timeout=_PROBE_TIMEOUT_S)
        return ProviderOut(
            provider=name,
            available=True,
            models=[ModelOut(id=m.id, provider=name, owned_by=m.owned_by) for m in infos],
        )
    except ProviderError as exc:
        return ProviderOut(provider=name, available=False, reason=exc.message)
    except TimeoutError:
        return ProviderOut(provider=name, available=False, reason="探测超时")
    except Exception as exc:  # noqa: BLE001 - 探测失败不阻塞列表
        return ProviderOut(provider=name, available=False, reason=f"{type(exc).__name__}")


@router.get("/models", response_model=list[ProviderOut], summary="可用模型（含健康状态）")
async def models_endpoint() -> list[ProviderOut]:
    global _cache
    if _cache is not None and time.monotonic() - _cache[0] < _CACHE_TTL_S:
        return _cache[1]
    out = list(await asyncio.gather(*(_probe(name) for name in known_providers())))
    _cache = (time.monotonic(), out)
    return out


@router.get("/styles", response_model=list[StyleOut], summary="风格列表（内置 + 自定义）")
async def styles_endpoint(
    session: AsyncSession = Depends(get_session),
) -> list[StyleOut]:
    return [_style_out(s) for s in await style_svc.list_styles(session)]


@router.post("/styles", response_model=StyleOut, status_code=201, summary="创建自定义风格")
async def create_style(
    body: StyleCreateIn, session: AsyncSession = Depends(get_session)
) -> StyleOut:
    style = await style_svc.create_custom_style(
        session,
        name=body.name,
        description=body.description,
        style_prompt=body.prompt,
    )
    return _style_out(style)


@router.patch("/styles/{style_id}", response_model=StyleOut, summary="修改自定义风格")
async def update_style(
    style_id: str,
    body: StylePatchIn,
    session: AsyncSession = Depends(get_session),
) -> StyleOut:
    # exclude_unset：显式传 "description": null 表示**清空**描述。
    # 旧写法按"非 None 才收"过滤，导致前端把描述删空后保存时静默无效（旧描述还在）。
    patch: dict[str, str | None] = {}
    for field, column in (
        ("name", "name"),
        ("description", "description"),
        ("prompt", "style_prompt"),
    ):
        if field in body.model_fields_set:
            value = getattr(body, field)
            # name / prompt 是 NOT NULL 列，传 null 视为没传；description 允许 null。
            if value is None and column != "description":
                continue
            patch[column] = value
    if not patch:
        raise ApiError("invalid_request", "没有可更新的字段", 400)
    return _style_out(await style_svc.update_custom_style(session, style_id, patch))


@router.delete("/styles/{style_id}", status_code=204, summary="删除自定义风格")
async def delete_style(style_id: str, session: AsyncSession = Depends(get_session)) -> None:
    await style_svc.delete_custom_style(session, style_id)
