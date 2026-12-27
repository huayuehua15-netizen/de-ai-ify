"use client";

/**
 * Diff 视图（docs §10.4）：双栏 / 内联两种模式，顶部固定 score before → after。
 *
 * 配色沿用「红笔校对」的语义：不自然地变多（或译文新增的套话）= 朱红，
 * 变自然（删掉的套话）= 苔绿。注意这里的红是「删」，与常见 diff 习惯一致，
 * 但字色用的是朱红而非纯红，避免整屏看起来像报错。
 */

import { useMemo, useState } from "react";

import { computeDiff, diffStats } from "@/lib/diff";

export interface DiffViewProps {
  original: string;
  rewritten: string;
  scoreBefore: number | null;
  scoreAfter: number | null;
}

type Mode = "split" | "inline";

/** 增行：苔绿底；删行：朱红底 + 划线 */
const ADDED = "bg-moss-wash text-ink";
const REMOVED = "bg-vermilion-wash text-ink line-through decoration-vermilion/50";

export function DiffView({ original, rewritten, scoreBefore, scoreAfter }: DiffViewProps) {
  const [mode, setMode] = useState<Mode>("split");
  const parts = useMemo(() => computeDiff(original, rewritten), [original, rewritten]);
  const stats = useMemo(() => diffStats(parts), [parts]);

  const hasScore = scoreBefore !== null && scoreAfter !== null;
  const delta = hasScore ? scoreAfter - scoreBefore : 0;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {/* 分数：AI 味 before → after（Δ） */}
        {hasScore && (
          <span className="num inline-flex items-baseline gap-1 text-[12px] text-ink-soft">
            <span>AI 味 {scoreBefore}</span>
            <span aria-hidden className="text-ink-faint">
              →
            </span>
            <span
              className={
                delta < 0 ? "font-semibold text-moss" : delta > 0 ? "font-semibold text-rose" : ""
              }
            >
              {scoreAfter}
            </span>
            <span className="text-ink-faint">
              （{delta >= 0 ? "+" : ""}
              {delta}）
            </span>
          </span>
        )}

        <span className="num text-[11px] text-ink-faint">
          +{stats.added} / −{stats.removed} 字符
        </span>

        {/* 模式切换：方角、贴在一起像开关面板 */}
        <div className="ml-auto flex border border-rule-strong">
          {(["split", "inline"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={`px-2.5 py-1 text-[11px] transition-colors ${
                mode === m
                  ? "bg-ink text-paper-raised"
                  : "bg-transparent text-ink-soft hover:bg-paper-sunk hover:text-ink"
              } ${m === "split" ? "border-r border-rule-strong" : ""}`}
            >
              {m === "split" ? "双栏" : "内联"}
            </button>
          ))}
        </div>
      </div>

      {mode === "split" ? (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          <section className="flex flex-col gap-1">
            <h4 className="label-caps">原稿</h4>
            <div className="max-h-[300px] overflow-y-auto whitespace-pre-wrap break-words border border-rule bg-paper p-3 font-serif text-[13.5px] leading-[1.8] text-ink-soft">
              {parts
                .filter((p) => p.type !== "added")
                .map((p, i) => (
                  <span key={i} className={p.type === "removed" ? REMOVED : ""}>
                    {p.text}
                  </span>
                ))}
            </div>
          </section>
          <section className="flex flex-col gap-1">
            <h4 className="label-caps">改写稿</h4>
            <div className="max-h-[300px] overflow-y-auto whitespace-pre-wrap break-words border border-rule bg-paper p-3 font-serif text-[13.5px] leading-[1.8] text-ink">
              {parts
                .filter((p) => p.type !== "removed")
                .map((p, i) => (
                  <span key={i} className={p.type === "added" ? ADDED : ""}>
                    {p.text}
                  </span>
                ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="max-h-[300px] overflow-y-auto whitespace-pre-wrap break-words border border-rule bg-paper p-3 font-serif text-[13.5px] leading-[1.8] text-ink">
          {parts.map((p, i) => (
            <span key={i} className={p.type === "added" ? ADDED : p.type === "removed" ? REMOVED : ""}>
              {p.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
