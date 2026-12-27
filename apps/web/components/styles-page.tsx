"use client";

/**
 * 风格管理页（docs §6.1、§10.1 的 /styles）。
 *
 * 内置 5 种风格只读展示；自定义风格保存一段注入 system prompt 的风格指令，
 * 保存后立即出现在工作台的风格选择器里（无需重启）。
 */

import { useCallback, useEffect, useState } from "react";

import Link from "next/link";
import { SubpageNav } from "@/components/subpage-nav";

import { createStyle, deleteStyle, fetchStyles, updateStyle } from "@/lib/api";
import {
  STYLE_DESC_MAX,
  STYLE_NAME_MAX,
  STYLE_PROMPT_MAX,
  toStylePayload,
  validateStyleForm,
  type StyleFormValues,
} from "@/lib/styles";
import type { StyleOut } from "@/lib/types";

const EMPTY_FORM: StyleFormValues = { name: "", description: "", prompt: "" };

export function StylesPage() {
  const [styles, setStyles] = useState<StyleOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** null = 新建；否则为正在编辑的自定义风格 id */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<StyleFormValues>(EMPTY_FORM);

  const reload = useCallback(async () => {
    try {
      setStyles(await fetchStyles());
      setError(null);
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

  const builtin = styles.filter((s) => s.builtin);
  const custom = styles.filter((s) => !s.builtin);

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setNotice(null);
    setError(null);
  };

  const selectCustom = (style: StyleOut) => {
    setEditingId(style.id);
    setForm({
      name: style.name,
      description: style.description,
      prompt: style.prompt ?? "",
    });
    setNotice(null);
    setError(null);
  };

  const handleSave = async () => {
    const invalid = validateStyleForm(form);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const payload = toStylePayload(form);
      const saved = editingId ? await updateStyle(editingId, payload) : await createStyle(payload);
      const list = await fetchStyles();
      setStyles(list);
      setEditingId(saved.id);
      setForm({
        name: saved.name,
        description: saved.description ?? "",
        prompt: saved.prompt ?? "",
      });
      setError(null);
      setNotice(editingId ? "已保存修改" : "已创建，可回到编辑器勾选使用");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!editingId) return;
    const target = styles.find((s) => s.id === editingId);
    if (!confirm(`删除风格「${target?.name ?? editingId}」？已生成的改写结果不受影响。`)) {
      return;
    }
    setBusy(true);
    try {
      await deleteStyle(editingId);
      setStyles(await fetchStyles());
      resetForm();
      setNotice("已删除");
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
          <p className="label-caps">Styles</p>
          <h1 className="display mt-1 text-[24px]">风格管理</h1>
          <p className="mt-1 max-w-[52ch] text-[12px] leading-relaxed text-ink-soft">
            自定义风格 = 一段改写指令。保存后出现在工作台顶部，可与内置风格一起并行改写。
          </p>
        </div>
        <Link href="/" className="btn btn-line">
          ← 回到编辑器
        </Link>
      </header>

      <SubpageNav current="styles" />

      {error && <div className="alert alert-rose">{error}</div>}
      {notice && <div className="alert alert-moss">{notice}</div>}

      {loading ? (
        <p className="py-12 text-center text-[12px] text-ink-faint">加载中…</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* 左：内置（只读）+ 自定义列表 */}
          <aside className="flex flex-col gap-3">
            <section className="sheet px-3 py-3">
              <h2 className="label-caps mb-2">内置风格（{builtin.length}）· 只读</h2>
              <ul className="flex flex-col">
                {builtin.map((s) => (
                  <li key={s.id} className="border-t border-rule py-2 first:border-t-0 first:pt-0">
                    <div className="flex items-baseline gap-2">
                      <span className="display flex-1 truncate text-[13.5px]">{s.name}</span>
                      <code className="font-mono text-[10px] text-ink-faint">{s.id}</code>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-ink-faint">{s.description}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="sheet px-3 py-3">
              <div className="mb-2 flex items-baseline justify-between">
                <h2 className="label-caps">自定义风格（{custom.length}）</h2>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[11px] text-ink-soft underline decoration-dotted underline-offset-2 hover:text-vermilion"
                >
                  新建
                </button>
              </div>
              {custom.length === 0 ? (
                <p className="py-3 text-[11.5px] leading-relaxed text-ink-faint">
                  还没有自定义风格。用右侧表单创建第一个。
                </p>
              ) : (
                <ul className="flex flex-col">
                  {custom.map((s) => (
                    <li key={s.id} className="border-t border-rule first:border-t-0">
                      <button
                        type="button"
                        onClick={() => selectCustom(s)}
                        aria-current={s.id === editingId || undefined}
                        className={`flex w-full flex-col gap-0.5 border-l-2 py-2 pl-2 text-left transition-colors ${
                          s.id === editingId
                            ? "border-l-vermilion bg-vermilion-wash/50"
                            : "border-l-transparent hover:bg-paper-sunk/70"
                        }`}
                      >
                        <span className="display truncate text-[13px]">{s.name}</span>
                        <span className="truncate text-[11px] text-ink-faint">
                          {s.description || "（无描述）"}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>

          {/* 右：新建/编辑表单 */}
          <section className="sheet px-5 py-5">
            <h2 className="display text-[16px]">
              {editingId ? "编辑自定义风格" : "新建自定义风格"}
            </h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-faint">
              指令会拼进改写的 system prompt。写清「保留什么、删掉什么、句子多长」比抽象形容词有效。
            </p>

            <div className="mt-5 flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="label-caps">名称（最多 {STYLE_NAME_MAX} 字）</span>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  maxLength={STYLE_NAME_MAX}
                  placeholder="例如：周报体"
                  className="field"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="label-caps">一句话描述（最多 {STYLE_DESC_MAX} 字，选填）</span>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  maxLength={STYLE_DESC_MAX}
                  placeholder="例如：结论先行，短句，不要客套"
                  className="field"
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="label-caps">风格指令（最多 {STYLE_PROMPT_MAX} 字）</span>
                <textarea
                  value={form.prompt}
                  onChange={(e) => setForm({ ...form, prompt: e.target.value })}
                  maxLength={STYLE_PROMPT_MAX}
                  rows={8}
                  placeholder="例如：每段不超过三句，先给结论再给依据；删掉“首先/其次/最后”这类过渡词；保留原文的数字与专有名词。"
                  className="field resize-y font-serif text-[13px] leading-[1.75]"
                />
                <span className="num text-right text-[10.5px] text-ink-faint">
                  {form.prompt.length} / {STYLE_PROMPT_MAX}
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={busy}
                  className="btn btn-solid"
                >
                  {busy ? "保存中…" : editingId ? "保存修改" : "创建风格"}
                </button>
                {editingId && (
                  <>
                    <button type="button" onClick={resetForm} className="btn btn-line">
                      取消编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      disabled={busy}
                      className="btn btn-danger ml-auto"
                    >
                      删除
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
