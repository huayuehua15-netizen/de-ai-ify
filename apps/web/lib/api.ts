/**
 * REST 客户端：/api/v1/*（经 next.config.ts rewrites 代理到 FastAPI，无 CORS）。
 * 错误体统一为 {"error":{code,message,request_id}}（docs §7.4），此处归一为 ApiError。
 */

import type {
  AnalysisResult,
  ApiErrorBody,
  BatchJobOut,
  BuiltinInfo,
  ClearResult,
  ConnectivityResult,
  HealthData,
  HistoryItem,
  Lexicon,
  ProviderConfig,
  ProviderOut,
  ProviderPreset,
  StyleOut,
} from "./types";

export const MAX_TEXT_CHARS = 20000; // 与 DEAIIFY_MAX_TEXT_CHARS 默认一致

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    let code = "http_error";
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as ApiErrorBody;
      if (body.error) {
        code = body.error.code;
        message = body.error.message;
      }
    } catch {
      // 非 JSON 错误体（如代理层 502）：保留默认信息
    }
    throw new ApiError(code, message, res.status);
  }
  // 204 No Content / 空体：不解析 JSON
  if (res.status === 204 || res.headers.get("content-length") === "0") {
    return undefined as T;
  }
  return (await res.json()) as T;
}

/**
 * 评分（`POST /analyze`）。
 *
 * `lexiconIds` 是用户在 `/lexicon` 页建的词库 id：不传就只用内置词库
 * （内置停用清单始终生效，它是全局开关，不需要显式选中某个词库）。
 */
export function analyze(
  text: string,
  opts: { signal?: AbortSignal; lexiconIds?: string[] } = {},
): Promise<AnalysisResult> {
  const body: Record<string, unknown> = { text, lang: "auto" };
  if (opts.lexiconIds?.length) body.lexicon_ids = opts.lexiconIds;
  return request<AnalysisResult>("/api/v1/analyze", {
    method: "POST",
    body: JSON.stringify(body),
    signal: opts.signal,
  });
}

export function fetchStyles(): Promise<StyleOut[]> {
  return request<StyleOut[]>("/api/v1/styles");
}

/* —— 自定义风格（风格页）—— */

export function createStyle(body: {
  name: string;
  description?: string | null;
  prompt: string;
}): Promise<StyleOut> {
  return request<StyleOut>("/api/v1/styles", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateStyle(
  id: string,
  body: { name?: string; description?: string | null; prompt?: string },
): Promise<StyleOut> {
  return request<StyleOut>(`/api/v1/styles/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteStyle(id: string): Promise<void> {
  return request<void>(`/api/v1/styles/${id}`, { method: "DELETE" });
}

/**
 * 列出可用模型 + 上游可达性（`GET /models`）。
 *
 * 与 `/providers` 的区别：这里会**真的去探上游**（每个供应商至多 4 秒，服务端
 * 30 秒缓存），所以慢。工作台因此走 `fetchProviderConfigs()`——模型名的探测
 * 不该拖住首屏。要展示"哪个 provider 现在通"时才用它。
 *
 * @remarks 当前无 UI 调用点；保留是因为该端点有 `/health` 覆盖不到的能力
 * （枚举模型名而不只是连通性）。
 */
export function fetchModels(): Promise<ProviderOut[]> {
  return request<ProviderOut[]>("/api/v1/models");
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthData> {
  return request<HealthData>("/api/v1/health", { cache: "no-store", signal });
}

/* —— 供应商配置（模型设置页）—— */

export function fetchPresets(): Promise<ProviderPreset[]> {
  return request<ProviderPreset[]>("/api/v1/providers/presets");
}

export function fetchProviderConfigs(): Promise<ProviderConfig[]> {
  return request<ProviderConfig[]>("/api/v1/providers");
}

export function createProviderConfig(body: {
  name: string;
  kind: string;
  base_url?: string | null;
  api_key?: string | null;
  default_model?: string | null;
  is_default?: boolean;
}): Promise<ProviderConfig> {
  return request<ProviderConfig>("/api/v1/providers", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateProviderConfig(
  id: string,
  body: Record<string, unknown>,
): Promise<ProviderConfig> {
  return request<ProviderConfig>(`/api/v1/providers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteProviderConfig(id: string): Promise<void> {
  return request<void>(`/api/v1/providers/${id}`, { method: "DELETE" });
}

export function setDefaultProvider(id: string): Promise<ProviderConfig> {
  return request<ProviderConfig>(`/api/v1/providers/${id}/default`, { method: "POST" });
}

export function testProviderConfig(
  id: string,
  draft?: { kind?: string; base_url?: string | null; api_key?: string | null },
): Promise<ConnectivityResult> {
  return request<ConnectivityResult>(`/api/v1/providers/${id}/test`, {
    method: "POST",
    body: draft ? JSON.stringify(draft) : undefined,
  });
}

export function testProviderDraft(body: {
  kind: string;
  base_url?: string | null;
  api_key?: string | null;
}): Promise<ConnectivityResult> {
  return request<ConnectivityResult>("/api/v1/providers/test", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/* —— 词库（M4）—— */

export function fetchLexicons(): Promise<Lexicon[]> {
  return request<Lexicon[]>("/api/v1/lexicons");
}

/**
 * 单个词库的详情（`GET /lexicons/{id}`，带 `terms`）。
 *
 * @remarks 当前无 UI 调用点：`/lexicon` 页用 `fetchLexicons()` 一次拿全部，
 * 详情直接取列表里的对象，省得每次点开都多一跳。词条很多时改成按需拉更划算。
 */
export function fetchLexicon(id: string): Promise<Lexicon> {
  return request<Lexicon>(`/api/v1/lexicons/${id}`);
}

export function createLexicon(body: {
  name: string;
  description?: string | null;
  lang?: string;
  terms?: Array<Record<string, unknown>>;
}): Promise<Lexicon> {
  return request<Lexicon>("/api/v1/lexicons", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateLexicon(
  id: string,
  body: { name?: string; description?: string | null; lang?: string },
): Promise<Lexicon> {
  return request<Lexicon>(`/api/v1/lexicons/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteLexicon(id: string): Promise<void> {
  return request<void>(`/api/v1/lexicons/${id}`, { method: "DELETE" });
}

export function addLexiconTerms(
  id: string,
  terms: Array<Record<string, unknown>>,
): Promise<Lexicon> {
  return request<Lexicon>(`/api/v1/lexicons/${id}/terms`, {
    method: "POST",
    body: JSON.stringify({ terms }),
  });
}

export function deleteLexiconTerm(id: string, termId: string): Promise<void> {
  return request<void>(`/api/v1/lexicons/${id}/terms/${termId}`, { method: "DELETE" });
}

export function importLexicon(
  id: string,
  format: "csv" | "json",
  content: string,
): Promise<Lexicon> {
  return request<Lexicon>(`/api/v1/lexicons/${id}/import`, {
    method: "POST",
    body: JSON.stringify({ format, content }),
  });
}

/** 导出为文本（CSV/JSON）——直接拿原始响应体，不走 JSON 解析。 */
export async function exportLexicon(id: string, format: "csv" | "json"): Promise<string> {
  const res = await fetch(`/api/v1/lexicons/${id}/export?format=${format}`);
  if (!res.ok) {
    throw new ApiError("export_failed", `导出失败 HTTP ${res.status}`, res.status);
  }
  return await res.text();
}

export function fetchBuiltinInfo(): Promise<BuiltinInfo> {
  return request<BuiltinInfo>("/api/v1/lexicons/builtin");
}

export function setBuiltinDisabled(
  terms: string[],
  disabled: boolean,
): Promise<{ disabled: string[] }> {
  return request<{ disabled: string[] }>("/api/v1/lexicons/builtin/disabled", {
    method: "PUT",
    body: JSON.stringify({ terms, disabled }),
  });
}

/* —— 改写历史（M4）—— */

/**
 * 倒序取一页历史。
 *
 * `offset` 是「跳过最近多少条」——历史表没有单调序列，翻页用 offset 最省事
 * （详见 services/history.py 的注释）。后端返回的是裸数组，**没有 total**，
 * 所以调用方用「这一页是否装满 limit」判断还有没有下一页。
 */
export function fetchHistory(limit = 50, offset = 0): Promise<HistoryItem[]> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return request<HistoryItem[]>(`/api/v1/history?${qs.toString()}`);
}

export function clearHistory(): Promise<ClearResult> {
  return request<ClearResult>("/api/v1/history", { method: "DELETE" });
}

/** 删除单条历史（docs §4.3 的「单条删除」；不存在返回 404 `not_found`） */
export function deleteHistoryItem(id: string): Promise<ClearResult> {
  return request<ClearResult>(`/api/v1/history/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/* —— 批量任务（M4，docs §6.5）—— */

export function createBatch(body: {
  items: Array<{ text: string; title?: string | null }>;
  styles: string[];
  model: { provider?: string | null; name?: string | null; provider_config_id?: string | null };
  gate?: boolean;
  /** 整批共用的自定义词库（docs §6.5）；不传就只用内置词库 */
  lexicon_ids?: string[];
}): Promise<BatchJobOut> {
  return request<BatchJobOut>("/api/v1/batch", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function fetchBatchJob(jobId: string, signal?: AbortSignal): Promise<BatchJobOut> {
  return request<BatchJobOut>(`/api/v1/batch/${jobId}`, { cache: "no-store", signal });
}

/**
 * 只重跑该任务里失败的条目（`POST /batch/{id}/retry`）。
 *
 * 成功的条目原样保留。前置条件不满足时后端返回 409，code 为
 * `batch_busy`（还在跑）/ `batch_not_retryable`（原文已被挤出内存）/
 * `nothing_to_retry`（没有失败项）。
 */
export function retryBatch(jobId: string): Promise<BatchJobOut> {
  return request<BatchJobOut>(`/api/v1/batch/${jobId}/retry`, { method: "POST" });
}
