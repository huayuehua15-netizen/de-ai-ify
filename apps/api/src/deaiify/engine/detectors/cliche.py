"""维度 1：套话密度（cliche）。

自定义词库的词条带 `weight`（见 services/lexicons.py，取值 (0, 10]），这里按权重
加权计数——内置词库全部是 1.0，因此对内置语料的行为等价于「命中条数」。
"""

from deaiify.engine.detectors.base import Context, DetectorResult, clamp, finding, saturating
from deaiify.engine.lexicon import find_literal


def detect(ctx: Context) -> DetectorResult:
    terms = ctx.lexicon.hit_terms("cliches")
    hits = find_literal(ctx.text, terms, casefold=ctx.lang == "en")
    weighted = sum(term.weight for _, _, term in hits)
    per100 = weighted * ctx.per100
    # 短文本单次命中不再直接打满：与「命中处数」饱和曲线取小值
    score = clamp(min(saturating(weighted, gain=1.2), per100 * 62))

    findings = [
        finding(
            ctx,
            "cliche",
            start,
            end,
            reason=f"套话短语“{ctx.text[start:end]}”，读者已对这类表达免疫",
            suggestion="删掉，或换成具体的事实、数字或你自己的结论",
            severity="high" if end - start >= 6 or term.weight >= 1.5 else "mid",
        )
        for start, end, term in hits
    ]
    count = len(hits)
    if abs(weighted - count) < 1e-9:
        explanation = f"命中套话 {count} 处（每百字 {per100:.1f}）"
    else:
        explanation = f"命中套话 {count} 处，加权 {weighted:.1f}（每百字 {per100:.1f}）"
    return DetectorResult(score=score, findings=findings, explanation=explanation)
