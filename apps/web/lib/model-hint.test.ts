import { describe, expect, it } from "vitest";

import { LOCAL_MODEL_HINT, isLocalProvider, latencyHint } from "@/lib/model-hint";

describe("isLocalProvider", () => {
  it("只有 ollama 算本地推理", () => {
    expect(isLocalProvider("ollama")).toBe(true);
  });

  it("云 provider 不算", () => {
    expect(isLocalProvider("openai")).toBe(false);
    expect(isLocalProvider("anthropic")).toBe(false);
  });

  it("空值不报错也不提示", () => {
    expect(isLocalProvider(null)).toBe(false);
    expect(isLocalProvider(undefined)).toBe(false);
    expect(isLocalProvider("")).toBe(false);
  });

  it("大小写敏感（kind 来自后端枚举，不该有变体）", () => {
    expect(isLocalProvider("Ollama")).toBe(false);
  });
});

describe("latencyHint", () => {
  it("ollama 返回耗时提示", () => {
    expect(latencyHint("ollama")).toBe(LOCAL_MODEL_HINT);
  });

  it("云端返回 null，调用方直接短路", () => {
    expect(latencyHint("openai")).toBeNull();
    expect(latencyHint(null)).toBeNull();
  });

  it("提示文案里带具体区间与等待预期（docs §3.2 的 30–120 秒）", () => {
    expect(LOCAL_MODEL_HINT).toContain("30–120 秒");
    expect(LOCAL_MODEL_HINT).toContain("CPU");
  });
});
