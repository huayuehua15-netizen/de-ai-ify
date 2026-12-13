"""维度 6：模板句式（template）——固定骨架正则，词库层为正则。

自定义 regex 词条同样落在这个层，`weight` 参与加权计数（§5.6 合并计权）。
"""

from deaiify.engine.detectors.base import Context, DetectorResult, clamp, finding
from deaiify.engine.lexicon import find_patterns


def detect(ctx: Context) -> DetectorResult:
    pats = ctx.lexicon.patterns.get("templates", [])
    hits = find_patterns(ctx.text, pats)
    weighted = sum(term.weight for _, _, term in hits)
    per100 = weighted * ctx.per100
    score = clamp(per100 * 100)

    findings = [
        finding(
            ctx,
            "template",
            start,
            end,
            reason=f"模板句式“{ctx.text[start:end]}”，机械感的直接来源",
            suggestion="用自己的话重写：先给结论和事实，去掉固定骨架",
            severity="high",
        )
        for start, end, _ in hits
    ]
    count = len(hits)
    if abs(weighted - count) < 1e-9:
        explanation = f"命中模板句式 {count} 处（每百字 {per100:.1f}）"
    else:
        explanation = f"命中模板句式 {count} 处，加权 {weighted:.1f}（每百字 {per100:.1f}）"
    return DetectorResult(score=score, findings=findings, explanation=explanation)
