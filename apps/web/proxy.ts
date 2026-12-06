import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * 反向代理层：给发往后端的 `/api/*` 补上 `Authorization` 头。
 *
 * 为什么需要：`DEAIIFY_API_KEY` 一旦设置，后端所有 `/api/*`（`/health` 除外）
 * 都要求 `Bearer <key>`（docs §7.5）。但浏览器端拿不到这把 key，也不该拿——
 * key 只存在于服务端。`next.config.ts` 的 `rewrites` 只是按 URL 转发，
 * 不会自己加鉴权头，于是「设了 API_KEY → 网页全线 401」。
 *
 * 这里在服务端补头，浏览器仍然零凭证。key 走 `process.env`，**不注入客户端**
 * （Next 只把 `NEXT_PUBLIC_*` 打进浏览器包）。
 *
 * 注意：Next 16 起 `middleware` 文件约定改名为 `proxy`，导出函数也叫 `proxy`。
 */

export function proxy(request: NextRequest) {
  const key = process.env.DEAIIFY_API_KEY;
  if (!key) {
    // 未启用鉴权：原样放行，零开销
    return NextResponse.next();
  }
  // 已经带 Authorization 的请求（例如 CLI 直连）不覆盖
  if (request.headers.has("authorization")) {
    return NextResponse.next();
  }
  const headers = new Headers(request.headers);
  headers.set("authorization", `Bearer ${key}`);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // 只拦后端请求；页面与静态资源不走这里
  matcher: "/api/:path*",
};
