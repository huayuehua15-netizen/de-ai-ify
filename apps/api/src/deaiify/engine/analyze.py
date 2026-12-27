"""评分编排：跑八个检测器 → 合并高亮 → 加权总分（docs/DEVELOPMENT.md §5.3-5.5）。"""

import json
from functools import lru_cache
from pathlib import Path

from deaiify.engine.detectors import DETECTORS
from deaiify.engine.detectors.base import Context, clamp
from deaiify.engine.lexicon import Term, build_lexicon
from deaiify.engine.models import (
    BAND_LABELS,
    AnalysisResult,
    DimensionScore,
    Finding,
    TextStats,
    band_of,
)
from deaiify.engine.register import REGISTER_LABELS, detect_register
from deaiify.engine.segment import (
    count_words,
    detect_lang,
    mean_std,
    paragraphs_of,
    split_sentences,
)
from deaiify.engine.version import ENGINE_VERSION
from deaiify.engine.weights_register import adjust_weights

BUILTIN_WEIGHTS_PATH = Path(__file__).parent / "weights.json"
_SEVERITY_RANK = {"high": 0, "mid": 1, "low": 2}
_MAX_FINDINGS = 200
# 维度 id 的权威来源：检测器注册表（未知维度会被静默忽略，所以必须提前拦住）
_KNOWN_DIMS = frozenset(dim_id for dim_id, _, _, _ in DETECTORS)


def weights_path() -> Path:
    """本次实际读取的权重文件。

    默认为包内置的 `engine/weights.json`；设置了 `DEAIIFY_WEIGHTS_FILE`
    （或 `deaiify.toml` 里的 `weights_file`）则用用户的文件——docs §5.4
    写着「权重可被高级用户覆盖」，内置文件在安装目录里，不设这个开关就
    只能去改 site-packages（升级即丢）。
    """
    from deaiify.config import get_settings

    override = get_settings().weights_file
    return Path(override).expanduser() if override else BUILTIN_WEIGHTS_PATH


@lru_cache(maxsize=4)
def _read_weights(path_str: str, mtime: float) -> dict[str, float]:
    """按 (路径, mtime) 缓存：改了文件不必重启进程即可生效。"""
    path = Path(path_str)
    try:
        # utf-8-sig：Windows 记事本与 PowerShell 的 `Set-Content -Encoding UTF8`
        # 都会写出 BOM，用 utf-8 读会直接 JSONDecodeError("Unexpected UTF-8 BOM")。
        # 而 windows 恰好是这个项目的主要平台，不该让用户为 BOM 折腾。
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError as exc:
        raise ValueError(f"权重文件不存在：{path}") from exc
    except json.JSONDecodeError as exc:
        raise ValueError(f"权重文件不是合法 JSON：{path}（{exc.msg}）") from exc
    if not isinstance(data, dict) or not data:
        raise ValueError(f"权重文件必须是「维度 id → 数字」的非空对象：{path}")

    cleaned: dict[str, float] = {}
    for key, value in data.items():
        if key not in _KNOWN_DIMS:
            known = "、".join(sorted(_KNOWN_DIMS))
            # 写错维度名不会被任何检测器读到，只会让该维度悄悄变成 0 权重，
            # 分数看着正常但漏掉一个维度——静默错位比报错难查得多。
            raise ValueError(f"权重文件含未知维度 {key!r}（可用：{known}）：{path}")
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise ValueError(
                f"维度 {key!r} 的权重必须是数字，实际是 {type(value).__name__}：{path}"
            )
        if value < 0:
            raise ValueError(f"维度 {key!r} 的权重不能为负：{path}")
        cleaned[key] = float(value)

    total = sum(cleaned.values())
    if total <= 0:
        raise ValueError(f"权重文件的权重和必须为正：{path}")
    return {key: value / total for key, value in cleaned.items()}


def load_weights() -> dict[str, float]:
    """加载权重并归一化（保证 Σw = 1，调参后无需手工配平）。"""
    path = weights_path()
    try:
        mtime = path.stat().st_mtime
    except OSError as exc:
        raise ValueError(f"权重文件不存在：{path}") from exc
    return _read_weights(str(path), mtime)


def _merge_findings(text: str, findings: list[Finding]) -> list[Finding]:
    """按 severity 优先去重重叠（同区间保留更严重者）、回校原文切片、截断 200 条。"""
    ordered = sorted(
        findings,
        key=lambda f: (_SEVERITY_RANK.get(f.severity, 1), f.start, f.end),
    )
    accepted: list[Finding] = []
    for cand in ordered:
        # 不变式：text[start:end] == matched，不满足则丢弃（防未来改动引入偏移错位）
        if text[cand.start : cand.end] != cand.matched:
            continue
        if any(cand.start < acc.end and acc.start < cand.end for acc in accepted):
            continue  # 与更高 severity 的已接受项重叠 → 合并（保留严重者）
        accepted.append(cand)
        if len(accepted) >= _MAX_FINDINGS:
            break
    accepted.sort(key=lambda f: (f.start, f.end))
    return accepted


def _confidence(chars: int) -> str:
    if chars < 120:
        return "low"
    if chars < 300:
        return "medium"
    return "high"


def analyze(
    text: str,
    *,
    lang: str = "auto",
    extra_terms: list[Term] | None = None,
    disabled: set[str] | None = None,
) -> AnalysisResult:
    """对文本做 AI 味评分与高亮——纯本地、零网络依赖（M1 核心入口）。"""
    if not text or not text.strip():
        raise ValueError("文本为空")

    resolved_lang = detect_lang(text) if lang == "auto" else lang
    sentences = split_sentences(text)
    chars = sum(1 for c in text if not c.isspace())
    lexicon = build_lexicon(resolved_lang, extra_terms, disabled)

    ctx = Context(
        text=text,
        lang=resolved_lang,
        sentences=sentences,
        tokens=[],
        lexicon=lexicon,
        chars=chars,
    )

    # 文体识别 → 按文体重排权重（修正反向维度对正式文体的系统性误判）
    register, register_confidence = detect_register(text, resolved_lang)
    weights = adjust_weights(load_weights(), register)

    dimensions: list[DimensionScore] = []
    all_findings: list[Finding] = []
    total = 0.0
    # 短片段（<60 字）且文体未识别时，反向维度（缺具体信息/缺人味）的 100 分
    # 只是「样本太短」的假象；按长度折减，避免一句话就被判成强 AI 味。
    short_factor = min(1.0, chars / 60.0) if register == "unknown" else 1.0
    for dim_id, name, inverted, detector in DETECTORS:
        result = detector(ctx)
        score = clamp(result.score)
        if short_factor < 1.0 and dim_id in {"vagueness", "personal"}:
            score = clamp(score * short_factor)
        total += weights.get(dim_id, 0.0) * score
        dimensions.append(
            DimensionScore(
                id=dim_id,
                name=name,
                score=score,
                inverted=inverted,
                explanation=result.explanation,
            )
        )
        all_findings.extend(result.findings)

    score = clamp(total)
    band = band_of(score)

    lengths = [float(len(s.text)) for s in sentences] or [0.0]
    mean, std = mean_std(lengths)
    cv = std / mean if mean else 0.0

    return AnalysisResult(
        score=score,
        band=band,
        band_label=BAND_LABELS[band],
        dimensions=dimensions,
        findings=_merge_findings(text, all_findings),
        stats=TextStats(
            chars=chars,
            sentences=len(sentences),
            words=count_words(text, resolved_lang),
            paragraphs=len(paragraphs_of(text)),
            sent_len_mean=round(mean, 1),
            sent_len_std=round(std, 1),
            sent_len_cv=round(cv, 3),
            confidence=_confidence(chars),
            lang=resolved_lang,
        ),
        lang=resolved_lang,
        engine_version=ENGINE_VERSION,
        text_register=register,
        text_register_label=REGISTER_LABELS.get(register, register),
        text_register_confidence=register_confidence,
    )
