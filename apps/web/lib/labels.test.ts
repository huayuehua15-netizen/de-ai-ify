import { describe, expect, it } from "vitest";

import { gateLabel, styleDisplayLabel } from "./labels";

describe("styleDisplayLabel", () => {
  it("优先使用当前风格列表里的名称（含用户改过的名字）", () => {
    const styles = [{ id: "abc123", name: "我的犀利风" }];
    expect(styleDisplayLabel("abc123", styles)).toBe("我的犀利风");
    expect(styleDisplayLabel("natural", [{ id: "natural", name: "自定义自然" }])).toBe("自定义自然");
  });

  it("列表没加载出来时回落内置中文名，不显示英文 id", () => {
    expect(styleDisplayLabel("natural", [])).toBe("自然口语");
    expect(styleDisplayLabel("concise", null)).toBe("简洁直接");
  });

  it("已删除的自定义 32 位 hex 风格显示简短占位而不是整串 hex", () => {
    const out = styleDisplayLabel("a".repeat(32), []);
    expect(out).toContain("已删除风格");
    expect(out).not.toContain("a".repeat(32));
  });
});

describe("gateLabel", () => {
  it("映射闸门状态为中文，off / 空值返回 null 以隐藏徽章", () => {
    expect(gateLabel("pass")).toBe("通过");
    expect(gateLabel("weak")).toBe("弱通过");
    expect(gateLabel("fail")).toBe("未通过");
    expect(gateLabel("off")).toBeNull();
    expect(gateLabel(null)).toBeNull();
  });
});
