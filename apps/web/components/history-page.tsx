"use client";

/**
 * 改写历史页（docs §10.1 的 /history，M4）。
 *
 * 隐私语义（重点）：
 *   默认 never 模式只落哈希/长度/分数，stored_text 恒为 null——
 *   本页在这种情况下显示"看不到原文是设计如此"，而不是报错或空白。
 *   只有 DEAIIFY_STORE=optin 且当时勾选了保存，才会有原文。
 */

import { useCallback, useEffect, useState } from "react";

import Link from "next/link";

import { clearHistory, deleteHistoryItem, fetchHistory } from "@/lib/api";
import type { HistoryItem } from "@/lib/types";

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 分数变化：降 = 好（moss），涨 = 差（朱红/rose）。delta 用全角括号包住。 */
function Delta({ before, after, delta }: { before: number; after: number; delta: number }) {
  const better = after < before;
  return (
    <span className="num inline-flex items-baseline gap-1 text-[12.5px] whitespace-nowrap">
      <span className="text-ink-faint">{before}</span>
      <span className="text-ink-faint">→</span>
      <span className={better ? "text-moss" : "text-rose"}>{after}</span>
      <span className={`text-[10.5px] ${better ? "text-moss/70" : "text-rose/70"}`}>
        （{delta > 0 ? `+${delta}` : delta}）
      </span>
    </span>
  );
}

export function HistoryPage() {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cleared, setCleared] = useState<number | null>(null);

  const reload = useCallback(async () => {
    try {
      setItems(await fetchHistory(200));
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

  const handleClear = async () => {
    if (!confirm("清空全部改写历史？此操作不可撤销。")) return;
    setBusy(true);
    try {
      const res = await clearHistory();
      setCleared(res.deleted);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteOne = async (id: string) => {
    if (!confirm("删除这条历史记录？此操作不可撤销。")) return;
    setBusy(true);
    try {
      const res = await deleteHistoryItem(id);
      setCleared(res.deleted);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const hasAnyText = items.some((i) => i.stored_text);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 py-7">
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-3">
        <div>
          <p className="label-caps">History</p>
          <h1 className="display mt-1 text-[24px]">改写历史</h1>
          <p className="mt-1 text-[12px] text-ink-soft">
            {hasAnyText
              ? "已开启保存原文（optin）。可随时一键清空，清空后 SQLite 会回收文件页。"
              : "隐私模式：只记录分数与哈希，不保存原文内容。"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/" className="btn btn-line">
            ← 回到编辑器
          </Link>
          <button
            type="button"
            disabled={busy || items.length === 0}
            onClick={() => void handleClear()}
            className="btn btn-danger"
          >
            一键清除
          </button>
        </div>
      </header>

      {error && <div className="alert alert-rose">{error}</div>}

      {cleared !== null && <div className="alert alert-moss">已删除 {cleared} 条历史记录。</div>}

      {/* 隐私模式说明：never 模式下"看不到原文"是设计，必须说清而不是留空 */}
      {!hasAnyText && items.length > 0 && (
        <div className="alert alert-sky">
          <strong className="font-semibold">看不到原文是设计如此。</strong>
          当前为隐私模式（
          <code className="border border-sky/40 px-1 font-mono text-[11px]">
            DEAIIFY_STORE=never
          </code>
          ），数据库只保存文本哈希、长度和分数，不保存内容本身。 如需保存原文，先在后端把{" "}
          <code className="border border-sky/40 px-1 font-mono text-[11px]">DEAIIFY_STORE</code>{" "}
          设为 <code className="border border-sky/40 px-1 font-mono text-[11px]">optin</code>{" "}
          并重启 API，再回编辑器勾选顶栏的「保存这次原文」。
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-[12px] text-ink-faint">加载中…</p>
      ) : items.length === 0 ? (
        <div className="border border-dashed border-rule-strong px-6 py-12 text-center">
          <p className="display text-[15px] text-ink-soft">还没有改写记录</p>
          <p className="mt-1.5 text-[11.5px] text-ink-faint">
            去编辑器改写一段文本后，这里会显示分数变化。
          </p>
        </div>
      ) : (
        <div className="sheet overflow-x-auto">
          <table className="tbl min-w-[860px]">
            <thead>
              <tr>
                <th className="w-[136px]">时间</th>
                <th className="w-[92px]">风格</th>
                <th>模型</th>
                <th className="w-[142px]">AI 味变化</th>
                <th className="w-[64px] text-right">字数</th>
                <th>原文</th>
                <th className="w-[56px] text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id}>
                  <td className="num whitespace-nowrap text-[11.5px] text-ink-faint">
                    {fmtTime(it.created_at)}
                  </td>
                  <td>
                    <span className="border border-rule-strong px-1.5 py-px text-[11px] text-ink-soft">
                      {it.style}
                    </span>
                  </td>
                  <td className="truncate font-mono text-[11px] text-ink-faint">{it.model}</td>
                  <td>
                    <Delta before={it.score_before} after={it.score_after} delta={it.delta} />
                  </td>
                  <td className="num text-right text-[11.5px] text-ink-faint">{it.text_len}</td>
                  <td className="max-w-[260px] text-[11.5px]">
                    {it.stored_text ? (
                      <span title={it.stored_text} className="line-clamp-1 text-ink-soft">
                        {it.stored_text}
                      </span>
                    ) : (
                      <span className="text-ink-faint/70">未保存</span>
                    )}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteOne(it.id)}
                      title="只删这一条"
                      className="border-b border-dotted border-rose/60 px-1 text-[11px] text-rose hover:border-rose disabled:opacity-40"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-ink-faint">
        共 {items.length} 条记录。文本哈希用于去重统计，无法还原原文。
      </p>
    </div>
  );
}
