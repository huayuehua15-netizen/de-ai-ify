import { Workspace } from "@/components/workspace";

/**
 * 首页：工作台 + 页脚。品牌抬头由根布局的 SiteHeader 统一提供，子页面共用。
 *
 * 视觉上刻意做成「校对台」而不是「SaaS 控制台」：双线页眉、宋体站名、
 * 右侧一枚细描边的引擎说明。产品是去 AI 味，界面自己不能长得像模板。
 */
export default function Home() {
  return (
    <div className="flex flex-1 flex-col">
      <Workspace />

      <footer className="mt-auto border-t border-rule">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 text-[11px] text-ink-faint sm:px-5">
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
