"""维度 6：模板句式（template）——固定骨架正则 + 自定义模板层短语。

`templates` 是正则层，内置词条全部按正则匹配；但自定义词库允许用户在模板层
选择 `exact` / `contains`（普通短语），这类词条存放在 `literal["templates"]`，
这里一并消费，否则加了模板层普通词条却完全不参与计分。
"""

from deaiify.engine.detectors.base import Context, DetectorResult, clamp, finding, saturating
from deaiify.engine.lexicon import find_literal, find_patterns


def detect(ctx: Context) -> DetectorResult:
    pats = ctx.lexicon.patterns.get("templates", [])
    pat_hits = [(s, e, t.weight) for s, e, t in find_patterns(ctx.text, pats)]
    lit_hits = [
        (s, e, t.weight)
        for s, e, t in find_literal(
            ctx.text, ctx.lexicon.hit_terms("templates"), casefold=ctx.lang == "en"
        )
    ]
    hits = sorted(pat_hits + lit_hits, key=lambda h: (h[0], h[1]))
    weighted = sum(w for _, _, w in hits)
    per100 = weighted * ctx.per100
    score = clamp(min(saturating(weighted, gain=1.0), per100 * 100))

    findings = [
        finding(
            ctx,
            "template",
            start,
            end,
            reason=f"模板句式“{ctx.text[start:end]}”，机械感的直接来源（权重 {weight:g}）"
            if abs(weight - 1.0) > 1e-9
            else f"模板句式“{ctx.text[start:end]}”，机械感的直接来源",
            suggestion="用自己的话重写：先给结论和事实，去掉固定骨架",
            severity="high",
        )
        for start, end, weight in hits
    ]
    count = len(hits)
    if abs(weighted - count) < 1e-9:
        explanation = f"命中模板句式 {count} 处（每百字 {per100:.1f}）"
    else:
        explanation = f"命中模板句式 {count} 处，加权 {weighted:.1f}（每百字 {per100:.1f}）"
    return DetectorResult(score=score, findings=findings, explanation=explanation)
