"use client";

/**
 * 版本 Tabs（docs §10.1 底部）：多风格结果切换 + gate 徽章 + Δ 分数 + 重新评分 + 采纳。
 *
 * 每个版本是一张小样张：左侧风格名与闸门结论，右侧「重新评分 / 采纳」。
 * 选中态用左侧朱红竖线而不是整块换底色——整块换底色在三个并排时会像彩色按钮组，
 * 反而看不清当前在哪个。
 *
 * 「重新评分」为什么存在：SSE 里的 `score` 帧是**服务端在闸门那一刻**算的，
 * 用的是当时的词库组合；用户在页面上改了词库、或想确认分数不是缓存来的，
 * 就要能对已完成正文再算一次（纯本地、不花模型 token）。
 */

import type { GateStatus, RewriteVersion } from "@/lib/types";

const GATE_MARK: Record<GateStatus, { label: string; cls: string }> = {
  pass: { label: "通过", cls: "text-moss border-moss/45" },
  weak: { label: "弱通过", cls: "text-amber border-amber/45" },
  fail: { label: "未通过", cls: "text-rose border-rose/45" },
  off: { label: "未校验", cls: "text-ink-faint border-rule-strong" },
};

export interface VersionTabsProps {
  versions: RewriteVersion[];
  activeStyle: string | null;
  onSelect: (style: string) => void;
  onAdopt: (version: RewriteVersion) => void;
  /** 对已完成正文重新调 /analyze，刷新 scoreAfter / delta（不重新改写） */
  onRescore?: (version: RewriteVersion) => void;
  /** 正在重新评分的风格 id（按钮转「评分中…」并禁用，避免连点打爆限流） */
  rescoring?: string | null;
  /** style id → 展示名；自定义风格 id 是 32 位 hex，必须靠映射才能读 */
  labels?: Record<string, string>;
}

export function VersionTabs({
  versions,
  activeStyle,
  onSelect,
  onAdopt,
  onRescore,
  rescoring = null,
  labels,
}: VersionTabsProps) {
  if (versions.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {versions.map((v) => {
        const active = v.style === activeStyle;
        const mark = GATE_MARK[v.error ? "fail" : v.gate];
        const busy = rescoring === v.style;
        return (
          <div
            key={v.style}
            className={`animate-rise flex items-stretch border-l-2 bg-paper-raised transition-colors ${
              active
                ? "border-l-vermilion"
                : "border-l-rule-strong/60 hover:border-l-ink-faint"
            }`}
          >
            <button
              type="button"
              onClick={() => onSelect(v.style)}
              className="flex flex-col items-start gap-0.5 py-1.5 pl-2.5 pr-2 text-left"
            >
              <span className="flex items-center gap-1.5 text-[12.5px] text-ink">
                {labels?.[v.style] ?? v.style}
                {v.streaming && <span className="breathe h-1 w-1 rounded-full bg-sky" />}
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className={`border px-1 py-px text-[10px] leading-[1.4] ${
                    v.error ? GATE_MARK.fail.cls : mark.cls
                  }`}
                >
                  {v.error ? "出错" : mark.label}
                </span>
                {v.delta !== null && v.delta !== 0 && (
                  <span
                    className={`num text-[11px] ${
                      v.delta < 0 ? "text-moss" : "text-rose"
                    }`}
                    title={v.delta < 0 ? "AI 味下降" : "AI 味上升"}
                  >
                    {v.delta > 0 ? "+" : ""}
                    {v.delta}
                  </span>
                )}
              </span>
            </button>
            <span className="my-1 mr-1 flex items-center gap-1 self-center">
              {/* 重新评分：只对已完成正文出现；纯本地请求，最差花一次 /analyze */}
              {!v.streaming && !v.error && v.text && onRescore && (
                <button
                  type="button"
                  onClick={() => onRescore(v)}
                  disabled={rescoring !== null}
                  title={
                    rescoring !== null && !busy
                      ? "另一个版本正在重新评分，完成后再试"
                      : "对这段正文重新跑一次本地 8 维评分，刷新 Δ（不会重新请求模型）"
                  }
                  className="border border-rule-strong px-2 py-1 text-[11px] text-ink-soft transition-colors hover:border-ink hover:bg-paper-sunk hover:text-ink disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {busy ? "评分中…" : "重新评分"}
                </button>
              )}
              {!v.streaming && !v.error && v.text && (
                <button
                  type="button"
                  onClick={() => onAdopt(v)}
                  title="用这个版本覆盖编辑区"
                  className="border border-rule-strong px-2 py-1 text-[11px] text-ink-soft transition-colors hover:border-ink hover:bg-paper-sunk hover:text-ink"
                >
                  采纳
                </button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
