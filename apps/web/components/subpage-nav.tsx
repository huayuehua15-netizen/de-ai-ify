import Link from "next/link";

/**
 * 子页面二级导航：所有非工作台页面共用一条，避免「进了模型设置页只能点浏览器后退」
 * 或只能先回编辑器再跳别的页。当前页用墨色实底标签标识并设 aria-current。
 */

const ITEMS = [
  { id: "home", href: "/", label: "编辑器" },
  { id: "batch", href: "/batch", label: "批量" },
  { id: "lexicon", href: "/lexicon", label: "词库" },
  { id: "styles", href: "/styles", label: "风格" },
  { id: "history", href: "/history", label: "历史" },
  { id: "settings", href: "/settings", label: "模型设置" },
] as const;

export type SubpageId = (typeof ITEMS)[number]["id"];

export function SubpageNav({ current }: { current: SubpageId }) {
  return (
    <nav aria-label="子页面导航" className="flex flex-wrap items-center gap-1.5">
      {ITEMS.map((item) => {
        const active = item.id === current;
        if (active) {
          return (
            <span
              key={item.id}
              aria-current="page"
              className="border border-ink bg-ink px-2.5 py-1 text-[12px] text-paper-raised"
            >
              {item.label}
            </span>
          );
        }
        return (
          <Link
            key={item.id}
            href={item.href}
            className="border border-rule-strong px-2.5 py-1 text-[12px] text-ink-soft transition-colors hover:border-ink-soft hover:bg-paper-sunk hover:text-ink"
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
