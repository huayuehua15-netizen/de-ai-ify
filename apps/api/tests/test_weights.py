"""权重文件覆盖与校验（docs §5.4「权重存放在 engine/weights.json，可被高级用户覆盖」）。

覆盖这件事原来只写在文档里：`analyze.py` 把 `Path(__file__).parent / "weights.json"`
写死了，装好之后想改权重只能去改 site-packages（升级即丢）。这里锁住新行为。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from deaiify.config import get_settings
from deaiify.engine.analyze import BUILTIN_WEIGHTS_PATH, load_weights, weights_path

BASE = {
    "cliche": 0.18,
    "uniformity": 0.15,
    "template": 0.14,
    "repetition": 0.13,
    "connectives": 0.12,
    "nominalization": 0.10,
    "vagueness": 0.10,
    "personal": 0.08,
}


@pytest.fixture
def custom_weights(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """把 DEAIIFY_WEIGHTS_FILE 指向一个临时文件，返回写入函数。"""
    target = tmp_path / "weights.json"
    monkeypatch.setenv("DEAIIFY_WEIGHTS_FILE", str(target))
    get_settings.cache_clear()

    def write(payload: object, *, raw: str | None = None) -> Path:
        target.write_text(raw if raw is not None else json.dumps(payload), encoding="utf-8")
        return target

    yield write
    get_settings.cache_clear()


def test_default_uses_builtin_file(monkeypatch: pytest.MonkeyPatch) -> None:
    """不给配置时读包内置文件，行为与改动前一致。"""
    monkeypatch.delenv("DEAIIFY_WEIGHTS_FILE", raising=False)
    get_settings.cache_clear()
    try:
        assert weights_path() == BUILTIN_WEIGHTS_PATH
        assert load_weights() == pytest.approx({k: v for k, v in BASE.items()}, abs=0.001)
    finally:
        get_settings.cache_clear()


def test_override_file_is_used(custom_weights) -> None:
    """配了 —— 就读用户的文件。"""
    # 只给两个维度也要能跑：其余维度权重为 0，归一化后仍是合法的权重表
    custom_weights({"cliche": 3, "template": 1})
    assert weights_path().name == "weights.json"
    assert load_weights() == pytest.approx({"cliche": 0.75, "template": 0.25})


def test_weights_are_normalized(custom_weights) -> None:
    """调参后不用手工配平——Σw 必须为 1。"""
    custom_weights({**BASE, "cliche": 9.0})
    total = sum(load_weights().values())
    assert total == pytest.approx(1.0)


def test_editing_file_takes_effect_without_restart(custom_weights) -> None:
    """按 mtime 缓存：改完文件重新 load 就能看到，不必重启进程。"""
    path = custom_weights({"cliche": 1, "template": 1})
    assert load_weights()["cliche"] == pytest.approx(0.5)

    custom_weights({"cliche": 3, "template": 1})
    path.touch()  # 确保 mtime 变化，模拟编辑器保存
    assert load_weights()["cliche"] == pytest.approx(0.75)


def test_missing_file_raises_value_error(custom_weights, tmp_path: Path) -> None:
    """路径写错要报错，不能悄悄回落到内置权重（那会让人以为改动生效了）。"""
    assert not (tmp_path / "weights.json").exists()
    with pytest.raises(ValueError, match="权重文件不存在"):
        load_weights()


def test_broken_json_raises_value_error(custom_weights) -> None:
    custom_weights(None, raw='{"cliche": 0.5,}')
    with pytest.raises(ValueError, match="不是合法 JSON"):
        load_weights()


def test_unknown_dimension_is_rejected(custom_weights) -> None:
    """维度名写错会被静默忽略成 0 权重，必须提前拦住。"""
    custom_weights({**BASE, "cliches": 0.5})
    with pytest.raises(ValueError, match="未知维度 'cliches'"):
        load_weights()


def test_negative_weight_is_rejected(custom_weights) -> None:
    custom_weights({**BASE, "cliche": -0.1})
    with pytest.raises(ValueError, match="不能为负"):
        load_weights()


def test_non_numeric_weight_is_rejected(custom_weights) -> None:
    custom_weights({**BASE, "cliche": "0.18"})
    with pytest.raises(ValueError, match="必须是数字"):
        load_weights()


def test_zero_sum_is_rejected(custom_weights) -> None:
    """全 0 的权重表会让每个维度乘 0，分数恒为 0——看着"很自然"，其实是坏的。"""
    custom_weights({dim: 0 for dim in BASE})
    with pytest.raises(ValueError, match="权重和必须为正"):
        load_weights()


def test_non_object_is_rejected(custom_weights) -> None:
    custom_weights([0.1, 0.2])
    with pytest.raises(ValueError, match="必须是「维度 id → 数字」"):
        load_weights()


def test_builtin_file_is_untouched_by_override(custom_weights) -> None:
    """覆盖不该改写内置文件——它是升级/回滚的基线。"""
    before = BUILTIN_WEIGHTS_PATH.read_text(encoding="utf-8")
    custom_weights({"cliche": 1})
    load_weights()
    assert BUILTIN_WEIGHTS_PATH.read_text(encoding="utf-8") == before


def test_utf8_bom_is_tolerated(custom_weights) -> None:
    """带 BOM 的文件必须能读。

    Windows 记事本与 PowerShell 的 `Set-Content -Encoding UTF8` 都会写 BOM，
    而 windows 正是本项目的主要平台；用 utf-8 硬读会把合法配置报成
    `Unexpected UTF-8 BOM`，用户根本猜不到是自己编辑器的锅。
    """
    custom_weights(None, raw='\ufeff{"cliche": 3, "template": 1}')
    assert load_weights() == pytest.approx({"cliche": 0.75, "template": 0.25})


def test_doctor_reports_builtin_source(monkeypatch: pytest.MonkeyPatch) -> None:
    """`doctor` 要能回答"到底在读哪个权重文件"——改完权重第一件事就是这个。"""
    from typer.testing import CliRunner

    from deaiify.cli import app

    monkeypatch.delenv("DEAIIFY_WEIGHTS_FILE", raising=False)
    get_settings.cache_clear()
    try:
        result = CliRunner().invoke(app, ["doctor"])
    finally:
        get_settings.cache_clear()
    assert result.exit_code == 0, result.output
    assert "weights=内置" in result.output
    assert "cliche=0.18" in result.output


def test_doctor_fails_fast_on_broken_weights(custom_weights) -> None:
    """权重文件坏了要在 `doctor` 阶段就报出来，而不是等到第一次评分。"""
    from typer.testing import CliRunner

    from deaiify.cli import app

    custom_weights({"cliche": 0.5, "cliche_typo": 0.5})
    result = CliRunner().invoke(app, ["doctor"])
    assert result.exit_code == 2
    assert "未知维度" in result.output
