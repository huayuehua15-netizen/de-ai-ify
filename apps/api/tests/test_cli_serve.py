"""`deaiify serve` 的参数测试（不真的长跑）：只验证 env 落位与缓存顺序。"""

import pytest
from typer.testing import CliRunner

from deaiify.cli import app
from deaiify.config import get_settings

runner = CliRunner()


@pytest.fixture()
def fake_uvicorn(monkeypatch: pytest.MonkeyPatch) -> dict:
    """拦掉 uvicorn.run，记录被调用的参数，并保留 call-time 的 api_docs。"""
    import uvicorn

    captured: dict = {}

    def _run(target: str, **kwargs: object) -> None:
        captured["target"] = target
        captured.update(kwargs)
        captured["api_docs"] = get_settings().api_docs

    monkeypatch.setattr(uvicorn, "run", _run)
    monkeypatch.delenv("DEAIIFY_API_DOCS", raising=False)
    get_settings.cache_clear()
    yield captured
    get_settings.cache_clear()


def test_serve_passes_host_and_port(fake_uvicorn: dict) -> None:
    result = runner.invoke(app, ["serve", "--host", "0.0.0.0", "--port", "9100"])
    assert result.exit_code == 0, result.output
    assert fake_uvicorn["target"] == "deaiify.main:app"
    assert fake_uvicorn["host"] == "0.0.0.0"
    assert fake_uvicorn["port"] == 9100
    assert fake_uvicorn["reload"] is False


def test_serve_api_docs_off_by_default(fake_uvicorn: dict) -> None:
    assert runner.invoke(app, ["serve"]).exit_code == 0
    assert fake_uvicorn["api_docs"] is False


def test_serve_api_docs_flag_wins_over_cached_settings(fake_uvicorn: dict) -> None:
    """--api-docs 必须先落 env 再读 settings，否则 lru_cache 会把它吃掉。"""
    assert runner.invoke(app, ["serve", "--api-docs"]).exit_code == 0
    assert fake_uvicorn["api_docs"] is True


def test_serve_no_api_docs_flag(fake_uvicorn: dict, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEAIIFY_API_DOCS", "1")
    get_settings.cache_clear()
    assert runner.invoke(app, ["serve", "--no-api-docs"]).exit_code == 0
    # --no-api-docs 只是"不主动打开"，环境变量优先级更高（docs 配置优先级约定）
    assert fake_uvicorn["api_docs"] is True
