/**
 * 多选上限（与后端契约对齐，docs §7.1）。
 *
 * `apps/api/src/deaiify/api/schemas.py` 里三个请求体都写了上限：
 *   - `RewriteRequest.styles`     `max_length=6`
 *   - `AnalyzeRequest.lexicon_ids` / `RewriteRequest.lexicon_ids` / `BatchRequest.lexicon_ids`
 *     `max_length=20`
 *
 * 前端原来只是 `[...prev, id]` 无限追加。内置 5 种风格 + 2 个自定义风格时，
 * 用户全勾上就是 7 个 → pydantic 直接 422，界面上只看到一句
 * 「改写失败：…」——多选控件自己造出来的错误，却在提交时才炸。
 * 这里把上限集中成常量与一个纯函数，UI 在勾选时就知道到头了。
 */

/** 单次改写最多几个风格（`RewriteRequest.styles` 的 max_length）。 */
export const MAX_STYLES = 6;

/** 单次请求最多引用几个自定义词库（三个请求体统一 max_length=20）。 */
export const MAX_LEXICONS = 20;

/**
 * 带上限的勾选切换：已选中则取消；未选中且未到上限则追加；到上限则原样返回。
 *
 * 返回同一个数组引用（而非新数组）表示「什么都没变」——调用方据此判断
 * 要不要给「已达上限」的提示，也顺手避免无意义的 setState 重渲染。
 */
export function toggleCapped(prev: string[], id: string, cap: number): string[] {
  if (prev.includes(id)) return prev.filter((item) => item !== id);
  if (prev.length >= cap) return prev;
  return [...prev, id];
}

/** 该 id 是否因为达到上限而不可勾选（已选中的永远可取消）。 */
export function atCapBlocking(prev: string[], id: string, cap: number): boolean {
  return !prev.includes(id) && prev.length >= cap;
}
