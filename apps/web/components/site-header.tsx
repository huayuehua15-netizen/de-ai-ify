import { HealthBadge } from "@/components/health-badge";

/**
 * 全站品牌页眉：所有页面共用一条，避免子页面「进了设置页就找不到自己是谁」。
 *
 * 视觉上是校对台的抬头：朱红「校」方章 + 宋体站名 + 引擎状态。
 * 放在根布局里而不是各页复制：页面只负责自己的标题与正文。
 */
export function SiteHeader() {
  return (
    <header className="rule-double">
      <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-7 w-7 shrink-0 -rotate-2 items-center justify-center rounded-[2px] bg-vermilion p-[2px]"
          >
            <span className="flex h-full w-full items-center justify-center border border-paper-raised/80 font-serif text-[13px] font-semibold leading-none text-paper-raised">
              校
            </span>
          </span>
          <span className="display text-[20px] leading-none tracking-[-0.015em]">de-ai-ify</span>
          <span className="label-caps hidden sm:inline">去 AI 味 · 校对台</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden text-[11px] text-ink-faint md:inline">
            可解释评分 · 本地引擎 · 默认不留原文
          </span>
          <HealthBadge />
        </div>
      </div>
    </header>
  );
}
