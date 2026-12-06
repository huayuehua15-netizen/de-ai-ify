import { describe, expect, it } from "vitest";

import { oversizedIndexes, oversizeWarning } from "@/lib/draft-limits";

const d = (text: string) => ({ text });

describe("oversizedIndexes", () => {
  it("刚好等于上限不算超", () => {
    expect(oversizedIndexes([d("a".repeat(100))], 100)).toEqual([]);
  });

  it("超一个字就算超", () => {
    expect(oversizedIndexes([d("a".repeat(101))], 100)).toEqual([0]);
  });

  it("按原顺序返回所有超限下标", () => {
    const drafts = [d("a".repeat(50)), d("a".repeat(200)), d("a".repeat(10)), d("a".repeat(300))];
    expect(oversizedIndexes(drafts, 100)).toEqual([1, 3]);
  });

  it("上限为 0 或负数视为不设限", () => {
    expect(oversizedIndexes([d("a".repeat(9999))], 0)).toEqual([]);
    expect(oversizedIndexes([d("a".repeat(9999))], -1)).toEqual([]);
  });

  it("NaN 上限不会把全部条目判成超限", () => {
    expect(oversizedIndexes([d("abc")], Number.NaN)).toEqual([]);
  });

  it("空列表返回空数组", () => {
    expect(oversizedIndexes([], 100)).toEqual([]);
  });
});

describe("oversizeWarning", () => {
  it("没有超限时返回 null", () => {
    expect(oversizeWarning([d("abc")], 100)).toBeNull();
  });

  it("单条超限给出第几条与是多少字", () => {
    const msg = oversizeWarning([d("abc"), d("a".repeat(25000))], 20000);
    expect(msg).toContain("第 2 条");
    expect(msg).toContain("25,000");
    expect(msg).toContain("20,000");
  });

  it("多条超限列出全部序号", () => {
    const msg = oversizeWarning(
      [d("a".repeat(20001)), d("ok"), d("a".repeat(20001)), d("a".repeat(30000))],
      20000,
    );
    expect(msg).toContain("3 条");
    expect(msg).toContain("第 1、3、4 条");
  });
});
