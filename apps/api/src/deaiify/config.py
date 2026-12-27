"""运行配置：环境变量前缀 DEAIIFY_，可选 `.env` 与 `./deaiify.toml`（说明见 .env.example）。

优先级（高 → 低，docs §11）：
    显式传参 > 环境变量 > `.env` > `./deaiify.toml` > 默认值

前两层走 pydantic-settings 的默认来源；`deaiify.toml` 作为**兜底**来源在
`settings_customise_sources` 里显式声明，路径取当前工作目录下的
`deaiify.toml`（不存在则整层跳过，行为与只设环境变量时完全一致）。
敏感项（API key / DSN）只走环境变量，不写配置文件——TOML 里即使写了也不读。
"""

import tomllib
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic_settings import BaseSettings, PydanticBaseSettingsSource, SettingsConfigDict

TOML_FILENAME = "deaiify.toml"

# 不落配置文件的敏感字段（docs §11：API key 只走环境变量）
_SECRET_FIELDS = frozenset(
    {"openai_api_key", "anthropic_api_key", "api_key", "database_url", "redis_url"}
)


def find_toml(cwd: Path | None = None) -> Path | None:
    """当前工作目录下的 deaiify.toml；没有则 None（不向上递归查找）。"""
    path = (cwd or Path.cwd()) / TOML_FILENAME
    return path if path.is_file() else None


def read_toml(path: Path) -> dict[str, Any]:
    """读 TOML 配置，支持两种形状：

        [deaiify]                    # 顶层带段名（推荐，不污染其它工具的键空间）
        default_provider = "ollama"

    或裸键直接写在根上：

        default_provider = "openai"
    """
    with path.open("rb") as fh:
        data = tomllib.load(fh)
    section = data.get("deaiify")
    if isinstance(section, dict):
        data = section
    return {k: v for k, v in data.items() if isinstance(k, str)}


class _TomlSource(PydanticBaseSettingsSource):
    """把 `./deaiify.toml` 当作最低优先级的配置文件来源。

    只回传合法字段名；`_SECRET_FIELDS` 里的键即使写进 TOML 也被丢弃，
    避免密钥落到随仓库分发的配置文件里。
    """

    def __init__(self, settings_cls: type[BaseSettings]) -> None:
        super().__init__(settings_cls)
        self._data: dict[str, Any] | None = None

    def _load(self) -> dict[str, Any]:
        if self._data is None:
            path = find_toml()
            raw: dict[str, Any] = read_toml(path) if path is not None else {}
            valid = set(self.settings_cls.model_fields)
            self._data = {k: v for k, v in raw.items() if k in valid and k not in _SECRET_FIELDS}
        return self._data

    def get_field_value(self, field: Any, field_name: str) -> tuple[Any, str, bool]:
        data = self._load()
        if field_name not in data:
            return None, field_name, False
        return data[field_name], field_name, True

    def __call__(self) -> dict[str, Any]:
        return self._load()


def toml_keys() -> dict[str, Any]:
    """当前 deaiify.toml 里被实际采纳的键（`doctor` 展示用，已剔除敏感字段）。"""
    return _TomlSource(Settings)()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="DEAIIFY_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # —— 运行 ——
    env: str = "dev"
    host: str = "127.0.0.1"
    port: int = 8000
    # OpenAPI 文档页（/docs、/redoc、/openapi.json）。默认关闭，
    # 免得生产实例把全部 schema 暴露给匿名访问者；开发用 `--api-docs` 或设 1。
    api_docs: bool = False

    # —— 存储（标准栈=Docker PG/Redis；lite=SQLite+进程内队列，见 §3.3）——
    database_url: str = "postgresql+asyncpg://deaiify:deaiify@127.0.0.1:5433/deaiify"
    redis_url: str = "redis://127.0.0.1:6380/0"

    # —— 鉴权与限流（api_key 留空 = 不鉴权，适合本地/内网）——
    api_key: str | None = None
    rate_limit_per_min: int = 60

    # —— 隐私（never = 默认不保存原文，见 §8.2）——
    store: str = "never"
    history_ttl_days: int | None = None  # optin 模式下历史保留天数；空 = 永久
    # 过期历史清理周期（秒）。启动时必清一次；<=0 表示只清一次、不跑周期任务。
    history_purge_interval_s: int = 3600

    # —— 模型（评分不需要模型；改写默认走维护者提供的 OpenAI 兼容端点）——
    openai_api_key: str | None = None
    openai_base_url: str | None = None
    anthropic_api_key: str | None = None
    anthropic_base_url: str | None = None
    ollama_base_url: str = "http://127.0.0.1:11434"
    default_provider: str = "openai"
    default_model: str = ""

    # —— 引擎 ——
    max_text_chars: int = 20000
    batch_concurrency: int = 3
    rewrite_timeout_s: int = 120
    # 维度权重文件（docs §5.4「权重可被高级用户覆盖」）。空 = 用包内置的
    # engine/weights.json；填路径则读用户的，改权重不必去改安装目录。
    weights_file: str | None = None

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """插入 TOML 层：优先级低于 .env，高于字段默认值。"""
        return (
            init_settings,
            env_settings,
            dotenv_settings,
            _TomlSource(settings_cls),
            file_secret_settings,
        )

    def toml_path(self) -> Path | None:
        """本次配置实际会读取的 deaiify.toml（`doctor` 排查用）。"""
        return find_toml()


@lru_cache
def get_settings() -> Settings:
    """进程内单例；测试可用 get_settings.cache_clear() 重置。"""
    return Settings()
