"""内置词库加载与匹配（四层结构见 docs/DEVELOPMENT.md §5.6）。

文件行格式：
- 字面层（cliches/connectives/vague/personal）：词条可用 `,`、`，`、`、` 分隔，`#` 为注释；
- 正则层（templates）：每行一条正则。
加载按 (layer, lang) 缓存；运行期可叠加自定义词条、屏蔽内置词条。
"""

import re
from dataclasses import dataclass, field, replace
from functools import cache
from pathlib import Path

_LEXDIR = Path(__file__).parent / "lexicons"

# 层名 → 是否正则
LAYERS = {
    "cliches": False,
    "connectives": False,
    "templates": True,
    "vague": False,
    "personal": False,
}

_SPLIT = re.compile(r"[,，、]")
_MAX_REGEX_LEN = 200
# 单条自定义正则在单次全文匹配上的墙钟超时（秒）。
# Python 内置 `re` 回溯时不释放 GIL 且无超时：一个漏网的 ReDoS 会连同
# asyncio.to_thread 所在的事件循环一起卡死。因此自定义正则改用 `regex`
# 引擎执行并强制 timeout，超时该条跳过、不影响其他词条与事件循环。
_USER_REGEX_TIMEOUT_S = 0.05


class _CompiledUserPattern:
    """带强制超时的自定义正则包装，接口对齐 `re.Pattern` 的 `finditer`。"""

    __slots__ = ("_pattern",)

    def __init__(self, raw_pattern: str) -> None:
        import regex as _regex

        self._pattern = _regex.compile(raw_pattern, _regex.IGNORECASE)

    def finditer(self, text: str):
        pos = 0
        n = len(text)
        while pos <= n:
            try:
                m = self._pattern.search(text, pos, timeout=_USER_REGEX_TIMEOUT_S)
            except TimeoutError:
                return
            if m is None:
                return
            yield m
            end = m.end()
            pos = end + 1 if end == m.start() else end


def compile_safe_regex(pattern: str) -> re.Pattern[str]:
    """校验用户自定义正则语法与静态 ReDoS 特征。

    注意：本函数只做**写入期**的语法与常见危险模式预检（返回标准 `re.Pattern`
    供校验/测试判断合法性）；真正参与评分的热路径必须使用
    ``compile_user_regex``（带运行时超时），因为静态分析无法穷尽所有回溯形态。
    """
    if len(pattern) > _MAX_REGEX_LEN:
        raise ValueError(f"正则长度不能超过 {_MAX_REGEX_LEN} 字符")
    # 用 Python 官方解析器解析 AST，替代手写字符栈（手写扫描会误杀 `(a|b)+`、
    # `[\]]+` 等完全安全的写法，同时漏掉 `(a+){2,}` 这类花括号嵌套量词）。
    from re import _parser

    try:
        tree = _parser.parse(pattern, re.IGNORECASE)
    except re.error as exc:
        raise ValueError(f"正则语法错误：{exc}") from exc

    _MAX_REPEAT = _parser.MAX_REPEAT
    _MIN_REPEAT = _parser.MIN_REPEAT
    _BRANCH = _parser.BRANCH
    _SUBPATTERN = _parser.SUBPATTERN
    _ASSERT = _parser.ASSERT
    _ASSERT_NOT = _parser.ASSERT_NOT
    repeat_ops = (_MAX_REPEAT, _MIN_REPEAT)

    def has_repeat_or_branch(seq) -> bool:
        for op, arg in seq:
            if op in repeat_ops:
                return True
            if op is _BRANCH:
                return True
            if op is _SUBPATTERN:
                if has_repeat_or_branch(arg[-1]):
                    return True
        return False

    def check(seq) -> None:
        for op, arg in seq:
            if op in repeat_ops:
                min_rep, max_rep, sub = arg
                # 无限重复内部含子重复或分支：`(a+)+`、`(a|ab)*`、`(a+){2,}`
                unbounded = max_rep == _parser.MAXREPEAT
                if unbounded and has_repeat_or_branch(sub):
                    raise ValueError("正则含嵌套量词或重复选择分支，可能造成灾难性回溯")
                # 有上限但内外乘积过大：`(a+){10,20}` 这类仍可能指数放大
                if not unbounded and min_rep >= 2 and max_rep != 0:
                    if max_rep >= 4 and has_repeat_or_branch(sub):
                        raise ValueError("正则重复次数过大且内部含嵌套结构，可能造成回溯爆炸")
                check(sub)
            elif op is _SUBPATTERN:
                check(arg[-1])
            elif op is _BRANCH:
                branches = arg[1]
                for b in branches:
                    check(b)
            elif op in (_ASSERT, _ASSERT_NOT):
                check(arg[1])

    check(tree)
    return re.compile(pattern, re.IGNORECASE)


def compile_user_regex(pattern: str):
    """编译带运行时超时的用户正则（评分热路径专用）。"""
    return _CompiledUserPattern(pattern)


@dataclass(frozen=True)
class Term:
    """一条词库词条。

    match_mode（M4 自定义词条，docs §5.6）：
    - contains：子串匹配（内置词条与默认）；
    - exact：子串匹配且边界不得是 ASCII 单词字符（"AI" 不命中 "SAID"；中文无词边界）；
    - regex：编译后经 compiled 字段执行（build_lexicon 编译一次，热路径不现场编译）。
    """

    text: str
    layer: str
    weight: float = 1.0
    match_mode: str = "contains"
    replacement: str | None = None
    compiled: object | None = None  # re.Pattern 或带超时的 _CompiledUserPattern


@dataclass(frozen=True)
class PatternTerm:
    """一条正则词条（内置 templates 层或自定义 regex 词条）。

    `weight` 与字面层 `Term.weight` 同义：自定义词条的权重参与计分（§5.6 合并计权）。
    """

    text: str
    pattern: re.Pattern[str]
    weight: float = 1.0


@dataclass
class LexiconSet:
    """一次分析使用的词库快照。"""

    literal: dict[str, list[Term]] = field(default_factory=dict)  # layer → terms
    patterns: dict[str, list[PatternTerm]] = field(default_factory=dict)

    def hit_terms(self, layer: str) -> list[Term]:
        return self.literal.get(layer, [])


@cache
def _read_entries(layer: str, lang: str) -> tuple[str, ...]:
    path = _LEXDIR / f"{layer}.{lang}.txt"
    if not path.exists():
        return ()
    is_regex = LAYERS[layer]
    entries: list[str] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if is_regex:
            entries.append(line)
        else:
            entries.extend(part.strip() for part in _SPLIT.split(line) if part.strip())
    return tuple(entries)


def built_in_count() -> int:
    """内置词条总数（含正则层条数），供自检与文档核对。"""
    return sum(len(_read_entries(layer, lang)) for layer in LAYERS for lang in ("zh", "en"))


def built_in_groups(*, limit: int = 2000) -> list[dict]:
    """内置词条清单（只读浏览，docs §10.1「内置词库只读浏览」）。

    按 (layer, lang) 分组返回，每组带条数与词条正文；正则会原样给出（含元字符），
    前端渲染时原样显示即可。`limit` 是防御性上限——当前总量 961 条远低于此。
    """
    groups: list[dict] = []
    budget = limit
    for layer in LAYERS:
        for lang in ("zh", "en"):
            entries = _read_entries(layer, lang)
            if not entries:
                continue
            shown = entries[: max(budget, 0)]
            budget -= len(shown)
            groups.append(
                {
                    "layer": layer,
                    "lang": lang,
                    "count": len(entries),
                    "terms": list(shown),
                }
            )
    return groups


def build_lexicon(
    lang: str,
    extra_terms: list[Term] | None = None,
    disabled: set[str] | None = None,
) -> LexiconSet:
    """合并内置与自定义词条；disabled 中的内置词条被剔除。"""
    disabled = disabled or set()
    ls = LexiconSet()
    for layer, is_regex in LAYERS.items():
        if is_regex:
            pats: list[PatternTerm] = []
            for line in _read_entries(layer, lang):
                if line in disabled:
                    continue
                try:
                    pats.append(PatternTerm(line, re.compile(line, re.IGNORECASE)))
                except re.error:
                    continue  # 内置正则坏行不致命
            ls.patterns[layer] = pats
        else:
            terms = [
                Term(entry, layer) for entry in _read_entries(layer, lang) if entry not in disabled
            ]
            ls.literal[layer] = terms
    # 自定义词条并入其所属层（DB 词库服务 M4 接同一入口）。
    # 注意：`templates` 层本身按正则执行；若用户在该层选了「精确/包含」而非「正则」，
    # 词条语义是普通短语而非正则，必须进 literal 并在 template 检测器中一并消费，
    # 否则用户在 UI 加了模板层词条却完全不生效（此前非 regex 模板词条被静默丢弃）。
    for term in extra_terms or []:
        if term.match_mode == "regex":
            try:
                compiled = compile_user_regex(term.text)
            except Exception:  # noqa: BLE001 - regex 编译错误统一跳过坏词条
                continue
            if term.layer == "templates":
                ls.patterns.setdefault(term.layer, []).append(
                    PatternTerm(term.text, compiled, term.weight)  # type: ignore[arg-type]
                )
                continue
            ls.literal.setdefault(term.layer, []).append(replace(term, compiled=compiled))
        else:
            ls.literal.setdefault(term.layer, []).append(term)
    return ls


def find_literal(
    text: str, terms: list[Term], *, casefold: bool = False
) -> list[tuple[int, int, Term]]:
    """查找所有字面词条命中，返回 (start, end, term) 并按位置排序。

    casefold 用于英文：在小写副本上匹配，ASCII 大小写不改变偏移。
    match_mode=exact 额外要求命中边界不是 ASCII 单词字符（自定义词条，M4）。
    """
    hay = text.lower() if casefold else text
    hits: list[tuple[int, int, Term]] = []
    seen: set[tuple[int, int]] = set()
    for term in terms:
        if term.compiled is not None:
            # 自定义正则词条：在原文上执行（IGNORECASE 编译时已带）
            for m in term.compiled.finditer(text):
                if m.end() <= m.start():
                    continue
                key = (m.start(), m.end())
                if key not in seen:
                    seen.add(key)
                    hits.append((m.start(), m.end(), term))
            continue
        needle = term.text.lower() if casefold else term.text
        if not needle:
            continue
        pos = hay.find(needle)
        while pos != -1:
            key = (pos, pos + len(needle))
            if key not in seen and (
                term.match_mode != "exact" or _word_boundary_ok(hay, pos, pos + len(needle))
            ):
                seen.add(key)
                hits.append((pos, pos + len(needle), term))
            pos = hay.find(needle, pos + 1)
    hits.sort(key=lambda h: (h[0], h[1]))
    return hits


def _word_boundary_ok(hay: str, start: int, end: int) -> bool:
    """exact 模式：命中两端不得紧邻 ASCII 单词字符（中文无词边界，视作通过）。"""
    word = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_")

    def adjacent(ch: str) -> bool:
        return bool(ch) and ch in word

    return not ((start > 0 and adjacent(hay[start - 1])) or (end < len(hay) and adjacent(hay[end])))


def find_patterns(text: str, pats: list[PatternTerm]) -> list[tuple[int, int, PatternTerm]]:
    """正则层命中（templates 等），按位置排序。"""
    hits: list[tuple[int, int, PatternTerm]] = []
    for term in pats:
        for m in term.pattern.finditer(text):
            if m.end() > m.start():
                hits.append((m.start(), m.end(), term))
    hits.sort(key=lambda h: (h[0], h[1]))
    return hits
