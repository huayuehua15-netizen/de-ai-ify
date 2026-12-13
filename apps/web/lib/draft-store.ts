/**
 * 工作台草稿的本地持久化（刷新/误关标签页不丢正文）。
 *
 * 为什么要做：评分是本地秒回的，用户往往一边写一边看分数。刷新页面、
 * 或者从「历史」页点回来，编辑区就空了——对一篇正在改的长文是硬伤。
 * 批量页早就用 `?job=<id>` 把进度写进 URL，单篇这边却什么都没留。
 *
 * 边界（想清楚再进来改）：
 *   - **只存正文**，不存评分结果。评分是本地算的，重算一次比缓存一份更可信；
 *     而且 findings 里的下标一旦和正文错位，高亮就会错到别处去。
 *   - 用 `localStorage` 而不是服务端：原文默认不落库是本项目的核心隐私承诺
 *     （docs §8.2、README「隐私默认」）。浏览器本地存储是用户自己的设备，
 *     但它**同样会被读到**——所以工作台要显式提供「清空」，清空时连这份一起删。
 *   - 写入走节流：逐字符写 localStorage 会在长文上拖慢输入（同步 IO）。
 *   - 存的是 JSON（带版本号与时间戳），往后要加字段时能平滑升级；
 *     解析失败一律当「没有草稿」，不让坏数据把工作台卡死。
 */

/** 存储键：带项目前缀，避免与同域其它应用撞车。 */
export const DRAFT_KEY = "deaiify:draft:v1";

/** 草稿存进 localStorage 的结构。 */
export interface StoredDraft {
  /** 结构版本；读到别的版本就当没有（宁可丢草稿，也不猜字段语义） */
  v: 1;
  text: string;
  /** 最后写入时间（ISO 字符串，给人看的） */
  savedAt: string;
}

/** 低于这个长度的正文不值得存（多半是试着打两个字）。 */
export const MIN_DRAFT_CHARS = 8;

function storage(): Storage | null {
  // 隐私模式 / 禁用存储时访问 localStorage 会抛，包一层
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 读草稿；没有、坏了、版本不对都返回 null。 */
export function loadDraft(): StoredDraft | null {
  const store = storage();
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(DRAFT_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const d = parsed as Partial<StoredDraft>;
    if (d.v !== 1) return null;
    if (typeof d.text !== "string") return null;
    return {
      v: 1,
      text: d.text,
      savedAt: typeof d.savedAt === "string" ? d.savedAt : "",
    };
  } catch {
    return null;
  }
}

/**
 * 写草稿。正文过短（或为空）时**删掉**旧草稿而不是存空串——
 * 用户清空编辑区就是一个明确的意思表示。
 */
export function saveDraft(text: string, now: Date = new Date()): void {
  const store = storage();
  if (!store) return;
  try {
    if (text.trim().length < MIN_DRAFT_CHARS) {
      store.removeItem(DRAFT_KEY);
      return;
    }
    const payload: StoredDraft = { v: 1, text, savedAt: now.toISOString() };
    store.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // 配额满 / 被策略禁用：草稿是增强项，失败了不该影响写作
  }
}

/** 删除草稿（「清空」按钮与采纳撤销之外的显式动作都走它）。 */
export function clearDraft(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(DRAFT_KEY);
  } catch {
    // 同上，静默
  }
}

/** 把 ISO 时间转成「刚刚 / N 分钟前 / 具体日期」，给恢复提示用。 */
export function describeSavedAt(savedAt: string, now: Date = new Date()): string {
  if (!savedAt) return "上次编辑";
  const then = new Date(savedAt);
  if (Number.isNaN(then.getTime())) return "上次编辑";
  const diffMs = now.getTime() - then.getTime();
  if (diffMs < 0) return "刚刚";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return then.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}
