"use client";

/**
 * 词库管理页（docs §10.1 的 /lexicon，M4）。
 *
 * 两块内容：
 *   ① 自定义词库：CRUD、导入导出、词条增删
 *   ② 内置词库：总数、只读词条清单（按语种/层折叠 + 筛选）、停用/恢复条目
 *      —— 停用后该词不再参与评分；没有清单时用户只能凭记忆默写原词。
 *
 * 词条归属 layer 决定喂给引擎哪个检测器——UI 里用中文名而非 id，
 * 避免用户面对 cliches/connectives 这类内部标识。
 */

import { useCallback, useEffect, useRef, useState } from "react";

import Link from "next/link";
import { SubpageNav } from "@/components/subpage-nav";

import {
  addLexiconTerms,
  createLexicon,
  deleteLexicon,
  deleteLexiconTerm,
  exportLexicon,
  fetchBuiltinInfo,
  fetchLexicons,
  importLexicon,
  setBuiltinDisabled,
  updateLexicon,
} from "@/lib/api";
import type { BuiltinInfo, Lexicon, LexiconTerm, MatchMode } from "@/lib/types";

/** 引擎层 id → 用户可读名（顺序与检测器矩阵一致） */
const LAYER_LABEL: Record<string, string> = {
  cliches: "套话短语",
  connectives: "连接词",
  templates: "模板句式（正则）",
  vague: "空泛表达",
  personal: "口语/个性化",
};

const MODE_LABEL: Record<MatchMode, string> = {
  exact: "精确",
  contains: "包含",
  regex: "正则",
};

export function LexiconPage() {
  const [lexicons, setLexicons] = useState<Lexicon[]>([]);
  const [builtin, setBuiltin] = useState<BuiltinInfo | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [lex, info] = await Promise.all([fetchLexicons(), fetchBuiltinInfo()]);
      setLexicons(lex);
      setBuiltin(info);
      setError(null);
      // 选中项失效时回退到第一项
      setSelectedId((prev) =>
        prev && lex.some((l) => l.id === prev) ? prev : (lex[0]?.id ?? null),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const h = setTimeout(() => void reload(), 0);
    return () => clearTimeout(h);
  }, [reload]);

  const selected = lexicons.find((l) => l.id === selectedId) ?? null;

  const handleCreate = async (name: string, lang: string) => {
    setBusy(true);
    try {
      const lex = await createLexicon({ name, lang });
      await reload();
      setSelectedId(lex.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (lex: Lexicon) => {
    if (!confirm(`删除词库「${lex.name}」及其 ${lex.terms.length} 条词条？此操作不可撤销。`)) {
      return;
    }
    setBusy(true);
    try {
      await deleteLexicon(lex.id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-5 py-7">
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-3">
        <div>
          <p className="label-caps">Lexicons</p>
          <h1 className="display mt-1 text-[24px]">词库管理</h1>
          <p className="mt-1 max-w-[56ch] text-[12px] leading-relaxed text-ink-soft">
            自定义词库参与评分；内置词库可浏览、停用条目。改动即时生效，无需重启。
          </p>
        </div>
        <Link href="/" className="btn btn-line">
          ← 回到编辑器
        </Link>
      </header>

      <SubpageNav current="lexicon" />

      {error && <div className="alert alert-rose">{error}</div>}

      {loading ? (
        <p className="py-12 text-center text-[12px] text-ink-faint">加载中…</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          {/* 左：词库列表 */}
          <aside className="flex flex-col gap-3">
            <div className="sheet px-3 py-3">
              <h2 className="label-caps mb-2">自定义词库（{lexicons.length}）</h2>
              {lexicons.length === 0 ? (
                <p className="py-2 text-[11.5px] leading-relaxed text-ink-faint">
                  还没有自定义词库。在下方新建一个。
                </p>
              ) : (
                <ul className="flex flex-col">
                  {lexicons.map((lex) => (
                    <li key={lex.id} className="border-t border-rule first:border-t-0">
                      <button
                        type="button"
                        onClick={() => setSelectedId(lex.id)}
                        aria-current={lex.id === selectedId || undefined}
                        className={`flex w-full items-center gap-2 border-l-2 py-2 pl-2 text-left transition-colors ${
                          lex.id === selectedId
                            ? "border-l-vermilion bg-vermilion-wash/50"
                            : "border-l-transparent hover:bg-paper-sunk/70"
                        }`}
                      >
                        <span className="display flex-1 truncate text-[13px]">{lex.name}</span>
                        <span className="num text-[10.5px] text-ink-faint">
                          {lex.terms.length}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <CreateLexiconForm busy={busy} onCreate={handleCreate} />
            </div>

            {builtin && (
              <BuiltinPanel
                info={builtin}
                busy={busy}
                onChange={async (terms, disabled) => {
                  setBusy(true);
                  try {
                    const res = await setBuiltinDisabled(terms, disabled);
                    setBuiltin({ ...builtin, disabled: res.disabled });
                    return true;
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                    return false;
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            )}
          </aside>

          {/* 右：选中词库详情 */}
          <section className="min-w-0">
            {selected ? (
              <LexiconDetail
                key={selected.id}
                lex={selected}
                busy={busy}
                onChanged={reload}
                onDelete={handleDelete}
                onError={setError}
              />
            ) : (
              <div className="border border-dashed border-rule-strong px-6 py-12 text-center">
                <p className="display text-[15px] text-ink-soft">左侧选择一个词库</p>
                <p className="mt-1.5 text-[11.5px] text-ink-faint">或新建一个</p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/* ============================================================ */

function CreateLexiconForm({
  busy,
  onCreate,
}: {
  busy: boolean;
  onCreate: (name: string, lang: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [lang, setLang] = useState("zh");
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 w-full border border-dashed border-rule-strong py-1.5 text-[11px] text-ink-faint transition-colors hover:border-ink-soft hover:text-ink"
      >
        + 新建词库
      </button>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-rule pt-2.5">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-label="词库名称"
        placeholder="词库名称，如「公司黑话」"
        className="field py-1 text-[12px]"
        autoFocus
      />
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value)}
        aria-label="词库语言"
        className="field py-1 text-[12px]"
      >
        <option value="zh">中文</option>
        <option value="en">英文</option>
      </select>
      <div className="flex gap-1.5">
        <button
          type="button"
          disabled={!name.trim() || busy}
          onClick={async () => {
            await onCreate(name.trim(), lang);
            setName("");
            setOpen(false);
          }}
          className="btn btn-solid flex-1"
        >
          创建
        </button>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-line">
          取消
        </button>
      </div>
    </div>
  );
}

/* ============================================================ */

function BuiltinPanel({
  info,
  busy,
  onChange,
}: {
  info: BuiltinInfo;
  busy: boolean;
  /** 返回是否成功：失败时调用方不要清空输入，免得用户重打一遍 */
  onChange: (terms: string[], disabled: boolean) => Promise<boolean>;
}) {
  const [input, setInput] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [lang, setLang] = useState<"zh" | "en">("zh");
  const [layer, setLayer] = useState<string>("");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const groups = info.groups ?? [];
  const langs = Array.from(new Set(groups.map((g) => g.lang)));
  const layers = Array.from(new Set(groups.map((g) => g.layer)));
  const activeLang = langs.includes(lang) ? lang : (langs[0] ?? "zh");

  const disabledSet = new Set(info.disabled);
  const q = query.trim().toLowerCase();
  const visible = groups
    .filter((g) => g.lang === activeLang && (!layer || g.layer === layer))
    .map((g) => ({
      ...g,
      shown: q ? g.terms.filter((t) => t.toLowerCase().includes(q)) : g.terms,
    }))
    .filter((g) => g.shown.length > 0);

  const toggleGroup = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="sheet px-3 py-3">
      <h2 className="label-caps">内置词库</h2>
      <p className="mt-1 mb-2 text-[10.5px] leading-snug text-ink-faint">
        共 <span className="num">{info.total}</span> 条。停用后该词不再扣分（对所有人生效）。
      </p>

      {/* 只读浏览：此前这里只给一个总数，用户要停用某条得凭记忆默写出原词 */}
      {groups.length > 0 && (
        <div className="mb-2 border-b border-rule pb-2">
          <button
            type="button"
            onClick={() => setBrowsing((v) => !v)}
            aria-expanded={browsing}
            // 展开后按钮文字会从「浏览词条清单」变成「收起词条清单」，用文字定位的
            // 用例会在点完之后失效（元素还在，可访问名变了）。测试改用这个固定锚点。
            data-testid="builtin-browse-toggle"
            className="flex w-full items-center justify-between text-[11.5px] text-ink-soft hover:text-ink"
          >
            <span>{browsing ? "收起词条清单" : "浏览词条清单（只读）"}</span>
            <span className="num text-[10.5px] text-ink-faint">{browsing ? "▾" : "▸"}</span>
          </button>

          {browsing && (
            <div className="mt-2 flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {langs.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={activeLang === g}
                    onClick={() => setLang(g as "zh" | "en")}
                    className={`border px-1.5 py-px text-[10.5px] ${
                      activeLang === g
                        ? "border-ink bg-ink text-paper"
                        : "border-rule-strong text-ink-soft hover:border-ink-soft"
                    }`}
                  >
                    {g === "zh" ? "中文" : "英文"}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={layer === ""}
                  onClick={() => setLayer("")}
                  data-testid="builtin-layer-all"
                  className={`border px-1.5 py-px text-[10.5px] ${
                    layer === ""
                      ? "border-ink bg-ink text-paper"
                      : "border-rule-strong text-ink-soft hover:border-ink-soft"
                  }`}
                >
                  全部层
                </button>
                {layers.map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={layer === l}
                    onClick={() => setLayer(l)}
                    data-testid={`builtin-layer-${l}`}
                    className={`border px-1.5 py-px text-[10.5px] ${
                      layer === l
                        ? "border-ink bg-ink text-paper"
                        : "border-rule-strong text-ink-soft hover:border-ink-soft"
                    }`}
                  >
                    {LAYER_LABEL[l] ?? l}
                  </button>
                ))}
              </div>

              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选词条…"
                aria-label="筛选内置词条"
                className="field py-1 text-[11.5px]"
              />

              <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
                {visible.length === 0 && (
                  <p className="py-2 text-center text-[10.5px] text-ink-faint">没有匹配的词条</p>
                )}
                {visible.map((g) => {
                  const key = `${g.layer}:${g.lang}`;
                  const open = expanded.has(key) || Boolean(q);
                  return (
                    <div key={key}>
                      <button
                        type="button"
                        onClick={() => toggleGroup(key)}
                        aria-expanded={open}
                        // 分组头和上方的层筛选 chip 用的是同一个标签文字，按可访问名
                        // 定位会撞成两处；给分组头一个稳定 id 供 e2e 精确定位。
                        data-testid={`builtin-group-${key}`}
                        className="flex w-full items-center justify-between text-[10.5px] text-ink-faint hover:text-ink-soft"
                      >
                        <span>
                          {LAYER_LABEL[g.layer] ?? g.layer}
                          <span className="num ml-1">
                            {q ? `${g.shown.length}/${g.count}` : g.count}
                          </span>
                        </span>
                        <span>{open ? "▾" : "▸"}</span>
                      </button>
                      {open && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {g.shown.map((t) => (
                            <span
                              key={t}
                              className={`border px-1 py-px text-[10px] ${
                                disabledSet.has(t)
                                  ? "border-rose/40 text-ink-faint line-through"
                                  : "border-rule-strong text-ink-soft"
                              }`}
                            >
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex gap-1.5">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入要停用的词"
          aria-label="输入要停用的词"
          className="field py-1 text-[11.5px]"
        />
        <button
          type="button"
          disabled={!input.trim() || busy}
          onClick={async () => {
            const ok = await onChange([input.trim()], true);
            if (ok) setInput("");
          }}
          className="btn btn-line shrink-0 py-1"
        >
          停用
        </button>
      </div>
      {info.disabled.length > 0 && (
        <div className="mt-2 flex flex-col gap-1">
          <span className="text-[10.5px] text-ink-faint">已停用 {info.disabled.length} 条：</span>
          <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
            {info.disabled.map((t) => (
              <button
                key={t}
                type="button"
                title="点击恢复"
                disabled={busy}
                onClick={() => void onChange([t], false)}
                className="border border-rule-strong px-1 py-px text-[10.5px] text-ink-soft transition-colors hover:border-rose hover:text-rose"
              >
                {t} ✕
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================ */

function LexiconDetail({
  lex,
  busy,
  onChanged,
  onDelete,
  onError,
}: {
  lex: Lexicon;
  busy: boolean;
  onChanged: () => Promise<void>;
  onDelete: (lex: Lexicon) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [term, setTerm] = useState("");
  const [layer, setLayer] = useState("cliches");
  const [mode, setMode] = useState<MatchMode>("exact");
  const [adding, setAdding] = useState(false);
  const [metaOpen, setMetaOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importFormat, setImportFormat] = useState<"csv" | "json">("csv");
  const fileRef = useRef<HTMLInputElement>(null);

  const handleAdd = async () => {
    if (!term.trim()) return;
    setAdding(true);
    try {
      await addLexiconTerms(lex.id, [{ term: term.trim(), layer, match_mode: mode }]);
      setTerm("");
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  const handleExport = async (fmt: "csv" | "json") => {
    try {
      const text = await exportLexicon(lex.id, fmt);
      const blob = new Blob([text], {
        type: fmt === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lexicon-${lex.name}.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="sheet flex flex-col gap-4 px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="display text-[19px]">{lex.name}</h2>
          <p className="mt-0.5 text-[11px] text-ink-faint">
            {lex.lang === "zh" ? "中文" : "英文"} · <span className="num">{lex.terms.length}</span>{" "}
            条词条
            {lex.description ? ` · ${lex.description}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setMetaOpen((v) => !v)}
            className="btn btn-line py-1"
          >
            {metaOpen ? "收起编辑" : "编辑信息"}
          </button>
          <button
            type="button"
            onClick={() => void handleExport("csv")}
            className="btn btn-line py-1"
          >
            导出 CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport("json")}
            className="btn btn-line py-1"
          >
            导出 JSON
          </button>
          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            className="btn btn-line py-1"
          >
            导入
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onDelete(lex)}
            className="btn btn-danger ml-1 py-1"
          >
            删除词库
          </button>
        </div>
      </div>

      {/* 元信息编辑（改名 / 描述 / 语言） */}
      {metaOpen && (
        <MetaEditor
          lex={lex}
          busy={busy}
          onSaved={async () => {
            setMetaOpen(false);
            await onChanged();
          }}
          onError={onError}
        />
      )}

      {/* 导入区 */}
      {importOpen && (
        <div className="flex flex-col gap-2 border border-rule bg-paper-sunk/60 px-3 py-3">
          <div className="flex items-center gap-2">
            <select
              value={importFormat}
              onChange={(e) => setImportFormat(e.target.value as "csv" | "json")}
              aria-label="导入文件格式"
              className="field w-auto py-1 text-[11.5px]"
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
            <input
              ref={fileRef}
              type="file"
              aria-label="选择要导入的词库文件"
              accept={importFormat === "csv" ? ".csv,text/csv" : ".json,application/json"}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setImportText(await f.text());
              }}
              className="flex-1 text-[11px] text-ink-faint file:mr-2 file:border-0 file:bg-paper-sunk file:px-2 file:py-1 file:text-[11px] file:text-ink-soft"
            />
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={4}
            placeholder={
              importFormat === "csv"
                ? "term,layer,match_mode,weight,replacement\n抓手,cliches,exact,1.0,\n闭环,cliches,exact,,说清楚结果"
                : '{"terms": [{"term": "抓手", "layer": "cliches"}]}'
            }
            className="field font-mono text-[11.5px] leading-relaxed"
          />
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={!importText.trim() || busy}
              onClick={async () => {
                try {
                  await importLexicon(lex.id, importFormat, importText);
                  setImportText("");
                  setImportOpen(false);
                  await onChanged();
                } catch (err) {
                  onError(err instanceof Error ? err.message : String(err));
                }
              }}
              className="btn btn-solid py-1"
            >
              确认导入
            </button>
            <button type="button" onClick={() => setImportOpen(false)} className="btn btn-line py-1">
              取消
            </button>
          </div>
        </div>
      )}

      {/* 新增词条 */}
      <div className="flex flex-wrap items-end gap-2 border-t border-rule pt-3">
        <label className="flex min-w-[180px] flex-1 flex-col gap-1">
          <span className="label-caps">词条</span>
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleAdd();
            }}
            placeholder="如：抓手 / 赋能.{0,6}生态"
            className="field py-1 font-mono text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label-caps">检测层</span>
          <select
            value={layer}
            onChange={(e) => setLayer(e.target.value)}
            className="field w-auto py-1 text-[11.5px]"
          >
            {Object.entries(LAYER_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="label-caps">匹配</span>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as MatchMode)}
            className="field w-auto py-1 text-[11.5px]"
          >
            {Object.entries(MODE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!term.trim() || adding}
          onClick={() => void handleAdd()}
          className="btn btn-solid"
        >
          {adding ? "添加中…" : "添加"}
        </button>
      </div>

      {/* 词条列表 */}
      {lex.terms.length === 0 ? (
        <p className="py-8 text-center text-[11.5px] text-ink-faint">
          还没有词条。用上方表单添加，或导入 CSV/JSON。
        </p>
      ) : (
        <div className="overflow-x-auto border border-rule">
          <table className="tbl min-w-[620px]">
            <thead>
              <tr>
                <th>词条</th>
                <th className="w-[104px]">检测层</th>
                <th className="w-[64px]">匹配</th>
                <th className="w-[56px] text-right">权重</th>
                <th>建议</th>
                <th className="w-[52px]" />
              </tr>
            </thead>
            <tbody>
              {lex.terms.map((t) => (
                <TermRow
                  key={t.id}
                  term={t}
                  lexiconId={lex.id}
                  onDeleted={onChanged}
                  onError={onError}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function MetaEditor({
  lex,
  busy,
  onSaved,
  onError,
}: {
  lex: Lexicon;
  busy: boolean;
  onSaved: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [name, setName] = useState(lex.name);
  const [description, setDescription] = useState(lex.description ?? "");
  const [lang, setLang] = useState(lex.lang);
  const [saving, setSaving] = useState(false);

  // 三处都没改就不发请求，避免 PATCH 空 body 撞上后端的 invalid_request
  const dirty =
    name.trim() !== lex.name ||
    description.trim() !== (lex.description ?? "") ||
    lang !== lex.lang;

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await updateLexicon(lex.id, {
        name: name.trim(),
        description: description.trim() ? description.trim() : null,
        lang,
      });
      await onSaved();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 border border-rule bg-paper-sunk/60 px-3 py-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[180px] flex-1 flex-col gap-1">
          <span className="label-caps">名称</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="field py-1 text-[12px]"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="label-caps">语言</span>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className="field w-auto py-1 text-[11.5px]"
          >
            <option value="zh">中文</option>
            <option value="en">英文</option>
          </select>
        </label>
        <button
          type="button"
          disabled={!dirty || !name.trim() || saving || busy}
          onClick={() => void handleSave()}
          className="btn btn-solid"
        >
          {saving ? "保存中…" : "保存"}
        </button>
      </div>
      <label className="flex flex-col gap-1">
        <span className="label-caps">描述（可选）</span>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="这个词库用来抓什么，如「公司内部黑话」"
          className="field py-1 text-[12px]"
        />
      </label>
    </div>
  );
}

function TermRow({
  term,
  lexiconId,
  onDeleted,
  onError,
}: {
  term: LexiconTerm;
  lexiconId: string;
  onDeleted: () => Promise<void>;
  onError: (msg: string) => void;
}) {
  return (
    <tr>
      <td className="font-mono text-[11.5px] text-ink">{term.term}</td>
      <td className="text-[11px] text-ink-faint">{LAYER_LABEL[term.layer] ?? term.layer}</td>
      <td className="text-[11px] text-ink-faint">{MODE_LABEL[term.match_mode]}</td>
      <td className="num text-right text-[11px] text-ink-faint">{term.weight}</td>
      <td className="max-w-[200px] truncate text-[11px] text-ink-faint">
        {term.replacement || "—"}
      </td>
      <td className="text-right">
        <button
          type="button"
          onClick={async () => {
            try {
              await deleteLexiconTerm(lexiconId, term.id);
              await onDeleted();
            } catch (err) {
              onError(err instanceof Error ? err.message : String(err));
            }
          }}
          className="border-b border-dotted border-rose/50 text-[10.5px] text-rose hover:border-rose"
          title="删除该词条"
        >
          删除
        </button>
      </td>
    </tr>
  );
}
