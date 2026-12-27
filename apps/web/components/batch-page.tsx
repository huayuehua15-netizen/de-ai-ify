"use client";

/**
 * 批量改写页（docs §6.5、§10.1 的 /batch，M4）。
 *
 * 交互模型：
 *   1. 左侧输入面板：粘贴多段（用 `---` 分隔行或空行分组）或选多个 .txt/.md 文件；
 *   2. 右侧进度面板：创建任务后轮询 `GET /batch/{job_id}`，逐条展示状态、分数变化；
 *   3. 刷新页面不丢进度——job_id 写进 URL query（`?job=xxx`），重进自动续看。
 *
 * 隐私语义与单篇一致：正文只存服务进程内存，**DB 里只有哈希/长度/分数**。
 * 因此服务重启后旧任务会明确显示「结果已随重启丢失」，而不是假装还能看。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import Link from "next/link";

import {
  ApiError,
  MAX_TEXT_CHARS as FALLBACK_MAX_CHARS,
  createBatch,
  fetchBatchJob,
  fetchHealth,
  fetchLexicons,
  fetchProviderConfigs,
  fetchStyles,
  retryBatch,
} from "@/lib/api";
import { buildBundle, bundleFileName, exportableItems, safeFileName } from "@/lib/batch-export";
import { makeDraft, splitDrafts, type DraftItem } from "@/lib/batch-split";
import { copyText, downloadText } from "@/lib/clipboard";
import { oversizedIndexes, oversizeWarning } from "@/lib/draft-limits";
import { SubpageNav } from "@/components/subpage-nav";
import { gateLabel } from "@/lib/labels";
import { latencyHint } from "@/lib/model-hint";
import { MAX_LEXICONS, atCapBlocking, toggleCapped } from "@/lib/selection";
import type { BatchItemOut, BatchJobOut, Lexicon, ProviderConfig, StyleOut } from "@/lib/types";

/** 轮询间隔：批量条目少则快，多了放慢，避免把限流（60 次/分钟）打爆。 */
const POLL_MS = 900;

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

const STATUS_LABEL: Record<BatchItemOut["status"], string> = {
  pending: "排队中",
  running: "改写中",
  ok: "完成",
  failed: "失败",
};

/** 状态章：方框 + 字色，不用底色块（纸面上不糊一片） */
const STATUS_CLASS: Record<BatchItemOut["status"], string> = {
  pending: "border-rule-strong text-ink-faint",
  running: "border-sky/50 text-sky",
  ok: "border-moss/50 text-moss",
  failed: "border-rose/50 text-rose",
};

export function BatchPage() {
  const [styles, setStyles] = useState<StyleOut[]>([]);
  const [configs, setConfigs] = useState<ProviderConfig[]>([]);
  const [styleId, setStyleId] = useState<string>("natural");
  const [configId, setConfigId] = useState<string>("");
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [raw, setRaw] = useState("");
  const [lexicons, setLexicons] = useState<Lexicon[]>([]);
  /** 整批共用的自定义词库（docs §6.5：批内必须一致，否则 before 分不可比） */
  const [lexiconIds, setLexiconIds] = useState<string[]>([]);
  const [job, setJob] = useState<BatchJobOut | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 导出/复制的轻提示（成功/失败都用它，不占 error 位——那不是错误） */
  const [notice, setNotice] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  /** 单条字数上限：与工作台一样以后端配置为准（DEAIIFY_MAX_TEXT_CHARS） */
  const [maxChars, setMaxChars] = useState<number>(FALLBACK_MAX_CHARS);

  const pollAbort = useRef<AbortController | null>(null);

  const enabledConfigs = useMemo(() => configs.filter((c) => c.enabled), [configs]);
  const activeConfig = enabledConfigs.find((c) => c.id === configId) ?? null;
  /** 本地 Ollama 单段要 30–120 秒（docs §3.2），批量 50 段会很久，提前说清 */
  const modelHint = latencyHint(activeConfig?.kind);
  /** 自定义风格 id 是 32 位 hex，展示时映射回名称 */
  const styleLabel = (id: string) => styles.find((s) => s.id === id)?.name ?? id;

  /* —— 初始化：风格 + 供应商；URL 里带 job 就续看 —— */
  useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchStyles(), fetchProviderConfigs(), fetchLexicons()])
      .then(([s, c, lex]) => {
        if (cancelled) return;
        setStyles(s);
        setConfigs(c);
        setLexicons(lex);
        const def = c.find((x) => x.is_default && x.enabled) ?? c.find((x) => x.enabled);
        if (def && !configId) setConfigId(def.id);
        if (s.length > 0 && !s.some((x) => x.id === styleId)) setStyleId(s[0].id);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof ApiError ? err.message : "无法连接 API（先启动 pnpm dev:api）");
      });

    const fromUrl = new URLSearchParams(window.location.search).get("job");
    if (fromUrl) {
      void fetchBatchJob(fromUrl)
        .then((j) => {
          if (!cancelled) setJob(j);
        })
        .catch(() => {
          // URL 里的任务不存在（过期/清库）就当没有，不打扰用户
        });
    }
    return () => {
      cancelled = true;
    };
    // 只在挂载时跑一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* —— 单条字数上限：后端按条校验，前端得先知道这个数（docs §10.1） —— */
  useEffect(() => {
    let cancelled = false;
    fetchHealth()
      .then((h) => {
        if (cancelled) return;
        const limit = h.limits?.max_text_chars;
        if (typeof limit === "number" && limit > 0) setMaxChars(limit);
      })
      .catch(() => {
        // 拿不到就用兜底值：宁可少拦，也不要因为健康检查失败而挡住提交
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* —— 轮询：只在任务未终态时启动；终态立刻停，别浪费请求额度 —— */
  const jobId = job?.job_id ?? null;
  const jobStatus = job?.status ?? null;
  useEffect(() => {
    if (!jobId || (jobStatus !== "queued" && jobStatus !== "running")) return;
    let cancelled = false;
    const ctrl = new AbortController();
    pollAbort.current = ctrl;

    const tick = async () => {
      try {
        const next = await fetchBatchJob(jobId, ctrl.signal);
        if (cancelled) return;
        setJob(next);
        if (next.status === "queued" || next.status === "running") {
          timer = setTimeout(() => void tick(), POLL_MS);
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof ApiError ? err.message : String(err));
        // 单次瞬断（429 / 代理重启）不该让轮询永久停摆；退避后续订
        timer = setTimeout(() => void tick(), POLL_MS * 2);
      }
    };

    let timer = setTimeout(() => void tick(), POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [jobId, jobStatus]);

  const applyRaw = useCallback((text: string) => {
    setRaw(text);
    setDrafts(splitDrafts(text));
  }, []);

  const handleFiles = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const picked = Array.from(files).slice(0, 50);
    try {
      const loaded = await Promise.all(
        picked.map(async (f) => {
          const text = await f.text();
          return makeDraft(f.name, text);
        }),
      );
      setDrafts((prev) => [...prev, ...loaded].slice(0, 50));
      setRaw("");
    } catch (err) {
      setError(`读取文件失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const removeDraft = useCallback((key: string) => {
    setDrafts((prev) => prev.filter((d) => d.key !== key));
  }, []);

  const totalChars = drafts.reduce((n, d) => n + d.text.length, 0);
  /** 超限条目的下标：列表标红、提交拦截、提示指明是第几条 */
  const tooLong = useMemo(() => new Set(oversizedIndexes(drafts, maxChars)), [drafts, maxChars]);
  const limitWarning = oversizeWarning(drafts, maxChars);

  const handleSubmit = useCallback(async () => {
    if (drafts.length === 0) return;
    if (limitWarning) {
      // 后端是一条条查的，只要有一条超就整批 400；在点按钮这里就拦住
      setError(limitWarning);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await createBatch({
        items: drafts.map((d) => ({ text: d.text, title: d.title || null })),
        styles: [styleId],
        model: {
          provider: activeConfig?.kind ?? null,
          name: activeConfig?.default_model || null,
          provider_config_id: configId || null,
        },
        gate: true,
        lexicon_ids: lexiconIds,
      });
      setJob(created);
      const url = new URL(window.location.href);
      url.searchParams.set("job", created.job_id);
      window.history.replaceState(null, "", url.toString());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }, [drafts, styleId, activeConfig, configId, lexiconIds, limitWarning]);

  const toggleExpand = useCallback((index: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    pollAbort.current?.abort();
    setJob(null);
    setError(null);
    setNotice(null);
    setExpanded(new Set());
    const url = new URL(window.location.href);
    url.searchParams.delete("job");
    window.history.replaceState(null, "", url.toString());
  }, []);

  const running = job?.status === "queued" || job?.status === "running";

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-5 py-7">
      <header className="rule-double flex flex-wrap items-end justify-between gap-3 pb-3">
        <div>
          <p className="label-caps">Batch</p>
          <h1 className="display mt-1 text-[24px]">批量改写</h1>
          <p className="mt-1 text-[12px] text-ink-soft">
            一次最多 50 段，并发由服务端控制；单条失败不影响其他条目。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/" className="btn btn-line">
            ← 回到编辑器
          </Link>
          {job && (
            <button type="button" onClick={reset} className="btn btn-line">
              新建一批
            </button>
          )}
        </div>
      </header>

      <SubpageNav current="batch" />

      {error && <div className="alert alert-rose">{error}</div>}

      {notice && (
        <div role="status" className="alert alert-moss">
          {notice}
        </div>
      )}

      {job ? (
        <JobPanel
          job={job}
          running={running}
          expanded={expanded}
          onToggle={toggleExpand}
          onReset={reset}
          onNotice={setNotice}
          styleLabel={styleLabel}
          onJobUpdated={(next) => {
            setJob(next);
            setNotice(null);
          }}
          onError={setError}
        />
      ) : (
        <>
          {/* 参数行 */}
          <div className="sheet flex flex-wrap items-end gap-x-5 gap-y-3 px-4 py-3">
            <label className="flex flex-col gap-1">
              <span className="label-caps">改写风格</span>
              <select
                value={styleId}
                onChange={(e) => setStyleId(e.target.value)}
                className="field py-1 text-[12px]"
              >
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="label-caps">模型</span>
              <select
                value={configId}
                onChange={(e) => setConfigId(e.target.value)}
                title={modelHint ?? undefined}
                className="field py-1 text-[12px]"
              >
                <option value="">默认供应商</option>
                {enabledConfigs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.is_default ? "（默认）" : ""}
                  </option>
                ))}
              </select>
            </label>
            {modelHint && (
              <p
                role="note"
                className="mb-1 max-w-[240px] border-l-2 border-amber pl-2 text-[10.5px] leading-snug text-amber"
              >
                本地模型每条要 30–120 秒，整批会更久；关掉页面不影响服务端跑完。
              </p>
            )}
            {lexicons.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="label-caps">词库（整批共用）</span>
                <div className="flex flex-wrap gap-1">
                  {lexicons.map((lex) => {
                    const on = lexiconIds.includes(lex.id);
                    const blocked = atCapBlocking(lexiconIds, lex.id, MAX_LEXICONS);
                    return (
                      <button
                        key={lex.id}
                        type="button"
                        aria-pressed={on}
                        aria-disabled={blocked || undefined}
                        title={
                          blocked
                            ? `最多同时引用 ${MAX_LEXICONS} 个词库（后端上限）`
                            : (lex.description ?? `${lex.terms.length} 条词条`)
                        }
                        onClick={() =>
                          setLexiconIds((prev) => toggleCapped(prev, lex.id, MAX_LEXICONS))
                        }
                        className="chip"
                      >
                        {lex.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <span className="num ml-auto text-[11px] text-ink-faint">
              已解析 <strong className="text-ink">{drafts.length}</strong> 段 · 共{" "}
              <strong className="text-ink">{totalChars.toLocaleString()}</strong> 字
            </span>
          </div>

          {/* 输入区 */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="display text-[13.5px]">粘贴多段文本</span>
                <span className="text-[10.5px] text-ink-faint">
                  用独占一行的{" "}
                  <code className="border border-rule-strong px-1 font-mono">---</code>{" "}
                  分隔；没有分隔行则按空行分段
                </span>
              </div>
              <textarea
                value={raw}
                onChange={(e) => applyRaw(e.target.value)}
                placeholder={"第一段……\n\n---\n\n第二段……"}
                className="field h-64 resize-y font-serif text-[13px] leading-[1.75]"
              />
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-ink-faint">
                <input
                  type="file"
                  multiple
                  accept=".txt,.md,.markdown,text/plain"
                  onChange={(e) => void handleFiles(e.target.files)}
                  className="text-[11px]"
                />
                或选择多个 .txt / .md 文件（最多 50 个）
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <span className="display text-[13.5px]">待处理清单</span>
                {drafts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDrafts([]);
                      setRaw("");
                    }}
                    className="text-[11px] text-ink-faint hover:text-rose"
                  >
                    清空
                  </button>
                )}
              </div>
              <div className="h-64 overflow-auto border border-rule bg-paper-raised">
                {drafts.length === 0 ? (
                  <p className="p-6 text-center text-[11.5px] text-ink-faint">
                    还没有条目。左边粘贴或选择文件后这里会列出来。
                  </p>
                ) : (
                  <ul className="flex flex-col">
                    {drafts.map((d, i) => {
                      const over = tooLong.has(i);
                      return (
                        <li
                          key={d.key}
                          className={`flex items-start gap-2 border-b border-rule px-3 py-2 last:border-b-0 ${
                            over ? "bg-rose-wash/60" : ""
                          }`}
                        >
                          <span className="num mt-0.5 w-5 shrink-0 text-[10.5px] text-ink-faint">
                            {i + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[12.5px] text-ink">{d.title}</p>
                            <p
                              className={`truncate text-[10.5px] ${over ? "text-rose" : "text-ink-faint"}`}
                            >
                              {d.text.length.toLocaleString()} 字 · {d.text.slice(0, 40)}
                              {over && ` · 超过单条 ${maxChars.toLocaleString()} 字上限`}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeDraft(d.key)}
                            className="shrink-0 text-[10.5px] text-ink-faint hover:text-rose"
                          >
                            移除
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={submitting || drafts.length === 0 || Boolean(limitWarning)}
              title={limitWarning ?? undefined}
              onClick={() => void handleSubmit()}
              className="btn btn-solid"
            >
              {submitting ? "提交中…" : `开始改写 ${drafts.length} 段`}
            </button>
            {limitWarning && <span className="text-[11px] text-rose">{limitWarning}</span>}
            {enabledConfigs.length === 0 && (
              <span className="text-[11px] text-amber">
                还没有可用的模型供应商，先去{" "}
                <Link href="/settings" className="underline">
                  模型设置
                </Link>{" "}
                配一个。
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

interface JobPanelProps {
  job: BatchJobOut;
  running: boolean;
  expanded: Set<number>;
  onToggle: (index: number) => void;
  onReset: () => void;
  /** 导出/复制的轻提示（成功或失败的说明），不占用 error 位 */
  onNotice: (message: string | null) => void;
  /** style id → 展示名（自定义风格 id 是 32 位 hex） */
  styleLabel: (id: string) => string;
  /** 重试接口返回的最新任务快照，交给上层覆盖 job（轮询会接着跑） */
  onJobUpdated: (job: BatchJobOut) => void;
  /** 重试失败的原因（409 等），交给上层显示在 error 位 */
  onError: (message: string | null) => void;
}

function JobPanel({
  job,
  running,
  expanded,
  onToggle,
  onReset,
  onNotice,
  styleLabel,
  onJobUpdated,
  onError,
}: JobPanelProps) {
  const statusText: Record<BatchJobOut["status"], string> = {
    queued: "排队中",
    running: "处理中",
    done: "已完成",
    failed: "失败",
  };
  const tone =
    job.status === "done" ? "text-moss" : job.status === "failed" ? "text-rose" : "text-sky";

  /** 能导出的条目数（服务重启后正文没了，这里会少） */
  const ready = exportableItems(job).length;

  /** 失败条数：重试按钮只在这些条目上才有意义 */
  const failedCount = job.items.filter((it) => it.status === "failed").length;
  const [retrying, setRetrying] = useState(false);

  const handleRetry = useCallback(async () => {
    setRetrying(true);
    onError(null);
    try {
      const next = await retryBatch(job.job_id);
      onJobUpdated(next);
      onNotice(`已重新提交 ${failedCount} 段失败条目，只重跑这些，成功的保持原样。`);
    } catch (err) {
      // 409 的三种情况（还在跑 / 原文已过期 / 没有失败项）文案由后端给，
      // 原样透出比前端再猜一遍更准
      onError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setRetrying(false);
    }
  }, [job.job_id, failedCount, onJobUpdated, onNotice, onError]);

  const handleCopyAll = useCallback(async () => {
    const ok = await copyText(buildBundle(job));
    onNotice(
      ok
        ? `已复制 ${ready} 段结果到剪贴板。`
        : "复制被浏览器拦下了（非 HTTPS 页面常见），改用「导出 .txt」。",
    );
  }, [job, onNotice, ready]);

  const handleDownload = useCallback(() => {
    downloadText(bundleFileName(job), buildBundle(job));
    onNotice(`已导出 ${ready} 段到 ${bundleFileName(job)}。`);
  }, [job, onNotice, ready]);

  const handleCopyOne = useCallback(
    async (it: BatchItemOut) => {
      const ok = await copyText(it.text ?? "");
      onNotice(ok ? `已复制第 ${it.index + 1} 段。` : "复制被浏览器拦下了，改用「导出 .txt」。");
    },
    [onNotice],
  );

  const handleDownloadOne = useCallback(
    (it: BatchItemOut) => {
      const name = safeFileName(`${it.index + 1}-${it.title || "段落"}`) + ".txt";
      downloadText(name, (it.text ?? "").trim() + "\n");
      onNotice(`已导出第 ${it.index + 1} 段到 ${name}。`);
    },
    [onNotice],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 进度总览 */}
      <div className="sheet px-4 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <span className={`display text-[14px] ${tone}`}>{statusText[job.status]}</span>
            <span className="num text-[11px] text-ink-faint">
              {job.done} 成功 / {job.failed} 失败 / {job.pending} 待处理 · 共 {job.total} 段
            </span>
          </div>
          <span className="font-mono text-[10.5px] text-ink-faint">{job.job_id.slice(0, 8)}</span>
        </div>

        {/* 进度：底纹细线 + 实心填充，进度条从左"画"出来 */}
        <div className="relative mt-3 h-[6px] w-full overflow-hidden bg-rule">
          <div
            className={`bar-fill absolute inset-y-0 left-0 ${
              job.status === "failed" ? "bg-rose" : "bg-moss"
            }`}
            style={{ width: `${Math.max(2, Math.round(job.progress * 100))}%` }}
          />
        </div>
        <p className="mt-2 text-[10.5px] text-ink-faint">
          {pct(job.progress)} · 风格 {styleLabel(job.style)} · 模型 {job.model || "默认"}
          {running && " · 每 0.9 秒自动刷新，可离开本页，回来后进度还在"}
        </p>

        {/* 导出：整批在结果都出来后才有意义，但不必等全部成功——
            失败条目本来就没正文，「导出 N 段」说的是有正文的那几段。 */}
        {ready > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rule pt-3">
            <button type="button" onClick={() => void handleCopyAll()} className="btn btn-line">
              复制全部（{ready} 段）
            </button>
            <button type="button" onClick={handleDownload} className="btn btn-line">
              导出 .txt
            </button>
            <span className="text-[10.5px] leading-snug text-ink-faint">
              导出内容含标题、AI 味变化与正文；正文只在服务进程内存里，重启后就没有了
            </span>
          </div>
        )}

        {job.error && <p className="alert alert-rose mt-2">{job.error}</p>}

        {/* 重试：一批 50 条挂了 3 条，重建整批等于为 3 条失败重付 47 次模型费用 */}
        {!running && failedCount > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-rule pt-3">
            <button
              type="button"
              onClick={() => void handleRetry()}
              disabled={retrying}
              className="btn btn-line"
            >
              {retrying ? "提交中…" : `重试失败的 ${failedCount} 段`}
            </button>
            <span className="text-[10.5px] leading-snug text-ink-faint">
              只重跑失败的那几条，成功的结果不动；原文需仍在服务进程内存里（重启或更早的任务可能已挤出）
            </span>
          </div>
        )}
      </div>

      {/* 逐条结果 */}
      <div className="sheet overflow-x-auto">
        <table className="tbl min-w-[760px]">
          <thead>
            <tr>
              <th className="w-[44px]">#</th>
              <th className="w-[180px]">标题</th>
              <th className="w-[112px]">状态</th>
              <th className="w-[136px]">AI 味</th>
              <th>结果</th>
            </tr>
          </thead>
          <tbody>
            {job.items.map((it) => {
              const open = expanded.has(it.index);
              return (
                <tr key={it.index} className="align-top">
                  <td className="num text-[10.5px] text-ink-faint">{it.index + 1}</td>
                  <td className="max-w-[180px]">
                    <span className="line-clamp-1 text-[12.5px] text-ink">
                      {it.title || `第 ${it.index + 1} 段`}
                    </span>
                  </td>
                  <td>
                    <span
                      className={`inline-block border px-1.5 py-px text-[10.5px] whitespace-nowrap ${STATUS_CLASS[it.status]}`}
                    >
                      {STATUS_LABEL[it.status]}
                    </span>
                    {gateLabel(it.gate) && (
                      <span
                        title={
                          it.gate === "pass"
                            ? "质量闸门：分数下降且事实锚点、字数比均达标"
                            : it.gate === "weak"
                              ? "质量闸门：分数下降幅度偏小（不足 10 分）"
                              : "质量闸门：分数未下降，或事实锚点/字数比未达标"
                        }
                        className={`ml-1 text-[10px] whitespace-nowrap ${
                          it.gate === "pass"
                            ? "text-moss"
                            : it.gate === "weak"
                              ? "text-amber"
                              : "text-rose"
                        }`}
                      >
                        闸门·{gateLabel(it.gate)}
                      </span>
                    )}
                  </td>
                  <td className="num whitespace-nowrap text-[11.5px]">
                    {it.score_before !== null && it.score_after !== null ? (
                      <>
                        <span className="text-ink-faint">{it.score_before}</span>
                        <span className="mx-1 text-ink-faint">→</span>
                        <span
                          className={
                            it.score_after < it.score_before
                              ? "text-moss"
                              : it.score_after > it.score_before
                                ? "text-rose"
                                : "text-ink-soft"
                          }
                        >
                          {it.score_after}
                        </span>
                        <span
                          className={`ml-1 text-[10.5px] ${
                            (it.delta ?? 0) < 0 ? "text-moss" : it.delta === 0 ? "text-ink-faint" : "text-rose"
                          }`}
                        >
                          （{it.delta !== null && it.delta > 0 ? `+${it.delta}` : it.delta}）
                        </span>
                      </>
                    ) : (
                      <span className="text-ink-faint">—</span>
                    )}
                  </td>
                  <td>
                    {it.error && <p className="mb-1 line-clamp-2 text-[11px] text-rose">{it.error}</p>}
                    {it.text ? (
                      <>
                        <p
                          className={`whitespace-pre-wrap font-serif text-[12.5px] leading-[1.7] text-ink-soft ${
                            open ? "" : "line-clamp-2"
                          }`}
                        >
                          {it.text}
                        </p>
                        <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-ink-faint">
                          <button
                            type="button"
                            onClick={() => onToggle(it.index)}
                            aria-expanded={open}
                            className="border-b border-dotted border-ink-faint/60 hover:border-ink hover:text-ink"
                          >
                            {open ? "收起" : "展开全文"}
                          </button>
                          <span className="text-ink-faint">·</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyOne(it)}
                            className="border-b border-dotted border-ink-faint/60 hover:border-ink hover:text-ink"
                          >
                            复制
                          </button>
                          <span className="text-ink-faint">·</span>
                          <button
                            type="button"
                            onClick={() => handleDownloadOne(it)}
                            className="border-b border-dotted border-ink-faint/60 hover:border-ink hover:text-ink"
                          >
                            下载
                          </button>
                        </div>
                      </>
                    ) : it.status === "ok" ? (
                      <span className="text-[11px] text-ink-faint">
                        服务重启后正文不保留（隐私设计）
                      </span>
                    ) : it.status === "failed" ? null : (
                      <span className="text-[11px] text-ink-faint">等待中…</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onReset} className="btn btn-line">
          再来一批
        </button>
        <p className="max-w-[62ch] text-[10.5px] leading-relaxed text-ink-faint">
          批量任务的正文只存在服务进程内，数据库里只有哈希、长度与分数——
          与单篇改写同一套隐私约定。
        </p>
      </div>
    </div>
  );
}
