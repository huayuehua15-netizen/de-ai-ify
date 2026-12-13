import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DRAFT_KEY,
  MIN_DRAFT_CHARS,
  clearDraft,
  describeSavedAt,
  loadDraft,
  saveDraft,
} from "@/lib/draft-store";

/**
 * 环境是 node（vitest.config.mts `environment: "node"`），没有 window。
 * 这里造一个最小 localStorage 桩挂到 globalThis.window 上——
 * 被测代码只用到 getItem/setItem/removeItem 三个方法。
 */
class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  /** 测试专用：直接塞一段坏数据 */
  poke(value: string): void {
    this.map.set(DRAFT_KEY, value);
  }
}

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal("window", { localStorage: store });
});

describe("saveDraft / loadDraft", () => {
  it("存进去再读出来，正文一致", () => {
    const text = "这是一段足够长的草稿，用来验证往返一致。";
    saveDraft(text, new Date("2026-12-13T02:00:00Z"));
    const got = loadDraft();
    expect(got?.v).toBe(1);
    expect(got?.text).toBe(text);
    expect(got?.savedAt).toBe("2026-12-13T02:00:00.000Z");
  });

  it("正文过短就不存（顺手删掉旧键）", () => {
    saveDraft("这是一段足够长的草稿，会被先存下来。");
    expect(loadDraft()).not.toBeNull();
    saveDraft("啊");
    expect(loadDraft()).toBeNull();
  });

  it(`空白正文（含纯空格换行）同样按「清空」处理`, () => {
    saveDraft("这是一段足够长的草稿，会被先存下来。");
    saveDraft("   \n\t  ");
    expect(loadDraft()).toBeNull();
  });

  it(`刚好到 ${MIN_DRAFT_CHARS} 字就存（边界是 >=，不是 >）`, () => {
    const text = "字".repeat(MIN_DRAFT_CHARS - 1); // trim 后不足
    saveDraft(text);
    expect(loadDraft()).toBeNull();
    saveDraft(text + "字");
    expect(loadDraft()?.text).toBe(text + "字");
  });

  it("版本号不对当没有草稿", () => {
    store.poke(JSON.stringify({ v: 2, text: "未来的结构", savedAt: "" }));
    expect(loadDraft()).toBeNull();
  });

  it("坏 JSON 与非法结构都返回 null，不抛", () => {
    store.poke("{ 这不是 json");
    expect(loadDraft()).toBeNull();
    store.poke(JSON.stringify(["不是对象"]));
    expect(loadDraft()).toBeNull();
    store.poke(JSON.stringify({ v: 1, text: 42 }));
    expect(loadDraft()).toBeNull();
  });

  it("savedAt 缺失或非字符串时降级成空串，正文仍可用", () => {
    store.poke(JSON.stringify({ v: 1, text: "有正文但没有时间戳的草稿" }));
    expect(loadDraft()).toEqual({ v: 1, text: "有正文但没有时间戳的草稿", savedAt: "" });
  });
});

describe("clearDraft", () => {
  it("删干净", () => {
    saveDraft("这是一段足够长的草稿，用来验证清除。");
    clearDraft();
    expect(loadDraft()).toBeNull();
  });

  it("存储不可用时不抛（隐私模式下 localStorage 访问会炸）", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("SecurityError");
      },
    });
    expect(() => clearDraft()).not.toThrow();
    expect(() => saveDraft("这是一段足够长的草稿，写不进去也不该炸。")).not.toThrow();
    expect(loadDraft()).toBeNull();
  });
});

describe("describeSavedAt", () => {
  const now = new Date("2026-12-13T12:00:00Z");

  it("空串与非法时间都退回「上次编辑」", () => {
    expect(describeSavedAt("", now)).toBe("上次编辑");
    expect(describeSavedAt("不是时间", now)).toBe("上次编辑");
  });

  it("一分钟内算「刚刚」", () => {
    expect(describeSavedAt(new Date("2026-12-13T11:59:30Z").toISOString(), now)).toBe("刚刚");
  });

  it("分钟 / 小时 / 天三档", () => {
    expect(describeSavedAt(new Date("2026-12-13T11:35:00Z").toISOString(), now)).toBe("25 分钟前");
    expect(describeSavedAt(new Date("2026-12-13T09:00:00Z").toISOString(), now)).toBe("3 小时前");
    expect(describeSavedAt(new Date("2026-12-11T12:00:00Z").toISOString(), now)).toBe("2 天前");
  });

  it("超过一周给具体日期", () => {
    const old = new Date("2026-11-02T12:00:00Z");
    expect(describeSavedAt(old.toISOString(), now)).toMatch(/\d/);
    expect(describeSavedAt(old.toISOString(), now)).not.toMatch(/前$/);
  });

  it("未来时间（时钟漂移）算「刚刚」而不是负数天", () => {
    expect(describeSavedAt(new Date("2026-12-13T12:05:00Z").toISOString(), now)).toBe("刚刚");
  });
});
