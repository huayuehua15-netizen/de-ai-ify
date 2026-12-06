import { afterEach, describe, expect, it } from "vitest";

import { proxy } from "./proxy";

/**
 * `proxy.ts` 只做一件事：给发往后端的请求补 `Authorization`。
 *
 * 这条链路曾经整段缺失——设了 `DEAIIFY_API_KEY` 之后，浏览器端拿不到 key
 * 也发不出 key，于是「一开鉴权，网页全线 401」。这里把三种情形钉死：
 * 没配 key 不放头、配上就放、已有头不覆盖。
 */

const KEY = "test-key-123";

function makeRequest(authorization?: string): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (authorization !== undefined) headers.set("authorization", authorization);
  return new Request("http://localhost:3000/api/v1/styles", {
    method: "GET",
    headers,
  });
}

// proxy 用的是 NextRequest，但只读 headers，Request 在这条路径上够用。
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (req: Request) => proxy(req as any);

afterEach(() => {
  delete process.env.DEAIIFY_API_KEY;
});

describe("proxy 的鉴权头注入", () => {
  it("没配 DEAIIFY_API_KEY 时不加头", () => {
    const res = call(makeRequest());
    // NextResponse.next() 不带 request headers 覆写：向上游透传原始头
    expect(res.headers.get("x-middleware-override-headers")).toBeNull();
  });

  it("配上 key 后注入 Bearer", () => {
    process.env.DEAIIFY_API_KEY = KEY;
    const res = call(makeRequest());
    const override = res.headers.get("x-middleware-override-headers");
    expect(override).toContain("authorization");
    expect(res.headers.get("x-middleware-request-authorization")).toBe(`Bearer ${KEY}`);
  });

  it("请求已自带 Authorization 时不覆盖", () => {
    process.env.DEAIIFY_API_KEY = KEY;
    const res = call(makeRequest("Bearer caller-supplied"));
    expect(res.headers.get("x-middleware-override-headers")).toBeNull();
  });
});
