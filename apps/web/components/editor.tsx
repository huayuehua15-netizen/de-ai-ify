"use client";

/**
 * 高亮编辑器（ADR-6）：真实 textarea 承载输入，镜像层在其下方渲染命中底色。
 *
 * 对齐要点（docs §10.3）：
 * - 两层共享完全相同的字体/字号/行高/内边距/换行规则；
 * - textarea 文字保持可见（中文 IME 组词期间也必须看得见），overlay 只画
 *   <mark> 底色，文字本身透明——由 textarea 的不透明文字盖住，不会重影；
 * - textarea 内容宽度 = 总宽 − 滚动条，overlay 动态补上滚动条宽度；
 * - 滚动时同步 overlay.scrollTop；
 * - 文本与分析结果不一致时（防抖间隙）清空 overlay，避免错位高亮。
 */

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import type { Finding, Severity } from "@/lib/types";

/**
 * 两层必须逐项一致的排版类名。
 *
 * 用宋体排版正文：这是「稿纸」而非「终端」，衬线体读长文更稳；
 * 行高给到 1.85，中文才不挤。
 */
const TYPO =
  "box-border whitespace-pre-wrap break-words py-4 pl-10 pr-5 font-serif text-[15.5px] leading-[1.85] tracking-[0.01em]";

/** 高亮底色与选中描边：颜色在 globals.css，这里只挂类名 */
const SEV_CLASS: Record<Severity, string> = {
  high: "hl-high",
  mid: "hl-mid",
  low: "hl-low",
};

interface Segment {
  finding: Finding | null;
  text: string;
}

/** 把原文按 findings 切成段（findings 已由后端保证不重叠、按序）。 */
function splitSegments(text: string, findings: Finding[]): Segment[] {
  if (findings.length === 0) return [{ finding: null, text }];
  const segs: Segment[] = [];
  let cursor = 0;
  for (const f of findings) {
    if (f.start < cursor || f.end > text.length) continue; // 容错：越界/重叠丢弃
    if (f.start > cursor) segs.push({ finding: null, text: text.slice(cursor, f.start) });
    segs.push({ finding: f, text: text.slice(f.start, f.end) });
    cursor = f.end;
  }
  if (cursor < text.length) segs.push({ finding: null, text: text.slice(cursor) });
  return segs;
}

export interface EditorProps {
  value: string;
  findings: Finding[];
  /** 分析时的原文；value !== analyzedText 时隐藏高亮（防抖间隙） */
  analyzedText: string | null;
  activeKey: string | null;
  onChange: (value: string) => void;
  onFindingClick: (finding: Finding) => void;
  /** 空态时展示「用示例文本试试」按钮；不传则不显示 */
  onUseExample?: () => void;
}

export function Editor({
  value,
  findings,
  analyzedText,
  activeKey,
  onChange,
  onFindingClick,
  onUseExample,
}: EditorProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const inSync = analyzedText !== null && analyzedText === value;
  const segments = inSync ? splitSegments(value, findings) : [];

  /** 内容宽度对齐：给 overlay 补上 textarea 滚动条占掉的宽度。 */
  const syncMetrics = useCallback(() => {
    const ta = textareaRef.current;
    const ov = overlayRef.current;
    if (!ta || !ov) return;
    const scrollbar = ta.offsetWidth - ta.clientWidth;
    ov.style.paddingRight = `${20 + scrollbar}px`; // 基准 px-5 = 20px
  }, []);

  useLayoutEffect(() => {
    syncMetrics();
  }, [syncMetrics, value]);

  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const ro = new ResizeObserver(() => syncMetrics());
    ro.observe(ta);
    return () => ro.disconnect();
  }, [syncMetrics]);

  /** 点击/选中高亮区域 → 按光标位置反查 finding（等价于"点 mark 选卡片"）。
   *
   * 只在**光标收拢**（selectionStart === selectionEnd）时响应：那才是"点了一下"。
   * 若用户是拖选或 Ctrl+A 全选，选区是区间，此时若还去反查并跳转，
   * 下面的 activeKey effect 会把选区强行改窄到那个 finding ——
   * 表现为"全选后按删除，只删掉了第一个命中的片段"。 */
  const handleSelect = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta || !inSync) return;
    if (ta.selectionStart !== ta.selectionEnd) return;
    const pos = ta.selectionStart;
    const hit = findings.find((f) => pos >= f.start && pos <= f.end);
    if (hit) onFindingClick(hit);
  }, [findings, inSync, onFindingClick]);

  /** 从卡片定位到原文：滚动到高亮处并选中该片段。 */
  useEffect(() => {
    if (!activeKey) return;
    const ta = textareaRef.current;
    const ov = overlayRef.current;
    if (!ta || !ov) return;
    const [startStr, endStr] = activeKey.split(":");
    const start = Number(startStr);
    const end = Number(endStr);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(start, end);
    const mark = ov.querySelector<HTMLElement>(`[data-offset="${start}"]`);
    if (mark) {
      const top = mark.offsetTop - ta.clientHeight / 2;
      ta.scrollTop = Math.max(0, top);
      ov.scrollTop = ta.scrollTop;
    }
  }, [activeKey]);

  const handleScroll = useCallback(() => {
    const ta = textareaRef.current;
    const ov = overlayRef.current;
    if (ta && ov) ov.scrollTop = ta.scrollTop;
  }, []);

  return (
    <div className="group sheet relative flex h-full flex-col overflow-hidden transition-colors focus-within:border-vermilion">
      {/* 纸稿顶部的装订线：一条虚线，强调「这是草稿」 */}
      <div className="rule-dashed mx-4 mt-0 shrink-0" />
      {/* 朱红页边线：稿纸的订口线，把编辑区和左侧页边分开（textarea 与 overlay 同步左缩进） */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-[22px] w-px bg-vermilion/20"
      />

      <div className="relative min-h-0 flex-1">
        {/* 镜像层：只画高亮底色，文字透明由下层 textarea 盖住 */}
        <div
          ref={overlayRef}
          aria-hidden
          data-testid="editor-overlay"
          className={`pointer-events-none absolute inset-0 overflow-hidden text-transparent ${TYPO}`}
          style={{ paddingRight: 20 }}
        >
          {segments.map((seg, i) =>
            seg.finding ? (
              <mark
                key={`${seg.finding.start}-${i}`}
                data-offset={seg.finding.start}
                data-sev={seg.finding.severity}
                className={`rounded-[1px] text-inherit ${SEV_CLASS[seg.finding.severity]} ${
                  activeKey === `${seg.finding.start}:${seg.finding.end}` ? "hl-on" : ""
                }`}
              >
                {seg.text}
              </mark>
            ) : (
              <span key={`t-${i}`}>{seg.text}</span>
            ),
          )}
        </div>

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onSelect={handleSelect}
          aria-label="待评分原文"
          placeholder="把 AI 草稿粘贴到这里，边写边看 AI 味评分……"
          spellCheck={false}
          className={`absolute inset-0 h-full w-full resize-none border-0 bg-transparent text-ink outline-none placeholder:text-ink-faint ${TYPO}`}
        />

        {/* 空态引导：一键填入示例，降低上手门槛（不覆盖已有内容） */}
        {!value && onUseExample && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center pb-8">
            <button
              type="button"
              onClick={onUseExample}
              className="pointer-events-auto btn btn-line bg-paper-raised/90 backdrop-blur"
            >
              用示例文本试试 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
