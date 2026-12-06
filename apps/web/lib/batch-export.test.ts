import { describe, expect, it } from "vitest";

import { bundleFileName, buildBundle, exportableItems, safeFileName } from "@/lib/batch-export";
import type { BatchItemOut, BatchJobOut } from "@/lib/types";

function item(over: Partial<BatchItemOut> & Pick<BatchItemOut, "index">): BatchItemOut {
  return {
    index: over.index,
    title: over.title ?? null,
    status: over.status ?? "ok",
    text: over.text ?? null,
    score_before: over.score_before ?? null,
    score_after: over.score_after ?? null,
    delta: over.delta ?? null,
    gate: over.gate ?? null,
    gate_reason: over.gate_reason ?? null,
    attempts: over.attempts ?? 1,
    error: over.error ?? null,
  };
}

function job(items: BatchItemOut[], over: Partial<BatchJobOut> = {}): BatchJobOut {
  const done = items.filter((i) => i.status === "ok").length;
  return {
    job_id: over.job_id ?? "abcdef0123456789abcdef0123456789",
    status: over.status ?? "done",
    total: items.length,
    done,
    failed: items.filter((i) => i.status === "failed").length,
    pending: 0,
    progress: 1,
    style: over.style ?? "natural",
    model: over.model ?? "gpt-4o-mini",
    error: null,
    created_at: null,
    updated_at: null,
    items,
  };
}

const FIXED = new Date("2026-12-06T08:00:00Z");

describe("exportableItems", () => {
  it("只保留有正文的条目并保持原顺序", () => {
    const out = exportableItems(
      job([
        item({ index: 0, text: "甲", score_before: 80, score_after: 20, delta: -60, gate: "pass" }),
        item({ index: 1, text: null, status: "failed", error: "超时" }),
        item({ index: 2, text: "丙" }),
      ]),
    );
    expect(out.map((x) => x.text)).toEqual(["甲", "丙"]);
    expect(out.map((x) => x.index)).toEqual([0, 2]);
  });

  it("正文为空串时也跳过（避免导出空段落）", () => {
    const out = exportableItems(job([item({ index: 0, text: "" }), item({ index: 1, text: "乙" })]));
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe("乙");
  });

  it("标题缺失时回退成「第 N 段」", () => {
    const out = exportableItems(job([item({ index: 4, title: null, text: "戊" })]));
    expect(out[0].title).toBe("第 5 段");
  });

  it("标题为空串也回退成序号", () => {
    const out = exportableItems(job([item({ index: 0, title: "", text: "甲" })]));
    expect(out[0].title).toBe("第 1 段");
  });
});

describe("buildBundle", () => {
  it("头部含任务号、风格、模型与段数统计", () => {
    const text = buildBundle(
      job([item({ index: 0, text: "甲" }), item({ index: 1, text: null, status: "failed" })]),
      FIXED,
    );
    expect(text).toContain("任务 abcdef01");
    expect(text).toContain("风格 natural");
    expect(text).toContain("模型 gpt-4o-mini");
    expect(text).toContain("共 2 段，导出 1 段");
    expect(text).toContain("2026-12-06T08:00:00Z");
  });

  it("条目标题与正文都在，且带 AI 味与闸门", () => {
    const text = buildBundle(
      job([
        item({
          index: 0,
          title: "开篇",
          text: "  这是改写后的正文。  ",
          score_before: 78,
          score_after: 21,
          delta: -57,
          gate: "pass",
        }),
      ]),
      FIXED,
    );
    expect(text).toContain("[1] 开篇");
    expect(text).toContain("AI 味 78 → 21（-57）");
    expect(text).toContain("闸门 pass");
    // 正文前后空白被 trim，不把缩进带出去
    expect(text).toContain("这是改写后的正文。");
  });

  it("delta 为正时带 + 号（分数升高要显眼）", () => {
    const text = buildBundle(
      job([item({ index: 0, text: "甲", score_before: 20, score_after: 45, delta: 25 })]),
      FIXED,
    );
    expect(text).toContain("AI 味 20 → 45（+25）");
  });

  it("gate 为 off 或 null 不写「闸门」字样", () => {
    const off = buildBundle(
      job([item({ index: 0, text: "甲", score_before: 20, score_after: 10, delta: -10, gate: "off" })]),
      FIXED,
    );
    expect(off).not.toContain("闸门");
    const none = buildBundle(
      job([item({ index: 0, text: "甲", score_before: 20, score_after: 10, delta: -10, gate: null })]),
      FIXED,
    );
    expect(none).not.toContain("闸门");
  });

  it("没有分数时不写分数行（不输出 null）", () => {
    const text = buildBundle(job([item({ index: 0, text: "甲" })]), FIXED);
    expect(text).not.toContain("null");
    expect(text).not.toContain("AI 味");
  });

  it("重启丢正文时头部如实说明，不补空段落", () => {
    const text = buildBundle(
      job([
        item({ index: 0, text: "甲" }),
        item({ index: 1, text: null, status: "ok" }),
        item({ index: 2, text: null, status: "ok" }),
      ]),
      FIXED,
    );
    expect(text).toContain("共 3 段，导出 1 段（2 段没有正文");
    expect(text).toContain("服务重启后不保留");
  });

  it("一条都没有时给出明确提示而不是空白", () => {
    const text = buildBundle(job([item({ index: 0, text: null, status: "ok" })]), FIXED);
    expect(text).toContain("没有可导出的正文");
  });

  it("条目之间用 50 个等号分隔，可安全粘进 Markdown", () => {
    const text = buildBundle(
      job([item({ index: 0, text: "甲" }), item({ index: 1, text: "乙" })]),
      FIXED,
    );
    const rule = "=".repeat(50);
    // 头部一条 + 两条之间一条
    expect(text.split(rule)).toHaveLength(3);
  });
});

describe("safeFileName", () => {
  it("替换 Windows 非法字符", () => {
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe("a_b_c_d_e_f_g_h_i_j");
  });

  it("去掉结尾的点与空格（Windows 会截断）", () => {
    expect(safeFileName("结果... ")).toBe("结果");
  });

  it("折叠多余空白并裁到 60 字", () => {
    expect(safeFileName("a   b")).toBe("a b");
    expect(safeFileName("字".repeat(100))).toHaveLength(60);
  });

  it("空输入给兜底名", () => {
    expect(safeFileName("   ")).toBe("批量改写结果");
    expect(safeFileName("")).toBe("批量改写结果");
  });
});

describe("bundleFileName", () => {
  it("含任务前 8 位与日期，扩展名 .txt", () => {
    expect(bundleFileName(job([item({ index: 0, text: "甲" })]), FIXED)).toBe(
      "批量改写-abcdef01-2026-12-06.txt",
    );
  });
});
