"""维度 4：名词化倾向（nominalization）——动词动作被名词化绕弯。"""

import re

from deaiify.engine.detectors.base import Context, DetectorResult, clamp, finding, saturating

# 「进行/开展……+ 名词」骨架：动作本可直接用动词说
_ZH_PAT = re.compile(
    r"(?:进行|开展|实施|实现|作出|给予|予以|加以)(?:了|着|过)?"
    r"[一-鿿]{0,8}?"
    r"(?:工作|研究|分析|调查|讨论|设计|优化|改进|建设|管理|控制|处理|评价|"
    r"评估|测试|验证|检查|统计|比较|选择|应用|使用|开发|推广|培训|宣传|组织|"
    r"协调|沟通|思考|观察|解读|学习|教育|动员|部署|探索|实践|创新|调研|梳理|"
    r"复盘|迭代|沉淀|转型|升级|改革|开拓|整治|行动|活动|攻关|摸底|冲刺|"
    r"智能化|数字化|自动化|标准化|规范化|精细化)"
)

# 抽象后缀名词：只收「-化/-性/-度/-率/-力」里明确属于公文/报告腔的固定词。
# 不加自由正则：`[一-鿿]{2}(?:化|性|度|率|力)` 会把「提升效率」「高度重视」整段吞掉。
_ZH_SUFFIX_PAT = re.compile(
    r"(?:数字化|智能化|自动化|信息化|标准化|规范化|精细化|系统化|体系化|规模化|"
    r"个性化|多样化|可视化|平台化|生态化|一体化|常态化|长效化|"
    r"重要性|必要性|可行性|有效性|系统性|复杂性|多样性|稳定性|持续性|协同性|"
    r"前瞻性|针对性|规范性|专业性|创新性|兼容性|可持续性|"
    r"满意度|透明度|精准度|颗粒度|"
    r"转化率|渗透率|留存率|复购率|"
    r"竞争力|影响力|执行力|协同力|凝聚力|战斗力)"
)

# 英文 -tion/-ment/-ness/-ity 等后缀（常见无害词剔除）
_EN_PAT = re.compile(r"\b[a-zA-Z]{4,}(?:tion|ments|ment|ness|ity|ence|ance)\b")
_EN_STOP = {
    "information",
    "education",
    "situation",
    "attention",
    "question",
    "function",
    "section",
    "collection",
    "election",
    "reaction",
    "version",
    "region",
    "reason",
    "season",
    "person",
    "system",
    "market",
    "report",
}

_BASELINE = 0.03  # 每句 0.03 以下不计（corpus 校准）
_SATURATION = 0.25  # 每句 0.25 判高


def detect(ctx: Context) -> DetectorResult:
    findings = []
    if ctx.lang == "zh":
        spans = [(m.start(), m.end(), m.group(0)) for m in _ZH_PAT.finditer(ctx.text)]
        # 后缀词与上面骨架可能重叠（「进行数字化转型」），只保留未占用的位置
        taken = [(s, e) for s, e, _ in spans]
        for m in _ZH_SUFFIX_PAT.finditer(ctx.text):
            if any(m.start() < e and s < m.end() for s, e in taken):
                continue
            spans.append((m.start(), m.end(), m.group(0)))
    else:
        spans = []
        for m in _EN_PAT.finditer(ctx.text):
            if m.group(0).lower() not in _EN_STOP:
                spans.append((m.start(), m.end(), m.group(0)))

    spans.sort(key=lambda s: s[0])
    ratio = len(spans) / max(ctx.n_sentences, 1)
    density_score = clamp((ratio - _BASELINE) / (_SATURATION - _BASELINE) * 100)
    score = clamp(min(saturating(len(spans), gain=1.05), density_score))

    for start, end, matched in spans:
        if ctx.lang == "zh":
            reason = f"名词化表达“{matched}”，绕了一圈才说清动作"
            suggestion = f"改成动词直接说，如“{matched[:2]}…”压缩成一个动词短句"
        else:
            reason = f"Nominalization “{matched}” — nominal form hides the action"
            suggestion = "Use the verb form directly and keep the sentence concrete"
        findings.append(
            finding(
                ctx,
                "nominalization",
                start,
                end,
                reason=reason,
                suggestion=suggestion,
                severity="mid",
            )
        )
    return DetectorResult(
        score=score,
        findings=findings,
        explanation=f"名词化表达 {len(spans)} 处（每句 {ratio:.2f}）",
    )
