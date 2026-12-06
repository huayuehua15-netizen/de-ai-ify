"use client";

/**
 * 版本 Tabs（docs §10.1 底部）：多风格结果切换 + gate 徽章 + Δ 分数 + 采纳。
 *
 * 每个版本是一张小样张：左侧风格名与闸门结论，右侧采纳。选中态用左侧朱红竖线
 * 而不是整块换底色——整块换底色在三个并排时会像彩色按钮组，反而看不清当前在哪个。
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
  /** style id → 展示名；自定义风格 id 是 32 位 hex，必须靠映射才能读 */
  labels?: Record<string, string>;
}

export function VersionTabs({
  versions,
  activeStyle,
  onSelect,
  onAdopt,
  labels,
}: VersionTabsProps) {
  if (versions.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {versions.map((v) => {
        const active = v.style === activeStyle;
        const mark = GATE_MARK[v.error ? "fail" : v.gate];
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
            {!v.streaming && !v.error && v.text && (
              <button
                type="button"
                onClick={() => onAdopt(v)}
                title="用这个版本覆盖编辑区"
                className="my-1 mr-1 self-center border border-rule-strong px-2 py-1 text-[11px] text-ink-soft transition-colors hover:border-ink hover:bg-paper-sunk hover:text-ink"
              >
                采纳
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
