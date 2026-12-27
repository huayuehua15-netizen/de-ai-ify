"use client";

/**
 * 健康徽标（三态，M4 扩展）：
 *   绿「可改写」  —— 后端活着 + 至少配了一个供应商（UI 配置或 .env 兜底）
 *   青「API 已连接」—— 后端活着，但没配模型（评分仍可用，改写不可用）
 *   黄「API 未连接」—— 后端不可达
 *
 * 注意：这里只反映**配置是否齐备**，不代表上游模型此刻一定可达；
 * 上游真实连通性在 /settings 页按需测试（/providers/{id}/test）。
 *
 * 视觉上是一枚点 + 短句，不用圆角胶囊：这个位置每页都在，越轻越好。
 */

import { useEffect, useState } from "react";

import Link from "next/link";

import type { HealthData } from "@/lib/types";

type State =
  | { phase: "loading" }
  | { phase: "ok"; data: HealthData }
  | { phase: "down"; error: string };

const WRAP = "inline-flex items-center gap-1.5 text-[11px] leading-none";
const DOT = "h-1.5 w-1.5 shrink-0 rounded-full";

export function HealthBadge() {
  const [state, setState] = useState<State>({ phase: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/health", { cache: "no-store", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as HealthData;
      })
      .then((data) => setState({ phase: "ok", data }))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setState({
          phase: "down",
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => controller.abort();
  }, []);

  if (state.phase === "loading") {
    return (
      <span className={`${WRAP} text-ink-faint`}>
        <span className={`${DOT} breathe bg-ink-faint`} />
        检测中…
      </span>
    );
  }

  if (state.phase === "down") {
    return (
      <span title={state.error} className={`${WRAP} text-amber`}>
        <span className={`${DOT} bg-amber`} />
        API 未连接（先启动 pnpm dev:api）
      </span>
    );
  }

  const { db, redis, providers } = state.data;
  const storageOk = db.status === "ok" && (redis.status === "ok" || redis.status === "skipped");
  const batch = state.data.batch;

  if (providers?.ready) {
    const source = providers.source === "ui" ? `已配置 ${providers.count} 个` : ".env";
    return (
      <span
        title={[
          `db: ${db.status}`,
          `redis: ${redis.status}`,
          `模型: ${source}${providers.default ? `（默认 ${providers.default}）` : ""}`,
          ...(batch ? [`批量缓存: ${batch.in_memory}/${batch.max_jobs} 条在内存`] : []),
        ].join(" · ")}
        className={`${WRAP} text-moss`}
      >
        <span className={`${DOT} bg-moss`} />
        可改写
        {storageOk && <span className="text-ink-faint">· 存储就绪</span>}
      </span>
    );
  }

  // 后端活着但没模型：评分可用，改写不可用
  return (
    <span
      title={`db: ${db.status} · redis: ${redis.status} · 模型未配置（评分不受影响，改写需在「模型设置」添加供应商）`}
      className={`${WRAP} text-sky`}
    >
      <span className={`${DOT} bg-sky`} />
      API 已连接
      <Link href="/settings" className="underline decoration-dotted underline-offset-2 hover:text-ink">
        配置模型
      </Link>
    </span>
  );
}
