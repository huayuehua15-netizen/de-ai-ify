"use client";

/**
 * 风格管理页（docs §6.1、§10.1 的 /styles）。
 *
 * 内置 5 种风格只读展示；自定义风格保存一段注入 system prompt 的风格指令，
 * 保存后立即出现在工作台的风格选择器里（无需重启）。
 */

import { useCallback, useEffect, useState } from "react";

import Link from "next/link";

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

const INPUT =
  "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-800 outline-none transition-colors focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:focus:border-zinc-400";
const BTN_PRIMARY =
  "rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
const BTN_GHOST =
  "rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-900";
const BTN_DANGER =
  "rounded-lg border border-rose-300 px-3 py-2 text-sm text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950";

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
      const saved = editingId
        ? await updateStyle(editingId, payload)
        : await createStyle(payload);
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">风格管理</h1>
          <p className="mt-1 text-sm text-zinc-500">
            自定义风格 = 一段改写指令。保存后出现在工作台顶部，可与内置风格一起并行改写。
          </p>
        </div>
        <Link href="/" className={BTN_GHOST}>
          ← 回到编辑器
        </Link>
      </header>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {loading ? (
        <p className="py-8 text-center text-sm text-zinc-400">加载中…</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
          {/* 左：内置（只读）+ 自定义列表 */}
          <aside className="flex flex-col gap-3">
            <section className="rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <h2 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                内置风格（{builtin.length}）· 只读
              </h2>
              <ul className="flex flex-col gap-1">
                {builtin.map((s) => (
                  <li key={s.id} className="rounded-lg px-2 py-2">
                    <div className="flex items-center gap-2">
                      <span className="flex-1 truncate text-sm text-zinc-800 dark:text-zinc-200">
                        {s.name}
                      </span>
                      <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
                        {s.id}
                      </code>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500">{s.description}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-950">
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  自定义风格（{custom.length}）
                </h2>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-700 dark:hover:text-zinc-300"
                >
                  新建
                </button>
              </div>
              {custom.length === 0 ? (
                <p className="px-2 py-3 text-sm text-zinc-400">
                  还没有自定义风格。用右侧表单创建第一个。
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {custom.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => selectCustom(s)}
                        className={`flex w-full flex-col gap-0.5 rounded-lg px-2 py-2 text-left transition-colors ${
                          s.id === editingId
                            ? "bg-zinc-100 dark:bg-zinc-900"
                            : "hover:bg-zinc-50 dark:hover:bg-zinc-900/60"
                        }`}
                      >
                        <span className="truncate text-sm text-zinc-800 dark:text-zinc-200">
                          {s.name}
                        </span>
                        <span className="truncate text-xs text-zinc-500">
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
          <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
            <h2 className="text-base font-semibold text-zinc-800 dark:text-zinc-200">
              {editingId ? "编辑自定义风格" : "新建自定义风格"}
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              指令会拼进改写的 system prompt。写清「保留什么、删掉什么、句子多长」比抽象形容词有效。
            </p>

            <div className="mt-4 flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  名称（最多 {STYLE_NAME_MAX} 字）
                </span>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  maxLength={STYLE_NAME_MAX}
                  placeholder="例如：周报体"
                  className={INPUT}
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  一句话描述（最多 {STYLE_DESC_MAX} 字，选填）
                </span>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  maxLength={STYLE_DESC_MAX}
                  placeholder="例如：结论先行，短句，不要客套"
                  className={INPUT}
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                  风格指令（最多 {STYLE_PROMPT_MAX} 字）
                </span>
                <textarea
                  value={form.prompt}
                  onChange={(e) => setForm({ ...form, prompt: e.target.value })}
                  maxLength={STYLE_PROMPT_MAX}
                  rows={8}
                  placeholder="例如：每段不超过三句，先给结论再给依据；删掉“首先/其次/最后”这类过渡词；保留原文的数字与专有名词。"
                  className={`${INPUT} resize-y font-mono leading-relaxed`}
                />
                <span className="text-right text-[11px] text-zinc-400">
                  {form.prompt.length} / {STYLE_PROMPT_MAX}
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={busy}
                  className={BTN_PRIMARY}
                >
                  {busy ? "保存中…" : editingId ? "保存修改" : "创建风格"}
                </button>
                {editingId && (
                  <>
                    <button type="button" onClick={resetForm} className={BTN_GHOST}>
                      取消编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete()}
                      disabled={busy}
                      className={BTN_DANGER}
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
