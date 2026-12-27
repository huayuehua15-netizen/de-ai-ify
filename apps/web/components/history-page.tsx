"use client";

/**
 * 改写历史页（docs §10.1 的 /history，M4）。
 *
 * 隐私语义（重点）：
 *   默认 never 模式只落哈希/长度/分数，stored_text 恒为 null——
 *   本页在这种情况下显示"看不到原文是设计如此"，而不是报错或空白。
 *   只有 DEAIIFY_STORE=optin 且当时勾选了保存，才会有原文。
 */

import { useCallback, useEffect, useRef, useState } from "react";

import Link from "next/link";

import {
  clearHistory,
  deleteHistoryItem,
  fetchHealth,
  fetchHistory,
  fetchStyles,
} from "@/lib/api";
import { styleDisplayLabel } from "@/lib/labels";
import { SubpageNav } from "@/components/subpage-nav";
import type { HistoryItem, StyleOut } from "@/lib/types";

/** 每页条数。后端单次上限 200，取 50 是「一屏半」的量：够看，又不至于首屏很慢。 */
const PAGE_SIZE = 50;

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 分数变化：降 = 好（moss），涨 = 差（朱红/rose）。delta 用全角括号包住。 */
function Delta({ before, after, delta }: { before: number; after: number; delta: number }) {
  const tone = after < before ? "text-moss" : after > before ? "text-rose" : "text-ink-soft";
  return (
    <span className="num inline-flex items-baseline gap-1 text-[12.5px] whitespace-nowrap">
      <span className="text-ink-faint">{before}</span>
      <span className="text-ink-faint">→</span>
      <span className={tone}>{after}</span>
      <span className={`text-[10.5px] ${delta === 0 ? "text-ink-faint" : tone}`}>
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
  /** 是否还有下一页。后端只给裸数组（无 total），所以用「上一页装满了」推断。 */
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  /**
   * 当前已加载条数，作为下一页的 offset。
   *
   * 用 ref 而不是读 `items.length`：`loadMore` 在 await 之后需要知道
   * "发请求那一刻的 offset"，而闭包里的 items 可能是旧的。
   */
  const offsetRef = useRef(0);

  /**
   * 后端的存储模式（`never` | `optin`）。
   *
   * 必须问 `/health` 而不是从记录里猜：`stored_text` 全为 null 有两种完全不同的
   * 原因——① 服务端是 never（隐私模式，本页就该显示"看不到原文是设计"）；
   * ② 服务端是 optin 但这些记录当时没勾「保存这次原文」。猜错会把②说成"隐私模式"，
   * 让用户以为系统坏了。拿不到就置 null，两种情况都不硬判。
   */
  const [storeMode, setStoreMode] = useState<string | null>(null);
  /** 风格目录：把历史里的 `natural` / 32 位 hex 自定义 id 映射回中文风格名 */
  const [styles, setStyles] = useState<StyleOut[]>([]);

  const reload = useCallback(async () => {
    try {
      const page = await fetchHistory(PAGE_SIZE, 0);
      setItems(page);
      offsetRef.current = page.length;
      setHasMore(page.length === PAGE_SIZE);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
    // 存储模式单独拉：它拿不到不该把历史列表一起打成错误态
    try {
      const h = await fetchHealth();
      if (typeof h.store_mode === "string") setStoreMode(h.store_mode);
    } catch {
      // 忽略：storeMode 保持 null，页面上不显示隐私判断
    }
  }, []);

  useEffect(() => {
    const h = setTimeout(() => void reload(), 0);
    fetchStyles()
      .then(setStyles)
      .catch(() => {
        // 风格目录失败不阻塞历史列表，label 工具会回落到内置中文名
      });
    return () => clearTimeout(h);
  }, [reload]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const next = await fetchHistory(PAGE_SIZE, offsetRef.current);
      // 按 id 去重：翻页期间若有新记录插入，offset 会错位导致重复返回上一页尾部的行
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...next.filter((i) => !seen.has(i.id))];
      });
      offsetRef.current += next.length;
      setHasMore(next.length === PAGE_SIZE);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingMore(false);
    }
  };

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
      // 就地摘掉这一行：整页重拉会把用户已经翻到的后几页一起丢掉，
      // 而删一行并不改变其余行的相对顺序。
      setItems((prev) => prev.filter((i) => i.id !== id));
      offsetRef.current = Math.max(0, offsetRef.current - 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  /** 已加载记录里是否有原文——只说明"有没有"，不说明"为什么没有" */
  const hasAnyText = items.some((i) => i.stored_text);
  /** 服务端确实是 never：没原文是设计，不是漏存 */
  const isNeverMode = storeMode === "never";
  /** 服务端是 optin 但有记录没原文：那次没勾「保存这次原文」，是正常选项 */
  const optinUnused = storeMode === "optin" && items.length > 0 && !hasAnyText;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-5 py-7">
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-3">
        <div>
          <p className="label-caps">History</p>
          <h1 className="display mt-1 text-[24px]">改写历史</h1>
          <p className="mt-1 text-[12px] text-ink-soft">
            {hasAnyText
              ? "已开启保存原文（optin）。可随时一键清空，清空后 SQLite 会回收文件页。"
              : isNeverMode
                ? "隐私模式：只记录分数与哈希，不保存原文内容。"
                : "只记录分数、字数与哈希；原文是否保存取决于每次改写时的勾选。"}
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
            // 这个按钮清的是整张表，不只是已加载的那几页；翻过页时必须说明，
            // 否则用户会以为"点了它只删屏幕上这些"。
            title={hasMore ? "清空全部历史（包含尚未加载的更早记录）" : "清空全部历史"}
            className="btn btn-danger"
          >
            {hasMore ? "一键清除全部" : "一键清除"}
          </button>
        </div>
      </header>

      <SubpageNav current="history" />

      {error && <div className="alert alert-rose">{error}</div>}

      {cleared !== null && <div className="alert alert-moss">已删除 {cleared} 条历史记录。</div>}

      {/* 隐私说明：only 在**确实**是 never 且已有记录时出现。
          optin 下"没勾保存"是正常选项，不能挂这条告示，否则用户会以为配置坏了。 */}
      {isNeverMode && items.length > 0 && !hasAnyText && (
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

      {/* optin 却全都没原文：不是错，是当时没勾。说清勾在哪里，别让人反复刷新 */}
      {optinUnused && (
        <div className="alert alert-sky">
          这些记录都没有原文：后端已开启 <code className="font-mono text-[11px]">optin</code>
          ，但每次改写时要在编辑器顶栏勾选「保存这次原文」才会落库。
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
                // data-id 只服务于 e2e：分页去重是"按 id"做的，而 id 不在可见文本里，
                // 从 DOM 上核对「一行都没重复」需要它（不参与任何逻辑）
                <tr key={it.id} data-id={it.id}>
                  <td className="num whitespace-nowrap text-[11.5px] text-ink-faint">
                    {fmtTime(it.created_at)}
                  </td>
                  <td>
                    <span
                      title={`风格 ID：${it.style}`}
                      className="inline-block max-w-[150px] truncate border border-rule-strong px-1.5 py-px align-middle text-[11px] text-ink-soft"
                    >
                      {styleDisplayLabel(it.style, styles)}
                    </span>
                  </td>
                  <td className="truncate font-mono text-[11px] text-ink-faint">{it.model || "—"}</td>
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
                      <span className="text-ink-faint">未保存</span>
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

      {/* 分页：后端不返回 total，只能"装满了就还有下一页"地往后翻 */}
      {hasMore && !loading && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore || busy}
            className="border border-rule-strong px-4 py-1.5 text-[11.5px] text-ink-soft hover:border-ink-soft hover:text-ink disabled:opacity-40"
          >
            {loadingMore ? "加载中…" : `加载更多（已显示 ${items.length} 条）`}
          </button>
        </div>
      )}

      <p className="text-[11px] text-ink-faint">
        {hasMore ? (
          <>
            已加载最近 {items.length} 条记录，还有更早的记录未显示。
          </>
        ) : (
          <>共 {items.length} 条记录。</>
        )}{" "}
        未保存原文的记录只保留文本哈希用于去重统计，无法还原原文。
      </p>
    </div>
  );
}
