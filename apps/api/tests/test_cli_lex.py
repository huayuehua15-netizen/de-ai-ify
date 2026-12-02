"""`deaiify lex add / import` 的行为测试（docs §11 承诺的命令）。

CLI 没有请求级会话，走的是 `services.lexicons.resolve_lexicon`：
不给 `--lexicon` 时落到名称 `cli` 的默认词库，缺了就建。
"""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from conftest import query_all, run_async
from deaiify.cli import app
from deaiify.db.models import Lexicon, LexiconTerm

runner = CliRunner()

_TMP_ROOT = Path(__file__).parent / "_tmpdata"


@pytest.fixture()
def workdir(db_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> Path:
    """复用 db_client 的临时库，只额外切一个可写目录放导入文件。"""
    _TMP_ROOT.mkdir(exist_ok=True)
    d = _TMP_ROOT / f"cli-{__import__('uuid').uuid4().hex}"
    d.mkdir(parents=True, exist_ok=True)
    monkeypatch.chdir(d)
    yield d


def test_lex_add_creates_default_lexicon(workdir: Path) -> None:
    result = runner.invoke(app, ["lex", "add", "抓手", "颗粒度"])
    assert result.exit_code == 0, result.output
    assert "2 条" in result.output

    lexicons = run_async(query_all(Lexicon))
    names = {lex.name: lex for lex in lexicons}
    assert "cli" in names
    terms = run_async(query_all(LexiconTerm))
    assert {t.term for t in terms} == {"抓手", "颗粒度"}
    # 默认 match_mode=exact、layer=cliches
    assert all(t.match_mode == "exact" and t.layer == "cliches" for t in terms)


def test_lex_add_is_idempotent_on_lexicon(workdir: Path) -> None:
    """第二次 add 复用同一个默认词库，而不是每跑一次多建一个。"""
    assert runner.invoke(app, ["lex", "add", "赋能"]).exit_code == 0
    assert runner.invoke(app, ["lex", "add", "闭环"]).exit_code == 0
    assert len(run_async(query_all(Lexicon))) == 1
    assert len(run_async(query_all(LexiconTerm))) == 2


def test_lex_add_custom_layer_mode_and_weight(workdir: Path) -> None:
    result = runner.invoke(
        app,
        [
            "lex",
            "add",
            r"赋能.{0,6}生态",
            "--layer",
            "templates",
            "--mode",
            "regex",
            "--weight",
            "2.5",
            "--replacement",
            "支持",
        ],
    )
    assert result.exit_code == 0, result.output
    term = run_async(query_all(LexiconTerm))[0]
    assert term.layer == "templates"
    assert term.match_mode == "regex"
    assert term.weight == 2.5
    assert term.replacement == "支持"


def test_lex_add_rejects_bad_regex(workdir: Path) -> None:
    result = runner.invoke(app, ["lex", "add", "[unclosed", "--mode", "regex"])
    assert result.exit_code == 2
    assert "正则不合法" in result.output


def test_lex_add_rejects_bad_weight(workdir: Path) -> None:
    result = runner.invoke(app, ["lex", "add", "抓手", "--weight", "0"])
    assert result.exit_code == 2
    assert "weight" in result.output


def test_lex_add_into_named_lexicon(workdir: Path, db_client: TestClient) -> None:
    resp = db_client.post(
        "/api/v1/lexicons", json={"name": "公司黑话", "description": "", "lang": "zh", "terms": []}
    )
    assert resp.status_code == 201
    result = runner.invoke(app, ["lex", "add", "打通", "--lexicon", "公司黑话"])
    assert result.exit_code == 0, result.output
    assert "公司黑话" in result.output
    lexicons = run_async(query_all(Lexicon))
    assert len(lexicons) == 1  # 没有再建 cli 词库
    assert run_async(query_all(LexiconTerm))[0].lexicon_id == resp.json()["id"]


def test_lex_import_json(workdir: Path) -> None:
    path = workdir / "terms.json"
    path.write_text(
        json.dumps(
            {
                "terms": [
                    {"term": "抓手", "layer": "cliches", "match_mode": "exact"},
                    {"term": "闭环", "layer": "vague", "weight": 1.8},
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    result = runner.invoke(app, ["lex", "import", str(path)])
    assert result.exit_code == 0, result.output
    assert "2 条" in result.output
    assert "json" in result.output
    terms = {t.term: t for t in run_async(query_all(LexiconTerm))}
    assert set(terms) == {"抓手", "闭环"}
    assert terms["闭环"].layer == "vague"
    assert terms["闭环"].weight == 1.8


def test_lex_import_csv(workdir: Path) -> None:
    path = workdir / "terms.csv"
    path.write_text(
        "term,layer,match_mode,weight,replacement\n抓手,cliches,exact,1.5,做法\n",
        encoding="utf-8",
    )
    result = runner.invoke(app, ["lex", "import", str(path)])
    assert result.exit_code == 0, result.output
    assert "csv" in result.output
    term = run_async(query_all(LexiconTerm))[0]
    assert term.weight == 1.5
    assert term.replacement == "做法"


def test_lex_import_missing_file_exits_2(workdir: Path) -> None:
    result = runner.invoke(app, ["lex", "import", str(workdir / "nope.json")])
    assert result.exit_code == 2


def test_lex_import_broken_json_exits_2(workdir: Path) -> None:
    path = workdir / "bad.json"
    path.write_text("{", encoding="utf-8")
    result = runner.invoke(app, ["lex", "import", str(path)])
    assert result.exit_code == 2
    assert "invalid_import" in result.output


# —— 词库必须对 CLI 自己生效 ——
#
# 这一组测试守的是一条容易悄悄断掉的线：`lex add` 的 help 说「写入数据库，
# Web 与 API 共用」，如果 `analyze` / `rewrite` / `batch` 不读库，那 CLI 自己
# 就成不了"共用"的一员——用户加完词条回去评分发现没变，只会以为功能坏了。

# 命中三个内置套话：在当今社会 / 抓手 / 赋能
_SAMPLE = "在当今社会，我们要抓手，赋能整个生态。"


def _write_sample(workdir: Path) -> Path:
    p = workdir / "draft.md"
    p.write_text(_SAMPLE, encoding="utf-8")
    return p


def test_analyze_uses_custom_lexicon(workdir: Path) -> None:
    """`--lexicon cli` 里的自定义词条要真的参与评分。"""
    sample = _write_sample(workdir)
    baseline = runner.invoke(app, ["analyze", str(sample), "--json"])
    assert baseline.exit_code == 0, baseline.output
    assert "生态" not in baseline.output  # 内置词库不认这个词

    assert runner.invoke(app, ["lex", "add", "生态"]).exit_code == 0

    result = runner.invoke(app, ["analyze", str(sample), "--json", "--lexicon", "cli"])
    assert result.exit_code == 0, result.output
    assert "生态" in result.output


def test_analyze_honours_disabled_terms(workdir: Path) -> None:
    """停用的内置词条不再命中——不需要 --lexicon 也生效，这是全局开关。"""
    sample = _write_sample(workdir)
    assert runner.invoke(app, ["lex", "disable", "抓手"]).exit_code == 0

    result = runner.invoke(app, ["analyze", str(sample), "--json"])
    assert result.exit_code == 0, result.output
    assert "抓手" not in result.output
    assert "赋能" in result.output  # 没停用的照常命中


def test_analyze_unknown_lexicon_name_is_ignored(workdir: Path) -> None:
    """打错的词库名不该让评分命令整体失败（评分本身不依赖词库）。"""
    sample = _write_sample(workdir)
    result = runner.invoke(app, ["analyze", str(sample), "--json", "--lexicon", "不存在的库"])
    assert result.exit_code == 0, result.output
    assert "在当今社会" in result.output


def test_analyze_lexicon_accepts_id(workdir: Path) -> None:
    """`--lexicon` 也接受 id（Web 上拿到的是 id，脚本里会直接粘过来）。"""
    sample = _write_sample(workdir)
    assert runner.invoke(app, ["lex", "add", "生态"]).exit_code == 0
    lex = run_async(query_all(Lexicon))[0]

    result = runner.invoke(app, ["analyze", str(sample), "--json", "--lexicon", lex.id])
    assert result.exit_code == 0, result.output
    assert "生态" in result.output
