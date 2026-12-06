/**
 * 模型耗时预期（纯函数，便于单测）。
 *
 * 为什么需要：docs §3.2 与 §16 R4 都写着「文档与 UI 中必须如实标注耗时预期」，
 * 但一直只有文档有、UI 没有——用户选本地 Ollama 后一路点「一键改写」，
 * 等两分钟以为是卡死了。这里把判定与文案抽出来，两个页面共用同一句话。
 *
 * 判定只看 `kind`：只有 `ollama` 是跑在本机 CPU 上的（openai / anthropic 都是云）。
 * 自建 OpenAI 兼容端点可能也慢，但那是用户自己的部署，提示反而误导。
 */

/** 本地模型（Ollama）在 CPU 上的实测区间，来自 docs §3.2 的 18 逻辑核实测 */
export const LOCAL_MODEL_HINT = "本地模型跑在 CPU 上，改写一段通常要 30–120 秒，请耐心等待";

/** 只有 ollama 是本地推理；其余都走网络到云或自建端点 */
export function isLocalProvider(kind: string | null | undefined): boolean {
  return kind === "ollama";
}

/** 需要提示时返回文案，否则返回 null（调用方直接 `{hint && <span>}`） */
export function latencyHint(kind: string | null | undefined): string | null {
  return isLocalProvider(kind) ? LOCAL_MODEL_HINT : null;
}
