import { describe, expect, it } from "vitest";

import { atCapBlocking, MAX_LEXICONS, MAX_STYLES, toggleCapped } from "@/lib/selection";

describe("多选上限（与 schemas.py 对齐）", () => {
  it("常量与后端契约一致", () => {
    // RewriteRequest.styles max_length=6 / 三个请求体的 lexicon_ids max_length=20
    expect(MAX_STYLES).toBe(6);
    expect(MAX_LEXICONS).toBe(20);
  });

  it("没到上限时正常追加", () => {
    expect(toggleCapped(["a"], "b", 6)).toEqual(["a", "b"]);
  });

  it("已选中的可以取消，且不受上限影响", () => {
    const full = ["a", "b", "c", "d", "e", "f"];
    expect(toggleCapped(full, "c", 6)).toEqual(["a", "b", "d", "e", "f"]);
  });

  it("到上限后追加返回原引用（调用方可据此判「没变」）", () => {
    const full = ["a", "b", "c", "d", "e", "f"];
    const out = toggleCapped(full, "g", 6);
    expect(out).toBe(full);
  });

  it("atCapBlocking 只在「未选中且已满」时为真", () => {
    const full = ["a", "b"];
    expect(atCapBlocking(full, "c", 2)).toBe(true);
    expect(atCapBlocking(full, "a", 2)).toBe(false); // 已选中：可取消
    expect(atCapBlocking(["a"], "b", 2)).toBe(false); // 还没满
  });

  it("空数组上任何 id 都不阻塞", () => {
    expect(atCapBlocking([], "a", 0)).toBe(true);
    expect(atCapBlocking([], "a", 1)).toBe(false);
  });
});
