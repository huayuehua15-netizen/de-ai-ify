"""API 请求/响应契约（OpenAPI 自动生成，见 docs/DEVELOPMENT.md §7）。"""

from typing import Literal

from pydantic import BaseModel, Field


class AnalyzeRequest(BaseModel):
    text: str = Field(min_length=1, description="待评分文本")
    lang: Literal["auto", "zh", "en"] = "auto"
    lexicon_ids: list[str] = Field(
        default_factory=list,
        max_length=20,
        description="启用的自定义词库 id（M4；DB 不可达时自动忽略并用内置词库）",
    )
    store: bool = Field(
        default=False,
        description="是否保存原文（隐私默认 never；仅影响历史，见 docs §8.2）",
    )


class ModelChoice(BaseModel):
    provider: Literal["openai", "anthropic", "ollama"] | None = None
    name: str | None = Field(default=None, description="模型名；留空用 DEAIIFY_DEFAULT_MODEL")
    provider_config_id: str | None = Field(
        default=None,
        description="UI 中配置的供应商 id（/providers）；优先于 .env 配置",
    )


class RewriteRequest(BaseModel):
    text: str = Field(min_length=1)
    styles: list[str] = Field(default_factory=lambda: ["natural"], min_length=1, max_length=6)
    model: ModelChoice = Field(default_factory=ModelChoice)
    gate: bool = Field(default=True, description="质量闸门（docs §6.3）")
    lexicon_ids: list[str] = Field(
        default_factory=list,
        max_length=20,
        description="启用的自定义词库 id（M4；DB 不可达时自动忽略并用内置词库）",
    )
    store: bool = Field(
        default=False,
        description="本次是否保存原文到历史（仅 DEAIIFY_STORE=optin 时生效，docs §8.2）",
    )


class RewriteVersionOut(BaseModel):
    style: str
    text: str
    score_before: int
    score_after: int
    delta: int
    gate: Literal["pass", "weak", "fail", "off"]
    model: str
    usage: dict[str, int] | None = None
    attempts: int = 1
    gate_reason: str | None = None


class RewriteResponse(BaseModel):
    versions: list[RewriteVersionOut]
    engine_version: str


class ModelOut(BaseModel):
    id: str
    provider: str
    owned_by: str | None = None


class ProviderOut(BaseModel):
    provider: str
    available: bool
    reason: str | None = None
    models: list[ModelOut] = []


class StyleOut(BaseModel):
    id: str
    name: str
    description: str
    builtin: bool = True
    prompt: str | None = Field(
        default=None,
        description="自定义风格的 prompt 片段；内置风格不返回（代码内定义）",
    )


# —— 批量任务（docs §6.5、§7.1）——


class BatchItemIn(BaseModel):
    """一条待改写文本；title 只用于前端展示，不参与改写。"""

    text: str = Field(
        min_length=1, description="待改写文本（单条仍受 DEAIIFY_MAX_TEXT_CHARS 限制）"
    )
    title: str | None = Field(default=None, max_length=120, description="展示名，如文件名")


class BatchRequest(BaseModel):
    items: list[BatchItemIn] = Field(
        min_length=1,
        max_length=50,
        description="批量条目上限 50（docs §6.5）；并发由 DEAIIFY_BATCH_CONCURRENCY 控制",
    )
    styles: list[str] = Field(default_factory=lambda: ["natural"], min_length=1, max_length=1)
    model: ModelChoice = Field(default_factory=ModelChoice)
    gate: bool = Field(default=True, description="质量闸门（docs §6.3）")
    lexicon_ids: list[str] = Field(
        default_factory=list,
        max_length=20,
        description="启用的自定义词库 id（M4；DB 不可达时自动忽略并用内置词库）",
    )


class BatchItemOut(BaseModel):
    index: int
    title: str | None = None
    status: Literal["pending", "running", "ok", "failed"]
    text: str | None = Field(default=None, description="改写结果；仅成功且正文仍在进程内时返回")
    score_before: int | None = None
    score_after: int | None = None
    delta: int | None = None
    gate: Literal["pass", "weak", "fail", "off"] | None = None
    gate_reason: str | None = None
    attempts: int = 0
    error: str | None = None


class BatchJobOut(BaseModel):
    job_id: str
    status: Literal["queued", "running", "done", "failed"]
    total: int
    done: int = Field(description="成功条数")
    failed: int
    pending: int = Field(description="尚未出结果（排队 + 运行中）")
    progress: float = Field(description="完成比例 0–1，按已出结果的条数算")
    style: str
    model: str
    error: str | None = None
    created_at: str | None = None
    updated_at: str | None = None
    items: list[BatchItemOut] = []
