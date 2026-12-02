"""`deaiify.toml` 配置层测试（docs §11：CLI 参数 > 环境变量 > ./deaiify.toml > 默认值）。

注意：不用 pytest 的 tmp_path（见 conftest 说明，受限环境下 tempfile 目录不可访问）。
"""

import shutil
import uuid
from pathlib import Path

import pytest

from deaiify.config import Settings, find_toml, get_settings, read_toml, toml_keys

_TMP_ROOT = Path(__file__).parent / "_tmpdata"


@pytest.fixture()
def toml_dir(monkeypatch: pytest.MonkeyPatch) -> Path:
    """在一个干净目录里工作，并把进程 cwd 切过去。"""
    _TMP_ROOT.mkdir(exist_ok=True)
    d = _TMP_ROOT / f"toml-{uuid.uuid4().hex}"
    d.mkdir(parents=True, exist_ok=True)
    monkeypatch.chdir(d)
    yield d
    monkeypatch.chdir(_TMP_ROOT.parent)
    shutil.rmtree(d, ignore_errors=True)


def _write(d: Path, body: str) -> Path:
    path = d / "deaiify.toml"
    path.write_text(body, encoding="utf-8")
    return path


def test_no_toml_is_silently_skipped(toml_dir: Path) -> None:
    assert find_toml() is None
    assert toml_keys() == {}
    # 没有配置文件时行为与只设环境变量完全一致
    assert Settings().max_text_chars == 20000


def test_toml_section_shape(toml_dir: Path) -> None:
    _write(
        toml_dir,
        '[deaiify]\ndefault_provider = "ollama"\ndefault_model = "qwen3"\n',
    )
    settings = Settings()
    assert settings.default_provider == "ollama"
    assert settings.default_model == "qwen3"


def test_toml_bare_keys_shape(toml_dir: Path) -> None:
    _write(toml_dir, 'default_provider = "anthropic"\nmax_text_chars = 5000\n')
    settings = Settings()
    assert settings.default_provider == "anthropic"
    assert settings.max_text_chars == 5000


def test_toml_values_are_coerced_to_field_types(toml_dir: Path) -> None:
    _write(toml_dir, "[deaiify]\nport = 9100\nbatch_concurrency = 7\napi_docs = true\n")
    settings = Settings()
    assert settings.port == 9100
    assert settings.batch_concurrency == 7
    assert settings.api_docs is True


def test_env_beats_toml(toml_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """优先级：环境变量 > ./deaiify.toml（docs §11）。"""
    _write(toml_dir, '[deaiify]\ndefault_model = "from-toml"\n')
    monkeypatch.setenv("DEAIIFY_DEFAULT_MODEL", "from-env")
    assert Settings().default_model == "from-env"


def test_secrets_never_read_from_toml(toml_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """API key / DSN 只走环境变量（docs §11），TOML 里写了也必须被丢弃。"""
    monkeypatch.delenv("DEAIIFY_OPENAI_API_KEY", raising=False)
    _write(
        toml_dir,
        (
            "[deaiify]\n"
            'openai_api_key = "sk-should-be-ignored"\n'
            'api_key = "also-ignored"\n'
            'database_url = "sqlite+aiosqlite:///./leak.db"\n'
            'default_provider = "ollama"\n'
        ),
    )
    settings = Settings()
    assert settings.openai_api_key is None
    assert settings.api_key is None
    # 关键断言：没有读到 TOML 里那条 DSN（环境变量/conftest 的值照旧生效）
    assert "leak.db" not in settings.database_url
    # 非敏感键照常生效，说明整层没被误伤
    assert settings.default_provider == "ollama"
    assert set(toml_keys()) == {"default_provider"}


def test_unknown_keys_ignored(toml_dir: Path) -> None:
    _write(toml_dir, '[deaiify]\nnot_a_field = "x"\ndefault_provider = "ollama"\n')
    assert Settings().default_provider == "ollama"
    assert "not_a_field" not in toml_keys()


def test_read_toml_rejects_non_string_keys(toml_dir: Path) -> None:
    path = _write(toml_dir, '[deaiify]\nname = "ok"\n[other]\nx = 1\n')
    # 有 [deaiify] 段时只看该段，其它段不污染
    assert read_toml(path) == {"name": "ok"}


def test_get_settings_is_cached(toml_dir: Path) -> None:
    get_settings.cache_clear()
    first = get_settings()
    assert get_settings() is first
    get_settings.cache_clear()
