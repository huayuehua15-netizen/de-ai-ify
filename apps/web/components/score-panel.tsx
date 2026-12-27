"use client";

/**
 * 评分面板（docs §10.1）：总分 + 八维刻度 + findings 列表。
 * 反向维度（vagueness/personal）以 ↻ 标注，分数含义与正向相反（越高越"缺人味"）。
 *
 * 视觉语言：这是一张「校对单」——总分是宋体大号数字，档位是一枚朱红印章；
 * 八维用带四等分刻度的细条而不是圆角进度条：读数清楚，也不把面板变成仪表盘。
 */

import { INVERTED_DIM_HINT } from "@/lib/labels";
import type { AnalysisResult, Band, Finding, Severity } from "@/lib/types";

const BAND_TONE: Record<Band, { text: string; seal: string }> = {
  natural: { text: "text-moss", seal: "text-moss" },
  mild: { text: "text-amber", seal: "text-amber" },
  obvious: { text: "text-vermilion", seal: "text-vermilion" },
  heavy: { text: "text-rose", seal: "text-rose" },
};

/** 总分档位：四段刻度尺上的标签与底色（0–24 / 25–49 / 50–74 / 75–100） */
const BAND_ZONES: Array<{ band: Band; label: string; range: string; bar: string; text: string }> = [
  { band: "natural", label: "自然", range: "0–24", bar: "bg-moss/30", text: "text-moss" },
  { band: "mild", label: "轻微", range: "25–49", bar: "bg-amber/30", text: "text-amber" },
  { band: "obvious", label: "明显", range: "50–74", bar: "bg-vermilion/30", text: "text-vermilion" },
  { band: "heavy", label: "强", range: "75–100", bar: "bg-rose/30", text: "text-rose" },
];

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

/** 维度 id → 两字中文简称：命中卡片上的标签，一眼看出属于哪类问题 */
const DIM_TAG: Record<string, string> = {
  cliche: "套话",
  uniformity: "句长",
  connectives: "连接词",
  nominalization: "名词化",
  repetition: "结构",
  template: "模板",
  vagueness: "空泛",
  personal: "人味",
};

function findingKey(f: Finding): string {
  return `${f.start}:${f.end}`;
}

/** 一维的细刻度条：四等分处留白线，读数一眼可辨 */
function Gauge({ score, tone }: { score: number; tone: string }) {
  const pct = Math.min(100, Math.max(0, score));
  return (
    <div className="relative h-[6px] w-full overflow-hidden rounded-[1px] bg-rule" aria-hidden>
      <div
        className={`h-full rounded-[1px] transition-[width] duration-300 ${tone}`}
        style={{ width: `${pct}%` }}
      />
      <div className="pointer-events-none absolute inset-0 flex">
        <span className="flex-1 border-r border-paper-raised/70" />
        <span className="flex-1 border-r border-paper-raised/70" />
        <span className="flex-1 border-r border-paper-raised/70" />
        <span className="flex-1" />
      </div>
    </div>
  );
}

/** 总分档位尺：四段色带 + 当前分数指针 + 区间文字 */
function BandRuler({ score, band }: { score: number; band: Band }) {
  const pct = Math.min(100, Math.max(0, score));
  return (
    <div className="mt-4">
      <div className="relative h-[8px]" aria-hidden>
        <div className="flex h-full gap-[2px] overflow-hidden rounded-[1px]">
          {BAND_ZONES.map((z) => (
            <span key={z.band} className={`h-full flex-1 ${z.bar}`} />
          ))}
        </div>
        <span
          className="absolute -top-[4px] h-[16px] w-[2px] -translate-x-1/2 bg-ink"
          style={{ left: `${pct}%` }}
        />
      </div>
      <div className="num mt-1.5 grid grid-cols-4 gap-1 text-[10px] leading-none">
        {BAND_ZONES.map((z) => (
          <span
            key={z.band}
            className={`whitespace-nowrap ${
              z.band === band ? `${z.text} font-medium` : "text-ink-faint"
            }`}
          >
            {z.label} {z.range}
          </span>
        ))}
      </div>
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
        <p className="text-[11px] text-ink-faint">纯本地引擎，原文不出本机</p>
      </div>
    );
  }

  const tone = BAND_TONE[result.band];
  const dims = [...result.dimensions].sort(
    (a, b) =>
      DIM_ORDER.indexOf(a.id as (typeof DIM_ORDER)[number]) -
      DIM_ORDER.indexOf(b.id as (typeof DIM_ORDER)[number]),
  );
  const sevCounts = { high: 0, mid: 0, low: 0 };
  for (const f of result.findings) sevCounts[f.severity] += 1;

  return (
    <div className="flex flex-col gap-5">
      {/* —— 总分 —— */}
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="label-caps">AI 味浓度</span>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span
                data-testid="score-value"
                className={`num animate-rise text-[64px] font-semibold leading-[0.82] tracking-[-0.02em] ${tone.text}`}
              >
                {result.score}
              </span>
              <span className="label-caps pb-1.5">/ 100</span>
            </div>
          </div>
          <span className={`seal animate-seal mt-1 ${tone.seal}`}>{result.band_label}</span>
        </div>

        <BandRuler score={result.score} band={result.band} />

        <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-ink-faint">
          <span className="num">
            {result.stats.chars} 字 · {result.stats.sentences} 句
          </span>
          <span className="num">句长 CV {result.stats.sent_len_cv.toFixed(2)}</span>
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
          <span className="ml-auto font-mono text-[10px] text-ink-faint">
            {result.engine_version} · {result.lang}
          </span>
        </div>
      </div>

      <div className="rule-dashed" />

      {/* —— 八维刻度 —— */}
      <div className="flex flex-col gap-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="label-caps">维度明细</h3>
          <span className="text-[10px] text-ink-faint">越高越像 AI（满分 100）</span>
        </div>
        {dims.map((d) => (
          <div key={d.id} className="group/dim">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12.5px] text-ink">
                {d.name}
                {d.inverted && (
                  <span
                    title={
                      INVERTED_DIM_HINT[d.id] ??
                      "反向计分：缺失的人味/具体信号越少，这项分数越高"
                    }
                    aria-label={INVERTED_DIM_HINT[d.id] ?? "反向计分：信号越少分越高"}
                    className="ml-1 inline-flex items-center gap-0.5 rounded-[2px] border border-sky/40 px-1 text-[10px] font-normal text-sky"
                  >
                    ↻ 反向
                  </span>
                )}
              </span>
              <span className="num text-[13px] font-medium text-ink">{d.score}</span>
            </div>
            <div className="mt-1.5">
              <Gauge score={d.score} tone={dimTone(d.score)} />
            </div>
            <p className="mt-1 text-[11px] leading-[1.55] text-ink-faint transition-colors group-hover/dim:text-ink-soft">
              {d.explanation}
            </p>
          </div>
        ))}
      </div>

      <div className="rule-dashed" />

      {/* —— findings —— */}
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="label-caps">命中位置（{result.findings.length}）</h3>
          {result.findings.length > 0 && (
            <span className="num text-[10px] text-ink-faint">
              高 {sevCounts.high} · 中 {sevCounts.mid} · 低 {sevCounts.low}
            </span>
          )}
        </div>
        {result.findings.length === 0 ? (
          <p className="py-2 text-xs text-ink-faint">未命中任何 AI 味特征，很自然。</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {result.findings.map((f) => {
              const key = findingKey(f);
              const active = key === activeKey;
              const sev = SEV_TONE[f.severity];
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => onFindingClick(f)}
                    aria-pressed={active}
                    className={`w-full border-l-2 px-2.5 py-2 text-left transition-colors ${
                      active
                        ? "border-l-vermilion bg-vermilion-wash/70"
                        : "border-l-transparent hover:border-l-rule-strong hover:bg-paper-sunk/70"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${sev.dot}`} />
                      <span className={`shrink-0 text-[10px] font-medium ${sev.wash}`}>
                        {sev.label}
                      </span>
                      <span className="shrink-0 border border-rule-strong px-1 text-[9.5px] leading-[1.6] text-ink-faint">
                        {DIM_TAG[f.dimension] ?? f.dimension}
                      </span>
                      <code className="min-w-0 flex-1 truncate font-serif text-[12.5px] text-ink">
                        {f.matched}
                      </code>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-[1.6] text-ink-soft">{f.reason}</p>
                    <p className="mt-0.5 text-[11px] leading-[1.6] text-ink-faint">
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
