/**
 * 批量页的单条字数上限判定（纯函数，便于单测；不依赖 React）。
 *
 * 后端对**每一条**单独校验（`apps/api/src/deaiify/api/routers/batch.py`）：
 *
 *     if len(item.text) > settings.max_text_chars:
 *         raise ApiError("invalid_text", f"第 {idx + 1} 条超过 {settings.max_text_chars} 字上限")
 *
 * 也就是说只要有一条超了，整批直接 400 建不出任务，用户得自己数到「第 N 条」。
 * 而 `/batch` 页原来只显示总字数（`totalChars`），不知道单条上限是多少——
 * 上限来自 `/health` 的 `limits.max_text_chars`，工作台读了，批量页没读。
 *
 * 这里把判定提到前端：列表里标红，提交按钮直接拦住，提示指明是第几条。
 */

export interface DraftLike {
  text: string;
}

/** 超限条目的下标（0-based），保持原顺序；`max <= 0` 视为不设限 */
export function oversizedIndexes(drafts: readonly DraftLike[], max: number): number[] {
  if (!Number.isFinite(max) || max <= 0) return [];
  const out: number[] = [];
  for (let i = 0; i < drafts.length; i += 1) {
    if (drafts[i].text.length > max) out.push(i);
  }
  return out;
}

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * 提交前的拦截文案；没有超限条目时返回 null。
 *
 * 一条时给字数，多条时列下标——「第 3、7 条」比「有 2 条超了」更容易定位，
 * 而这条报错本来就是要用户回去改那几条。
 */
export function oversizeWarning(drafts: readonly DraftLike[], max: number): string | null {
  const bad = oversizedIndexes(drafts, max);
  if (bad.length === 0) return null;
  const limit = `单条 ${formatNumber(max)} 字上限`;
  if (bad.length === 1) {
    const i = bad[0];
    return `第 ${i + 1} 条 ${formatNumber(drafts[i].text.length)} 字，超过${limit}；先拆开它再提交。`;
  }
  const where = bad.map((i) => i + 1).join("、");
  return `有 ${bad.length} 条超过${limit}（第 ${where} 条）；先拆开再提交。`;
}
