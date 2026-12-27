"use client";

/**
 * 主工作区（docs §10.1、§10.2）：
 *   顶：风格 / 词库 / 隐私 / 模型 / 主操作
 *   左：编辑器（防抖 600ms → /analyze → 高亮）
 *   右：评分面板（总分 + 八维刻度 + findings 联动）
 *   底：版本 Tabs + Diff 切换 + 采纳/撤销
 */

import { useCallback, useEffect, useRef, useState } from "react";

import Link from "next/link";

import { CharLimit } from "@/components/char-limit";
import { Editor } from "@/components/editor";
import { DiffView } from "@/components/diff-view";
import { ScorePanel } from "@/components/score-panel";
import { VersionTabs } from "@/components/version-tabs";
import {
  ApiError,
  MAX_TEXT_CHARS as FALLBACK_MAX_CHARS,
  analyze,
  fetchHealth,
  fetchLexicons,
  fetchProviderConfigs,
  fetchStyles,
} from "@/lib/api";
import { openRewriteStream } from "@/lib/sse";
import { copyText } from "@/lib/clipboard";
import { clearDraft, describeSavedAt, loadDraft, saveDraft } from "@/lib/draft-store";
import { latencyHint } from "@/lib/model-hint";
import { MAX_LEXICONS, MAX_STYLES, atCapBlocking, toggleCapped } from "@/lib/selection";
import type {
  AnalysisResult,
  Finding,
  Lexicon,
  ProviderConfig,
  RewriteVersion,
  StyleOut,
} from "@/lib/types";

const DEBOUNCE_MS = 600;
const DEFAULT_STYLE_COUNT = 3; // docs §6.1：多版本默认 N=3

/** 空态示例：典型 AI 套话，点一下就能看到评分与高亮效果 */
const EXAMPLE_TEXT =
  "在当今社会，人工智能技术正在快速发展。首先，它提升了工作效率；" +
  "其次，它降低了运营成本；最后，它优化了用户体验。综上所述，" +
  "人工智能具有重要意义，值得我们进行深入探讨与研究。";

/** 顶栏导航（顺序与 e2e 断言一致：批量 / 词库 / 风格 / 历史 / 模型设置） */
const NAV = [
  { href: "/batch", label: "批量" },
  { href: "/lexicon", label: "词库" },
  { href: "/styles", label: "风格" },
  { href: "/history", label: "历史" },
  { href: "/settings", label: "模型设置" },
] as const;

function emptyVersion(style: string): RewriteVersion {
  return {
    style,
    text: "",
    gate: "off",
    model: "",
    attempts: 1,
    gateReason: null,
    scoreBefore: null,
    scoreAfter: null,
    delta: null,
    error: null,
    streaming: true,
  };
}

export function Workspace() {
  /* —— 文本与评分 —— */
  const [text, setText] = useState("");
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [analyzedText, setAnalyzedText] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const analyzeAbort = useRef<AbortController | null>(null);
  /** 从 localStorage 恢复的草稿信息（非空时顶栏下方给一条可清除的提示） */
  const [restored, setRestored] = useState<{ at: string } | null>(null);
  /** 字数上限：初值用兜底常量，拿到 /health 后替换为服务端真实配置 */
  const [maxChars, setMaxChars] = useState<number>(FALLBACK_MAX_CHARS);
  /** 隐私模式（never | optin）：只有 optin 才显示「保存这次原文」勾选（docs §8.2） */
  const [storeMode, setStoreMode] = useState<string>("never");
  /** 本次改写是否落原文（仅 optin 生效；默认不勾） */
  const [storeOptIn, setStoreOptIn] = useState(false);

  /* —— 自定义词库（M4）——
     不选就只用内置词库；内置停用清单是全局开关，不需要在这里体现。
     `/lexicon` 页建好的词库在这里可勾选，且同一次评分的 before 分与闸门
     重评分用的是同一套词——否则用户会看到"选了词库但分数没变"。 */
  const [lexicons, setLexicons] = useState<Lexicon[]>([]);
  const [selectedLexicons, setSelectedLexicons] = useState<string[]>([]);

  /* —— 目录（风格 / 模型）—— */
  const [styles, setStyles] = useState<StyleOut[]>([]);
  const [selectedStyles, setSelectedStyles] = useState<string[]>([]);
  const [providerConfigs, setProviderConfigs] = useState<ProviderConfig[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [stylesError, setStylesError] = useState<string | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);

  /* —— 改写 —— */
  const [versions, setVersions] = useState<RewriteVersion[]>([]);
  const [activeStyle, setActiveStyle] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const streamAbort = useRef<AbortController | null>(null);
  /** 正在重新评分的风格 id（同一时刻只允许一个，避免连点打爆 /analyze 限流） */
  const [rescoring, setRescoring] = useState<string | null>(null);
  /** 同上的重入闸：state 更新是异步的，连点会同时进两次 */
  const rescoringRef = useRef<string | null>(null);

  /* —— Diff 与撤销 —— */
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffBase, setDiffBase] = useState<{ from: string; to: string } | null>(null);
  const [undoStack, setUndoStack] = useState<string | null>(null);
  const [adoptedFrom, setAdoptedFrom] = useState<string | null>(null);
  /** 复制结果的轻提示（既不是错误也不是采纳状态，单独一条，几秒后自散） */
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 草稿恢复定时器是否已跑过（卸载补写前的安全闸，见下方草稿 effect） */
  const draftHydrated = useRef(false);

  /* —— 目录加载：风格与模型分成两个独立请求 ——
     /models 含上游可达性探测（可能秒级），不能让它拖死秒回的 /styles，
     否则首屏风格选择器迟迟不出现、还被连坐报错。 */
  useEffect(() => {
    let cancelled = false;
    fetchStyles()
      .then((styleList) => {
        if (cancelled) return;
        setStyles(styleList);
        setSelectedStyles(styleList.slice(0, DEFAULT_STYLE_COUNT).map((s) => s.id));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStylesError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchProviderConfigs()
      .then((configs) => {
        if (cancelled) return;
        setProviderConfigs(configs);
        // 默认选中：默认供应商（后端 is_default）> 第一个 —— 只在启用项里挑。
        // 默认项被停用时若仍选中它，改写会被后端按「不存在或已停用」404 拒掉。
        const usable = configs.filter((c) => c.enabled);
        const def = usable.find((c) => c.is_default) ?? usable[0];
        if (def) {
          setSelectedConfigId(def.id);
          setSelectedModel(def.default_model ?? "");
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setModelsError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* 词库列表：失败静默（词库是增强项，不该挡住评分与改写）。
     「静默」不等于「一次就放弃」：这个请求只在挂载时发一次，一次瞬断（代理
     重启、限流、SSE 占满连接）就会让整个词库组永久消失，用户只能靠手动刷新
     才发现，表现上很像「我建的词库丢了」。所以失败后隔 1.2s 补一次，两次都
     失败才真的按「没有词库」处理。 */
  useEffect(() => {
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const load = (attempt: number) => {
      fetchLexicons()
        .then((list) => {
          if (!cancelled) setLexicons(list);
        })
        .catch(() => {
          if (cancelled || attempt > 0) return;
          retry = setTimeout(() => load(attempt + 1), 1200);
        });
    };
    load(0);
    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, []);

  /* —— 字数上限与隐私模式：以后端配置为准（DEAIIFY_MAX_TEXT_CHARS / DEAIIFY_STORE） —— */
  useEffect(() => {
    let cancelled = false;
    fetchHealth()
      .then((h) => {
        if (cancelled) return;
        const limit = h.limits?.max_text_chars;
        if (typeof limit === "number" && limit > 0) setMaxChars(limit);
        // 拿得到 store_mode 才可能显示勾选；拿不到就按 never 处理（保守）
        if (typeof h.store_mode === "string") setStoreMode(h.store_mode);
      })
      .catch(() => {
        // 拿不到就沿用兜底值，不影响评分
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /* —— 草稿恢复：只在首次挂载读一次 ——
     localStorage 只有浏览器里才有，所以必须等挂载后再读（不能进 useState 初值，
     否则 SSR 首帧是空串、客户端首帧是草稿 → hydration 不一致）。
     读到之后仍**不直接 setState**（react-hooks/set-state-in-effect：effect 里同步
     setState 会触发级联渲染），而是排一个 0ms 定时器，在回调里写——
     与上面防抖评分 effect 的写法一致。 */
  useEffect(() => {
    const timer = setTimeout(() => {
      const draft = loadDraft();
      if (draft) {
        setText(draft.text);
        setRestored({ at: draft.savedAt });
      }
      // 恢复是否命中都要标记「已过首帧」：卸载补写只在 hydration 完成后才可信，
      // 否则 React 开发模式 StrictMode 的首次清理会用空串把草稿删掉
      draftHydrated.current = true;
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  /* —— 草稿写入：节流 800ms ——
     逐字符写 localStorage 是同步 IO，长文上会拖慢输入。清空/过短时
     `saveDraft` 自己会删键，所以这里**不能**提前 return —— 早退会让
     「删键」永远跑不到，用户手动清空后刷新仍会恢复出旧草稿。 */
  useEffect(() => {
    const timer = setTimeout(() => saveDraft(text), 800);
    return () => clearTimeout(timer);
  }, [text]);

  /* —— 离开页面时补写最后一次节流窗口内的草稿 ——
     节流定时器在组件卸载时会被清掉：打完字 800ms 内点顶栏跳页/刷新/关标签，
     最后几个字就没了。这里在卸载与 pagehide 时同步补写一次。
     用 ref 镜像最新正文，保证拿到的是离开那一刻的值而不是闭包里的旧值。 */
  const draftTextRef = useRef("");
  useEffect(() => {
    draftTextRef.current = text;
  }, [text]);
  useEffect(() => {
    const flush = () => {
      if (draftHydrated.current) saveDraft(draftTextRef.current);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  const enabledConfigs = providerConfigs.filter((c) => c.enabled);
  const anyModelAvailable = enabledConfigs.length > 0;
  const activeConfig = enabledConfigs.find((c) => c.id === selectedConfigId) ?? null;
  /** 本地 Ollama 跑 CPU 要 30–120 秒（docs §3.2），顶栏如实标出来，别让人以为卡死 */
  const modelHint = latencyHint(activeConfig?.kind);

  /** 清空文本时同步复位评分状态（由 onChange 触发，非 effect）。 */
  const resetAnalysis = useCallback(() => {
    analyzeAbort.current?.abort();
    setAnalysis(null);
    setAnalyzedText(null);
    setAnalyzeError(null);
    setAnalyzing(false);
  }, []);

  /* —— 防抖评分（docs §10.2）——
     effect 只负责调度定时器；清理/请求/写状态全部在回调里做，
     避免 react-hooks/set-state-in-effect。 */
  useEffect(() => {
    if (!text.trim()) return;
    const timer = setTimeout(() => {
      if (text.length > maxChars) {
        resetAnalysis();
        setAnalyzeError(`文本超过 ${maxChars.toLocaleString()} 字上限，请拆分后分段评分`);
        return;
      }
      analyzeAbort.current?.abort();
      const ctrl = new AbortController();
      analyzeAbort.current = ctrl;
      setAnalyzing(true);
      analyze(text, { signal: ctrl.signal, lexiconIds: selectedLexicons })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setAnalysis(res);
          setAnalyzedText(text);
          setAnalyzeError(null);
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
            return;
          }
          setAnalyzeError(
            err instanceof ApiError ? err.message : "无法连接 API（先启动 pnpm dev:api）",
          );
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setAnalyzing(false);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, maxChars, selectedLexicons, resetAnalysis]);

  /* —— findings 联动 —— */
  const handleFindingClick = useCallback((f: Finding) => {
    setActiveKey(`${f.start}:${f.end}`);
  }, []);

  /* —— 改写流（docs §7.3）—— */
  const canRewrite =
    text.trim().length > 0 &&
    text.length <= maxChars &&
    selectedStyles.length > 0 &&
    anyModelAvailable &&
    !streaming;

  const handleRewrite = useCallback(async () => {
    if (!canRewrite) return;
    streamAbort.current?.abort();
    const ctrl = new AbortController();
    streamAbort.current = ctrl;

    const snapshot = text; // Diff 基准 = 发起改写时的原文
    setStreaming(true);
    setStreamError(null);
    setDiffOpen(false);
    setDiffBase(null);
    setActiveStyle(selectedStyles[0] ?? null);
    setVersions(selectedStyles.map(emptyVersion));

    const patch = (style: string, fn: (v: RewriteVersion) => RewriteVersion) => {
      setVersions((prev) => prev.map((v) => (v.style === style ? fn(v) : v)));
    };

    try {
      await openRewriteStream(
        {
          text: snapshot,
          styles: selectedStyles,
          model: {
            provider: activeConfig?.kind ?? null,
            name: selectedModel || activeConfig?.default_model || null,
            // 用 activeConfig.id 而不是原始 state：选中项若已被停用（另开一页关掉的），
            // activeConfig 为 null，这里就该退回后端默认，而不是把停用 id 发过去换 404
            provider_config_id: activeConfig?.id ?? null,
          },
          gate: true,
          // 词库：与评分同源，保证「优化后的分」和面板上的分是同一套标准
          lexicon_ids: selectedLexicons,
          // 隐私：只有 optin 模式且用户勾选时才落原文（docs §8.2）
          store: storeMode === "optin" && storeOptIn,
        },
        {
          onEvent: ({ event, data }) => {
            let payload: Record<string, unknown>;
            try {
              payload = JSON.parse(data) as Record<string, unknown>;
            } catch {
              return;
            }
            switch (event) {
              case "delta": {
                const s = payload.style as string;
                patch(s, (v) => ({ ...v, text: v.text + (payload.text as string) }));
                break;
              }
              case "retry": {
                // 服务端将重发全文：清空该风格缓冲（docs §7.3）
                const s = payload.style as string;
                patch(s, (v) => ({ ...v, text: "", attempts: 2 }));
                break;
              }
              case "version": {
                const s = payload.style as string;
                patch(s, (v) => ({
                  ...v,
                  text: (payload.text as string) ?? v.text,
                  gate: (payload.gate as RewriteVersion["gate"]) ?? "off",
                  model: (payload.model as string) ?? "",
                  attempts: (payload.attempts as number) ?? 1,
                  gateReason: (payload.gate_reason as string | null) ?? null,
                  streaming: false,
                }));
                break;
              }
              case "score": {
                const s = payload.style as string;
                patch(s, (v) => ({
                  ...v,
                  scoreBefore: payload.before as number,
                  scoreAfter: payload.after as number,
                  delta: payload.delta as number,
                }));
                break;
              }
              case "error": {
                const s = payload.style as string | undefined;
                const message = `${payload.code}: ${payload.message}`;
                if (s) patch(s, (v) => ({ ...v, error: message, streaming: false }));
                else setStreamError(message);
                break;
              }
              case "done":
                break;
              default:
                break;
            }
          },
        },
        ctrl.signal,
      );
      // 流结束时兜底：仍有标记为 streaming 的版本 → 收尾
      setVersions((prev) => prev.map((v) => (v.streaming ? { ...v, streaming: false } : v)));
      setDiffBase({ from: snapshot, to: "" });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const code = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : String(err);
      setStreamError(
        code === "model_unavailable"
          ? `${message}（在 .env 配置 DEAIIFY_OPENAI_API_KEY / BASE_URL 后重启 API）`
          : message,
      );
      setVersions((prev) =>
        prev.map((v) => (v.streaming ? { ...v, streaming: false, error: message } : v)),
      );
    } finally {
      if (!ctrl.signal.aborted) setStreaming(false);
    }
  }, [
    canRewrite,
    activeConfig,
    selectedModel,
    selectedStyles,
    text,
    storeMode,
    storeOptIn,
    selectedLexicons,
  ]);

  /* Ctrl/Cmd + Enter 触发改写 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void handleRewrite();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRewrite]);

  /* —— 采纳与撤销 —— */
  const handleAdopt = useCallback(
    (v: RewriteVersion) => {
      setUndoStack((prev) => prev ?? text);
      setAdoptedFrom(v.style);
      setText(v.text);
      setActiveStyle(v.style);
      setDiffBase({ from: text, to: v.text });
      setDiffOpen(true);
    },
    [text],
  );

  const handleUndo = useCallback(() => {
    if (undoStack === null) return;
    setText(undoStack);
    setUndoStack(null);
    setAdoptedFrom(null);
  }, [undoStack]);

  /**
   * 复制一段文本并弹轻提示。
   *
   * 为什么不复用 `adoptedFrom` 那条「已采纳」：复制不代表采纳，折叠成同一个
   * 状态位会让「已采纳」在复制后消失或反过来。所以单独一条 notice，
   * 用定时器自散（不叠 error 位，也不占采纳行）。
   */
  const flashCopy = useCallback((message: string) => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
    setCopyNotice(message);
    copyTimer.current = setTimeout(() => setCopyNotice(null), 2600);
  }, []);

  /* 定时器随组件卸载清掉，避免在已卸载组件上 setState */
  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  const handleCopy = useCallback(
    async (value: string, label: string) => {
      if (!value.trim()) return;
      const ok = await copyText(value);
      flashCopy(
        ok
          ? `已复制${label}（${value.length.toLocaleString()} 字）`
          : "复制被浏览器拦下了（非 HTTPS 页面常见），请手动框选或导出",
      );
    },
    [flashCopy],
  );

  /** 清空编辑区：正文、评分、草稿三样一起清（草稿是本地副本，留着就成了幽灵数据） */
  const handleClearText = useCallback(() => {
    analyzeAbort.current?.abort();
    setText("");
    resetAnalysis();
    setUndoStack(null);
    setAdoptedFrom(null);
    setDiffBase(null);
    setDiffOpen(false);
    setRestored(null);
    clearDraft();
  }, [resetAnalysis]);

  /** 只丢掉「已恢复」这条提示，正文继续保留（用户说：我知道它是旧的，别念了） */
  const dismissRestored = useCallback(() => {
    setRestored(null);
  }, []);

  const activeVersion = versions.find((v) => v.style === activeStyle) ?? versions[0] ?? null;
  const styleName = (id: string) => styles.find((s) => s.id === id)?.name ?? id;
  const styleLabels = Object.fromEntries(styles.map((s) => [s.id, s.name]));
  const diffVersion =
    diffBase && activeVersion && activeVersion.text && activeVersion.style ? activeVersion : null;

  /**
   * 重新评分（README「多版本 Tabs 可采纳、撤销、重新评分」的第三项）。
   *
   * 与改写链路里的 `score` 帧不同：那一帧是服务端在闸门那一刻、用**当次请求的词库**
   * 算出来的，之后用户在页面上改了词库它也不会变。这里显式重跑一次 `POST /analyze`：
   *   - 纯本地，不产生任何模型调用；
   *   - 用**当前**词库组合，所以选了新词库后分数会真的动；
   *   - 只刷新 scoreAfter / delta，正文、gate 结论、attempts 都不动（那三样是改写时的事实，
   *     重评分不该改写历史）。
   * 原文基线（before）优先用本次改写当时的快照：它才是这段正文的对照物。
   */
  const handleRescore = useCallback(
    async (v: RewriteVersion) => {
      if (rescoringRef.current !== null) return;
      if (!v.text.trim()) return;
      rescoringRef.current = v.style;
      setRescoring(v.style);
      try {
        const res = await analyze(v.text, { lexiconIds: selectedLexicons });
        setVersions((prev) =>
          prev.map((x) => {
            if (x.style !== v.style) return x;
            const before = x.scoreBefore;
            const after = res.score;
            // before 缺失（闸门没跑到 score 帧）时保留原 delta，别凭空造一个
            return {
              ...x,
              scoreAfter: after,
              delta: before === null ? x.delta : after - before,
            };
          }),
        );
        const label = styles.find((s) => s.id === v.style)?.name ?? v.style;
        flashCopy(`「${label}」重新评分：AI 味 ${res.score}（${res.band_label}）`);
      } catch (err: unknown) {
        setStreamError(
          err instanceof ApiError ? `重新评分失败：${err.message}` : "重新评分失败（API 未响应）",
        );
      } finally {
        rescoringRef.current = null;
        setRescoring(null);
      }
    },
    [flashCopy, selectedLexicons, styles],
  );

  const toggleStyle = (id: string) => {
    // 上限 6 与 RewriteRequest.styles 的 max_length 对齐：不设限的话
    // 内置 5 种 + 2 个自定义全勾上就是 7，提交时 pydantic 直接 422
    setSelectedStyles((prev) => toggleCapped(prev, id, MAX_STYLES));
  };

  const toggleLexicon = (id: string) => {
    setSelectedLexicons((prev) => toggleCapped(prev, id, MAX_LEXICONS));
  };

  return (
    <div className="flex flex-1 flex-col">
      {/* 顶栏分两排：上排=本次改写要用的设置与主操作，下排=站点导航。
          原来五组东西挤在一行（风格 / 词库 / 隐私 / 导航 / 模型 / 按钮），
          桌面像控制面板、手机要占掉半个首屏；拆开后层级清楚，导航也不再跟主操作抢位置。 */}
      <div className="sticky top-0 z-20 border-b border-rule bg-paper/92 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1400px] min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-2 pt-2.5 sm:px-5 lg:flex-nowrap lg:gap-x-4">
          {/* 风格组：桌面占剩余宽度，芯片多了自动换行；手机端最多占满整排 */}
          <div className="flex min-w-0 max-w-full items-center gap-2 md:flex-1">
            <span className="label-caps shrink-0">风格</span>
            <div className="flex min-w-0 flex-wrap gap-1">
              {styles.length === 0 && (
                <span className="text-[11px] text-ink-faint">
                  {stylesError ? "风格列表加载失败" : "加载中…"}
                </span>
              )}
              {styles.map((s) => {
                const on = selectedStyles.includes(s.id);
                const blocked = atCapBlocking(selectedStyles, s.id, MAX_STYLES);
                return (
                  <button
                    key={s.id}
                    type="button"
                    title={
                      blocked
                        ? `最多同时改写 ${MAX_STYLES} 种风格（后端上限），先取消一个`
                        : s.description
                    }
                    aria-pressed={on}
                    aria-disabled={blocked || undefined}
                    onClick={() => toggleStyle(s.id)}
                    className="chip"
                  >
                    {s.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 词库组：只在用户建过词库时出现（内置停用清单是全局开关，不在这选） */}
          {lexicons.length > 0 && (
            <div className="flex min-w-0 items-center gap-2">
              <span className="label-caps shrink-0">词库</span>
              <div className="flex min-w-0 flex-wrap gap-1">
                {lexicons.map((lex) => {
                  const on = selectedLexicons.includes(lex.id);
                  const blocked = atCapBlocking(selectedLexicons, lex.id, MAX_LEXICONS);
                  return (
                    <button
                      key={lex.id}
                      type="button"
                      title={
                        blocked
                          ? `最多同时引用 ${MAX_LEXICONS} 个词库（后端上限）`
                          : (lex.description ?? `${lex.terms.length} 条词条`)
                      }
                      aria-pressed={on}
                      aria-disabled={blocked || undefined}
                      data-tone="alt"
                      onClick={() => toggleLexicon(lex.id)}
                      className="chip"
                    >
                      {lex.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 右侧操作组：桌面端 nowrap 右对齐；窄屏占满整行，下拉自适应宽度、按钮不换行。 */}
          <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 md:ml-auto md:w-auto md:flex-nowrap md:gap-y-0">
            {storeMode === "optin" ? (
              <label
                title="后端已开启 optin；勾选后本次改写的原文会写入历史，并按 DEAIIFY_HISTORY_TTL_DAYS 过期"
                className="inline-flex cursor-pointer items-center gap-1.5 border border-amber/50 px-2 py-1 text-[11px] text-amber"
              >
                <input
                  type="checkbox"
                  checked={storeOptIn}
                  onChange={(e) => setStoreOptIn(e.target.checked)}
                  className="h-3 w-3 accent-[var(--amber)]"
                />
                保存这次原文
              </label>
            ) : (
              <span
                title="评分纯本地完成；原文默认不写入数据库"
                className="hidden shrink-0 items-center gap-1 whitespace-nowrap border border-rule-strong px-2 py-1 text-[11px] text-ink-faint sm:inline-flex"
              >
                <svg viewBox="0 0 16 16" className="h-3 w-3" fill="currentColor" aria-hidden>
                  <path d="M8 1a3.5 3.5 0 0 0-3.5 3.5V7H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1h-.5V4.5A3.5 3.5 0 0 0 8 1Zm2 6H6V4.5a2 2 0 1 1 4 0V7Z" />
                </svg>
                原文不保存
              </span>
            )}

            <label className="min-w-0 flex-1 md:flex-initial">
              <span className="sr-only">选择模型供应商</span>
              <select
                value={selectedConfigId ?? ""}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedConfigId(id || null);
                  const cfg = enabledConfigs.find((c) => c.id === id);
                  setSelectedModel(cfg?.default_model ?? "");
                }}
                title={modelHint ?? undefined}
                className="field w-full min-w-0 max-w-full py-1 text-[11.5px] md:w-[168px]"
              >
                <option value="">模型：默认供应商</option>
                {/* 只列启用项：停用的供应商后端一律按 404 拒，放进下拉就是给用户挖坑 */}
                {enabledConfigs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.is_default ? "（默认）" : ""}
                  </option>
                ))}
                {enabledConfigs.length === 0 && (
                  <option value="" disabled>
                    未配置供应商 → 去「模型设置」
                  </option>
                )}
              </select>
            </label>

            {modelHint && (
              <span
                title={modelHint}
                className="hidden shrink-0 items-center gap-1 whitespace-nowrap border border-amber/50 px-1.5 py-1 text-[10.5px] text-amber sm:inline-flex"
              >
                本地模型较慢
              </span>
            )}

            <button
              type="button"
              onClick={() => void handleRewrite()}
              disabled={!canRewrite}
              className="btn btn-solid shrink-0 whitespace-nowrap"
            >
              {streaming ? "改写中…" : `一键改写（${selectedStyles.length}）`}
            </button>
          </div>
        </div>

        {/* 第二排：导航。窄屏下横向滑动保持一行，不再折成两行吃掉首屏 */}
        <div className="border-t border-rule/70">
          <div
            className="scrollbar-none mx-auto flex w-full max-w-[1400px] items-center gap-2 overflow-x-auto px-4 sm:px-5"
            role="presentation"
          >
            <nav aria-label="页面导航" className="flex items-center gap-0.5 md:gap-1">
              <span
                aria-current="page"
                className="shrink-0 whitespace-nowrap border-b-2 border-vermilion px-1.5 py-[5px] text-[12px] font-medium text-ink"
              >
                编辑器
              </span>
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="shrink-0 whitespace-nowrap border-b-2 border-transparent px-1.5 py-[5px] text-[12px] text-ink-soft transition-colors hover:border-vermilion hover:text-ink"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </div>
      </div>

      {/* 未配置模型引导（评分不受影响） */}
      {!anyModelAvailable && (
        <div className="border-b border-rule bg-amber-wash">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-4 py-2 text-[12px] text-amber sm:px-5">
            <span>
              还没配置模型供应商——<strong className="font-semibold">评分照常可用（纯本地）</strong>
              ，改写需要先配一个。
            </span>
            <Link href="/settings" className="btn border border-amber bg-amber text-paper-raised">
              去配置 →
            </Link>
            {modelsError && <span className="opacity-70">（加载失败：{modelsError}）</span>}
          </div>
        </div>
      )}

      {/* 草稿恢复提示：只在从 localStorage 恢复出正文时出现，可一键丢弃 */}
      {restored && text.trim().length > 0 && (
        <div className="border-b border-rule bg-paper-sunk">
          <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-1 px-5 py-1.5 text-[11.5px] text-ink-soft">
            <span>
              已恢复上次未完成的草稿（{describeSavedAt(restored.at)}，只存在这台设备的浏览器里）
            </span>
            <button
              type="button"
              onClick={dismissRestored}
              className="border-b border-dotted border-ink-faint text-ink-faint hover:border-ink hover:text-ink"
            >
              知道了
            </button>
            <button
              type="button"
              onClick={handleClearText}
              className="border-b border-dotted border-ink-faint text-ink-faint hover:border-ink hover:text-ink"
            >
              丢掉草稿
            </button>
          </div>
        </div>
      )}

      {/* 主区：编辑器 + 评分面板 */}
      <main className="mx-auto grid w-full max-w-[1400px] flex-1 grid-cols-1 gap-5 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start lg:gap-6">
        {/* 桌面端按视口定高；矮屏（≤768px 高）下若出现多版本 + Diff，编辑器会被压到两三行，
            所以给左列一个 520px 保底高度，超出时让整页滚动，而不是继续挤压编辑区 */}
        <div className="flex min-h-[340px] flex-col gap-2 sm:min-h-[420px] lg:h-[calc(100dvh-18.5rem)] lg:min-h-[520px]">
          <div className="flex items-baseline justify-between">
            <h2 className="flex items-baseline gap-2">
              <span className="display text-[15px]">原文</span>
              {analysis && (
                <span className="num text-[11px] text-ink-faint">
                  命中 {analysis.findings.length} 处
                </span>
              )}
            </h2>
            <span className="hidden items-center gap-1 text-[10.5px] text-ink-faint sm:flex">
              <kbd className="border border-rule-strong px-1 font-mono">Ctrl</kbd>
              <span>+</span>
              <kbd className="border border-rule-strong px-1 font-mono">Enter</kbd>
              <span>改写</span>
            </span>
          </div>
          {/* 编辑器必须拿到确定高度，否则 textarea 会被内容撑高：
              滚动条跑到 body 上，overlay 的滚动条补偿与滚动同步全部失效，
              长文本时右侧评分面板还会跟着整页滚走。 */}
          <div className="min-h-0 flex-1">
            <Editor
              value={text}
              findings={analysis?.findings ?? []}
              analyzedText={analyzedText}
              activeKey={activeKey}
              onChange={(v) => {
                if (!v.trim() && text.trim()) resetAnalysis();
                setText(v);
                setActiveKey(null);
              }}
              onFindingClick={handleFindingClick}
              onUseExample={() => setText(EXAMPLE_TEXT)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <CharLimit current={text.length} max={maxChars} />
            {text.trim().length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopy(text, "编辑区全文")}
                  title="复制编辑区当前内容（采纳改写后再点，拿到的就是改写稿）"
                  className="border-b border-dotted border-ink-faint text-ink-soft hover:border-ink hover:text-ink"
                >
                  复制全文
                </button>
                <button
                  type="button"
                  onClick={handleClearText}
                  title="清空正文与本地草稿（评分结果一并复位）"
                  className="border-b border-dotted border-ink-faint text-ink-faint hover:border-ink hover:text-ink"
                >
                  清空
                </button>
              </>
            )}
            {analyzing && (
              <span className="flex items-center gap-1.5 text-sky">
                <span className="breathe h-1 w-1 rounded-full bg-sky" />
                评分中…
              </span>
            )}
            {streamError && <span className="text-rose">改写失败：{streamError}</span>}
            {adoptedFrom && undoStack !== null && (
              <span className="flex items-center gap-1.5">
                <span className="text-moss">已采纳「{styleName(adoptedFrom)}」</span>
                <button
                  type="button"
                  onClick={handleUndo}
                  className="border-b border-dotted border-ink-faint text-ink-soft hover:border-ink hover:text-ink"
                >
                  撤销
                </button>
              </span>
            )}
          </div>

          {/* 版本 Tabs + Diff 切换 */}
          {versions.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-rule pt-2.5">
              <VersionTabs
                versions={versions}
                activeStyle={activeStyle}
                onSelect={setActiveStyle}
                onAdopt={handleAdopt}
                onRescore={(v) => void handleRescore(v)}
                rescoring={rescoring}
                labels={styleLabels}
              />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {activeVersion?.gateReason && (
                  <p className="text-[11px] leading-relaxed text-ink-faint">
                    质量闸门：{activeVersion.gateReason}
                    {activeVersion.attempts > 1 && "（已自动重试 1 次）"}
                  </p>
                )}
                {activeVersion?.text && !activeVersion.streaming && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(activeVersion.text, `「${styleName(activeVersion.style)}」改写稿`)
                    }
                    className="border-b border-dotted border-ink-faint text-[11px] text-ink-soft hover:border-ink hover:text-ink"
                  >
                    复制这一版
                  </button>
                )}
                {diffVersion && (
                  <button
                    type="button"
                    onClick={() => setDiffOpen((v) => !v)}
                    className="ml-auto border-b border-dotted border-ink-faint text-[11px] text-ink-soft hover:border-ink hover:text-ink"
                  >
                    {diffOpen ? "收起 Diff" : "查看与原稿的 Diff"}
                  </button>
                )}
              </div>
              {diffOpen && diffVersion && (
                <DiffView
                  original={diffBase?.from ?? text}
                  rewritten={diffVersion.text}
                  scoreBefore={diffVersion.scoreBefore}
                  scoreAfter={diffVersion.scoreAfter}
                />
              )}
            </div>
          )}
        </div>

        {/* 右侧评分单：桌面端与左侧编辑器等高，内容超出时面板内部滚动，整页不被越拉越长 */}
        <aside className="lg:sticky lg:top-[96px] lg:max-h-[calc(100dvh-18.5rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <div className="sheet px-4 py-4">
            <ScorePanel
              result={analysis}
              loading={analyzing}
              error={analyzeError}
              activeKey={activeKey}
              onFindingClick={handleFindingClick}
            />
          </div>
        </aside>
      </main>

      {/* 复制轻提示：绿色 role="status"，不占错误位也不挡采纳行 */}
      {copyNotice && (
        <div
          role="status"
          className="pointer-events-none fixed bottom-5 left-1/2 z-30 -translate-x-1/2 border border-moss/45 bg-paper-raised px-3 py-1.5 text-[11.5px] text-moss shadow-sm"
        >
          {copyNotice}
        </div>
      )}
    </div>
  );
}
