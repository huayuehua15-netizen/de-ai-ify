import type { NextConfig } from "next";

const API_PROXY_TARGET = process.env.API_PROXY_TARGET ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Docker 部署：产出 .next/standalone（自带最小 node_modules），镜像体积可减半以上。
  // 本地 dev 不受影响；CI 的 build 也会走 standalone，但产物未被使用。
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // Next 16 默认拦掉「跨源」访问 dev 资源（/_next/hmr 等），浏览器从 127.0.0.1
  // 打开 dev 服务器时主机名与 Local: localhost 不一致，HMR 与客户端运行时都拿不到
  // 资源 → React 不 hydrate → 页面停在服务端渲染的空壳（下拉里没有供应商、
  // 风格按钮不出现、点击无反应）。Playwright 的 BASE_URL 默认就是 127.0.0.1，
  // 所以 e2e 会全片假失败。这里显式放行本地回环的几个写法。
  // 生产构建不受此项影响（dev 资源只在 `next dev` 下存在）。
  allowedDevOrigins: ["127.0.0.1", "localhost", "::1"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    // 开发期将 /api 代理到 FastAPI，避免 CORS（见 docs/DEVELOPMENT.md §12.1）
    return [
      {
        source: "/api/:path*",
        destination: `${API_PROXY_TARGET}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
