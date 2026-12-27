"""检测器注册表：维度顺序与展示名（权重见 weights.json）。"""

from collections.abc import Callable

from deaiify.engine.detectors import (
    cliche,
    connectives,
    nominalization,
    personal,
    repetition,
    template,
    uniformity,
    vagueness,
)
from deaiify.engine.detectors.base import Context, DetectorResult

Detector = Callable[[Context], DetectorResult]

# (维度 id, 展示名, 是否反向计分, 检测器)
DETECTORS: list[tuple[str, str, bool, Detector]] = [
    ("cliche", "套话密度", False, cliche.detect),
    ("uniformity", "句长均匀度", False, uniformity.detect),
    ("connectives", "连接词密度", False, connectives.detect),
    ("nominalization", "名词化倾向", False, nominalization.detect),
    ("repetition", "结构重复", False, repetition.detect),
    ("template", "模板句式", False, template.detect),
    # 反向维度：分数衡量的是「AI 味风险」而非人味本身——
    # 「个性化信号缺失度」比「个性化信号」更不容易让人把 100 分误读成“人味十足”。
    # 名字仍保留 e2e 断言的子串「空泛度」「个性化信号」。
    ("vagueness", "空泛度（具体信息不足）", True, vagueness.detect),
    ("personal", "个性化信号缺失度", True, personal.detect),
]
