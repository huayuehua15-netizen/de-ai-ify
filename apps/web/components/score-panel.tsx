"use client";

/**
 * 评分面板（docs §10.1）：总分 + 八维刻度 + findings 列表。
 * 反向维度（vagueness/personal）以 ↻ 标注，分数含义与正向相反（越高越"缺人味"）。
 *
 * 视觉语言：这是一张「校对单」——总分是宋体大号数字，档位是一枚朱红印章，
 * 八维用刻度尺而不是圆角进度条（圆角条是仪表盘，刻度才算量过的痕迹）。
 */

import type { AnalysisResult, Band, Finding, Severity } from "@/lib/types";

const BAND_TONE: Record<Band, { text: string; seal: string; tick: string }> = {
  natural: { text: "text-moss", seal: "text-moss", tick: "bg-moss" },
  mild: { text: "text-amber", seal: "text-amber", tick: "bg-amber" },
  obvious: { text: "text-vermilion", seal: "text-vermilion", tick: "bg-vermilion" },
  heavy: { text: "text-rose", seal: "text-rose", tick: "bg-rose" },
};

const SEV_TONE: Record<Severity, { dot: string; label: string; wash: string }> = {
  high: { dot: "bg-rose", label: "高", wash: "text-rose" },
  mid: { dot: "bg-amber", label: "中", wash: "text-amber" },
  low: { dot: "bg-sky", label: "低", wash: "text-sky" },
};

const DIM_ORDER = [
  "cliche",
  "uniformity",
  "connectives",
  "nominalization",
  "repetition",
  "template",
  "vagueness",
  "personal",
] as const;

/** 刻度格数：20 格 × 5 分，读起来像尺子上的小刻度 */
const TICKS = 20;

function findingKey(f: Finding): string {
  return `${f.start}:${f.end}`;
}

/** 一维的刻度尺：填充格数 = round(score/5) */
function Gauge({ score, tone }: { score: number; tone: string }) {
  const filled = Math.round((Math.min(100, Math.max(0, score)) / 100) * TICKS);
  return (
    <div className="flex items-center gap-[2px]" aria-hidden>
      {Array.from({ length: TICKS }, (_, i) => (
        <span
          key={i}
          className={`h-[7px] flex-1 rounded-[1px] transition-colors ${
            i < filled ? tone : "bg-rule"
          }`}
        />
      ))}
    </div>
  );
}

/** 分数 → 刻度颜色（与总分档位同色系，便于一眼看出哪个维度在拖后腿） */
function dimTone(score: number): string {
  if (score >= 75) return "bg-rose";
  if (score >= 50) return "bg-vermilion";
  if (score >= 25) return "bg-amber";
  return "bg-moss";
}

export interface ScorePanelProps {
  result: AnalysisResult | null;
  loading: boolean;
  error: string | null;
  activeKey: string | null;
  onFindingClick: (f: Finding) => void;
}

export function ScorePanel({
  result,
  loading,
  error,
  activeKey,
  onFindingClick,
}: ScorePanelProps) {
  if (error) {
    return <div className="alert alert-rose">评分失败：{error}</div>;
  }
  if (!result) {
    return (
      <div
        data-testid="score-empty"
        className="flex flex-col items-center gap-2 px-4 py-10 text-center"
      >
        <span className={`text-4xl leading-none text-ink-faint ${loading ? "breathe" : ""}`}>
          —
        </span>
        <p className="text-xs leading-relaxed text-ink-faint">
          {loading ? "分析中…" : "粘贴文本后自动评分"}
        </p>
        <p className="text-[11px] text-ink-faint/80">纯本地引擎，原文不出本机</p>
      </div>
    );
  }

  const tone = BAND_TONE[result.band];
  const dims = [...result.dimensions].sort(
    (a, b) =>
      DIM_ORDER.indexOf(a.id as (typeof DIM_ORDER)[number]) -
      DIM_ORDER.indexOf(b.id as (typeof DIM_ORDER)[number]),
  );

  return (
    <div className="flex flex-col gap-5">
      {/* —— 总分 —— */}
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            <span
              data-testid="score-value"
              className={`num animate-rise text-[56px] font-semibold leading-[0.9] ${tone.text}`}
            >
              {result.score}
            </span>
            <span className="label-caps pb-1">/ 100</span>
          </div>
          <span className={`seal animate-seal ${tone.seal}`}>{result.band_label}</span>
        </div>

        <div className="mt-3">
          <Gauge score={result.score} tone={tone.tick} />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-faint">
          <span className="num">
            {result.stats.chars} 字 · {result.stats.sentences} 句
          </span>
          <span className="num">句长 CV {result.stats.sent_len_cv}</span>
          {result.text_register !== "unknown" && (
            <span
              title={`已按「${result.text_register_label}」文体调整各维度权重（置信度 ${Math.round(
                result.text_register_confidence * 100,
              )}%），避免把该文体的规范表达误判为 AI 味`}
              className="border border-sky/40 px-1.5 py-px text-sky"
            >
              文体 · {result.text_register_label}
            </span>
          )}
          {result.stats.confidence === "low" && (
            <span className="border border-amber/50 px-1.5 py-px text-amber">样本过短</span>
          )}
          <span className="ml-auto font-mono text-[10px] text-ink-faint/70">
            {result.engine_version} · {result.lang}
          </span>
        </div>
      </div>

      <div className="rule-dashed" />

      {/* —— 八维刻度 —— */}
      <div className="flex flex-col gap-3">
        <h3 className="label-caps">维度明细</h3>
        {dims.map((d) => (
          <div key={d.id} className="group/dim">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12.5px] text-ink">
                {d.name}
                {d.inverted && (
                  <span title="反向计分：信号越少分越高" className="ml-1 cursor-help text-ink-faint">
                    ↻
                  </span>
                )}
              </span>
              <span className="num text-[12px] text-ink-soft">{d.score}</span>
            </div>
            <div className="mt-1">
              <Gauge score={d.score} tone={dimTone(d.score)} />
            </div>
            <p className="mt-1 text-[11px] leading-[1.5] text-ink-faint transition-colors group-hover/dim:text-ink-soft">
              {d.explanation}
            </p>
          </div>
        ))}
      </div>

      <div className="rule-dashed" />

      {/* —— findings —— */}
      <div className="flex flex-col gap-2">
        <h3 className="label-caps">命中位置（{result.findings.length}）</h3>
        {result.findings.length === 0 ? (
          <p className="py-2 text-xs text-ink-faint">未命中任何 AI 味特征，很自然。</p>
        ) : (
          <ul className="-mr-1 flex max-h-[380px] flex-col gap-px overflow-y-auto pr-1">
            {result.findings.map((f) => {
              const key = findingKey(f);
              const active = key === activeKey;
              const sev = SEV_TONE[f.severity];
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => onFindingClick(f)}
                    className={`w-full border-l-2 px-2.5 py-2 text-left transition-colors ${
                      active
                        ? "border-l-vermilion bg-vermilion-wash/60"
                        : "border-l-transparent hover:border-l-rule-strong hover:bg-paper-sunk/60"
                    }`}
                  >
                    <div className="flex items-baseline gap-1.5">
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${sev.dot}`} />
                      <span className={`shrink-0 text-[10px] ${sev.wash}`}>{sev.label}</span>
                      <code className="truncate font-serif text-[12px] text-ink">{f.matched}</code>
                    </div>
                    <p className="mt-1 pl-3 text-[11.5px] leading-[1.6] text-ink-soft">{f.reason}</p>
                    <p className="mt-0.5 pl-3 text-[11px] leading-[1.6] text-ink-faint">
                      → {f.suggestion}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
