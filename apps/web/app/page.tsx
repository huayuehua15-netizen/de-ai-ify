import { HealthBadge } from "@/components/health-badge";
import { Workspace } from "@/components/workspace";

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col bg-background font-sans">
      <header className="border-b border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-lg font-semibold tracking-tight">de-ai-ify</span>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
              可解释评分 · 本地引擎
            </span>
          </div>
          <HealthBadge />
        </div>
      </header>

      <Workspace />

      <footer className="border-t border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-zinc-500">
          <span>MIT License · 隐私模式：评分纯本地，默认不保存原文</span>
          <span>
            API 文档默认关闭（<code className="font-mono">deaiify serve --api-docs</code> 打开）
          </span>
        </div>
      </footer>
    </div>
  );
}
