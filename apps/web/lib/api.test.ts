import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { analyze, createBatch, deleteHistoryItem } from "./api";

/**
 * 只测「请求体怎么拼」这一层——`lib/api.ts` 的其余逻辑要么是 fetch 包装，
 * 要么是错误归一，真正的契约由后端测试与 e2e 保证。
 *
 * 词库这条链路曾经整段缺失（`/lexicon` 页建好的词库永远发不出去），
 * 所以这里把「选了才发、没选不发」钉成断言：后端收到空数组会当没选，
 * 但少发一个键能让旧版后端也不受影响。
 */

type Captured = { url: string; body: unknown };

let captured: Captured[] = [];
const realFetch = globalThis.fetch;

function stubFetch(payload: unknown, status = 200) {
  captured = [];
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    captured.push({
      url: String(url),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

beforeEach(() => {
  stubFetch({});
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("analyze 的请求体", () => {
  it("选了词库就带 lexicon_ids", async () => {
    await analyze("正文", { lexiconIds: ["lex-1", "lex-2"] });
    const [req] = captured;
    expect(req.url).toBe("/api/v1/analyze");
    expect(req.body).toMatchObject({ text: "正文", lang: "auto" });
    expect((req.body as { lexicon_ids?: string[] }).lexicon_ids).toEqual(["lex-1", "lex-2"]);
  });

  it("没选词库时整个键都不出现", async () => {
    await analyze("正文");
    expect(captured[0].body).not.toHaveProperty("lexicon_ids");
  });

  it("空数组同样不出现（等于没选）", async () => {
    await analyze("正文", { lexiconIds: [] });
    expect(captured[0].body).not.toHaveProperty("lexicon_ids");
  });
});

describe("createBatch 的请求体", () => {
  const base = {
    items: [{ text: "甲" }],
    styles: ["natural"],
    model: { provider: "openai", name: "gpt-test" },
    gate: true,
  };

  it("整批词库原样透传", async () => {
    await createBatch({ ...base, lexicon_ids: ["lex-1"] });
    expect(captured[0].url).toBe("/api/v1/batch");
    expect((captured[0].body as { lexicon_ids?: string[] }).lexicon_ids).toEqual(["lex-1"]);
  });

  it("不传时由调用方决定，这里不强塞空数组", async () => {
    await createBatch(base);
    expect(captured[0].body).not.toHaveProperty("lexicon_ids");
  });
});

describe("deleteHistoryItem", () => {
  it("把 id 拼进路径并转义", async () => {
    stubFetch({ deleted: 1, store_mode: "optin" });
    await deleteHistoryItem("a b/c");
    expect(captured[0].url).toBe("/api/v1/history/a%20b%2Fc");
  });
});
