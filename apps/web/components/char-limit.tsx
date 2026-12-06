"use client";

/**
 * 字数限制指示器：实时显示「已用 / 上限」，接近上限时变色预警。
 *
 * 上限来自后端 /health 的 limits.max_text_chars（可由 DEAIIFY_MAX_TEXT_CHARS 配置），
 * 不在前端硬编码，避免用户改了环境变量后提示与实际校验不一致。
 *
 * 视觉上用「刻度 + 数字」而不是圆角进度条：这个位置在编辑器正下方，
 * 圆角条会跟上面的高亮抢注意力，刻度更像页边标记。
 */

const TICKS = 12;

export interface CharLimitProps {
  current: number;
  max: number;
}

export function CharLimit({ current, max }: CharLimitProps) {
  const ratio = max > 0 ? current / max : 0;
  const over = current > max;
  const near = !over && ratio >= 0.8;
  const filled = Math.round(Math.min(1, Math.max(0, ratio)) * TICKS);

  const tone = over ? "bg-rose" : near ? "bg-amber" : "bg-ink-faint";
  const textTone = over ? "text-rose" : near ? "text-amber" : "text-ink-faint";

  return (
    <div className="flex items-center gap-2" title={`单次最多 ${max.toLocaleString()} 字`}>
      <div className="flex items-center gap-[2px]" aria-hidden>
        {Array.from({ length: TICKS }, (_, i) => (
          <span
            key={i}
            className={`h-[6px] w-[3px] rounded-[1px] transition-colors ${
              i < filled ? tone : "bg-rule"
            }`}
          />
        ))}
      </div>
      <span className={`num text-[11px] ${textTone}`}>
        {current.toLocaleString()} / {max.toLocaleString()} 字
      </span>
      {over && (
        <span className="border border-rose/50 px-1 text-[10px] text-rose">
          超出 {Math.max(0, current - max).toLocaleString()} 字
        </span>
      )}
      {near && <span className="text-[10px] text-amber">接近上限</span>}
    </div>
  );
}
