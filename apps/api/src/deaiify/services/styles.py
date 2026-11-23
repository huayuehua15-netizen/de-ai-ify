"""改写风格：5 个内置预设（只读）+ 用户自定义风格（DB，docs §6.1）。

内置风格留在代码里，升级即可生效，也避免用户误删；自定义风格只存一段
注入 system prompt 的 `style_prompt`，与内置风格同构，因此改写管线不需要
区分两者的来源。

DB 不可用时降级为「只有内置风格」：`/styles` 与纯内置风格的改写仍可用。
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from deaiify.api.errors import ApiError
from deaiify.db.models import RewriteStyle


@dataclass(frozen=True)
class Style:
    id: str
    name: str
    description: str
    style_prompt: str
    builtin: bool = True


STYLES: dict[str, Style] = {
    s.id: s
    for s in [
        Style(
            id="natural",
            name="自然口语",
            description="去 AI 味、像有经验的朋友在写（默认）",
            style_prompt=(
                "像一个有经验的人在分享：长短句交替、允许自然的语气词（其实、话说回来、说白了），"
                "删掉一切客套与总结腔，多给具体做法和真实判断，读起来轻松但不油滑"
            ),
        ),
        Style(
            id="concise",
            name="简洁直接",
            description="砍掉 20–40% 字数，一句一个信息",
            style_prompt=(
                "极简：删除修饰语与重复表达，一句只说一件事，"
                "禁用名词化绕弯（把“进行了分析”写成“分析了”），结论先行"
            ),
        ),
        Style(
            id="academic",
            name="学术克制",
            description="保留专业性，去掉空话与排比",
            style_prompt=(
                "学术而克制：保留术语、限定语与引用位，判断有据、留有余地；"
                "删除排比、拔高与空泛形容词，不用“众所周知/毋庸置疑”这类断言套话"
            ),
        ),
        Style(
            id="business",
            name="商务简报",
            description="结论先行，量化表达优先",
            style_prompt=(
                "商务简报：每段首句直接给结论，再给依据；用数字和可执行项说话，"
                "删掉背景铺垫与升华号召，语气专业、可直接转发给同事"
            ),
        ),
        Style(
            id="social",
            name="社交媒体",
            description="短平快，钩子开头",
            style_prompt=(
                "社交媒体：开头一句抓人的钩子，句子尽量短，口语化、有观点、有细节，"
                "删掉所有书面客套，结尾可以抛问题引发互动"
            ),
        ),
    ]
}

DEFAULT_STYLE = "natural"

# 与 API 层 Pydantic 限制保持一致（服务层也校验，方便脚本直接调用）
NAME_MAX = 40
DESC_MAX = 200
PROMPT_MAX = 1000


def get_style(style_id: str) -> Style | None:
    """只查内置风格（同步、无 DB）；自定义风格走 `resolve_style`。"""
    return STYLES.get(style_id)


def _from_row(row: RewriteStyle) -> Style:
    return Style(
        id=row.id,
        name=row.name,
        description=row.description or "",
        style_prompt=row.style_prompt,
        builtin=False,
    )


async def list_styles(session: AsyncSession | None) -> list[Style]:
    """内置在前、自定义在后（按创建时间）。DB 故障时只返回内置。"""
    styles = list(STYLES.values())
    if session is None:
        return styles
    try:
        rows = await session.scalars(select(RewriteStyle).order_by(RewriteStyle.created_at))
        styles.extend(_from_row(r) for r in rows)
    except Exception:  # noqa: BLE001 - 目录降级：内置风格永远可用
        pass
    return styles


async def resolve_style(session: AsyncSession | None, style_id: str) -> Style | None:
    """按 id 解析风格：先内置，再自定义。DB 故障时自定义风格视为不存在。"""
    builtin = STYLES.get(style_id)
    if builtin is not None:
        return builtin
    if session is None:
        return None
    try:
        row = await session.get(RewriteStyle, style_id)
    except Exception:  # noqa: BLE001 - 同上，降级到内置
        return None
    return _from_row(row) if row is not None else None


def _clean(name: str, prompt: str, description: str | None) -> tuple[str, str, str | None]:
    name = name.strip()
    prompt = prompt.strip()
    description = (description or "").strip() or None
    if not name:
        raise ApiError("invalid_style", "风格名称不能为空", 400)
    if len(name) > NAME_MAX:
        raise ApiError("invalid_style", f"风格名称最多 {NAME_MAX} 字", 400)
    if not prompt:
        raise ApiError("invalid_style", "风格指令不能为空", 400)
    if len(prompt) > PROMPT_MAX:
        raise ApiError("invalid_style", f"风格指令最多 {PROMPT_MAX} 字", 400)
    if description and len(description) > DESC_MAX:
        raise ApiError("invalid_style", f"风格描述最多 {DESC_MAX} 字", 400)
    return name, prompt, description


def _ensure_custom(style_id: str) -> None:
    if style_id in STYLES:
        raise ApiError("builtin_style", f"内置风格 {style_id} 只读，不能修改或删除", 400)


async def _get_custom(session: AsyncSession, style_id: str) -> RewriteStyle:
    _ensure_custom(style_id)
    row = await session.get(RewriteStyle, style_id)
    if row is None:
        raise ApiError("not_found", f"风格 {style_id} 不存在", 404)
    return row


async def create_custom_style(
    session: AsyncSession,
    *,
    name: str,
    description: str | None,
    style_prompt: str,
) -> Style:
    name, prompt, description = _clean(name, style_prompt, description)
    row = RewriteStyle(
        id=uuid.uuid4().hex,
        name=name,
        description=description,
        style_prompt=prompt,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _from_row(row)


async def update_custom_style(
    session: AsyncSession,
    style_id: str,
    patch: dict[str, str | None],
) -> Style:
    """部分更新；name/prompt 不接受空值，description 传空字符串即清空。"""
    row = await _get_custom(session, style_id)
    name = patch["name"] if "name" in patch else row.name
    prompt = patch["style_prompt"] if "style_prompt" in patch else row.style_prompt
    description = patch["description"] if "description" in patch else row.description
    name, prompt, description = _clean(name or "", prompt or "", description)
    row.name = name
    row.style_prompt = prompt
    row.description = description
    await session.commit()
    await session.refresh(row)
    return _from_row(row)


async def delete_custom_style(session: AsyncSession, style_id: str) -> None:
    row = await _get_custom(session, style_id)
    await session.delete(row)
    await session.commit()
