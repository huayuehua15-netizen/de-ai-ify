"""分句/语言判定单测：偏移不变量是高亮正确性的根基。"""

from deaiify.engine.segment import count_words, detect_lang, paragraphs_of, split_sentences


def test_split_keeps_offsets_invariant() -> None:
    text = "第一句。第二句！第三句？尾句。"
    sents = split_sentences(text)
    assert len(sents) == 4
    for s in sents:
        assert text[s.start : s.end] == s.text


def test_split_merges_closing_quotes() -> None:
    text = "他说：“走吧。”然后离开了。"
    sents = split_sentences(text)
    for s in sents:
        assert text[s.start : s.end] == s.text
    assert sents[0].text.endswith("。”")


def test_split_decimal_not_broken() -> None:
    text = "增长率是 3.14 倍。就这么简单。"
    sents = split_sentences(text)
    assert len(sents) == 2
    assert "3.14" in sents[0].text


def test_split_english_period() -> None:
    text = "First sentence. Second one! Third?"
    sents = split_sentences(text)
    assert len(sents) == 3
    for s in sents:
        assert text[s.start : s.end] == s.text


def test_split_newline_and_whitespace() -> None:
    text = "   \n  开头一句。  \n\n  结尾一句。  "
    sents = split_sentences(text)
    assert len(sents) == 2
    assert sents[0].text == "开头一句。"


def test_split_quote_interior_not_broken() -> None:
    """引号未闭合时，内部的句末符不切（§5.2）。"""
    text = "他说：“这里有三句。第一。第二。第三。”然后笑了。"
    sents = split_sentences(text)
    assert [s.text for s in sents] == [
        "他说：“这里有三句。第一。第二。第三。”",
        "然后笑了。",
    ]
    for s in sents:
        assert text[s.start : s.end] == s.text


def test_split_bracket_interior_not_broken() -> None:
    """括号/书名号内部同理，且闭合后照常收尾。"""
    text = "他走了（没有回头。也没有解释。）后来呢？"
    sents = split_sentences(text)
    assert [s.text for s in sents] == ["他走了（没有回头。也没有解释。）", "后来呢？"]

    text2 = "参见《办法。细则》的规定。"
    assert [s.text for s in split_sentences(text2)] == ["参见《办法。细则》的规定。"]


def test_split_unbalanced_quote_falls_back_to_last_end() -> None:
    """开引号没有闭合时不能把全文吞成一句：退回不配对行为。"""
    text = "他说：“还没说完。就断了。"
    sents = split_sentences(text)
    assert [s.text for s in sents] == ["他说：“还没说完。", "就断了。"]


def test_detect_lang_threshold() -> None:
    assert detect_lang("这是一段中文，含有少量 English。") == "zh"
    assert detect_lang("This is a pure English paragraph with 中文 two words only.") == "en"
    assert detect_lang("") == "zh"


def test_count_words_approx() -> None:
    assert count_words("hello world 42", "en") == 3
    zh = count_words("今天天气不错出去玩", "zh")
    assert 5 <= zh <= 10  # 10 字 ≈ 6 词
    assert count_words("", "zh") == 0


def test_paragraphs_skips_short_lines() -> None:
    text = "这一行足够长可以成为一段。\n短\n又一行长度足够的内容在这里。"
    spans = paragraphs_of(text)
    assert len(spans) == 2
