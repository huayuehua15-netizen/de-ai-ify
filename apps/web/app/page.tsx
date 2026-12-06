import { HealthBadge } from "@/components/health-badge";
import { Workspace } from "@/components/workspace";

/**
 * 首页：抬头 + 工作台 + 页脚。
 *
 * 视觉上刻意做成「校对台」而不是「SaaS 控制台」：双线页眉、宋体站名、
 * 右侧一枚细描边的引擎说明。产品是去 AI 味，界面自己不能长得像模板。
 */
export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="rule-double">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-3 px-5 py-2.5">
          <div className="flex items-baseline gap-3">
            <span className="display text-[19px] leading-none">de-ai-ify</span>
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

      <Workspace />

      <footer className="mt-auto border-t border-rule">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-2 text-[11px] text-ink-faint">
          <span>MIT License · 评分与词库全在本地，原文默认不落库</span>
          <span>
            API 文档默认关闭（<code className="font-mono text-ink-soft">deaiify serve --api-docs</code>{" "}
            打开）
          </span>
        </div>
      </footer>
    </div>
  );
}
