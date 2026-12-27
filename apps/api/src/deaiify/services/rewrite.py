"""改写服务：构建 Prompt → 调用 provider → 质量闸门 →（失败自动重试一次）。

质量闸门规格见 docs/DEVELOPMENT.md §6.3：
- 事实锚点（数字/拉丁专名）100% 召回，缺失即 fail；
- 字数比 ∈ [0.6, 1.6]，越界即 fail；
- Δscore ≤ -10 通过（pass），-10 < Δ < 0 弱通过（weak），Δ ≥ 0 失败（fail）；
- fail 时注入失败原因自动重试 1 次，仍失败则标记 fail（客户端默认折叠）。
"""

import asyncio
import re
from collections.abc import AsyncIterator
from dataclasses import dataclass
from pathlib import Path

from deaiify.config import get_settings
from deaiify.engine import analyze
from deaiify.engine.lexicon import Term
from deaiify.providers.base import ModelProvider, ModelRequest
from deaiify.services.styles import Style

_PROMPT_DIR = Path(__file__).resolve().parents[1] / "prompts" / "rewrite"
_SYSTEM_TMPL = (_PROMPT_DIR / "system.txt").read_text(encoding="utf-8")
_USER_TMPL = (_PROMPT_DIR / "user.txt").read_text(encoding="utf-8")

# 完整数字串（含 3.2.1 这类版本号，避免拆成 3.2 与 1 造成误判）
# 边界只用 ASCII 字母数字与点：中文是 \w，用 \w 会把「2024年」「增长了35%」全漏掉
_NUM_RE = re.compile(r"(?<![0-9A-Za-z.])\d+(?:\.\d+)*(?![0-9A-Za-z.])")
# 含 2 字母缩写（AI / API / GDP 都是真实事实锚点），中文紧邻时也能识别
_PROPER_RE = re.compile(r"(?<![A-Za-z])[A-Z][A-Za-z]{1,}(?![A-Za-z])")
# 句首常见大写词不算事实锚点（与 vagueness 检测器保持同一词表口径）
_EN_STOP = {
    "i",
    "we",
    "he",
    "me",
    "my",
    "in",
    "to",
    "on",
    "as",
    "at",
    "by",
    "of",
    "or",
    "if",
    "is",
    "it",
    "an",
    "do",
    "go",
    "no",
    "so",
    "up",
    "us",
    "be",
    "am",
    "vs",
    "the",
    "this",
    "that",
    "with",
    "for",
    "and",
    "but",
    "not",
    "all",
    "can",
    "will",
    "one",
    "two",
    "how",
    "why",
    "when",
    "what",
    "where",
    "who",
    "are",
    "its",
    "it's",
    "from",
    "into",
    "than",
    "then",
    "these",
    "those",
    "have",
    "has",
    "had",
    "was",
    "were",
    "been",
    "being",
    "may",
    "might",
    "must",
    "should",
    "would",
    "could",
    "also",
    "after",
    "before",
    "during",
}

_MAX_FORBIDDEN = 100  # 注入 prompt 的禁词上限（docs §6.2）

GateStatus = str  # pass | weak | fail | off


@dataclass
class GateVerdict:
    status: GateStatus
    after: int
    delta: int
    reason: str | None = None


@dataclass
class RewriteOutcome:
    style: str
    text: str
    score_before: int
    score_after: int
    delta: int
    gate: GateStatus
    model: str
    usage: dict[str, int] | None
    attempts: int
    gate_reason: str | None = None


def forbidden_terms(lang: str, extra: list[str] | None = None, text: str = "") -> list[str]:
    """禁词清单：内置套话/空泛词 + 用户禁用词，按上限截断（docs §6.2）。

    截断顺序：用户禁词 → **本文实际命中的内置禁词** → 其余内置词。
    只按词库顺序取前 100 条会把「落到实处」「高质量发展」这类排在后面的
    命中词漏掉：评分扣了分，改写 prompt 却没告诉模型别写，模型自然照抄。
    """
    from deaiify.engine.lexicon import build_lexicon

    ls = build_lexicon(lang)
    builtin = [t.text for t in ls.hit_terms("cliches")]
    builtin += [t.text for t in ls.hit_terms("vague")]
    hay = text.lower() if lang == "en" else text
    matched = [t for t in builtin if t and (t.lower() if lang == "en" else t) in hay]
    seen: set[str] = set()
    unique: list[str] = []
    # 自定义禁词必须优先：内置 cliches+vague 中文 502 条、英文 192 条，
    # 若先拼内置再截断到 _MAX_FORBIDDEN，用户词条将 100% 被丢掉。
    for t in [*(extra or []), *matched, *builtin]:
        if t in seen:
            continue
        seen.add(t)
        unique.append(t)
        if len(unique) >= _MAX_FORBIDDEN:
            break
    return unique


def custom_forbidden(extra_terms: list[Term] | None) -> list[str]:
    """自定义词库里属于套话/空泛层的词条 → 追加进 prompt 禁词表。

    只取这两层：其他层（连接词、句式、口语）的词条是"别这么写"的统计信号，
    当成禁词逐字避开会把正常中文也一起禁掉。
    """
    if not extra_terms:
        return []
    return [t.text for t in extra_terms if t.layer in ("cliches", "vague")]


def build_messages(
    text: str,
    style: Style,
    lang: str,
    *,
    extra_feedback: str = "",
    extra_terms: list[Term] | None = None,
) -> list[dict[str, str]]:
    forbidden = "\n".join(
        f"- {t}" for t in forbidden_terms(lang, custom_forbidden(extra_terms), text)
    )
    system = _SYSTEM_TMPL.format(
        lang_label="中文" if lang == "zh" else "英文",
        forbidden=forbidden,
        style_prompt=style.style_prompt,
    )
    lang_constraint = (
        "语言要求：用自然的简体中文写作，保留原文的中文标点习惯。"
        if lang == "zh"
        else "Language: write in natural English."
    )
    user = _USER_TMPL.format(
        style_constraints=lang_constraint,
        extra_feedback=(extra_feedback + "\n") if extra_feedback else "",
        text=text,
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def extract_anchors(text: str) -> set[str]:
    """事实锚点：数字（含小数）+ 拉丁专名（剔除句首常见词）。"""
    numbers = set(_NUM_RE.findall(text))
    proper = {w for w in _PROPER_RE.findall(text) if w.lower() not in _EN_STOP}
    return numbers | proper


def evaluate_gate(
    original: str,
    rewritten: str,
    score_before: int,
    *,
    extra_terms: list[Term] | None = None,
    disabled: set[str] | None = None,
) -> GateVerdict:
    """闸门重评分。词库上下文必须与评分侧一致，否则闸门量的是另一套标准。"""
    after = analyze(rewritten, extra_terms=extra_terms, disabled=disabled).score
    delta = after - score_before

    missing = extract_anchors(original) - extract_anchors(rewritten)
    if missing:
        shown = "、".join(sorted(missing)[:5])
        return GateVerdict("fail", after, delta, f"丢失事实锚点：{shown}")

    len_ratio = len(rewritten) / max(len(original), 1)
    if len_ratio < 0.6 or len_ratio > 1.6:
        return GateVerdict("fail", after, delta, f"字数比 {len_ratio:.2f} 超出 [0.6, 1.6]")

    if delta >= 0:
        return GateVerdict("fail", after, delta, f"评分未下降（{score_before} → {after}）")
    if delta > -10:
        return GateVerdict("weak", after, delta, f"提升有限（{score_before} → {after}）")
    return GateVerdict("pass", after, delta, None)


def _model_request(
    text: str,
    style: Style,
    lang: str,
    model: str,
    *,
    extra_feedback: str = "",
    extra_terms: list[Term] | None = None,
) -> ModelRequest:
    settings = get_settings()
    return ModelRequest(
        messages=build_messages(
            text, style, lang, extra_feedback=extra_feedback, extra_terms=extra_terms
        ),
        model=model,
        timeout=settings.rewrite_timeout_s,
    )


async def rewrite_one(
    text: str,
    style: Style,
    lang: str,
    provider: ModelProvider,
    model: str,
    *,
    score_before: int,
    use_gate: bool,
    extra_terms: list[Term] | None = None,
    disabled: set[str] | None = None,
) -> RewriteOutcome:
    """非流式改写（并行风格请求由路由层 gather）。

    `extra_terms` / `disabled` 是自定义词库与内置停用清单：既进 prompt 的禁词表，
    也进闸门的重评分，保证「优化后的分」和用户自己在评测面板看到的分是同一套标准。
    """
    gate_ctx = {"extra_terms": extra_terms, "disabled": disabled}
    req = _model_request(text, style, lang, model, extra_terms=extra_terms)
    rewritten, usage = await provider.complete(req)

    gate: GateStatus = "off"
    reason: str | None = None
    attempts = 1
    verdict: GateVerdict | None = None
    if use_gate:
        verdict = await asyncio.to_thread(evaluate_gate, text, rewritten, score_before, **gate_ctx)
        if verdict.status == "fail":
            # 自动重试一次，注入失败原因（docs §6.3）
            attempts = 2
            retry_hint = (
                f"你上一次的改写未通过校验，原因：{verdict.reason}。请修正该问题后重新输出全文。"
            )
            req2 = _model_request(
                text, style, lang, model, extra_feedback=retry_hint, extra_terms=extra_terms
            )
            rewritten, usage = await provider.complete(req2)
            verdict = await asyncio.to_thread(
                evaluate_gate, text, rewritten, score_before, **gate_ctx
            )
        gate = verdict.status
        reason = verdict.reason

    if verdict is not None:
        after, delta = verdict.after, verdict.delta
    else:
        after_score = await asyncio.to_thread(
            lambda s=rewritten: analyze(s, extra_terms=extra_terms, disabled=disabled).score
        )
        after, delta = after_score, after_score - score_before
    return RewriteOutcome(
        style=style.id,
        text=rewritten,
        score_before=score_before,
        score_after=after,
        delta=delta,
        gate=gate,
        model=model,
        usage=usage.as_dict() or None,
        attempts=attempts,
        gate_reason=reason,
    )


@dataclass
class StreamEvent:
    kind: str  # delta | retry | version | score
    data: dict


async def stream_rewrite(
    text: str,
    style: Style,
    lang: str,
    provider: ModelProvider,
    model: str,
    *,
    score_before: int,
    use_gate: bool,
    extra_terms: list[Term] | None = None,
    disabled: set[str] | None = None,
) -> AsyncIterator[StreamEvent]:
    """流式改写：delta 实时下发；闸门失败自动重试 1 次（先发 retry 让客户端重置缓冲）。"""
    gate_ctx = {"extra_terms": extra_terms, "disabled": disabled}
    feedback = ""
    attempts = 1
    for attempt in (1, 2):
        req = _model_request(
            text, style, lang, model, extra_feedback=feedback, extra_terms=extra_terms
        )
        parts: list[str] = []
        async for chunk in provider.stream(req):
            parts.append(chunk)
            yield StreamEvent("delta", {"style": style.id, "text": chunk})
        rewritten = "".join(parts)

        if not use_gate:
            # 关闭质量闸门 ≠ 不重评分：gate 只控制「是否因闸门失败自动重试」，
            # 分数仍需按当前词库真实计算——否则 score_after 直接等于 score_before、
            # delta 恒为 0，前端「重新评分」也会算出另一个分，互相矛盾。
            after_score = await asyncio.to_thread(
                lambda text=rewritten: (
                    analyze(text, extra_terms=extra_terms, disabled=disabled).score
                )
            )
            yield StreamEvent(
                "version",
                {
                    "style": style.id,
                    "text": rewritten,
                    "gate": "off",
                    "model": model,
                    "attempts": attempt,
                },
            )
            yield StreamEvent(
                "score",
                {
                    "style": style.id,
                    "before": score_before,
                    "after": after_score,
                    "delta": after_score - score_before,
                },
            )
            return

        verdict = await asyncio.to_thread(evaluate_gate, text, rewritten, score_before, **gate_ctx)
        if verdict.status == "fail" and attempt == 1:
            attempts = 2
            yield StreamEvent(
                "retry",
                {
                    "style": style.id,
                    "attempt": 2,
                    "reason": verdict.reason,
                },
            )
            feedback = (
                f"你上一次的改写未通过校验，原因：{verdict.reason}。请修正该问题后重新输出全文。"
            )
            continue

        yield StreamEvent(
            "version",
            {
                "style": style.id,
                "text": rewritten,
                "gate": verdict.status,
                "model": model,
                "attempts": attempt,
                "gate_reason": verdict.reason,
            },
        )
        yield StreamEvent(
            "score",
            {
                "style": style.id,
                "before": score_before,
                "after": verdict.after,
                "delta": verdict.delta,
            },
        )
        return
    _ = attempts  # 防御：循环必然 return
